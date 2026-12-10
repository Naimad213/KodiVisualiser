package com.kodivisualizer;

import com.kodivisualizer.core.Engine;

/**
 * What robot code calls. Every method is safe from any thread and none of them
 * waits for the network.
 *
 * <p>Field coordinates are those of Pedro Pathing: inches from the bottom left
 * corner, heading in radians, counterclockwise from +x.
 *
 * <pre>{@code
 * follower.update();
 * KodiVisualizer.pose(pose.x(), pose.y(), pose.heading());
 * KodiVisualizer.put("lift", lift.position());
 * KodiVisualizer.update();
 * }</pre>
 */
public final class KodiVisualizer {
    public static final String VERSION = "0.1.0";

    private KodiVisualizer() {
    }

    /** Where the robot is, for the next {@link #update()}. */
    public static void pose(double x, double y, double heading) {
        Engine.INSTANCE.telemetry.pose(x, y, heading);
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
