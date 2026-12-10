package com.kodivisualizer.core;

/** Where the library reports problems: RobotLog on a robot, stderr elsewhere. */
public interface Log {
    void warn(String message);

    Log STDERR = new Log() {
        @Override
        public void warn(String message) {
            System.err.println("KodiVisualizer: " + message);
        }
    };
}
