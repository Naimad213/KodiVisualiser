package com.example;

import com.kodivisualizer.Config;

/** The class behind {@code protocol/fixtures/server/config-schema.json}. */
@Config
public class Drive {
    public enum Mode { SLOW, FAST }

    public static class Pid {
        public double kP = 0.125;
    }

    public static boolean enabled = true;
    public static byte gear = 2;
    public static long ticks = 9007199254740993L;
    public static float kF = 0.1f;
    public static Pid PID = new Pid();
    public static double limit = Double.POSITIVE_INFINITY;
    public static String label = null;
    public static Mode mode = Mode.FAST;
}
