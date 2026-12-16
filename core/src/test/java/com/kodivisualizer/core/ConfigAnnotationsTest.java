package com.kodivisualizer.core;

import com.bylazar.configurables.annotations.Configurable;
import com.bylazar.configurables.annotations.IgnoreConfigurable;

import org.junit.Test;

import java.util.Arrays;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class ConfigAnnotationsTest {
    @com.acmerobotics.dashboard.config.Config
    public static class FromDashboard {
        public static double kP = 0.5;
    }

    @com.acmerobotics.dashboard.config.Config("Lift tuning")
    public static class NamedDashboard {
        public static int target = 3;
    }

    @Configurable
    public static class FromPanels {
        public static double speed = 1;
        @IgnoreConfigurable
        public static double hidden = 2;
    }

    @Configurable
    @IgnoreConfigurable
    public static class IgnoredWhole {
        public static double nope = 1;
    }

    @com.kodivisualizer.Config
    public static class Ours {
        public static boolean on = true;
    }

    public static class Plain {
        public static double ignored = 1;
    }

    private static ConfigTree.Snapshot walk(Class<?>... classes) {
        ConfigTree tree = new ConfigTree(Log.STDERR);
        tree.setClasses(Arrays.<Class<?>>asList(classes));
        return tree.walk();
    }

    @Test
    public void recognisesEveryMarkByName() {
        assertTrue(ConfigAnnotations.isConfig(FromDashboard.class));
        assertTrue(ConfigAnnotations.isConfig(FromPanels.class));
        assertTrue(ConfigAnnotations.isConfig(Ours.class));
        assertFalse(ConfigAnnotations.isConfig(Plain.class));
        assertFalse(ConfigAnnotations.isConfig(IgnoredWhole.class));
    }

    @Test
    public void showsDashboardAndPanelsClassesAndLeavesIgnoredFieldsOut() {
        ConfigTree.Snapshot snapshot = walk(FromDashboard.class, NamedDashboard.class,
                FromPanels.class, IgnoredWhole.class, Ours.class, Plain.class);
        List<String> names = new java.util.ArrayList<>();
        for (ConfigTree.Group group : snapshot.groups) {
            names.add(group.name);
        }
        assertEquals(Arrays.asList("FromDashboard", "FromPanels", "Lift tuning", "Ours"), names);
        ConfigTree.Group panels = null;
        for (ConfigTree.Group group : snapshot.groups) {
            if (group.name.equals("FromPanels")) {
                panels = group;
            }
        }
        assertEquals(1, panels.fields.size());
        assertEquals("speed", panels.fields.get(0).path.get(0));
    }
}
