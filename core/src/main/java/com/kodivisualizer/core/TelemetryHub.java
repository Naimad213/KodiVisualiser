/*
 * MOD LOG
 * - 2026-12-28 | 2190e6c | pre-release | put, tiny: clamp float leftovers under 1e-5 to "0" so rows stay steady.
 */
package com.kodivisualizer.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * What robot code has set, held until the server's ticker picks it up. Only the
 * newest frame matters, so a slow network never makes the robot loop wait.
 */
public final class TelemetryHub {
    /** Below this a number is a floating point leftover; format.ts in the app uses the same limit. */
    private static final double TINY = 1e-5;

    /** One {@code update()}. */
    static final class Frame {
        final long seq;
        final long timeMs;
        final double[] pose;
        final List<String[]> entries;

        Frame(long seq, long timeMs, double[] pose, List<String[]> entries) {
            this.seq = seq;
            this.timeMs = timeMs;
            this.pose = pose;
            this.entries = entries;
        }
    }

    private final long started = System.nanoTime();
    private final Map<String, String> entries = new LinkedHashMap<>();
    private final Map<String, double[][]> paths = new LinkedHashMap<>();
    private double[] pose;
    private long seq;
    private volatile Frame latest;
    private volatile long pathVersion;

    TelemetryHub() {
    }

    public synchronized void pose(double x, double y, double heading) {
        // JSON has no NaN, so a pose that is not a number is left out.
        pose = finite(x) && finite(y) && finite(heading) ? new double[] {x, y, heading} : null;
    }

    public synchronized void put(String key, Object value) {
        if (key != null) {
            // Sent as 0, not left out: a row that comes and goes would flicker.
            entries.put(key, tiny(value) ? "0" : String.valueOf(value));
        }
    }

    public void update() {
        long timeMs = (System.nanoTime() - started) / 1_000_000;
        synchronized (this) {
            List<String[]> list = new ArrayList<>(entries.size());
            for (Map.Entry<String, String> entry : entries.entrySet()) {
                list.add(new String[] {entry.getKey(), entry.getValue()});
            }
            latest = new Frame(++seq, timeMs, pose, list);
            entries.clear();
            pose = null;
        }
    }

    public synchronized void path(String id, double[][] points) {
        if (id == null || points == null) {
            return;
        }
        List<double[]> copy = new ArrayList<>(points.length);
        for (double[] point : points) {
            if (point != null && point.length >= 2 && finite(point[0]) && finite(point[1])) {
                copy.add(new double[] {point[0], point[1]});
            }
        }
        double[][] next = copy.toArray(new double[0][]);
        if (!java.util.Arrays.deepEquals(paths.get(id), next)) {
            paths.put(id, next);
            pathVersion++;
        }
    }

    public synchronized void clearPaths() {
        if (!paths.isEmpty()) {
            paths.clear();
            pathVersion++;
        }
    }

    Frame latest() {
        return latest;
    }

    long pathVersion() {
        return pathVersion;
    }

    synchronized Map<String, double[][]> paths() {
        return Collections.unmodifiableMap(new LinkedHashMap<>(paths));
    }

    /** False for NaN and infinity, which are never below the limit. */
    private static boolean tiny(Object value) {
        return (value instanceof Double || value instanceof Float)
                && Math.abs(((Number) value).doubleValue()) < TINY;
    }

    private static boolean finite(double value) {
        return !Double.isNaN(value) && !Double.isInfinite(value);
    }
}
