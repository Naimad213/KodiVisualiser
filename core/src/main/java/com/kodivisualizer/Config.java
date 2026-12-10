package com.kodivisualizer;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Put this on a class to edit its {@code public static} fields from the app
 * while code runs. Fields that are {@code final} are left out.
 *
 * <pre>{@code
 * @Config
 * public class Drive {
 *     public static double kP = 0.1;
 * }
 * }</pre>
 *
 * The value of the annotation is an optional display name.
 */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.TYPE)
public @interface Config {
    String value() default "";
}
