package com.kodivisualizer.harness;

import com.kodivisualizer.Config;

/** Sample values that cover the other types, and an array that can change size. */
@Config
public class ArmConfig {
    public static int stages = 3;
    public static int[] positions = {0, 450, 900};
    public static byte servoDirection = 1;
    public static long encoderOffset = 9007199254740993L;
    public static double softLimit = Double.POSITIVE_INFINITY;
    public static String label = "intake arm";
    public static String note = null;
}
