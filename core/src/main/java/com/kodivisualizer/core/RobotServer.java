/*
 * MOD LOG
 * - 2026-12-28 | 09b2ffe | pre-release | tick: poll publishOpModes on config ticks to catch missed SDK changes.
 * - 2026-12-28 | dc6a35d | pre-release | open, close: run dedicated 50 ms kodi-gamepad watchdog thread and close hub first.
 * - 2027-01-01 | pre-release | pre-release | tick, Runner, Connection.run: catch Throwable so an Error ends no thread, log repeats once a minute.
 */
package com.kodivisualizer.core;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;

import fi.iki.elonen.NanoHTTPD;
import fi.iki.elonen.NanoWSD;

/**
 * The WebSocket server. Every client has its own writer thread, so a slow or
 * stuck one holds up nobody else, and the robot loop is never involved.
 */
final class RobotServer extends NanoWSD {
    private static final int IDLE_TIMEOUT_MS = 70_000;
    private static final int TICK_MS = 50;
    private static final int WATCHDOG_MS = 50;
    private static final int TICKS_PER_CONFIG = 5;
    private static final int MAX_FRAME_BYTES = 64 * 1024;
    private static final int MAX_QUEUED = 256;
    private static final long MAX_WRITE_NANOS = TimeUnit.SECONDS.toNanos(5);

    private final Hub hub;
    private final Log log;
    private final RepeatLog failures;
    private final Runner runner;
    private final Set<Connection> connections = ConcurrentHashMap.newKeySet();
    private ScheduledExecutorService ticker;
    /** Stops a gamepad whose app went silent. Its own thread, because the ticker can wait for a config walk. */
    private ScheduledExecutorService watchdog;
    private int ticks;

    RobotServer(int port, Hub hub, Log log) {
        super(port);
        this.hub = hub;
        this.log = log;
        failures = new RepeatLog(log, new GamepadSlots.Clock() {
            @Override
            public long nanos() {
                return System.nanoTime();
            }
        });
        runner = new Runner(log, failures);
        setAsyncRunner(runner);
    }

    void open() throws IOException {
        start(IDLE_TIMEOUT_MS, true);
        watchdog = Executors.newSingleThreadScheduledExecutor(daemon("kodi-gamepad"));
        watchdog.scheduleWithFixedDelay(new Runnable() {
            @Override
            public void run() {
                try {
                    hub.watchGamepads();
                } catch (Throwable e) {
                    // It would cancel the schedule.
                    failures.warn("gamepad watchdog", e);
                }
            }
        }, WATCHDOG_MS, WATCHDOG_MS, TimeUnit.MILLISECONDS);
        ticker = Executors.newSingleThreadScheduledExecutor(daemon("kodi-ticker"));
        ticker.scheduleWithFixedDelay(new Runnable() {
            @Override
            public void run() {
                tick();
            }
        }, TICK_MS, TICK_MS, TimeUnit.MILLISECONDS);
    }

    void close() {
        // Before anything that takes time.
        hub.close();
        if (watchdog != null) {
            watchdog.shutdownNow();
        }
        if (ticker != null) {
            ticker.shutdownNow();
        }
        for (Connection connection : connections) {
            connection.drop();
        }
        stop();
    }

    private void tick() {
        try {
            hub.publishTelemetry();
            if (++ticks % TICKS_PER_CONFIG == 0) {
                hub.publishConfig();
                // Catches an OpMode change nobody announced. Sends nothing if it is the same.
                hub.publishOpModes();
            }
            long now = System.nanoTime();
            for (Connection connection : connections) {
                if (connection.stuck(now)) {
                    connection.drop();
                }
            }
        } catch (Throwable e) {
            // It would cancel the schedule, and the apps would wait for updates on an open socket.
            failures.warn("update failed", e);
        }
    }

    @Override
    public Response serve(IHTTPSession session) {
        Map<String, String> headers = session.getHeaders();
        if (!Origins.allowed(headers.get("origin"), headers.get("host"))) {
            return newFixedLengthResponse(Response.Status.FORBIDDEN, NanoHTTPD.MIME_PLAINTEXT,
                    "This page may not connect to the robot.");
        }
        return super.serve(session);
    }

    @Override
    protected WebSocket openWebSocket(IHTTPSession handshake) {
        return new Connection(limited(handshake), Runner.CURRENT.get());
    }

    /** The same session, with its input stream capped to {@link #MAX_FRAME_BYTES}. */
    private static IHTTPSession limited(final IHTTPSession session) {
        final InputStream input = new FrameLimit(session.getInputStream(), MAX_FRAME_BYTES);
        return (IHTTPSession) java.lang.reflect.Proxy.newProxyInstance(
                IHTTPSession.class.getClassLoader(),
                new Class<?>[] {IHTTPSession.class},
                new java.lang.reflect.InvocationHandler() {
                    @Override
                    public Object invoke(Object proxy, java.lang.reflect.Method method,
                                         Object[] args) throws Throwable {
                        if (method.getName().equals("getInputStream")) {
                            return input;
                        }
                        try {
                            return method.invoke(session, args);
                        } catch (java.lang.reflect.InvocationTargetException e) {
                            throw e.getCause();
                        }
                    }
                });
    }

    /** Remembers which socket each handler thread serves, so it can be cut. */
    private static final class Runner implements AsyncRunner {
        private static final int MAX_CONNECTIONS = 16;
        static final ThreadLocal<ClientHandler> CURRENT = new ThreadLocal<>();
        private final Set<ClientHandler> running = ConcurrentHashMap.newKeySet();
        private final ThreadFactory threads = daemon("kodi-client");
        private final Log log;
        private final RepeatLog failures;

        Runner(Log log, RepeatLog failures) {
            this.log = log;
            this.failures = failures;
        }

        @Override
        public void exec(final ClientHandler handler) {
            if (running.size() >= MAX_CONNECTIONS) {
                log.warn("rejecting client: reached max " + MAX_CONNECTIONS + " concurrent connections");
                handler.close();
                return;
            }
            running.add(handler);
            threads.newThread(new Runnable() {
                @Override
                public void run() {
                    CURRENT.set(handler);
                    try {
                        handler.run();
                    } catch (Throwable e) {
                        // Uncaught, this would end the robot controller app.
                        handler.close();
                        failures.warn("closing a client", e);
                    }
                }
            }).start();
        }

        @Override
        public void closed(ClientHandler handler) {
            running.remove(handler);
        }

        @Override
        public void closeAll() {
            List<ClientHandler> copy = new ArrayList<>(running);
            for (ClientHandler handler : copy) {
                handler.close();
            }
        }
    }

    private final class Connection extends WebSocket implements Hub.Client, Runnable {
        private final NanoHTTPD.ClientHandler handler;
        /**
         * Guards the fields below. Not {@code this}: NanoWSD holds that monitor
         * for as long as a write takes, and queueing must never wait for one.
         */
        private final Object guard = new Object();
        private final ArrayDeque<String> queue = new ArrayDeque<>();
        private String latest;
        private boolean finishing;
        private boolean closed;
        /** When the write in progress began, or 0. */
        private volatile long writing;
        private Thread writer;

        Connection(IHTTPSession handshake, NanoHTTPD.ClientHandler handler) {
            super(handshake);
            this.handler = handler;
        }

        @Override
        protected void onOpen() {
            connections.add(this);
            writer = daemon("kodi-writer").newThread(this);
            writer.start();
        }

        @Override
        protected void onClose(WebSocketFrame.CloseCode code, String reason, boolean remote) {
            forget();
        }

        @Override
        protected void onMessage(WebSocketFrame message) {
            if (message.getOpCode() != WebSocketFrame.OpCode.Text) {
                send(Messages.error(ErrorCode.BAD_MESSAGE, "text frames only"));
                return;
            }
            hub.receive(this, message.getTextPayload());
        }

        @Override
        protected void onPong(WebSocketFrame pong) {
        }

        @Override
        protected void onException(IOException exception) {
            forget();
        }

        @Override
        public void send(String message) {
            synchronized (guard) {
                if (closed || finishing) {
                    return;
                }
                if (queue.size() < MAX_QUEUED) {
                    queue.add(message);
                    guard.notifyAll();
                    return;
                }
            }
            // The client has stopped reading; these messages cannot be skipped.
            log.warn("dropping a client that stopped reading");
            drop();
        }

        @Override
        public void telemetry(String message) {
            synchronized (guard) {
                latest = message;
                guard.notifyAll();
            }
        }

        @Override
        public void finish() {
            synchronized (guard) {
                finishing = true;
                guard.notifyAll();
            }
        }

        @Override
        public void run() {
            try {
                while (true) {
                    String message;
                    synchronized (guard) {
                        while (!closed && !finishing && queue.isEmpty() && latest == null) {
                            guard.wait();
                        }
                        if (closed) {
                            return;
                        }
                        message = queue.poll();
                        if (message == null) {
                            if (finishing) {
                                break;
                            }
                            message = latest;
                            latest = null;
                        }
                    }
                    writing = System.nanoTime();
                    super.send(message);
                    writing = 0;
                }
                close(WebSocketFrame.CloseCode.NormalClosure, "bye", false);
            } catch (IOException | RuntimeException e) {
                drop();
            } catch (InterruptedException e) {
                // Closed.
            } catch (Throwable e) {
                // Uncaught, this would end the robot controller app.
                drop();
                failures.warn("closing a client", e);
            }
        }

        boolean stuck(long now) {
            long since = writing;
            return since != 0 && now - since > MAX_WRITE_NANOS;
        }

        /** Cut the socket. Unlike a close frame this cannot block. */
        void drop() {
            forget();
            if (handler != null) {
                handler.close();
            }
        }

        private void forget() {
            synchronized (guard) {
                closed = true;
                queue.clear();
                latest = null;
                guard.notifyAll();
            }
            connections.remove(this);
            hub.remove(this);
        }
    }

    private static ThreadFactory daemon(final String name) {
        return new ThreadFactory() {
            @Override
            public Thread newThread(Runnable task) {
                Thread thread = new Thread(task, name);
                thread.setDaemon(true);
                return thread;
            }
        };
    }
}
