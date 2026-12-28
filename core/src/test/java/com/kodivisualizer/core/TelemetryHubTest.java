package com.kodivisualizer.core;

import org.junit.Test;

import java.util.List;

import static org.junit.Assert.assertEquals;

public class TelemetryHubTest {
    /** The text sent for a value; fails when its row is missing from the frame. */
    private static String sent(Object value) {
        TelemetryHub hub = new TelemetryHub();
        hub.put("key", value);
        hub.update();
        List<String[]> entries = hub.latest().entries;
        assertEquals(1, entries.size());
        assertEquals("key", entries.get(0)[0]);
        return entries.get(0)[1];
    }

    @Test
    public void tinyNumbersAreSentAsZero() {
        assertEquals("0", sent(1e-7));
        assertEquals("0", sent(-1e-6));
        assertEquals("0", sent(-0.0));
        assertEquals("0", sent(1e-6f));
    }

    @Test
    public void otherNumbersAreUnchanged() {
        assertEquals("1.0E-5", sent(1e-5));
        assertEquals("0.25", sent(0.25));
        assertEquals("-3.5", sent(-3.5));
        assertEquals("7", sent(7));
        assertEquals("NaN", sent(Double.NaN));
        assertEquals("NaN", sent(Float.NaN));
        assertEquals("Infinity", sent(Double.POSITIVE_INFINITY));
        assertEquals("-Infinity", sent(Double.NEGATIVE_INFINITY));
    }

    @Test
    public void textAndNullAreUnchanged() {
        assertEquals("1e-7", sent("1e-7"));
        assertEquals("null", sent(null));
    }
}
