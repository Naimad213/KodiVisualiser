/*
 * MOD LOG
 * - 2026-12-28 | dc6a35d | pre-release | GamepadSlots: add 2-slot gamepad owner tracking, rest gate, and 300 ms watchdog.
 * - 2026-12-28 | e821358 | pre-release | frame, late, endIfSilent: reject late or lapsed frames using sender clock drift bound.
 * - 2027-01-01 | pre-release | pre-release | stopAsked, lookAtOpMode, write: zero at a Stop and stay zero until the OpMode has stopped.
 */
package com.kodivisualizer.core;

import java.util.Collections;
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
 * <p>Frames of one app arrive in order, but maybe late: a network that stalls keeps
 * them and delivers them all at once. So a frame after the app's release was sent
 * later on purpose and claims the slot anew, while after the watchdog ended a claim
 * the app's frames count for nothing until its release has arrived. Frames of a
 * removed client are ignored.
 */
final class GamepadSlots {
    /** An owner silent for this long loses the gamepad. */
    static final long SILENCE_NANOS = TimeUnit.MILLISECONDS.toNanos(300);
    /** A frame that took this much longer than the quickest one of its claim is too old to act on. */
    private static final double LATE_MS = 200;
    /**
     * How much later the quickest frame may seem per millisecond of claim. The clocks
     * of two devices differ by up to about 0.0002, which would add up to
     * {@link #LATE_MS} in under 20 minutes; this leaves room and forgives real lag
     * only 1 ms per second.
     */
    private static final double DRIFT = 0.001;
    /** Past this a double no longer counts single milliseconds, so lateness would not show. */
    private static final double MAX_SENT_AT = 1L << 53;
    private static final double NANOS_PER_MS = 1e6;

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
        /** When the last frame that was in time arrived. */
        long lastFrame;
        /**
         * The least of (arrival - time sent) in this claim, in milliseconds, let rise
         * by {@link #DRIFT} up to `delayAt`. The two clocks are unrelated, so alone it
         * means nothing; a frame is late by how far it is above this.
         */
        double leastDelay;
        long delayAt;
        /** Zeros are applied until the app was seen at rest, so a held stick starts nothing. */
        boolean needsRest;
        /** The control that may still hold values from the app, or null. */
        OpModeControl written;
        /** Resetting `written` failed. Nothing is applied until it has worked. */
        boolean resetOwed;
        /** What each app was told last. An app told "released" is not listed. */
        final Map<Hub.Client, Status> told = new IdentityHashMap<>();
        /** Apps the watchdog ended here. Old frames of theirs may still arrive, up to their release. */
        final Set<Hub.Client> lapsed =
                Collections.newSetFromMap(new IdentityHashMap<Hub.Client, Boolean>());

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
    /** What was running when someone asked it to stop, until it has. Nothing is applied meanwhile. */
    private OpModeControl.State stopping;
    private boolean closed;
    /** The control failed and that was logged; not again until it works. */
    private boolean failing;

    GamepadSlots(Set<Hub.Client> ready, OpModeLink opModes, Log log, Clock clock) {
        this.ready = ready;
        this.opModes = opModes;
        this.log = log;
        this.clock = clock;
    }

    /** @param sentAt when the app sent it, in milliseconds of the app's own clock */
    void frame(Hub.Client client, int id, GamepadState pad, double sentAt) {
        synchronized (lock) {
            if (closed) {
                return;
            }
            Slot slot = slots[id - 1];
            long now = clock.nanos();
            // The watchdog's thread may be behind, and this frame must not hide the silence.
            endIfSilent(slot, now);
            if (!ready.contains(client) || slot.lapsed.contains(client)) {
                return;
            }
            if (slot.owner != null && slot.owner != client) {
                tell(slot, client, Status.TAKEN);
                return;
            }
            boolean absurd = !(Math.abs(sentAt) <= MAX_SENT_AT);
            if (slot.owner == null) {
                if (absurd) {
                    return;
                }
                slot.owner = client;
                slot.needsRest = true;
                slot.leastDelay = delay(now, sentAt);
                slot.delayAt = now;
            }
            boolean late = absurd || late(slot, now, sentAt);
            if (!late) {
                slot.lastFrame = now;
            } else if (!pad.neutral()) {
                return;
            }
            lookAtOpMode();
            tell(slot, client, apply(slot, pad, late));
        }
    }

    private static double delay(long now, double sentAt) {
        return now / NANOS_PER_MS - sentAt;
    }

    private static boolean late(Slot slot, long now, double sentAt) {
        double delay = delay(now, sentAt);
        double least = slot.leastDelay + (now - slot.delayAt) / NANOS_PER_MS * DRIFT;
        slot.leastDelay = Math.min(least, delay);
        slot.delayAt = now;
        if (delay < least - LATE_MS) {
            // Everything before this was late without showing it, or the app's clock jumped.
            slot.needsRest = true;
        }
        return delay > least + LATE_MS;
    }

    /** The app lets go. From an app that does not own the slot this only ends its asking. */
    void release(Hub.Client client, int id) {
        synchronized (lock) {
            if (!ready.contains(client)) {
                return;
            }
            Slot slot = slots[id - 1];
            slot.lapsed.remove(client);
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
                slot.lapsed.remove(client);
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

    /**
     * Someone asks the OpMode to stop. The robot may take a moment to do that, so the
     * gamepads are zeroed now and stay so until the state says that it has stopped.
     */
    void stopAsked() {
        synchronized (lock) {
            lookAtOpMode();
            if (state != null && state.status != OpModeControl.Status.STOPPED) {
                stopping = state;
            }
            for (Slot slot : slots) {
                slot.needsRest = true;
                zero(slot);
            }
        }
    }

    /** The watchdog, run every few milliseconds on a thread of its own. */
    void watch() {
        synchronized (lock) {
            // Catches a change nobody announced.
            lookAtOpMode();
            long now = clock.nanos();
            for (Slot slot : slots) {
                endIfSilent(slot, now);
                if (slot.resetOwed) {
                    zero(slot);
                }
            }
        }
    }

    private void endIfSilent(Slot slot, long now) {
        Hub.Client silent = slot.owner;
        if (silent != null && now - slot.lastFrame >= SILENCE_NANOS) {
            slot.lapsed.add(silent);
            free(slot);
            tell(slot, silent, Status.RELEASED);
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
     * Zero both gamepads if the OpMode or its status changed, a start included. The
     * owners stay, but move nothing before they were seen at rest: someone may press
     * Start on the Driver Station while a stick is held in the browser.
     */
    private void lookAtOpMode() {
        OpModeControl nextControl = opModes.control();
        OpModeControl.State next = null;
        try {
            next = nextControl == null ? null : nextControl.state();
        } catch (Throwable e) {
            failed("could not read the OpMode state", e);
        }
        boolean same = nextControl == control && same(state, next);
        if (stopping != null && (nextControl != control || next != null && stopped(stopping, next))) {
            stopping = null;
        }
        control = nextControl;
        state = next;
        if (!same) {
            for (Slot slot : slots) {
                slot.needsRest = true;
                zero(slot);
            }
        }
    }

    /** A start that overtook the stop changes only the status, and the stop is still to come. */
    private static boolean stopped(OpModeControl.State asked, OpModeControl.State now) {
        return now.status == OpModeControl.Status.STOPPED
                || !String.valueOf(asked.name).equals(String.valueOf(now.name));
    }

    private static boolean same(OpModeControl.State before, OpModeControl.State after) {
        if (before == null || after == null) {
            return before == after;
        }
        return before.status == after.status
                && String.valueOf(before.name).equals(String.valueOf(after.name));
    }

    /** Apply a frame, or zeros while the app has to rest. A late frame says nothing about rest now. */
    private Status apply(Slot slot, GamepadState pad, boolean late) {
        if (pad.neutral() && !late) {
            slot.needsRest = false;
        }
        Status status = write(slot, slot.needsRest ? GamepadState.REST : pad);
        if (status != Status.YOURS) {
            slot.needsRest = true;
        }
        return status;
    }

    private Status write(Slot slot, GamepadState pad) {
        if (slot.resetOwed) {
            zero(slot);
        }
        if (slot.resetOwed || stopping != null || state == null || state.status == OpModeControl.Status.STOPPED) {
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
