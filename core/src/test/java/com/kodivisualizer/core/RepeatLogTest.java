package com.kodivisualizer.core;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertEquals;

public class RepeatLogTest {
    private final List<String> lines = new ArrayList<>();
    private long nanos = Long.MAX_VALUE - 5;
    private final RepeatLog log = new RepeatLog(new Log() {
        @Override
        public void warn(String message) {
            lines.add(message);
        }
    }, new GamepadSlots.Clock() {
        @Override
        public long nanos() {
            return nanos;
        }
    });

    @Test
    public void saysTheSameFailureOnceAMinute() {
        // The texts differ, as they do when they name an object.
        for (int i = 0; i < 1000; i++) {
            log.warn("update failed", new IllegalStateException("try " + i));
        }
        assertEquals(Arrays.asList("update failed: java.lang.IllegalStateException: try 0"), lines);
        nanos += TimeUnit.SECONDS.toNanos(60);
        log.warn("update failed", new IllegalStateException("later"));
        log.warn("update failed", new IllegalStateException("later"));
        assertEquals(2, lines.size());
    }

    @Test
    public void saysAnotherFailureAtOnceEvenIfTheyTakeTurns() {
        for (int i = 0; i < 100; i++) {
            log.warn("update failed", new IllegalStateException("a"));
            log.warn("update failed", new NoClassDefFoundError("b"));
            log.warn("closing a client", new IllegalStateException("c"));
        }
        assertEquals(3, lines.size());
    }

    @Test
    public void aLogThatFailsEndsNothing() {
        new RepeatLog(new Log() {
            @Override
            public void warn(String message) {
                throw new IllegalStateException("full");
            }
        }, new GamepadSlots.Clock() {
            @Override
            public long nanos() {
                return 0;
            }
        }).warn("update failed", new OutOfMemoryError());
    }
}
