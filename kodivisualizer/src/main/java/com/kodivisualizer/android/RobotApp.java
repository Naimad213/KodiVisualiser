/*
 * MOD LOG
 * - 2027-01-01 | pre-release | pre-release | onCreateEventLoop: log a failed attach with its cause, create OpModes there so the server never depends on it.
 */
package com.kodivisualizer.android;

import android.content.Context;
import android.content.SharedPreferences;

import com.kodivisualizer.core.ConfigAnnotations;
import com.kodivisualizer.core.Engine;
import com.kodivisualizer.core.Log;
import com.kodivisualizer.core.Store;
import com.qualcomm.robotcore.util.RobotLog;
import com.qualcomm.robotcore.util.WebHandlerManager;

import com.qualcomm.ftccommon.FtcEventLoop;

import org.firstinspires.ftc.ftccommon.external.OnCreate;
import org.firstinspires.ftc.ftccommon.external.OnCreateEventLoop;
import org.firstinspires.ftc.ftccommon.external.WebHandlerRegistrar;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;

import dalvik.system.DexFile;

/**
 * Hooks the library into the robot controller app. The FTC SDK finds these
 * annotated methods by itself, so a team only has to add the dependency.
 */
public final class RobotApp {
    private static final String PREFERENCES = "KodiVisualizer";
    private static final String ENABLED = "enabled";
    /** Packages that cannot hold a team's {@code @Config} class. */
    private static final String[] SKIPPED = {
            "android.", "androidx.", "com.android.", "com.google.", "com.qualcomm.",
            "dalvik.", "java.", "javax.", "kotlin.", "kotlinx.", "fi.iki.", "org.opencv."
    };
    private static boolean scanned;
    /** Kept here, because the SDK holds its listeners weakly. */
    private static OpModes opModes;

    private static final Log ROBOT_LOG = new Log() {
        @Override
        public void warn(String message) {
            RobotLog.ww("KodiVisualizer", "%s", message);
        }
    };

    private RobotApp() {
    }

    @OnCreate
    public static synchronized void onCreate(Context context) {
        final Context app = context.getApplicationContext();
        Engine.INSTANCE.install(preferences(app), ROBOT_LOG, Engine.DEFAULT_PORT);
        Engine.INSTANCE.start();
        if (!scanned) {
            scanned = true;
            // Reading every class name takes a moment; do not delay the app.
            Thread scan = new Thread("kodi-scan") {
                @Override
                public void run() {
                    Engine.INSTANCE.setConfigClasses(findConfigClasses(app));
                }
            };
            scan.setDaemon(true);
            scan.start();
        }
    }

    /** The robot (re)started: use its OpMode manager to list and run OpModes. */
    @OnCreateEventLoop
    public static synchronized void onCreateEventLoop(Context context, FtcEventLoop eventLoop) {
        try {
            // Not in a static field's initializer: an SDK that lacks something this class
            // needs would then keep onCreate from starting the server.
            if (opModes == null) {
                opModes = new OpModes();
            }
            opModes.attach(eventLoop);
        } catch (Throwable e) {
            // The server runs without OpMode control. The SDK would log this under its own tag.
            RobotLog.ee("KodiVisualizer", e, "no OpMode control: could not attach to the robot");
        }
    }

    @WebHandlerRegistrar
    public static void registerWebHandlers(Context context, WebHandlerManager manager) {
        WebApp.register(context.getAssets(), manager);
    }

    private static Store preferences(final Context context) {
        final SharedPreferences preferences =
                context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        return new Store() {
            @Override
            public boolean loadEnabled() {
                return preferences.getBoolean(ENABLED, true);
            }

            @Override
            public void saveEnabled(boolean enabled) {
                preferences.edit().putBoolean(ENABLED, enabled).apply();
            }
        };
    }

    @SuppressWarnings("deprecation") // DexFile is how FTC Dashboard finds classes too.
    private static List<Class<?>> findConfigClasses(Context context) {
        List<Class<?>> found = new ArrayList<>();
        ClassLoader loader = RobotApp.class.getClassLoader();
        DexFile dex = null;
        try {
            dex = new DexFile(context.getPackageCodePath());
            Enumeration<String> names = dex.entries();
            while (names.hasMoreElements()) {
                String name = names.nextElement();
                if (skipped(name)) {
                    continue;
                }
                try {
                    Class<?> type = Class.forName(name, false, loader);
                    if (ConfigAnnotations.isConfig(type)) {
                        found.add(type);
                    }
                } catch (ClassNotFoundException | LinkageError | RuntimeException e) {
                    // Plenty of classes in the app cannot be loaded here; none
                    // of them can be a config class that would work.
                }
            }
        } catch (IOException e) {
            ROBOT_LOG.warn("could not look for config classes: " + e);
        } finally {
            if (dex != null) {
                try {
                    dex.close();
                } catch (IOException ignored) {
                }
            }
        }
        return found;
    }

    private static boolean skipped(String name) {
        for (String prefix : SKIPPED) {
            if (name.startsWith(prefix)) {
                return true;
            }
        }
        return false;
    }
}
