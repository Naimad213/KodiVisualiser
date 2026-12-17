package org.firstinspires.ftc.teamcode.kodi;

import com.kodivisualizer.Config;

import org.junit.Test;

import java.util.Arrays;

import static org.junit.Assert.assertEquals;

/** A team's own classes are in org.firstinspires.ftc.teamcode, so they must be editable when nested. */
public class TeamCodeConfigTest {
    public static class Pid {
        public double kP = 1;
        public double kD = 2;
    }

    @Config
    public static class Lift {
        public static Pid pid = new Pid();
        public static double speed = 0.5;
    }

    @Test
    public void showsFieldsOfANestedClassFromTeamCode() throws Exception {
        com.kodivisualizer.core.ConfigTreeProbe probe = new com.kodivisualizer.core.ConfigTreeProbe();
        assertEquals(Arrays.asList("pid.kP", "pid.kD", "speed"), probe.paths(Lift.class));
    }
}
