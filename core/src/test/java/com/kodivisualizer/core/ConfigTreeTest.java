package com.kodivisualizer.core;

import com.kodivisualizer.Config;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class ConfigTreeTest {
    public enum Side { LEFT, RIGHT }

    public static class Point {
        public double x = 1;
        public double y = 2;
        public final double z = 3;
        public transient double scratch = 4;
        private double hidden = 5;
        public static double shared = 6;
    }

    public static class Node {
        public int value = 1;
        public Node next;
    }

    public static class Deep {
        public Node first = new Node();
    }

    @Config("Samples")
    public static class Sample {
        public static final double FIXED = 1;
        public static double speed = 0.5;
        public static Integer boxed = 7;
        public static short small = 3;
        public static char letter = 'a';
        public static Side side = Side.RIGHT;
        public static Point[] points = {new Point(), null, new Point()};
        public static Deep deep = new Deep();
        public static Node loop = new Node();
        public static List<String> list = new ArrayList<>();
        public static Object anything = "text";
        static double packagePrivate = 1;
        private static double secret = 1;
        public double notStatic = 1;
    }

    /** A package-private class whose public fields must still be editable. */
    @Config
    static class Quiet {
        public static int count = 4;
    }

    public static class Base {
        public static double inherited = 2;
        public static double hidden = 1;
    }

    @Config
    public static class Child extends Base {
        public static double own = 3;
        public static double hidden = 4;
    }

    public static class NotAnnotated {
        public static int ignored = 1;
    }

    private final List<String> warnings = new ArrayList<>();

    private ConfigTree tree(Class<?>... classes) {
        Sample.loop.next = Sample.loop;
        Sample.deep.first.next = new Node();
        Sample.deep.first.next.next = new Node();
        ConfigTree tree = new ConfigTree(new Log() {
            @Override
            public void warn(String message) {
                warnings.add(message);
            }
        });
        tree.setClasses(Arrays.asList(classes));
        return tree;
    }

    private static String id(String path) {
        return Sample.class.getName() + "/" + path;
    }

    @Test
    public void listsOnlyWhatCanBeEdited() {
        ConfigTree.Snapshot snapshot = tree(Sample.class, NotAnnotated.class).walk();
        List<String> ids = new ArrayList<>(snapshot.leaves.keySet());
        Collections.sort(ids);
        assertEquals(Arrays.asList(
                id("boxed"),
                id("deep/first/next/value"),
                id("deep/first/value"),
                id("loop/value"),
                id("points/0/x"), id("points/0/y"),
                id("points/2/x"), id("points/2/y"),
                id("side"), id("small"), id("speed")), ids);
        assertEquals(1, snapshot.groups.size());
        assertEquals("Samples", snapshot.groups.get(0).name);
    }

    @Test
    public void saysOnceWhyAFieldWasLeftOut() {
        ConfigTree tree = tree(Sample.class);
        tree.walk();
        int first = warnings.size();
        tree.walk();
        assertEquals(first, warnings.size());
        String all = warnings.toString();
        assertTrue(all, all.contains("letter") && all.contains("char"));
        assertTrue(all, all.contains("refers back"));
        assertTrue(all, all.contains("nested too deeply"));
        assertTrue(all, all.contains("list has a type"));
        assertTrue(all, all.contains("anything has a type"));
    }

    @Test
    public void describesTypesRangesAndOptions() {
        ConfigTree.Snapshot snapshot = tree(Sample.class).walk();
        ConfigTree.Leaf small = snapshot.leaves.get(id("small"));
        assertEquals(FieldType.INT, small.type);
        assertTrue(small.hasRange());
        assertEquals(Short.MAX_VALUE, small.max);
        assertFalse(snapshot.leaves.get(id("boxed")).hasRange());
        assertEquals(Arrays.asList("LEFT", "RIGHT"), snapshot.leaves.get(id("side")).options());
        assertEquals(Arrays.asList("points", "2", "y"), snapshot.leaves.get(id("points/2/y")).path);
    }

    @Test
    public void includesFieldsFromTheSuperclassOnce() throws Exception {
        ConfigTree.Snapshot snapshot = tree(Child.class).walk();
        String prefix = Child.class.getName() + "/";
        assertEquals(3, snapshot.leaves.size());
        assertEquals(3, snapshot.groups.get(0).fields.size());
        assertEquals(2.0, (Double) snapshot.leaves.get(prefix + "inherited").read(), 0);
        // The subclass's field hides the one above it.
        assertEquals(4.0, (Double) snapshot.leaves.get(prefix + "hidden").read(), 0);
    }

    @Test
    public void readsPackagePrivateClasses() throws Exception {
        ConfigTree.Snapshot snapshot = tree(Quiet.class).walk();
        ConfigTree.Leaf count = snapshot.leaves.get(Quiet.class.getName() + "/count");
        count.write(9);
        assertEquals(9, Quiet.count);
        Quiet.count = 4;
    }

    @Test
    public void followsAnArrayThatChangesSize() {
        ConfigTree tree = tree(Sample.class);
        String before = tree.walk().signature();
        Point[] original = Sample.points;
        try {
            Sample.points = new Point[] {new Point()};
            ConfigTree.Snapshot after = tree.walk();
            assertFalse(before.equals(after.signature()));
            assertFalse(after.leaves.containsKey(id("points/2/x")));
        } finally {
            Sample.points = original;
        }
    }
}
