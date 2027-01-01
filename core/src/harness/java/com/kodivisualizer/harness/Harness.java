/*
 * MOD LOG
 * - 2026-12-28 | dc6a35d | pre-release | PretendOpModes, run: accept gamepad frames and report gamepad1/gamepad2 telemetry.
 * - 2027-01-01 | pre-release | pre-release | PretendOpModes.list: add a UTILITY OpMode without a group, as SDK 12 has.
 */
package com.kodivisualizer.harness;

import com.kodivisualizer.KodiVisualizer;
import com.kodivisualizer.core.Engine;
import com.kodivisualizer.core.GamepadState;
import com.kodivisualizer.core.Log;
import com.kodivisualizer.core.OpModeControl;
import com.kodivisualizer.core.Store;

import java.util.Arrays;
import java.util.List;
import java.util.concurrent.atomic.AtomicReferenceArray;

/**
 * The real server with a simulated robot loop, for trying the app against the
 * Java code without a robot: {@code gradlew :core:runHarness}.
 */
public final class Harness {
    private static final Store IN_MEMORY = new Store() {
        private boolean enabled = true;

        @Override
        public boolean loadEnabled() {
            return enabled;
        }

        @Override
        public void saveEnabled(boolean value) {
            enabled = value;
        }
    };

    /** The middle of the field, in millimeters. */
    private static final double CENTER = 1797;

    /** Three OpModes that only change state and show their gamepads, so the app's controls can be tried. */
    private static final class PretendOpModes implements OpModeControl {
        private static final GamepadState REST = new GamepadState(0, 0, 0, 0, 0, 0, 0);
        private volatile State state = new State("", Status.STOPPED);
        private final AtomicReferenceArray<GamepadState> gamepads =
                new AtomicReferenceArray<>(new GamepadState[] {REST, REST});

        @Override
        public List<Entry> list() {
            return Arrays.asList(new Entry("Harness Test", "", "UTILITY"),
                    new Entry("Harness Auto", "Harness", "AUTONOMOUS"),
                    new Entry("Harness Drive", "Harness", "TELEOP"));
        }

        @Override
        public State state() {
            return state;
        }

        @Override
        public void init(String name) {
            state = new State(name, Status.INIT);
        }

        @Override
        public void start() {
            state = new State(state.name, Status.RUNNING);
        }

        @Override
        public void stop() {
            state = new State("", Status.STOPPED);
        }

        @Override
        public GamepadResult applyGamepad(int id, GamepadState values) {
            gamepads.set(id - 1, values);
            return GamepadResult.APPLIED;
        }

        @Override
        public void resetGamepad(int id) {
            gamepads.set(id - 1, REST);
        }

        GamepadState gamepad(int id) {
            return gamepads.get(id - 1);
        }
    }

    private Harness() {
    }

    public static void main(String[] args) throws InterruptedException {
        int port = args.length > 0 ? Integer.parseInt(args[0]) : Engine.DEFAULT_PORT;
        Engine.INSTANCE.install(IN_MEMORY, Log.STDERR, port);
        Engine.INSTANCE.setConfigClasses(Arrays.<Class<?>>asList(DriveConfig.class));
        PretendOpModes opModes = new PretendOpModes();
        Engine.INSTANCE.setOpModeControl(opModes);
        Engine.INSTANCE.start();
        if (Engine.INSTANCE.listeningPort() < 0) {
            System.exit(1);
        }
        System.out.println("Java server on ws://localhost:" + port);
        run(opModes);
    }

    /** Drive a circle, reading the config values the way an OpMode would. */
    private static void run(PretendOpModes opModes) throws InterruptedException {
        double angle = 0;
        double lastRadius = -1;
        long last = System.nanoTime();
        int laps = 0;
        while (!Thread.currentThread().isInterrupted()) {
            long now = System.nanoTime();
            double seconds = (now - last) / 1e9;
            last = now;
            if (DriveConfig.running && DriveConfig.radius > 0) {
                angle += DriveConfig.speed / DriveConfig.radius * seconds;
            }
            if (angle >= 2 * Math.PI) {
                angle %= 2 * Math.PI;
                DriveConfig.lapCount = ++laps;
            }
            double radius = DriveConfig.radius;
            if (radius != lastRadius) {
                lastRadius = radius;
                KodiVisualizer.path("circle", circle(radius));
            }
            double x = CENTER + radius * Math.cos(angle);
            double y = CENTER + radius * Math.sin(angle);
            double heading = angle + Math.PI / 2;
            KodiVisualizer.pose(x, y, DriveConfig.direction == DriveConfig.Direction.BACKWARD
                    ? heading + Math.PI : heading);
            KodiVisualizer.put("status", DriveConfig.running ? "driving" : "stopped");
            KodiVisualizer.put("kP", DriveConfig.pid.kP);
            KodiVisualizer.put("lap", laps);
            KodiVisualizer.put("gamepad1", opModes.gamepad(1));
            KodiVisualizer.put("gamepad2", opModes.gamepad(2));
            KodiVisualizer.update();
            Thread.sleep(20);
        }
    }

    private static double[][] circle(double radius) {
        double[][] points = new double[73][];
        for (int i = 0; i < points.length; i++) {
            double angle = i * 2 * Math.PI / 72;
            points[i] = new double[] {CENTER + radius * Math.cos(angle), CENTER + radius * Math.sin(angle)};
        }
        return points;
    }
}
