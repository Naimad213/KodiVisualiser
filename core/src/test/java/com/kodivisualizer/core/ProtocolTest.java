package com.kodivisualizer.core;

import com.example.Drive;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;

import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** Reads the same files as {@code visualizer/test/protocol.test.ts}. */
public class ProtocolTest {
    static String read(String name) throws IOException {
        File file = new File(System.getProperty("kodi.fixtures"), name);
        return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
    }

    static JsonElement json(String text) {
        return new JsonParser().parse(text);
    }

    /** Compare as parsed text, so a float written as 0.1 matches 0.1. */
    private static void assertSame(String fixture, String produced) throws IOException {
        assertEquals(fixture, json(read(fixture)), json(produced));
    }

    @Test
    public void readsEveryClientFixture() throws Exception {
        File[] files = new File(System.getProperty("kodi.fixtures"), "client").listFiles();
        assertTrue(files.length >= 5);
        for (File file : files) {
            String text = read("client/" + file.getName());
            JsonObject expected = json(text).getAsJsonObject();
            Messages.Client message = Messages.parse(text);
            assertEquals(expected.get("type").getAsString(), message.type);
            if (message.type.equals("opMode")) {
                assertEquals(expected.get("requestId").getAsLong(), message.requestId);
                assertEquals(expected.get("action").getAsString(), message.action);
                assertEquals(expected.has("name") ? expected.get("name").getAsString() : null, message.name);
            }
            if (message.type.equals("gamepad")) {
                assertEquals(expected.get("id").getAsInt(), message.gamepadId);
                assertEquals(expected.get("t").getAsDouble(), message.gamepadSentAt, 0);
                GamepadState pad = message.gamepad;
                assertEquals(expected.get("lx").getAsFloat(), pad.leftStickX, 0);
                assertEquals(expected.get("ly").getAsFloat(), pad.leftStickY, 0);
                assertEquals(expected.get("rx").getAsFloat(), pad.rightStickX, 0);
                assertEquals(expected.get("ry").getAsFloat(), pad.rightStickY, 0);
                assertEquals(expected.get("lt").getAsFloat(), pad.leftTrigger, 0);
                assertEquals(expected.get("rt").getAsFloat(), pad.rightTrigger, 0);
                assertEquals(expected.get("buttons").getAsInt(), pad.buttons);
            }
            if (message.type.equals("gamepadRelease")) {
                assertEquals(expected.get("id").getAsInt(), message.gamepadId);
            }
            if (message.type.equals("patchConfig")) {
                assertEquals(expected.get("requestId").getAsLong(), message.requestId);
                assertEquals(expected.get("revision").getAsLong(), message.revision);
                assertEquals(expected.get("id").getAsString(), message.id);
                assertEquals(expected.get("value"), message.value);
            }
        }
    }

    @Test
    public void rejectsInvalidClientFrames() throws Exception {
        for (JsonElement item : json(read("invalid-client.json")).getAsJsonArray()) {
            JsonObject sample = item.getAsJsonObject();
            try {
                Messages.parse(sample.get("frame").getAsString());
                fail("accepted: " + sample.get("name").getAsString());
            } catch (Messages.Invalid expected) {
                // Rejected, as it should be.
            }
        }
    }

    @Test
    public void rejectsWhatJsonDoesNotAllow() {
        String[] frames = {
                "{\"type\":\"ping\",\"t\":NaN}",
                "{type:\"ping\",\"t\":1}",
                "{\"type\":\"ping\",\"t\":1} {}",
        };
        for (String frame : frames) {
            try {
                Messages.parse(frame);
                fail("accepted: " + frame);
            } catch (Messages.Invalid expected) {
                // Rejected.
            }
        }
    }

    @Test
    public void clampsSticksAndTriggers() throws Exception {
        GamepadState pad = Messages.parse("{\"type\":\"gamepad\",\"id\":2,\"t\":1,\"lx\":-7,\"ly\":1.01,"
                + "\"rx\":1e300,\"ry\":-1,\"lt\":-0.5,\"rt\":2,\"buttons\":32767}").gamepad;
        assertEquals(-1, pad.leftStickX, 0);
        assertEquals(1, pad.leftStickY, 0);
        assertEquals(1, pad.rightStickX, 0);
        assertEquals(-1, pad.rightStickY, 0);
        assertEquals(0, pad.leftTrigger, 0);
        assertEquals(1, pad.rightTrigger, 0);
        assertEquals(32767, pad.buttons);
    }

    /** The bits are the protocol; the app writes them from the same list. */
    @Test
    public void numbersTheButtonsInTheProtocolsOrder() {
        int[] order = {GamepadState.A, GamepadState.B, GamepadState.X, GamepadState.Y,
                GamepadState.LEFT_BUMPER, GamepadState.RIGHT_BUMPER, GamepadState.BACK, GamepadState.START,
                GamepadState.LEFT_STICK_BUTTON, GamepadState.RIGHT_STICK_BUTTON,
                GamepadState.DPAD_UP, GamepadState.DPAD_DOWN, GamepadState.DPAD_LEFT, GamepadState.DPAD_RIGHT,
                GamepadState.GUIDE};
        for (int bit = 0; bit < order.length; bit++) {
            assertEquals(1 << bit, order[bit]);
        }
        assertEquals(15, order.length);
        GamepadState pad = new GamepadState(0, 0, 0, 0, 0, 0, GamepadState.B | GamepadState.GUIDE);
        assertTrue(pad.pressed(GamepadState.GUIDE));
        assertTrue(!pad.pressed(GamepadState.A));
    }

    @Test
    public void refusesDeepNestingInsteadOfRunningOutOfStack() {
        StringBuilder deep = new StringBuilder("{\"type\":\"ping\",\"t\":1,\"x\":");
        for (int i = 0; i < 32_000; i++) {
            deep.append('[');
        }
        for (int i = 0; i < 32_000; i++) {
            deep.append(']');
        }
        deep.append('}');
        try {
            Messages.parse(deep.toString());
            fail("accepted");
        } catch (Messages.Invalid expected) {
            // Rejected without recursing.
        }
    }

    @Test
    public void countsNoNestingInsideText() throws Exception {
        Messages.Client message = Messages.parse("{\"type\":\"patchConfig\",\"requestId\":1,"
                + "\"revision\":1,\"id\":\"a\",\"value\":\"[[[[[[[[[[[[\\\"{{{{\"}");
        assertEquals("[[[[[[[[[[[[\"{{{{", message.value.getAsString());
    }

    @Test
    public void writesTheServerFixtures() throws Exception {
        ConfigTree tree = new ConfigTree(Log.STDERR);
        tree.setClasses(Collections.<Class<?>>singletonList(Drive.class));
        ConfigTree.Snapshot snapshot = tree.walk();
        assertSame("server/config-schema.json", Messages.configSchema(3, snapshot));

        Map<String, JsonElement> changed = new LinkedHashMap<>();
        changed.put("com.example.Drive/PID/kP", new JsonPrimitive(0.25));
        changed.put("com.example.Drive/label", JsonNull.INSTANCE);
        assertSame("server/config-values.json", Messages.configValues(3, changed));

        assertSame("server/hello.json", Messages.hello("kodivisualizer", "0.1.0"));
        assertSame("server/gamepad-status-yours.json",
                Messages.gamepadStatus(1, GamepadSlots.Status.YOURS));
        assertSame("server/gamepad-status-taken.json",
                Messages.gamepadStatus(2, GamepadSlots.Status.TAKEN));
        assertSame("server/gamepad-status-driver-station.json",
                Messages.gamepadStatus(1, GamepadSlots.Status.DRIVER_STATION));
        assertSame("server/gamepad-status-no-opmode.json",
                Messages.gamepadStatus(2, GamepadSlots.Status.NO_OP_MODE));
        assertSame("server/gamepad-status-released.json",
                Messages.gamepadStatus(1, GamepadSlots.Status.RELEASED));
        assertSame("server/pong.json", Messages.pong(new JsonPrimitive(1234.5)));
        assertSame("server/patch-ok.json",
                Messages.patchOk(7, "com.example.Drive/PID/kP", new JsonPrimitive(0.125)));
        assertSame("server/patch-error.json", Messages.patchError(8, "com.example.Drive/gear",
                ErrorCode.OUT_OF_RANGE, "Must be from -128 to 127."));
        assertSame("server/error.json",
                Messages.error(ErrorCode.PROTOCOL_MISMATCH, "The robot speaks protocol 1."));

        List<String[]> entries = new ArrayList<>(Arrays.asList(
                new String[] {"state", "driving"}, new String[] {"battery", "12.6"}));
        assertSame("server/telemetry.json", Messages.telemetry(new TelemetryHub.Frame(
                41, 2050, new double[] {1435.1, 209.55, Math.PI / 2}, entries)));
        assertSame("server/telemetry-no-pose.json", Messages.telemetry(new TelemetryHub.Frame(
                42, 2100, null, new ArrayList<String[]>())));

        List<OpModeControl.Entry> opModes = Arrays.asList(
                new OpModeControl.Entry("Auto Blue", "Match", "AUTONOMOUS"),
                new OpModeControl.Entry("Drive", "Match", "TELEOP"));
        assertSame("server/opmodes.json", Messages.opModes(opModes,
                new OpModeControl.State("Drive", OpModeControl.Status.INIT)));
        assertSame("server/opmodes-idle.json", Messages.opModes(
                new ArrayList<OpModeControl.Entry>(),
                new OpModeControl.State("", OpModeControl.Status.STOPPED)));
        List<OpModeControl.Entry> utilityOpModes = Arrays.asList(
                new OpModeControl.Entry("Drive", "Match", "TELEOP"),
                new OpModeControl.Entry("Test Gamepad", "$$$$$$$", "UTILITY"));
        assertSame("server/opmodes-utility.json", Messages.opModes(utilityOpModes,
                new OpModeControl.State("Test Gamepad", OpModeControl.Status.RUNNING)));
        assertSame("server/opmode-result-ok.json", Messages.opModeResult(9, null, null));
        assertSame("server/opmode-result-error.json",
                Messages.opModeResult(10, ErrorCode.BAD_STATE, "Initialize an OpMode first."));

        Map<String, double[][]> paths = new LinkedHashMap<>();
        paths.put("auto", new double[][] {{1422.4, 203.2}, {1422.4, 914.4}, {1028.7, 1219.2}});
        assertSame("server/path.json", Messages.path(paths));
    }

    @Test
    public void acceptsAndRefusesTheSameValuesAsTheApp() throws Exception {
        JsonArray cases = json(read("values.json")).getAsJsonArray();
        assertTrue(cases.size() >= 40);
        for (JsonElement item : cases) {
            JsonObject sample = item.getAsJsonObject();
            JsonObject field = sample.getAsJsonObject("field");
            FieldType type = FieldType.valueOf(field.get("type").getAsString().toUpperCase());
            int min = field.has("min") ? field.get("min").getAsInt() : Integer.MIN_VALUE;
            int max = field.has("max") ? field.get("max").getAsInt() : Integer.MAX_VALUE;
            String label = sample.toString();
            try {
                Object value = Values.fromWire(type, targetOf(type), min, max, sample.get("input"));
                assertTrue("should refuse " + label, sample.get("ok").getAsBoolean());
                assertWire(label, sample.get("value"), Values.toWire(value));
            } catch (Rejected e) {
                assertTrue("should accept " + label + ": " + e.getMessage(),
                        !sample.get("ok").getAsBoolean());
                assertEquals(label, sample.get("code").getAsString(), e.code.wireName());
            }
        }
    }

    private static Class<?> targetOf(FieldType type) {
        switch (type) {
            case BOOLEAN:
                return boolean.class;
            case INT:
                return int.class;
            case LONG:
                return long.class;
            case FLOAT:
                return float.class;
            case DOUBLE:
                return double.class;
            case STRING:
                return String.class;
            default:
                return Drive.Mode.class;
        }
    }

    private static void assertWire(String label, JsonElement expected, JsonElement actual) {
        JsonPrimitive want = expected.getAsJsonPrimitive();
        JsonPrimitive got = actual.getAsJsonPrimitive();
        if (want.isNumber()) {
            assertTrue(label + " gave " + got, got.isNumber()
                    && new BigDecimal(want.getAsString()).compareTo(new BigDecimal(got.toString())) == 0);
        } else {
            assertEquals(label, want, got);
        }
    }
}
