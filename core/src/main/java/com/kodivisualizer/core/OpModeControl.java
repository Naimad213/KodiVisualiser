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

    /** One OpMode that can be chosen. {@code flavor} is "TELEOP" or "AUTONOMOUS". */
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

    /** The OpModes that can be chosen; empty until the robot has registered them. */
    List<Entry> list();

    State state();

    void init(String name) throws Failed;

    void start() throws Failed;

    void stop() throws Failed;
}
