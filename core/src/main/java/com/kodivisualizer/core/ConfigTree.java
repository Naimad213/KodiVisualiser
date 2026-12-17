package com.kodivisualizer.core;

import com.google.gson.JsonElement;

import java.lang.reflect.Array;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The editable values found in {@code @Config} classes. Every walk reads the
 * classes afresh, so arrays that were resized and objects that were replaced
 * show up. Ids are looked up in the walk's own result; a name sent by a client
 * is never used to find a class or a field.
 *
 * <p>Not safe for concurrent use: {@link Hub} calls it under its config lock.
 */
final class ConfigTree {
    /** A static field is level 1; members deeper than this are left out. */
    private static final int MAX_DEPTH = 4;
    private static final String[] SYSTEM_PACKAGES = {
            "java.", "javax.", "sun.", "com.sun.", "android.", "androidx.", "com.android.",
            "com.google.", "dalvik.", "kotlin.", "kotlinx.", "com.qualcomm.",
            // Only the SDK's own packages: a team's code is in org.firstinspires.ftc.teamcode.
            "org.firstinspires.ftc.robotcore.", "org.firstinspires.ftc.ftccommon.",
            "org.firstinspires.ftc.hardware.", "org.firstinspires.ftc.vision.",
            "fi.iki.", "org.opencv."
    };

    private final Log log;
    private final Set<String> reported = new HashSet<>();
    private volatile List<Class<?>> classes = new ArrayList<>();

    ConfigTree(Log log) {
        this.log = log;
    }

    void setClasses(Collection<Class<?>> found) {
        List<Class<?>> annotated = new ArrayList<>();
        for (Class<?> type : found) {
            if (ConfigAnnotations.isConfig(type)) {
                annotated.add(type);
            }
        }
        Collections.sort(annotated, new Comparator<Class<?>>() {
            @Override
            public int compare(Class<?> a, Class<?> b) {
                return a.getName().compareTo(b.getName());
            }
        });
        classes = annotated;
    }

    /** One editable value: a static field, a member of an object, or an array element. */
    static final class Leaf {
        final String id;
        final List<String> path;
        final FieldType type;
        final Class<?> target;
        final int min;
        final int max;
        /** The objects between the static field and this value, outermost first. */
        private final Object[] chain;
        private final Slot slot;

        private Leaf(String id, List<String> path, FieldType type, Class<?> target,
                     Object[] chain, Slot slot) {
            this.id = id;
            this.path = path;
            this.type = type;
            this.target = target;
            this.chain = chain;
            this.slot = slot;
            if (target == byte.class || target == Byte.class) {
                min = Byte.MIN_VALUE;
                max = Byte.MAX_VALUE;
            } else if (target == short.class || target == Short.class) {
                min = Short.MIN_VALUE;
                max = Short.MAX_VALUE;
            } else {
                min = Integer.MIN_VALUE;
                max = Integer.MAX_VALUE;
            }
        }

        boolean hasRange() {
            return type == FieldType.INT && (min != Integer.MIN_VALUE || max != Integer.MAX_VALUE);
        }

        List<String> options() {
            if (type != FieldType.ENUM) {
                return null;
            }
            List<String> names = new ArrayList<>();
            for (Object constant : target.getEnumConstants()) {
                names.add(((Enum<?>) constant).name());
            }
            return names;
        }

        Object read() throws IllegalAccessException {
            return slot.get();
        }

        void write(Object value) throws IllegalAccessException {
            slot.set(value);
        }

        JsonElement wire() throws IllegalAccessException {
            return Values.toWire(read());
        }

        /** Whether both leaves are reached through the very same objects. */
        boolean sameObjects(Leaf other) {
            if (chain.length != other.chain.length) {
                return false;
            }
            for (int i = 0; i < chain.length; i++) {
                if (chain[i] != other.chain[i]) {
                    return false;
                }
            }
            return true;
        }
    }

    private abstract static class Slot {
        abstract Object get() throws IllegalAccessException;

        abstract void set(Object value) throws IllegalAccessException;
    }

    private static Slot member(final Field field, final Object holder) {
        return new Slot() {
            @Override
            Object get() throws IllegalAccessException {
                return field.get(holder);
            }

            @Override
            void set(Object value) throws IllegalAccessException {
                field.set(holder, value);
            }
        };
    }

    private static Slot element(final Object array, final int index) {
        return new Slot() {
            @Override
            Object get() {
                return Array.get(array, index);
            }

            @Override
            void set(Object value) {
                Array.set(array, index, value);
            }
        };
    }

    static final class Group {
        final String id;
        final String name;
        final List<Leaf> fields = new ArrayList<>();

        private Group(String id, String name) {
            this.id = id;
            this.name = name;
        }
    }

    static final class Snapshot {
        final List<Group> groups = new ArrayList<>();
        final Map<String, Leaf> leaves = new LinkedHashMap<>();

        /** Changes when a field appears, disappears or changes type. */
        String signature() {
            StringBuilder text = new StringBuilder();
            for (Leaf leaf : leaves.values()) {
                text.append(leaf.id).append('\u0000').append(leaf.type.ordinal()).append('\u0000');
            }
            return text.toString();
        }
    }

    Snapshot walk() {
        Snapshot snapshot = new Snapshot();
        for (Class<?> type : classes) {
            try {
                walkClass(type, snapshot);
            } catch (Exception | LinkageError e) {
                reportOnce(type.getName(), "cannot read " + type.getName() + ": " + e);
            }
        }
        return snapshot;
    }

    private void walkClass(Class<?> type, Snapshot snapshot) throws IllegalAccessException {
        String display = ConfigAnnotations.displayName(type);
        Group group = new Group(type.getName(), display.isEmpty() ? type.getSimpleName() : display);
        Map<Object, Boolean> seen = new IdentityHashMap<>();
        // Own fields first, so that one hiding a superclass field wins.
        List<Field> fields = new ArrayList<>(Arrays.asList(type.getDeclaredFields()));
        for (Field field : type.getFields()) {
            if (field.getDeclaringClass() != type) {
                fields.add(field);
            }
        }
        Set<String> names = new HashSet<>();
        for (Field field : fields) {
            int modifiers = field.getModifiers();
            if (!Modifier.isPublic(modifiers) || !Modifier.isStatic(modifiers)
                    || Modifier.isFinal(modifiers) || field.isSynthetic()
                    || ConfigAnnotations.isIgnored(field)) {
                continue;
            }
            if (!names.add(field.getName())) {
                continue;
            }
            // A public field of a package-private class still needs this.
            field.setAccessible(true);
            visit(group, snapshot, new ArrayList<>(Collections.singletonList(field.getName())),
                    field.getType(), new Object[0], member(field, null), seen);
        }
        if (!group.fields.isEmpty()) {
            snapshot.groups.add(group);
        }
    }

    private void visit(Group group, Snapshot snapshot, List<String> path, Class<?> declared,
                       Object[] chain, Slot slot, Map<Object, Boolean> seen)
            throws IllegalAccessException {
        String id = group.id + "/" + join(path);
        FieldType scalar = scalar(declared);
        if (scalar != null) {
            Leaf leaf = new Leaf(id, path, scalar, declared, chain, slot);
            group.fields.add(leaf);
            snapshot.leaves.put(id, leaf);
            return;
        }
        if (declared == char.class || declared == Character.class) {
            reportOnce(id, id + " is a char, which cannot be edited");
            return;
        }
        Object value = slot.get();
        if (value == null) {
            return;
        }
        Class<?> actual = value.getClass();
        boolean array = actual.isArray();
        if (!array && isSystem(actual)) {
            reportOnce(id, id + " has a type that cannot be edited: " + actual.getName());
            return;
        }
        if (path.size() >= MAX_DEPTH) {
            reportOnce(id, id + " is nested too deeply to edit");
            return;
        }
        if (seen.containsKey(value)) {
            reportOnce(id, id + " refers back to an object that contains it");
            return;
        }
        seen.put(value, Boolean.TRUE);
        Object[] inner = Arrays.copyOf(chain, chain.length + 1);
        inner[chain.length] = value;
        if (array) {
            int length = Array.getLength(value);
            for (int i = 0; i < length; i++) {
                visit(group, snapshot, extend(path, String.valueOf(i)), actual.getComponentType(),
                        inner, element(value, i), seen);
            }
        } else {
            for (Field field : actual.getFields()) {
                int modifiers = field.getModifiers();
                if (Modifier.isStatic(modifiers) || Modifier.isFinal(modifiers)
                        || Modifier.isTransient(modifiers) || field.isSynthetic()
                        || ConfigAnnotations.isIgnored(field)) {
                    continue;
                }
                field.setAccessible(true);
                visit(group, snapshot, extend(path, field.getName()), field.getType(),
                        inner, member(field, value), seen);
            }
        }
        seen.remove(value);
    }

    private static FieldType scalar(Class<?> type) {
        if (type == boolean.class || type == Boolean.class) {
            return FieldType.BOOLEAN;
        }
        if (type == byte.class || type == Byte.class || type == short.class || type == Short.class
                || type == int.class || type == Integer.class) {
            return FieldType.INT;
        }
        if (type == long.class || type == Long.class) {
            return FieldType.LONG;
        }
        if (type == float.class || type == Float.class) {
            return FieldType.FLOAT;
        }
        if (type == double.class || type == Double.class) {
            return FieldType.DOUBLE;
        }
        if (type == String.class) {
            return FieldType.STRING;
        }
        if (type.isEnum()) {
            return FieldType.ENUM;
        }
        return null;
    }

    private static boolean isSystem(Class<?> type) {
        String name = type.getName();
        for (String prefix : SYSTEM_PACKAGES) {
            if (name.startsWith(prefix)) {
                return true;
            }
        }
        return false;
    }

    private static List<String> extend(List<String> path, String segment) {
        List<String> longer = new ArrayList<>(path);
        longer.add(segment);
        return longer;
    }

    private static String join(List<String> path) {
        StringBuilder text = new StringBuilder();
        for (String segment : path) {
            if (text.length() > 0) {
                text.append('/');
            }
            text.append(segment);
        }
        return text.toString();
    }

    private void reportOnce(String key, String message) {
        if (reported.add(key)) {
            log.warn(message);
        }
    }
}
