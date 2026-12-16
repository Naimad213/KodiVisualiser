package com.kodivisualizer.android;

import com.kodivisualizer.core.Engine;
import com.kodivisualizer.core.OpModeControl;
import com.qualcomm.ftccommon.FtcEventLoop;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManager;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerNotifier;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.robotcore.internal.opmode.OpModeMeta;
import org.firstinspires.ftc.robotcore.internal.opmode.RegisteredOpModes;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/**
 * Lets the app choose, initialise, start and stop OpModes, the way the Driver
 * Station does, through the SDK's own OpModeManager. The manager is replaced each
 * time the robot restarts, so {@link #attach} runs again then.
 */
final class OpModes implements OpModeControl, OpModeManagerNotifier.Notifications {
    private static final String TAG = "KodiVisualizer";

    private volatile OpModeManagerImpl manager;
    private volatile List<Entry> entries = Collections.emptyList();
    private volatile State state = new State("", Status.STOPPED);

    /** Use this event loop's OpMode manager from now on. */
    void attach(FtcEventLoop eventLoop) {
        OpModeManagerImpl previous = manager;
        if (previous != null) {
            previous.unregisterListener(this);
        }
        final OpModeManagerImpl next = eventLoop.getOpModeManager();
        manager = next;
        state = new State("", Status.STOPPED);
        entries = Collections.emptyList();
        next.registerListener(this);
        Engine.INSTANCE.setOpModeControl(this);

        // The list is only complete once every OpMode has registered.
        Thread fetch = new Thread("kodi-opmodes") {
            @Override
            public void run() {
                try {
                    RegisteredOpModes.getInstance().waitOpModesRegistered();
                } catch (RuntimeException e) {
                    RobotLog.ww(TAG, "could not wait for OpModes: %s", e);
                }
                if (manager == next) {
                    entries = readList();
                    Engine.INSTANCE.opModesChanged();
                }
            }
        };
        fetch.setDaemon(true);
        fetch.start();
    }

    private static List<Entry> readList() {
        List<Entry> list = new ArrayList<>();
        for (OpModeMeta meta : RegisteredOpModes.getInstance().getOpModes()) {
            if (meta.flavor == OpModeMeta.Flavor.SYSTEM) {
                continue;
            }
            list.add(new Entry(meta.name, meta.group == null ? "" : meta.group, meta.flavor.name()));
        }
        Collections.sort(list, new Comparator<Entry>() {
            @Override
            public int compare(Entry a, Entry b) {
                int byGroup = a.group.compareTo(b.group);
                return byGroup != 0 ? byGroup : a.name.compareTo(b.name);
            }
        });
        return list;
    }

    @Override
    public List<Entry> list() {
        return entries;
    }

    @Override
    public State state() {
        return state;
    }

    private OpModeManagerImpl ready() throws Failed {
        OpModeManagerImpl current = manager;
        if (current == null) {
            throw new Failed("The robot is not ready yet.");
        }
        return current;
    }

    @Override
    public void init(String name) throws Failed {
        ready().initOpMode(name);
    }

    @Override
    public void start() throws Failed {
        ready().startActiveOpMode();
    }

    @Override
    public void stop() throws Failed {
        ready().stopActiveOpMode();
    }

    private void moved(Status status) {
        OpModeManagerImpl current = manager;
        String name = current == null ? "" : current.getActiveOpModeName();
        // Between OpModes the SDK runs its own idle OpMode; that is "stopped".
        if (name == null || OpModeManager.DEFAULT_OP_MODE_NAME.equals(name)) {
            state = new State("", Status.STOPPED);
        } else {
            state = new State(name, status);
        }
        Engine.INSTANCE.opModesChanged();
    }

    @Override
    public void onOpModePreInit(OpMode opMode) {
        moved(Status.INIT);
    }

    @Override
    public void onOpModePreStart(OpMode opMode) {
        moved(Status.RUNNING);
    }

    @Override
    public void onOpModePostStop(OpMode opMode) {
        moved(Status.STOPPED);
    }
}
