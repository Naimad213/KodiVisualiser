/*
 * MOD LOG
 * - 2026-12-28 | dc6a35d | pre-release | GamepadResult, applyGamepad, resetGamepad: add gamepad hook for active OpMode.
 * - 2027-01-01 | pre-release | pre-release | Entry, stop: document the UTILITY flavor and that a stop may take a moment.
 */
package com.kodivisualizer.core;

import java.util.List;

/**
 * What the app may do with the robot's OpModes. The Android module implements it
 * with the FTC SDK; the desktop harness and the tests use stand-ins. Every method
 * may be called from any thread and must not call back into {@link Engine} while
 * the caller holds a lock of its own.
 */
public interface OpModeControl {
    /** Where an OpMode is in its life. */
    enum Status { INIT, RUNNING, STOPPED }

    /** One OpMode that can be chosen. {@code flavor} is "TELEOP", "AUTONOMOUS" or "UTILITY". */
    final class Entry {
        public final String name;
        public final String group;
        public final String flavor;

        public Entry(String name, String group, String flavor) {
            this.name = name;
            this.group = group;
            this.flavor = flavor;
        }
    }

    /** The OpMode that is initialised or running, if any, and its status. */
    final class State {
        public final String name;
        public final Status status;

        public State(String name, Status status) {
            this.name = name;
            this.status = status;
        }
    }

    /** The robot could not do what was asked; the message is shown to the user. */
    final class Failed extends Exception {
        private static final long serialVersionUID = 1L;

        public Failed(String message) {
            super(message);
        }
    }

    /** What became of a gamepad frame. */
    enum GamepadResult {
        APPLIED,
        /** The Driver Station has a gamepad there, and that one wins. */
        DRIVER_STATION,
        /** No OpMode is there to receive it. */
        NO_OP_MODE
    }

    /** The OpModes that can be chosen; empty until the robot has registered them. */
    List<Entry> list();

    State state();

    void init(String name) throws Failed;

    void start() throws Failed;

    /**
     * Ask the active OpMode, or one whose init is still to come, to stop. It may stop
     * after this returns; {@link #state} says STOPPED once it has, and not before.
     */
    void stop() throws Failed;

    /**
     * Give gamepad {@code id}, 1 or 2, of the active OpMode these values.
     *
     * <p>The hub calls this and {@link #resetGamepad} one at a time and holds a lock
     * meanwhile, so that no frame can land after the reset that should end it.
     * Both, and {@link #state}, must therefore only read and write fields: never
     * wait, and never call {@link Engine}.
     */
    GamepadResult applyGamepad(int id, GamepadState state);

    /**
     * Zero what {@link #applyGamepad} wrote to gamepad {@code id}, also when that
     * OpMode is no longer the active one. A Driver Station gamepad is left alone.
     * If this throws, it is called again shortly.
     */
    void resetGamepad(int id);
}
