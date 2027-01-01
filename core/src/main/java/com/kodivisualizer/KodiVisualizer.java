package com.kodivisualizer;

import com.kodivisualizer.core.Engine;
import com.kodivisualizer.core.StartFrame;

/*
 * MOD LOG
 * - 2026-12-28 | pre-release | pre-release | VERSION (L24): bump public version constant to 2.1.0.
 * - 2027-01-01 | pre-release | pre-release | VERSION (L25): bump public version constant to 2.1.1.
 */

/**
 * What robot code calls. Every method is safe from any thread and none of them
 * waits for the network.
 *
 * <p>Field coordinates are millimeters from the bottom left corner, heading in radians, counterclockwise from +x.
 *
 * <pre>{@code
 * follower.update();
 * KodiVisualizer.pose(pose.x(), pose.y(), pose.heading());
 * KodiVisualizer.put("lift", lift.position());
 * KodiVisualizer.update();
 * }</pre>
 */
public final class KodiVisualizer {
    public static final String VERSION = "2.1.1";

    private static volatile StartFrame frame = new StartFrame(0, 0, 90);

    private KodiVisualizer() {
    }

    /** Where the robot is, for the next {@link #update()}. */
    public static void pose(double x, double y, double heading) {
        Engine.INSTANCE.telemetry.pose(x, y, heading);
    }

    /**
     * For a follower that works in millimeters from where it started, such as
     * KodiPursuit: where that start is on the field, in millimeters, and which way the
     * robot faces there, in degrees counterclockwise from +x.
     */
    public static void startAt(double xMm, double yMm, double headingDegrees) {
        frame = new StartFrame(xMm, yMm, headingDegrees);
    }

    /**
     * Where the robot is in that start frame: millimeters to the right and
     * forward of the start, and degrees counterclockwise from the start heading.
     */
    public static void poseFromStart(double xMm, double yMm, double headingDegrees) {
        StartFrame current = frame;
        double[] field = current.toField(xMm, yMm);
        pose(field[0], field[1], Math.toRadians(current.heading(headingDegrees)));
    }

    /** {@link #path} for points in millimeters in the start frame. */
    public static void pathFromStart(String id, double[][] points) {
        if (points == null) {
            return;
        }
        path(id, frame.toField(points));
    }

    /** A named value to show, for the next {@link #update()}. */
    public static void put(String key, Object value) {
        Engine.INSTANCE.telemetry.put(key, value);
    }

    /**
     * Draw a line on the field through {@code points}, each {@code {x, y}}.
     * It stays until it is replaced under the same id or {@link #clearPaths()}.
     */
    public static void path(String id, double[][] points) {
        Engine.INSTANCE.telemetry.path(id, points);
    }

    public static void clearPaths() {
        Engine.INSTANCE.telemetry.clearPaths();
    }

    /**
     * Send what was set since the last call. Call it once per loop: it also
     * makes sure your code sees the values edited in the app.
     */
    public static void update() {
        Engine.INSTANCE.update();
    }

    /**
     * Turn the server and the web page off or on. The choice is kept across
     * restarts of the robot controller app.
     */
    public static void setEnabled(boolean enabled) {
        Engine.INSTANCE.setEnabled(enabled);
    }

    public static boolean isEnabled() {
        return Engine.INSTANCE.isEnabled();
    }
}
