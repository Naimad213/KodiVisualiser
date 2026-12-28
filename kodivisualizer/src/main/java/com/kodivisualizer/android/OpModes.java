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
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;

/**
 * Lets the app choose, initialise, start and stop OpModes, the way the Driver
 * Station does, through the SDK's own OpModeManager. The manager is replaced each
 * time the robot restarts, so {@link #attach} runs again then.
 */
final class OpModes implements OpModeControl, OpModeManagerNotifier.Notifications {
    private static final String TAG = "KodiVisualizer";

    private static final int REFRESH_MS = 500;
    private static final int MAX_LOGGED = 20;

    /**
     * Orders changes of `manager` and `state`. Never held while calling the SDK or
     * the Engine, which have locks of their own and call back into this class.
     */
    private final Object guard = new Object();
    // Volatile, because the hub reads the list and the state under its own lock.
    private volatile OpModeManagerImpl manager;
    private volatile List<Entry> entries = Collections.emptyList();
    private volatile State state = new State("", Status.STOPPED);
    private boolean refreshing;
    /** Failures already logged. Only the refresh thread uses it. */
    private final Set<String> logged = new HashSet<>();

    /** Use this event loop's OpMode manager from now on. */
    void attach(FtcEventLoop eventLoop) {
        OpModeManagerImpl previous = manager;
        if (previous != null) {
            previous.unregisterListener(this);
        }
        OpModeManagerImpl next = eventLoop.getOpModeManager();
        State first = initial(next);
        synchronized (guard) {
            manager = next;
            state = first;
        }
        next.registerListener(this);
        // An OpMode may have started just before the listener was registered.
        replace(first, initial(next));
        // The old list stays until the refresh thread has read a new one.
        Engine.INSTANCE.setOpModeControl(this);
        startRefreshing();
    }

    /** What the manager is doing, as far as its name tells. */
    private static State initial(OpModeManagerImpl manager) {
        String name = manager.getActiveOpModeName();
        // It may only be initialised, but RUNNING lets the app offer Stop.
        return idle(name) ? new State("", Status.STOPPED) : new State(name, Status.RUNNING);
    }

    /** Between OpModes the SDK runs its own idle OpMode; that is "stopped". */
    private static boolean idle(String name) {
        return name == null || OpModeManager.DEFAULT_OP_MODE_NAME.equals(name);
    }

    /** Change the state, unless something else changed it since {@code seen} was read. */
    private boolean replace(State seen, State next) {
        synchronized (guard) {
            if (state != seen) {
                return false;
            }
            state = next;
            return true;
        }
    }

    /** Start the one refresh thread; it runs for the life of the process. */
    private void startRefreshing() {
        synchronized (guard) {
            if (refreshing) {
                return;
            }
            refreshing = true;
        }
        ScheduledExecutorService refresher = Executors.newSingleThreadScheduledExecutor(new ThreadFactory() {
            @Override
            public Thread newThread(Runnable task) {
                Thread thread = new Thread(task, "kodi-opmodes");
                thread.setDaemon(true);
                return thread;
            }
        });
        refresher.scheduleWithFixedDelay(new Runnable() {
            @Override
            public void run() {
                refresh();
            }
        }, 0, REFRESH_MS, TimeUnit.MILLISECONDS);
    }

    /**
     * Read the list again and correct a state that missed a stop. The SDK's own
     * "OpModes are registered" flag can still be set from before a robot restart,
     * so one read at the start is not enough.
     */
    private void refresh() {
        try {
            healState();
        } catch (Throwable e) {
            logOnce("could not check the active OpMode: " + e);
        }
        try {
            refreshList();
        } catch (Throwable e) {
            // Thrown further, it would end the schedule.
            logOnce("could not read the OpModes: " + e);
        }
    }

    private void refreshList() {
        // This may wait while OpModes register, so it must stay on this thread.
        List<Entry> next = readList();
        if (!next.isEmpty() && !same(next, entries)) {
            entries = next;
            Engine.INSTANCE.opModesChanged();
        }
    }

    private void healState() {
        // The state is read before the name. If a callback moves the state in
        // between, replace() sees that and leaves the newer state alone.
        State seen = state;
        OpModeManagerImpl current = manager;
        if (current == null || seen.status == Status.STOPPED) {
            return;
        }
        if (idle(current.getActiveOpModeName()) && replace(seen, new State("", Status.STOPPED))) {
            Engine.INSTANCE.opModesChanged();
        }
    }

    private void logOnce(String message) {
        if (logged.size() < MAX_LOGGED && logged.add(message)) {
            RobotLog.ww(TAG, "%s", message);
        }
    }

    private static boolean same(List<Entry> a, List<Entry> b) {
        if (a.size() != b.size()) {
            return false;
        }
        for (int i = 0; i < a.size(); i++) {
            Entry x = a.get(i);
            Entry y = b.get(i);
            if (!x.name.equals(y.name) || !x.group.equals(y.group) || !x.flavor.equals(y.flavor)) {
                return false;
            }
        }
        return true;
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
        String name = current == null ? null : current.getActiveOpModeName();
        State next = idle(name) ? new State("", Status.STOPPED) : new State(name, status);
        synchronized (guard) {
            if (manager != current) {
                // The robot restarted meanwhile; attach() has set the state.
                return;
            }
            state = next;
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
