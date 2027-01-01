/*
 * MOD LOG
 * - 2027-01-01 | pre-release | pre-release | RepeatLog, warn: log a failure that keeps coming back once a minute.
 */
package com.kodivisualizer.core;

import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * Logs what goes wrong in work that runs many times a second. The same kind of
 * failure is logged once a minute, or it would push everything else out of the log.
 */
final class RepeatLog {
    private static final long AGAIN_NANOS = TimeUnit.SECONDS.toNanos(60);

    private final Log log;
    private final GamepadSlots.Clock clock;
    /** When each kind was logged. By class, because the text of a failure may differ each time. */
    private final Map<String, Long> logged = new HashMap<>();

    RepeatLog(Log log, GamepadSlots.Clock clock) {
        this.log = log;
        this.clock = clock;
    }

    /** Never throws: the caller is the last one to catch anything on its thread. */
    synchronized void warn(String what, Throwable e) {
        try {
            String kind = what + e.getClass().getName();
            long now = clock.nanos();
            Long last = logged.get(kind);
            if (last == null || now - last >= AGAIN_NANOS) {
                logged.put(kind, now);
                log.warn(what + ": " + e);
            }
        } catch (Throwable ignored) {
            // Out of memory, for example. There is nobody left to tell.
        }
    }
}
