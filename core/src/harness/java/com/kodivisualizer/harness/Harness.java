package com.kodivisualizer.harness;

import com.kodivisualizer.KodiVisualizer;
import com.kodivisualizer.core.Engine;
import com.kodivisualizer.core.Log;
import com.kodivisualizer.core.Store;

import java.util.Arrays;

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

    private Harness() {
    }

    public static void main(String[] args) throws InterruptedException {
        int port = args.length > 0 ? Integer.parseInt(args[0]) : Engine.DEFAULT_PORT;
        Engine.INSTANCE.install(IN_MEMORY, Log.STDERR, port);
        Engine.INSTANCE.setConfigClasses(Arrays.<Class<?>>asList(DriveConfig.class, ArmConfig.class));
        Engine.INSTANCE.start();
        if (Engine.INSTANCE.listeningPort() < 0) {
            System.exit(1);
        }
        System.out.println("Java server on ws://localhost:" + port);
        run();
    }

    /** Drive a circle, reading the config values the way an OpMode would. */
    private static void run() throws InterruptedException {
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
            KodiVisualizer.update();
            if (ArmConfig.positions.length != ArmConfig.stages) {
                ArmConfig.positions = Arrays.copyOf(ArmConfig.positions, ArmConfig.stages);
            }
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
