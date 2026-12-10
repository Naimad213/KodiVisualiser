package com.kodivisualizer.harness;

import com.kodivisualizer.Config;

/** Sample values that change how the simulated robot moves. */
@Config("Drive")
public class DriveConfig {
    public enum Direction { FORWARD, BACKWARD }

    public static class Pid {
        public double kP = 0.1;
        public double kI = 0;
        public double kD = 0.012;
    }

    public static boolean running = true;
    public static double speed = 750;
    public static double radius = 1000;
    public static Direction direction = Direction.FORWARD;
    public static Pid pid = new Pid();
    public static float kStatic = 0.08f;
    public static int lapCount = 0;
}
