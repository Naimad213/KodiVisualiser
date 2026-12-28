package com.kodivisualizer.core;

import java.util.IdentityHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;

/**
 * Who drives gamepad 1 and gamepad 2 from the app, and everything that ends it.
 * This moves a real robot, so whatever is unclear here zeroes the gamepad.
 *
 * <p>Every method runs under one lock of its own, also while it calls the
 * OpMode control. That is what orders a frame and the reset that ends it: a reset
 * waits for a frame being applied, and a later frame sees that it lost the slot.
 * It cannot deadlock, because nothing done under this lock takes another one that
 * a caller could hold: the control's gamepad methods only write fields, and sending
 * only queues. In particular nothing in here may take the hub's lock, which can be
 * held for a whole config walk.
 *
 * <p>Frames of one app arrive in order. A frame after its release, or after the
 * watchdog freed the slot, was therefore sent later on purpose and claims it anew;
 * the watchdog covers that claim like the first. Frames of a removed client are ignored.
 */
final class GamepadSlots {
    /** An owner silent for this long loses the gamepad. */
    static final long SILENCE_NANOS = TimeUnit.MILLISECONDS.toNanos(300);

    /** What an app is told about a gamepad it uses or asked for. */
    enum Status {
        YOURS("yours"),
        TAKEN("taken"),
        DRIVER_STATION("driverStation"),
        NO_OP_MODE("noOpMode"),
        RELEASED("released");

        private final String wireName;

        Status(String wireName) {
            this.wireName = wireName;
        }

        String wireName() {
            return wireName;
        }
    }

    /** Nanoseconds that only go up; the tests turn them by hand. */
    interface Clock {
        long nanos();
    }

    private static final class Slot {
        final int id;
        Hub.Client owner;
        long lastFrame;
        /** The control that may still hold values from the app, or null. */
        OpModeControl written;
        /** Resetting `written` failed. Nothing is applied until it has worked. */
        boolean resetOwed;
        /** What each app was told last. An app told "released" is not listed. */
        final Map<Hub.Client, Status> told = new IdentityHashMap<>();

        Slot(int id) {
            this.id = id;
        }
    }

    private final Object lock = new Object();
    private final Slot[] slots = {new Slot(1), new Slot(2)};
    /** The hub's clients that said hello and are still connected. */
    private final Set<Hub.Client> ready;
    private final OpModeLink opModes;
    private final Log log;
    private final Clock clock;
    /** The control and its state when last looked at; the state is null if there was none to read. */
    private OpModeControl control;
    private OpModeControl.State state;
    private boolean closed;
    /** The control failed and that was logged; not again until it works. */
    private boolean failing;

    GamepadSlots(Set<Hub.Client> ready, OpModeLink opModes, Log log, Clock clock) {
        this.ready = ready;
        this.opModes = opModes;
        this.log = log;
        this.clock = clock;
    }

    void frame(Hub.Client client, int id, GamepadState pad) {
        synchronized (lock) {
            if (closed || !ready.contains(client)) {
                return;
            }
            Slot slot = slots[id - 1];
            if (slot.owner != null && slot.owner != client) {
                tell(slot, client, Status.TAKEN);
                return;
            }
            slot.owner = client;
            slot.lastFrame = clock.nanos();
            lookAtOpMode();
            tell(slot, client, apply(slot, pad));
        }
    }

    /** The app lets go. From an app that does not own the slot this only ends its asking. */
    void release(Hub.Client client, int id) {
        synchronized (lock) {
            if (!ready.contains(client)) {
                return;
            }
            Slot slot = slots[id - 1];
            if (slot.owner == client) {
                free(slot);
            }
            tell(slot, client, Status.RELEASED);
        }
    }

    /** The client is gone. The hub has already taken it out of `ready`. */
    void remove(Hub.Client client) {
        synchronized (lock) {
            for (Slot slot : slots) {
                slot.told.remove(client);
                if (slot.owner == client) {
                    free(slot);
                }
            }
        }
    }

    /** Called from the SDK's callbacks, so the pads are zero before the next OpMode's code runs. */
    void opModeMoved() {
        synchronized (lock) {
            lookAtOpMode();
        }
    }

    /** The watchdog, run every few milliseconds on a thread of its own. */
    void watch() {
        synchronized (lock) {
            // Catches a change nobody announced.
            lookAtOpMode();
            long now = clock.nanos();
            for (Slot slot : slots) {
                Hub.Client silent = slot.owner;
                if (silent != null && now - slot.lastFrame >= SILENCE_NANOS) {
                    free(slot);
                    tell(slot, silent, Status.RELEASED);
                }
                if (slot.resetOwed) {
                    zero(slot);
                }
            }
        }
    }

    void close() {
        synchronized (lock) {
            closed = true;
            for (Slot slot : slots) {
                free(slot);
            }
        }
    }

    /**
     * Zero both gamepads if the OpMode stopped or another run began. The owners stay:
     * their next frame goes to the new OpMode, as a Driver Station gamepad's would.
     */
    private void lookAtOpMode() {
        OpModeControl nextControl = opModes.control();
        OpModeControl.State next = null;
        try {
            next = nextControl == null ? null : nextControl.state();
        } catch (Throwable e) {
            failed("could not read the OpMode state", e);
        }
        boolean same = nextControl == control && sameRun(state, next);
        control = nextControl;
        state = next;
        if (!same) {
            for (Slot slot : slots) {
                zero(slot);
            }
        }
    }

    /** Whether nothing stopped or changed in between; only a start may have happened. */
    private static boolean sameRun(OpModeControl.State before, OpModeControl.State after) {
        if (before == null || after == null) {
            return before == after;
        }
        boolean started = before.status == OpModeControl.Status.INIT
                && after.status == OpModeControl.Status.RUNNING;
        return String.valueOf(before.name).equals(String.valueOf(after.name))
                && (before.status == after.status || started);
    }

    private Status apply(Slot slot, GamepadState pad) {
        if (slot.resetOwed) {
            zero(slot);
        }
        if (slot.resetOwed || state == null || state.status == OpModeControl.Status.STOPPED) {
            return Status.NO_OP_MODE;
        }
        // Set before the call, which may write a part and then throw.
        slot.written = control;
        try {
            switch (control.applyGamepad(slot.id, pad)) {
                case APPLIED:
                    failing = false;
                    return Status.YOURS;
                case DRIVER_STATION:
                    return Status.DRIVER_STATION;
                default:
                    break;
            }
        } catch (Throwable e) {
            failed("could not apply a gamepad", e);
        }
        zero(slot);
        return Status.NO_OP_MODE;
    }

    private void free(Slot slot) {
        slot.owner = null;
        zero(slot);
    }

    private void zero(Slot slot) {
        if (slot.written == null) {
            return;
        }
        slot.resetOwed = true;
        try {
            slot.written.resetGamepad(slot.id);
            slot.written = null;
            slot.resetOwed = false;
        } catch (Throwable e) {
            // The watchdog tries again. Thrown further, it would end the watchdog.
            failed("could not zero a gamepad", e);
        }
    }

    private void failed(String what, Throwable e) {
        if (!failing) {
            failing = true;
            log.warn(what + ": " + e);
        }
    }

    /**
     * Send a status that differs from the last one. Always the last step for a slot:
     * a client that cannot take the message calls {@link #remove} from inside send().
     */
    private void tell(Slot slot, Hub.Client client, Status status) {
        Status before = status == Status.RELEASED
                ? slot.told.remove(client) : slot.told.put(client, status);
        if (before == status || before == null && status == Status.RELEASED) {
            return;
        }
        client.send(Messages.gamepadStatus(slot.id, status));
    }
}
