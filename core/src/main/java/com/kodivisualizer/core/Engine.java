package com.kodivisualizer.core;

import java.io.IOException;
import java.util.Collection;

/**
 * The one running instance behind {@link com.kodivisualizer.KodiVisualizer}.
 * The Android module installs it on a robot; the desktop harness does the same
 * on a computer.
 */
public final class Engine {
    public static final int DEFAULT_PORT = 8030;
    public static final Engine INSTANCE = new Engine();

    public final TelemetryHub telemetry = new TelemetryHub();
    private final OpModeLink opModes = new OpModeLink();

    private Log log = Log.STDERR;
    private Store store;
    /** A choice made before there was anywhere to save it. */
    private Boolean pending;
    private volatile boolean enabled = true;
    private int port = DEFAULT_PORT;
    private ConfigTree tree;
    private RobotServer server;

    private Engine() {
    }

    /** Set where the switch is kept and where problems are reported. */
    public synchronized void install(Store store, Log log, int port) {
        this.store = store;
        this.log = log;
        this.port = port;
        if (tree == null) {
            tree = new ConfigTree(log);
        }
        if (pending != null) {
            store.saveEnabled(pending);
            pending = null;
        }
        enabled = store.loadEnabled();
    }

    /** The classes to look for {@code @Config} on; others are ignored. */
    public synchronized void setConfigClasses(Collection<Class<?>> classes) {
        tree().setClasses(classes);
    }

    /** Let the app list, initialise, start and stop OpModes. Pass null to take it away. */
    public void setOpModeControl(OpModeControl control) {
        opModes.setControl(control);
    }

    /** The OpMode list or state changed; the apps are told. */
    public void opModesChanged() {
        opModes.changed();
    }

    /** Start the server if it is enabled and not already running. */
    public synchronized void start() {
        if (!enabled || server != null) {
            return;
        }
        RobotServer next = new RobotServer(port, new Hub(tree(), telemetry, opModes, log), log);
        try {
            next.open();
            server = next;
        } catch (IOException e) {
            log.warn("could not listen on port " + port + ": " + e);
        }
    }

    public synchronized void stop() {
        if (server != null) {
            server.close();
            server = null;
        }
    }

    /** The port being listened on, or -1 when stopped. */
    public synchronized int listeningPort() {
        return server == null ? -1 : server.getListeningPort();
    }

    public synchronized void setEnabled(boolean value) {
        if (store == null) {
            pending = value;
            enabled = value;
            return;
        }
        enabled = value;
        store.saveEnabled(value);
        if (value) {
            start();
        } else {
            stop();
        }
    }

    public boolean isEnabled() {
        return enabled;
    }

    /** The end of one robot loop. */
    public void update() {
        // See Fence: pairs with the server's writes and with its next walk.
        long unused = Fence.patched;
        telemetry.update();
        Fence.robot++;
    }

    private ConfigTree tree() {
        if (tree == null) {
            tree = new ConfigTree(log);
        }
        return tree;
    }
}
