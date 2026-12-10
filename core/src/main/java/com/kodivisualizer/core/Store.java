package com.kodivisualizer.core;

/** Keeps the enabled switch across restarts. */
public interface Store {
    boolean loadEnabled();

    void saveEnabled(boolean enabled);
}
