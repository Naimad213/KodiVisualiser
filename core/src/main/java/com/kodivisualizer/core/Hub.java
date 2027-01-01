/*
 * MOD LOG
 * - 2026-12-28 | 09b2ffe | pre-release | publishOpModes, forgetOpModes: serialize OpMode broadcasts under lock, clear cache on reattach.
 * - 2026-12-28 | dc6a35d | pre-release | receive, remove, watchGamepads, opModeMoved, close: wire gamepad frames lock-free and zero on stop.
 * - 2026-12-28 | e821358 | pre-release | receive: pass gamepadSentAt to GamepadSlots and answer ping lock-free.
 * - 2027-01-01 | pre-release | pre-release | opModeCommand: zero the gamepads before the robot is asked to stop.
 */
package com.kodivisualizer.core;

import com.google.gson.JsonElement;
import com.kodivisualizer.KodiVisualizer;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArraySet;

/**
 * Protocol behavior, independent of sockets: who has said hello, what they are
 * told, and how a patch is applied. One lock orders the config walk, the
 * revision, writes and everything queued for clients.
 */
final class Hub {
    /** One connected app. Sending only queues; it never waits for the network. */
    interface Client {
        /** Queue a message that must arrive, in order. */
        void send(String message);

        /** Offer the newest telemetry, replacing one not yet sent. */
        void telemetry(String message);

        /** Send what is queued, then close. */
        void finish();
    }

    private final ConfigTree tree;
    private final TelemetryHub telemetry;
    private final Log log;
    private final OpModeLink opModes;
    private final Object lock = new Object();
    /** Orders OpMode commands. Separate from `lock`, so SDK callbacks can still publish while one runs. */
    private final Object commands = new Object();
    /** Copied on write, so that a client can be removed without waiting for `lock`. */
    private final Set<Client> ready = new CopyOnWriteArraySet<>();
    private final GamepadSlots gamepads;
    private long revision;
    private String signature;
    private ConfigTree.Snapshot snapshot;
    private Map<String, String> sentValues = new LinkedHashMap<>();
    private long sentSeq;
    private long sentPathVersion;
    private String sentOpModes;

    Hub(ConfigTree tree, TelemetryHub telemetry, Log log) {
        this(tree, telemetry, new OpModeLink(), log);
    }

    Hub(ConfigTree tree, TelemetryHub telemetry, OpModeLink opModes, Log log) {
        this(tree, telemetry, opModes, log, new GamepadSlots.Clock() {
            @Override
            public long nanos() {
                return System.nanoTime();
            }
        });
    }

    Hub(ConfigTree tree, TelemetryHub telemetry, OpModeLink opModes, Log log, GamepadSlots.Clock clock) {
        this.tree = tree;
        this.telemetry = telemetry;
        this.opModes = opModes;
        this.log = log;
        gamepads = new GamepadSlots(ready, opModes, log, clock);
        opModes.attach(this);
    }

    /** Handle one text frame from a client. */
    void receive(Client client, String text) {
        Messages.Client message;
        try {
            message = Messages.parse(text);
        } catch (Messages.Invalid e) {
            client.send(Messages.error(ErrorCode.BAD_MESSAGE, e.getMessage()));
            return;
        }
        if (message.type.equals("opMode")) {
            // The SDK may wait inside these calls and call back into the hub, so
            // no lock is held across them.
            if (ready.contains(client)) {
                opModeCommand(client, message);
            }
            return;
        }
        // These take no `lock`: a config walk may hold it while the robot must stop.
        if (message.type.equals("gamepad")) {
            gamepads.frame(client, message.gamepadId, message.gamepad, message.gamepadSentAt);
            return;
        }
        if (message.type.equals("gamepadRelease")) {
            gamepads.release(client, message.gamepadId);
            return;
        }
        if (message.type.equals("ping")) {
            // The app judges by the answer whether the link is quick enough to drive, and
            // this client's gamepad frames wait behind its ping.
            if (ready.contains(client)) {
                client.send(Messages.pong(message.t));
            }
            return;
        }
        synchronized (lock) {
            if (message.type.equals("hello")) {
                hello(client, message.protocol);
            } else if (ready.contains(client)) {
                patch(client, message);
            }
        }
    }

    void remove(Client client) {
        // First, so that a frame still being read finds the client gone.
        ready.remove(client);
        gamepads.remove(client);
    }

    /** Zero the gamepads whose app has gone silent. */
    void watchGamepads() {
        gamepads.watch();
    }

    /** The OpMode may have changed. Its gamepads are zeroed before this returns. */
    void opModeMoved() {
        gamepads.opModeMoved();
    }

    /** The server stops: zero the gamepads and take no more frames. */
    void close() {
        gamepads.close();
    }

    private void hello(Client client, int protocol) {
        if (protocol != Messages.PROTOCOL_VERSION) {
            client.send(Messages.error(ErrorCode.PROTOCOL_MISMATCH,
                    "The robot speaks protocol " + Messages.PROTOCOL_VERSION + "."));
            client.finish();
            return;
        }
        // Settle pending changes first, so the schema and later diffs agree.
        publishConfig();
        ready.add(client);
        client.send(Messages.hello("kodivisualizer", KodiVisualizer.VERSION));
        try {
            client.send(Messages.configSchema(revision, snapshot));
        } catch (IllegalAccessException e) {
            log.warn("cannot read config values: " + e);
        }
        client.send(Messages.path(telemetry.paths()));
        OpModeControl control = opModes.control();
        if (control != null) {
            client.send(currentOpModes(control));
        }
    }

    private static String currentOpModes(OpModeControl control) {
        return Messages.opModes(control.list(), control.state());
    }

    /** Tell clients when the OpMode list or state changed. */
    void publishOpModes() {
        synchronized (lock) {
            // Read inside the lock, or an older list could be sent after a newer one.
            OpModeControl control = opModes.control();
            if (control == null) {
                return;
            }
            String message = currentOpModes(control);
            if (message.equals(sentOpModes)) {
                return;
            }
            sentOpModes = message;
            broadcast(message);
        }
    }

    /** A control was attached: send its list even if it equals the last one sent. */
    void forgetOpModes() {
        synchronized (lock) {
            sentOpModes = null;
        }
    }

    private void opModeCommand(Client client, Messages.Client message) {
        OpModeControl control = opModes.control();
        if (control == null) {
            client.send(Messages.opModeResult(message.requestId, ErrorCode.UNSUPPORTED,
                    "This robot has no OpMode control."));
            return;
        }
        if (message.action.equals("stop")) {
            // Before waiting for another command, and before the robot, which may take a moment.
            gamepads.stopAsked();
        }
        // The state check and the call are one step, or two apps could both pass the check.
        synchronized (commands) {
            runOpModeCommand(client, message, control);
        }
        opModeMoved();
        publishOpModes();
    }

    private void runOpModeCommand(Client client, Messages.Client message, OpModeControl control) {
        try {
            OpModeControl.Status status = control.state().status;
            if (message.action.equals("init")) {
                boolean listed = false;
                for (OpModeControl.Entry entry : control.list()) {
                    listed |= entry.name.equals(message.name);
                }
                if (!listed) {
                    throw new Rejected(ErrorCode.UNKNOWN_OPMODE, "No OpMode has that name.");
                }
                if (status != OpModeControl.Status.STOPPED) {
                    throw new Rejected(ErrorCode.BAD_STATE, "Stop the running OpMode first.");
                }
                control.init(message.name);
            } else if (message.action.equals("start")) {
                if (status != OpModeControl.Status.INIT) {
                    throw new Rejected(ErrorCode.BAD_STATE, "Initialize an OpMode first.");
                }
                control.start();
            } else {
                control.stop();
            }
            client.send(Messages.opModeResult(message.requestId, null, null));
        } catch (Rejected e) {
            client.send(Messages.opModeResult(message.requestId, e.code, e.getMessage()));
        } catch (OpModeControl.Failed e) {
            client.send(Messages.opModeResult(message.requestId, ErrorCode.APPLY_FAILED, e.getMessage()));
        } catch (RuntimeException e) {
            log.warn("OpMode command failed: " + e);
            client.send(Messages.opModeResult(message.requestId, ErrorCode.APPLY_FAILED,
                    "The robot could not do that."));
        }
    }

    /** Walk the config again and tell clients what changed. */
    void publishConfig() {
        synchronized (lock) {
            // Pairs with update(): see what robot code wrote before it.
            long unused = Fence.robot;
            ConfigTree.Snapshot next = tree.walk();
            Map<String, String> values = new LinkedHashMap<>();
            Map<String, JsonElement> changed = new LinkedHashMap<>();
            for (ConfigTree.Leaf leaf : next.leaves.values()) {
                try {
                    JsonElement value = leaf.wire();
                    String text = value.toString();
                    values.put(leaf.id, text);
                    if (!text.equals(sentValues.get(leaf.id))) {
                        changed.put(leaf.id, value);
                    }
                } catch (IllegalAccessException | RuntimeException e) {
                    log.warn("cannot read " + leaf.id + ": " + e);
                }
            }
            String nextSignature = next.signature();
            snapshot = next;
            sentValues = values;
            try {
                if (!nextSignature.equals(signature)) {
                    signature = nextSignature;
                    revision++;
                    broadcast(Messages.configSchema(revision, next));
                } else if (!changed.isEmpty()) {
                    broadcast(Messages.configValues(revision, changed));
                }
            } catch (IllegalAccessException e) {
                log.warn("cannot read config values: " + e);
            }
        }
    }

    /** Send telemetry and paths that changed since the last call. */
    void publishTelemetry() {
        synchronized (lock) {
            long version = telemetry.pathVersion();
            if (version != sentPathVersion) {
                sentPathVersion = version;
                broadcast(Messages.path(telemetry.paths()));
            }
            TelemetryHub.Frame frame = telemetry.latest();
            if (frame != null && frame.seq != sentSeq) {
                sentSeq = frame.seq;
                String message = Messages.telemetry(frame);
                for (Client client : new ArrayList<>(ready)) {
                    client.telemetry(message);
                }
            }
        }
    }

    private void broadcast(String message) {
        // A client that cannot take the message removes itself while we loop.
        for (Client client : new ArrayList<>(ready)) {
            client.send(message);
        }
    }

    private void patch(Client client, Messages.Client message) {
        String reply;
        try {
            reply = Messages.patchOk(message.requestId, message.id, apply(message));
        } catch (Rejected e) {
            reply = Messages.patchError(message.requestId, message.id, e.code, e.getMessage());
        } catch (IllegalAccessException | RuntimeException e) {
            log.warn("could not set " + message.id + ": " + e);
            reply = Messages.patchError(message.requestId, message.id, ErrorCode.APPLY_FAILED,
                    "The robot could not set this value.");
        }
        client.send(reply);
        publishConfig();
    }

    private JsonElement apply(Messages.Client message) throws Rejected, IllegalAccessException {
        // Robot code may have replaced something since the last walk.
        publishConfig();
        if (message.revision != revision) {
            throw new Rejected(ErrorCode.STALE_SCHEMA, "The config list changed. Try again.");
        }
        ConfigTree.Leaf leaf = snapshot.leaves.get(message.id);
        if (leaf == null) {
            throw new Rejected(ErrorCode.UNKNOWN_FIELD, "No such field.");
        }
        Object next = Values.fromWire(leaf.type, leaf.target, leaf.min, leaf.max, message.value);
        Object previous = leaf.read();
        leaf.write(next);
        // Pairs with update(): robot code sees the write after its next call.
        Fence.patched++;
        beforeVerify();

        // Robot code takes no lock. Look the id up again from the static field:
        // if an object on the way was replaced, the write went somewhere stale.
        ConfigTree.Leaf current = tree.walk().leaves.get(message.id);
        if (current == null || !current.sameObjects(leaf)) {
            if (same(leaf.read(), next)) {
                leaf.write(previous);
                Fence.patched++;
            }
            throw new Rejected(ErrorCode.APPLY_FAILED, "Robot code replaced this object during the edit. Try again.");
        }
        return current.wire();
    }

    /** A test replaces an object here, between the write and the check. */
    Runnable afterWrite;

    private void beforeVerify() {
        if (afterWrite != null) {
            afterWrite.run();
        }
    }

    private static boolean same(Object a, Object b) {
        return a == null ? b == null : a.equals(b);
    }
}
