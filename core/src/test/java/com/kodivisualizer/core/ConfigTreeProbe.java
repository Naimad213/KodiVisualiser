package com.kodivisualizer.core;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Lets a test in another package read the paths of a config class. */
public final class ConfigTreeProbe {
    public List<String> paths(Class<?> type) {
        ConfigTree tree = new ConfigTree(Log.STDERR);
        tree.setClasses(Arrays.<Class<?>>asList(type));
        List<String> out = new ArrayList<>();
        for (ConfigTree.Group group : tree.walk().groups) {
            for (ConfigTree.Leaf leaf : group.fields) {
                out.add(String.join(".", leaf.path));
            }
        }
        return out;
    }
}
