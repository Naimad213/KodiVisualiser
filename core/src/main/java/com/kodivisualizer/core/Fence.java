package com.kodivisualizer.core;

/**
 * Two counters that order memory between the server's threads and the robot
 * loop. Java only promises that one thread sees another's plain field writes if
 * a volatile write by the first is followed by a volatile read by the second.
 */
final class Fence {
    /** Written by the server after it changes a value; read by update(). */
    static volatile long patched;
    /** Written by update(); read by the server before it reads values. */
    static volatile long robot;

    private Fence() {
    }
}
