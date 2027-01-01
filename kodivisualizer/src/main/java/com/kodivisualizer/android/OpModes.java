/*
 * MOD LOG
 * - 2026-12-28 | 09b2ffe | pre-release | attach, startRefreshing, refresh, healState: poll SDK OpMode list every 500 ms after restart.
 * - 2026-12-28 | dc6a35d | pre-release | LatestData, applyGamepad, resetGamepad, toSdk: write browser gamepad to linear and iterative OpModes.
 * - 2026-12-28 | e821358 | pre-release | applyGamepad, clear: zero pad on DS race and reset edge detection.
 * - 2026-12-28 | uncommitted (verify-fix) | pre-release | refresh: skip SDK polling when visualizer disabled or manager null.
 * - 2027-01-01 | pre-release | pre-release | stop, failSafe, attach, readList: stop through initOpMode plus a failsafe of its own, drop the old manager first, send no default group.
 * - 2027-01-01 | pre-release | pre-release | failSafe (L283-288): guard against stale manager and cleared dangerous-hardware-access flag.
 */
package com.kodivisualizer.android;

import com.kodivisualizer.core.Engine;
import com.kodivisualizer.core.GamepadState;
import com.kodivisualizer.core.OpModeControl;
import com.qualcomm.ftccommon.FtcEventLoop;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManager;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerNotifier;
import com.qualcomm.robotcore.hardware.Gamepad;
import com.qualcomm.robotcore.hardware.RobotCoreLynxModule;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.robotcore.internal.opmode.OpModeMeta;
import org.firstinspires.ftc.robotcore.internal.opmode.RegisteredOpModes;
import org.firstinspires.ftc.robotcore.internal.ui.GamepadUser;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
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
    /** The OpMode whose gamepad 1 or 2 holds values from the app. The hub calls the gamepad methods one at a time. */
    private final OpMode[] written = new OpMode[2];
    /** Sends the failsafe of a stop. Its own thread, because a hub that does not answer holds it up. */
    private final ExecutorService stopper = Executors.newSingleThreadExecutor(daemon("kodi-stop"));

    /** Use this event loop's OpMode manager from now on. */
    void attach(FtcEventLoop eventLoop) {
        OpModeManagerImpl previous = manager;
        if (previous != null) {
            previous.unregisterListener(this);
        }
        synchronized (guard) {
            // If something below fails, commands are refused instead of going to the old robot.
            manager = null;
            state = new State("", Status.STOPPED);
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
        ScheduledExecutorService refresher =
                Executors.newSingleThreadScheduledExecutor(daemon("kodi-opmodes"));
        refresher.scheduleWithFixedDelay(new Runnable() {
            @Override
            public void run() {
                refresh();
            }
        }, 0, REFRESH_MS, TimeUnit.MILLISECONDS);
    }

    private static ThreadFactory daemon(final String name) {
        return new ThreadFactory() {
            @Override
            public Thread newThread(Runnable task) {
                Thread thread = new Thread(task, name);
                thread.setDaemon(true);
                return thread;
            }
        };
    }

    /**
     * Read the list again and correct a state that missed a stop. The SDK's own
     * "OpModes are registered" flag can still be set from before a robot restart,
     * so one read at the start is not enough.
     */
    private void refresh() {
        if (!Engine.INSTANCE.isEnabled() || manager == null) {
            return;
        }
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
            // The SDK's placeholder for "no group" is not meant to be shown.
            boolean grouped = meta.group != null && !OpModeMeta.DefaultGroup.equals(meta.group);
            list.add(new Entry(meta.name, grouped ? meta.group : "", meta.flavor.name()));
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

    /**
     * What the Driver Station's Stop does: put the SDK's idle OpMode next, in place of
     * any init still waiting. The event loop then stops the active OpMode, and the
     * callbacks below report it. stopActiveOpMode() is for the event loop's thread only.
     *
     * <p>From here on the SDK refuses commands that would move something, but what
     * already turns keeps turning until the event loop gets there, and without a Driver
     * Station that takes up to half a second. So the hubs get their failsafe now. It has
     * to come second, or the OpMode could start its motors again after it.
     */
    @Override
    public void stop() throws Failed {
        OpModeManagerImpl current = ready();
        current.initOpMode(OpModeManager.DEFAULT_OP_MODE_NAME);
        // Read after the line above, or an init just being carried out would be missed.
        failSafe(current, current.getActiveOpMode());
    }

    /** Switch off the motors and servos of every REV hub, as the SDK does when it stops an OpMode. */
    private void failSafe(final OpModeManagerImpl current, final OpMode asked) {
        stopper.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    if (manager != current
                            || !OpModeManagerImpl.shouldPreventDangerousHardwareAccess()
                            || current.getActiveOpMode() != asked) {
                        return;
                    }
                    // This may wait for an OpMode that is setting up its devices.
                    for (RobotCoreLynxModule hub : current.getHardwareMap().getAll(RobotCoreLynxModule.class)) {
                        if (manager != current
                                || !OpModeManagerImpl.shouldPreventDangerousHardwareAccess()
                                || current.getActiveOpMode() != asked) {
                            // Already stopped, with a failsafe of the SDK's own. Spare the next one.
                            return;
                        }
                        hub.attemptFailSafeAndIgnoreErrors();
                    }
                } catch (Throwable e) {
                    // The event loop still stops the OpMode.
                    RobotLog.ww(TAG, e, "could not send the failsafe of a stop");
                }
            }
        });
    }

    /**
     * Before each call of an iterative OpMode's own code the SDK copies these over
     * gamepad1 and gamepad2, so the values must be put here. The fields are private.
     */
    private static final class LatestData {
        private static final Field[] FIELDS = {find("latestGamepad1Data"), find("latestGamepad2Data")};

        private static Field find(String name) {
            try {
                Field field = OpMode.class.getDeclaredField(name);
                if (field.getType() == Gamepad.class) {
                    field.setAccessible(true);
                    return field;
                }
            } catch (NoSuchFieldException | RuntimeException e) {
                // Reported below.
            }
            RobotLog.ww(TAG, "this SDK has no usable %s: the app's gamepad only works in a LinearOpMode", name);
            return null;
        }

        static boolean usable(int id) {
            return FIELDS[id - 1] != null;
        }

        static Gamepad get(OpMode opMode, int id) {
            try {
                return (Gamepad) FIELDS[id - 1].get(opMode);
            } catch (IllegalAccessException e) {
                throw new IllegalStateException(e);
            }
        }

        static void set(OpMode opMode, int id, Gamepad pad) {
            try {
                FIELDS[id - 1].set(opMode, pad);
            } catch (IllegalAccessException e) {
                throw new IllegalStateException(e);
            }
        }
    }

    @Override
    public GamepadResult applyGamepad(int id, GamepadState values) {
        OpModeManagerImpl current = manager;
        if (current == null || idle(current.getActiveOpModeName())) {
            return GamepadResult.NO_OP_MODE;
        }
        OpMode opMode = current.getActiveOpMode();
        // Read again for every frame: the SDK may put another object there.
        Gamepad pad = opMode == null ? null : pad(opMode, id);
        if (pad == null) {
            return GamepadResult.NO_OP_MODE;
        }
        if (opMode instanceof LinearOpMode) {
            if (fromDriverStation(pad)) {
                return GamepadResult.DRIVER_STATION;
            }
            written[id - 1] = opMode;
            pad.copy(toSdk(id, values));
            if (!fromApp(pad)) {
                // The Driver Station wrote at the same moment, so the pad may hold some
                // of each. Zero it; the Driver Station's next packet fills it again.
                clear(pad);
                return GamepadResult.DRIVER_STATION;
            }
            return GamepadResult.APPLIED;
        }
        if (!LatestData.usable(id)) {
            return GamepadResult.NO_OP_MODE;
        }
        if (fromDriverStation(LatestData.get(opMode, id))) {
            return GamepadResult.DRIVER_STATION;
        }
        written[id - 1] = opMode;
        LatestData.set(opMode, id, toSdk(id, values));
        return GamepadResult.APPLIED;
    }

    @Override
    public void resetGamepad(int id) {
        OpMode opMode = written[id - 1];
        if (opMode == null) {
            return;
        }
        // First the source, or an iterative OpMode would copy the old values again.
        if (!(opMode instanceof LinearOpMode) && fromApp(LatestData.get(opMode, id))) {
            LatestData.set(opMode, id, new Gamepad());
        }
        // Also for an iterative OpMode: the SDK hands the same object to the next OpMode.
        Gamepad pad = pad(opMode, id);
        if (fromApp(pad)) {
            clear(pad);
        }
        written[id - 1] = null;
    }

    /**
     * Zero a pad and forget its presses. reset() alone keeps what aWasPressed() and the
     * like still have to report, so an old press could start something afterwards.
     */
    private static void clear(Gamepad pad) {
        pad.reset();
        pad.resetEdgeDetection();
    }

    private static Gamepad pad(OpMode opMode, int id) {
        return id == 1 ? opMode.gamepad1 : opMode.gamepad2;
    }

    private static boolean fromApp(Gamepad pad) {
        return pad != null && pad.getGamepadId() == Gamepad.ID_SYNTHETIC;
    }

    private static boolean fromDriverStation(Gamepad pad) {
        return pad != null && pad.getGamepadId() != Gamepad.ID_SYNTHETIC
                && pad.getGamepadId() != Gamepad.ID_UNASSOCIATED;
    }

    /**
     * A gamepad for the SDK to copy. Gamepad.copy() itself fills in the other names
     * of the buttons, the "trigger pressed" flags and the "was pressed" edges.
     */
    private static Gamepad toSdk(int id, GamepadState from) {
        Gamepad pad = new Gamepad();
        pad.setGamepadId(Gamepad.ID_SYNTHETIC);
        pad.setUser(id == 1 ? GamepadUser.ONE : GamepadUser.TWO);
        pad.refreshTimestamp();
        pad.left_stick_x = from.leftStickX;
        pad.left_stick_y = from.leftStickY;
        pad.right_stick_x = from.rightStickX;
        pad.right_stick_y = from.rightStickY;
        pad.left_trigger = from.leftTrigger;
        pad.right_trigger = from.rightTrigger;
        pad.a = from.pressed(GamepadState.A);
        pad.b = from.pressed(GamepadState.B);
        pad.x = from.pressed(GamepadState.X);
        pad.y = from.pressed(GamepadState.Y);
        pad.left_bumper = from.pressed(GamepadState.LEFT_BUMPER);
        pad.right_bumper = from.pressed(GamepadState.RIGHT_BUMPER);
        pad.back = from.pressed(GamepadState.BACK);
        pad.start = from.pressed(GamepadState.START);
        pad.left_stick_button = from.pressed(GamepadState.LEFT_STICK_BUTTON);
        pad.right_stick_button = from.pressed(GamepadState.RIGHT_STICK_BUTTON);
        pad.dpad_up = from.pressed(GamepadState.DPAD_UP);
        pad.dpad_down = from.pressed(GamepadState.DPAD_DOWN);
        pad.dpad_left = from.pressed(GamepadState.DPAD_LEFT);
        pad.dpad_right = from.pressed(GamepadState.DPAD_RIGHT);
        pad.guide = from.pressed(GamepadState.GUIDE);
        return pad;
    }

    /** Runs in the SDK's callbacks. The app's gamepads are zero when it returns, before a new OpMode's code runs. */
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
