package com.kodivisualizer.core;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class StartFrameTest {
    @Test
    public void convertsAsTheAppDoes() throws Exception {
        JsonArray cases = ProtocolTest.json(ProtocolTest.read("frames.json")).getAsJsonArray();
        assertTrue(cases.size() >= 5);
        for (JsonElement item : cases) {
            JsonObject sample = item.getAsJsonObject();
            double[] start = numbers(sample, "start");
            double[] local = numbers(sample, "local");
            double[] field = numbers(sample, "field");
            StartFrame frame = new StartFrame(start[0], start[1], start[2]);
            double[] got = frame.toField(local[0], local[1]);
            assertEquals(sample.toString(), field[0], got[0], 1e-9);
            assertEquals(sample.toString(), field[1], got[1], 1e-9);
            assertEquals(sample.toString(), field[2], frame.heading(local[2]), 1e-9);
        }
    }

    @Test
    public void leavesOutPointsWithoutAPosition() {
        double[][] field = new StartFrame(0, 0, 90).toField(new double[][] {{25.4, 25.4}, {1}, null});
        assertEquals(1, field[0][0], 1e-9);
        assertEquals(null, field[1]);
        assertEquals(null, field[2]);
    }

    private static double[] numbers(JsonObject sample, String name) {
        JsonArray array = sample.getAsJsonArray(name);
        double[] out = new double[array.size()];
        for (int i = 0; i < out.length; i++) {
            out[i] = array.get(i).getAsDouble();
        }
        return out;
    }
}
