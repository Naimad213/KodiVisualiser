package com.kodivisualizer.core;

import java.lang.annotation.Annotation;
import java.lang.reflect.Field;
import java.lang.reflect.Method;

/**
 * Which classes and fields a team marked as editable. Besides this library's own
 * {@code @Config}, the annotations of FTC Dashboard and Panels are recognised by
 * name, so a team's existing classes show up without changes and this library
 * needs no dependency on either.
 */
public final class ConfigAnnotations {
    private static final String[] CLASS_MARKS = {
            "com.kodivisualizer.Config",
            "com.acmerobotics.dashboard.config.Config",
            "com.bylazar.configurables.annotations.Configurable",
            "com.pedropathing.panels.configurables.annotations.Configurable",
    };
    private static final String[] FIELD_IGNORES = {
            "com.bylazar.configurables.annotations.IgnoreConfigurable",
            "com.pedropathing.panels.configurables.annotations.IgnoreConfigurable",
    };

    private ConfigAnnotations() {
    }

    /** True when the class carries one of the marks and is not marked as ignored. */
    public static boolean isConfig(Class<?> type) {
        return mark(type) != null && !hasName(type.getAnnotations(), FIELD_IGNORES);
    }

    /** The name given in the annotation, or "" when there is none. */
    static String displayName(Class<?> type) {
        Annotation mark = mark(type);
        if (mark == null) {
            return "";
        }
        try {
            Method value = mark.annotationType().getMethod("value");
            Object result = value.invoke(mark);
            return result instanceof String ? (String) result : "";
        } catch (ReflectiveOperationException | RuntimeException e) {
            return "";
        }
    }

    /** True for a field the team asked to leave out. */
    static boolean isIgnored(Field field) {
        return hasName(field.getAnnotations(), FIELD_IGNORES);
    }

    private static Annotation mark(Class<?> type) {
        for (Annotation annotation : type.getAnnotations()) {
            for (String name : CLASS_MARKS) {
                if (annotation.annotationType().getName().equals(name)) {
                    return annotation;
                }
            }
        }
        return null;
    }

    private static boolean hasName(Annotation[] annotations, String[] names) {
        for (Annotation annotation : annotations) {
            for (String name : names) {
                if (annotation.annotationType().getName().equals(name)) {
                    return true;
                }
            }
        }
        return false;
    }
}
