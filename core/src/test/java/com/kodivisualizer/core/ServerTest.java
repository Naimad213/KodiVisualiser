package com.kodivisualizer.core;

import com.kodivisualizer.Config;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** The real server over real sockets. */
public class ServerTest {
    @Config
    public static class Big {
        public static String first = "";
    }

    /** Just enough of a WebSocket client to talk to the server. */
    static final class Client implements Closeable {
        final Socket socket;
        final String status;
        private final DataInputStream in;
        private final OutputStream out;

        Client(int port, String origin, int receiveBuffer) throws IOException {
            socket = new Socket();
            if (receiveBuffer > 0) {
                socket.setReceiveBufferSize(receiveBuffer);
            }
            socket.connect(new InetSocketAddress("127.0.0.1", port), 3000);
            socket.setSoTimeout(5000);
            in = new DataInputStream(new BufferedInputStream(socket.getInputStream()));
            out = socket.getOutputStream();
            String request = "GET / HTTP/1.1\r\nHost: 127.0.0.1:" + port + "\r\n"
                    + "Upgrade: websocket\r\nConnection: Upgrade\r\n"
                    + "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
                    + "Sec-WebSocket-Version: 13\r\n"
                    + (origin == null ? "" : "Origin: " + origin + "\r\n") + "\r\n";
            out.write(request.getBytes(StandardCharsets.US_ASCII));
            status = line();
            while (!line().isEmpty()) {
                // Skip the headers.
            }
        }

        private String line() throws IOException {
            ByteArrayOutputStream text = new ByteArrayOutputStream();
            int next;
            while ((next = in.read()) >= 0 && next != '\n') {
                if (next != '\r') {
                    text.write(next);
                }
            }
            return text.toString("US-ASCII");
        }

        void send(String text) throws IOException {
            byte[] payload = text.getBytes(StandardCharsets.UTF_8);
            ByteArrayOutputStream frame = new ByteArrayOutputStream();
            frame.write(0x81);
            if (payload.length < 126) {
                frame.write(0x80 | payload.length);
            } else if (payload.length < 65536) {
                frame.write(0x80 | 126);
                frame.write(payload.length >> 8);
                frame.write(payload.length & 0xff);
            } else {
                frame.write(0x80 | 127);
                for (int shift = 56; shift >= 0; shift -= 8) {
                    frame.write((int) ((long) payload.length >> shift) & 0xff);
                }
            }
            // A zero mask leaves the payload as it is.
            frame.write(new byte[4]);
            frame.write(payload);
            out.write(frame.toByteArray());
            out.flush();
        }

        /** The next text message, or null once the server closes. */
        String read() throws IOException {
            int first = in.read();
            if (first < 0 || (first & 0x0f) == 8) {
                return null;
            }
            long length = in.read() & 0x7f;
            if (length == 126) {
                length = in.readUnsignedShort();
            } else if (length == 127) {
                length = in.readLong();
            }
            byte[] payload = new byte[(int) length];
            in.readFully(payload);
            return new String(payload, StandardCharsets.UTF_8);
        }

        String readType(String type) throws IOException {
            String message;
            while ((message = read()) != null) {
                if (message.startsWith("{\"type\":\"" + type + "\"")) {
                    return message;
                }
            }
            throw new AssertionError("closed before " + type);
        }

        @Override
        public void close() throws IOException {
            socket.close();
        }
    }

    private final TelemetryHub telemetry = new TelemetryHub();
    private final OpModeLink opModes = new OpModeLink();
    private final List<String> warnings = Collections.synchronizedList(new ArrayList<String>());
    private RobotServer server;
    private int port;

    @Before
    public void start() throws IOException {
        Big.first = "";
        ConfigTree tree = new ConfigTree(Log.STDERR);
        tree.setClasses(Arrays.<Class<?>>asList(Big.class));
        server = new RobotServer(0, new Hub(tree, telemetry, opModes, Log.STDERR), Log.STDERR);
        server.open();
        port = server.getListeningPort();
    }

    @After
    public void stop() {
        server.close();
    }

    private Client hello(String origin) throws IOException {
        Client client = new Client(port, origin, 0);
        assertTrue(client.status, client.status.contains("101"));
        client.send("{\"type\":\"hello\",\"protocol\":1}");
        client.readType("path");
        return client;
    }

    @Test
    public void speaksTheProtocol() throws Exception {
        try (Client client = hello("http://localhost:5173")) {
            client.send("{\"type\":\"ping\",\"t\":5}");
            assertEquals("{\"type\":\"pong\",\"t\":5}", client.readType("pong"));
            telemetry.pose(1, 2, 3);
            telemetry.update();
            assertTrue(client.readType("telemetry").contains("\"pose\""));
        }
    }

    /** The OpModes register late and nobody says so; the server must notice by itself. */
    @Test
    public void sendsALateOpModeListWithoutBeingTold() throws Exception {
        final AtomicReference<List<OpModeControl.Entry>> entries =
                new AtomicReference<>(Collections.<OpModeControl.Entry>emptyList());
        opModes.setControl(new OpModeControl() {
            @Override
            public List<Entry> list() {
                return entries.get();
            }

            @Override
            public State state() {
                return new State("", Status.STOPPED);
            }

            @Override
            public void init(String name) {
            }

            @Override
            public void start() {
            }

            @Override
            public void stop() {
            }

            @Override
            public GamepadResult applyGamepad(int id, GamepadState state) {
                return GamepadResult.NO_OP_MODE;
            }

            @Override
            public void resetGamepad(int id) {
            }
        });
        try (Client client = hello(null)) {
            assertTrue(client.readType("opModes").contains("\"opModes\":[]"));
            entries.set(Arrays.asList(new OpModeControl.Entry("Drive", "Match", "TELEOP")));
            assertTrue(client.readType("opModes").contains("Drive"));
        }
    }

    /** Holds what was written; list() waits when told to, and the hub calls it under its lock. */
    private static final class Driven implements OpModeControl {
        final AtomicReference<GamepadState> pad = new AtomicReference<>();
        final AtomicInteger resets = new AtomicInteger();
        final CountDownLatch busy = new CountDownLatch(1);
        final CountDownLatch go = new CountDownLatch(1);
        volatile boolean block;
        volatile boolean throwOnce;

        @Override
        public List<Entry> list() {
            if (block) {
                busy.countDown();
                try {
                    go.await();
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
            return Collections.emptyList();
        }

        @Override
        public State state() {
            return new State("Drive", Status.RUNNING);
        }

        @Override
        public void init(String name) {
        }

        @Override
        public void start() {
        }

        @Override
        public void stop() {
        }

        @Override
        public GamepadResult applyGamepad(int id, GamepadState state) {
            pad.set(state);
            return GamepadResult.APPLIED;
        }

        @Override
        public void resetGamepad(int id) {
            if (throwOnce) {
                throwOnce = false;
                throw new IllegalStateException("not now");
            }
            pad.set(null);
            resets.incrementAndGet();
        }

        void awaitStopped() throws InterruptedException {
            while (pad.get() != null) {
                Thread.sleep(5);
            }
        }
    }

    /** Throws Errors, as the SDK does when a class is missing. */
    private static final class Broken implements OpModeControl {
        final AtomicInteger lists = new AtomicInteger();
        volatile boolean broken;

        @Override
        public List<Entry> list() {
            lists.incrementAndGet();
            if (broken) {
                throw new NoClassDefFoundError("gone");
            }
            return Collections.emptyList();
        }

        @Override
        public State state() {
            return new State("", Status.STOPPED);
        }

        @Override
        public void init(String name) {
        }

        @Override
        public void start() {
        }

        @Override
        public void stop() {
            throw new NoClassDefFoundError("gone");
        }

        @Override
        public GamepadResult applyGamepad(int id, GamepadState state) {
            return GamepadResult.NO_OP_MODE;
        }

        @Override
        public void resetGamepad(int id) {
        }
    }

    private void collectWarnings() throws IOException {
        server.close();
        Log log = new Log() {
            @Override
            public void warn(String message) {
                warnings.add(message);
            }
        };
        server = new RobotServer(0, new Hub(new ConfigTree(log), telemetry, opModes, log), log);
        server.open();
        port = server.getListeningPort();
    }

    @Test(timeout = 20_000)
    public void anErrorDoesNotEndTheUpdatesOrFillTheLog() throws Exception {
        collectWarnings();
        Broken robot = new Broken();
        opModes.setControl(robot);
        try (Client client = hello(null)) {
            robot.broken = true;
            int before = robot.lists.get();
            while (robot.lists.get() < before + 4) {
                Thread.sleep(5);
            }
            robot.broken = false;
            telemetry.pose(1, 2, 3);
            telemetry.update();
            client.readType("telemetry");
            assertEquals(warnings.toString(), 1, warnings.size());
        }
    }

    /** Uncaught on a robot, it would end the robot controller app. */
    @Test(timeout = 20_000)
    public void anErrorInAClientsThreadOnlyClosesThatClient() throws Exception {
        collectWarnings();
        final AtomicReference<Throwable> uncaught = new AtomicReference<>();
        Thread.UncaughtExceptionHandler before = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler(new Thread.UncaughtExceptionHandler() {
            @Override
            public void uncaughtException(Thread thread, Throwable e) {
                uncaught.set(e);
            }
        });
        opModes.setControl(new Broken());
        try (Client other = hello(null)) {
            for (int i = 0; i < 3; i++) {
                try (Client client = hello(null)) {
                    client.send("{\"type\":\"opMode\",\"requestId\":1,\"action\":\"stop\"}");
                    while (client.read() != null) {
                        // Until it is closed.
                    }
                }
            }
            other.send("{\"type\":\"ping\",\"t\":5}");
            other.readType("pong");
            while (warnings.isEmpty() && uncaught.get() == null) {
                Thread.sleep(5);
            }
            assertNull(uncaught.get());
            assertEquals(warnings.toString(), 1, warnings.size());
        } finally {
            Thread.setDefaultUncaughtExceptionHandler(before);
        }
    }

    private static String frame(int ly) {
        return "{\"type\":\"gamepad\",\"id\":1,\"t\":" + System.nanoTime() / 1e6 + ",\"lx\":0,\"ly\":" + ly
                + ",\"rx\":0,\"ry\":0,\"lt\":0,\"rt\":0,\"buttons\":0}";
    }

    /** Claim the gamepad at rest, then hold the stick up until the robot has it. */
    private static void holdStick(Client client, Driven robot) throws Exception {
        client.send(frame(0));
        assertTrue(client.readType("gamepadStatus").contains("yours"));
        client.send(frame(-1));
        while (robot.pad.get() == null || robot.pad.get().leftStickY != -1) {
            Thread.sleep(1);
        }
    }

    /** Start the server again with a gamepad clock that stands still, so that its watchdog never fires. */
    private void withoutWatchdog() throws IOException {
        server.close();
        server = new RobotServer(0, new Hub(new ConfigTree(Log.STDERR), telemetry, opModes, Log.STDERR,
                new GamepadSlots.Clock() {
                    @Override
                    public long nanos() {
                        return 0;
                    }
                }), Log.STDERR);
        server.open();
        port = server.getListeningPort();
    }

    /** The ticker is stuck behind the hub's lock, and the first reset fails; the robot stops all the same. */
    @Test(timeout = 20_000)
    public void theGamepadWatchdogRunsWhileTheTickerIsStuck() throws Exception {
        Driven robot = new Driven();
        opModes.setControl(robot);
        try (Client client = hello(null)) {
            robot.block = true;
            robot.busy.await();
            holdStick(client, robot);
            robot.throwOnce = true;
            long before = System.nanoTime();
            assertTrue(client.readType("gamepadStatus").contains("released"));
            robot.awaitStopped();
            long waited = (System.nanoTime() - before) / 1_000_000;
            // 300 of silence, 50 to the next look and 50 to the second try; the rest is for a busy computer.
            assertTrue("stopped after " + waited + " ms", waited < 500);
            assertEquals(1, robot.resets.get());
        } finally {
            robot.go.countDown();
        }
    }

    /** By itself: with no watchdog, only the disconnect can stop it. */
    @Test(timeout = 20_000)
    public void aCutConnectionStopsTheGamepad() throws Exception {
        withoutWatchdog();
        Driven robot = new Driven();
        opModes.setControl(robot);
        Client client = hello(null);
        holdStick(client, robot);
        client.close();
        robot.awaitStopped();
    }

    @Test(timeout = 20_000)
    public void stoppingTheServerStopsTheGamepad() throws Exception {
        Driven robot = new Driven();
        opModes.setControl(robot);
        try (Client client = hello(null)) {
            holdStick(client, robot);
            server.close();
            // At once, not by the watchdog.
            assertNull(robot.pad.get());
        }
    }

    @Test
    public void refusesAForeignPage() throws Exception {
        try (Client client = new Client(port, "https://example.com", 0)) {
            assertTrue(client.status, client.status.contains("403"));
        }
    }

    @Test
    public void cutsAClientThatSendsTooMuch() throws Exception {
        try (Client client = hello(null)) {
            char[] huge = new char[70_000];
            Arrays.fill(huge, 'x');
            try {
                client.send("{\"type\":\"ping\",\"t\":1,\"pad\":\"" + new String(huge) + "\"}");
                String message;
                while ((message = client.read()) != null) {
                    assertTrue("answered a frame over the limit", !message.contains("pong"));
                }
            } catch (SocketTimeoutException open) {
                fail("the connection stayed open");
            } catch (IOException closed) {
                // A reset is as good as a close.
            }
        }
    }

    @Test(timeout = 60_000)
    public void aClientThatStopsReadingIsDroppedAndSlowsNobody() throws Exception {
        try (Client stuck = new Client(port, null, 4096); Client reader = hello(null)) {
            stuck.send("{\"type\":\"hello\",\"protocol\":1}");
            char[] filler = new char[200_000];
            long slowest = 0;
            // Each change queues a large message for both clients.
            for (int i = 0; i < 40; i++) {
                Arrays.fill(filler, (char) ('a' + i % 26));
                Big.first = new String(filler);
                long before = System.nanoTime();
                telemetry.put("i", i);
                telemetry.update();
                slowest = Math.max(slowest, System.nanoTime() - before);
                assertTrue(reader.readType("configValues").contains("first"));
            }
            assertTrue("update() waited " + slowest / 1_000_000 + " ms", slowest < 200_000_000);

            // The stuck client's write times out and its socket is cut.
            Thread.sleep(6500);
            long drained = 0;
            byte[] buffer = new byte[65536];
            InputStream raw = stuck.socket.getInputStream();
            try {
                int read;
                while ((read = raw.read(buffer)) >= 0) {
                    drained += read;
                }
            } catch (SocketTimeoutException e) {
                fail("still connected after " + drained + " bytes");
            } catch (IOException closed) {
                // Reset.
            }
            assertTrue("the stuck client got everything", drained < 40L * 200_000);
            reader.send("{\"type\":\"ping\",\"t\":9}");
            assertTrue(reader.readType("pong").contains("9"));
        }
    }
}
