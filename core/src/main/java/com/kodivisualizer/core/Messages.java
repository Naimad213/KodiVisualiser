/*
 * MOD LOG
 * - 2026-12-28 | dc6a35d | pre-release | parse, hello, gamepadStatus: add gamepad, gamepadRelease, features, and status frames.
 * - 2026-12-28 | e821358 | pre-release | Client, parse: require sender timestamp t on gamepad frames.
 */
package com.kodivisualizer.core;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;

import java.io.IOException;
import java.io.StringReader;
import java.math.BigDecimal;
import java.util.Collections;
import java.util.List;

import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;

/**
 * Protocol version 1, as defined in {@code visualizer/src/protocol/messages.ts}.
 * Reading is strict; writing keeps {@code null} values.
 */
final class Messages {
    static final int PROTOCOL_VERSION = 1;
    private static final Gson GSON = new GsonBuilder().serializeNulls().disableHtmlEscaping().create();
    private static final int MAX_DEPTH = 8;
    /** The longest OpMode name accepted; the app checks the same number. */
    static final int MAX_OPMODE_NAME = 1000;
    private static final BigDecimal MAX_SAFE = BigDecimal.valueOf(9007199254740991L);

    private Messages() {
    }

    /** A message from the app that passed the checks. */
    static final class Client {
        final String type;
        /** hello */
        int protocol;
        /** ping, echoed unchanged */
        JsonElement t;
        /** patchConfig */
        long requestId;
        long revision;
        String id;
        JsonElement value;
        /** opMode: "init", "start" or "stop"; the name is set for init. */
        String action;
        String name;
        /** gamepad and gamepadRelease: 1 or 2. */
        int gamepadId;
        GamepadState gamepad;
        /** When the app sent it, in milliseconds of the app's own clock. */
        double gamepadSentAt;

        private Client(String type) {
            this.type = type;
        }
    }

    static final class Invalid extends Exception {
        private static final long serialVersionUID = 1L;

        Invalid(String message) {
            super(message);
        }
    }

    static Client parse(String text) throws Invalid {
        JsonObject raw = readObject(text);
        JsonElement type = raw.get("type");
        if (!isString(type)) {
            throw new Invalid("type must be a string");
        }
        Client message = new Client(type.getAsString());
        if (message.type.equals("hello")) {
            long protocol = integer(raw, "protocol");
            if (protocol < Integer.MIN_VALUE || protocol > Integer.MAX_VALUE) {
                throw new Invalid("protocol is out of range");
            }
            message.protocol = (int) protocol;
        } else if (message.type.equals("ping")) {
            finite(raw, "t");
            message.t = raw.get("t");
        } else if (message.type.equals("patchConfig")) {
            message.requestId = integer(raw, "requestId");
            message.revision = integer(raw, "revision");
            JsonElement id = raw.get("id");
            if (!isString(id)) {
                throw new Invalid("id must be a string");
            }
            message.id = id.getAsString();
            message.value = raw.get("value");
            if (message.value == null || !message.value.isJsonPrimitive()) {
                throw new Invalid("value must be a boolean, number or string");
            }
        } else if (message.type.equals("opMode")) {
            message.requestId = integer(raw, "requestId");
            JsonElement action = raw.get("action");
            if (!isString(action) || !(action.getAsString().equals("init")
                    || action.getAsString().equals("start") || action.getAsString().equals("stop"))) {
                throw new Invalid("action must be init, start or stop");
            }
            message.action = action.getAsString();
            JsonElement name = raw.get("name");
            if (message.action.equals("init")) {
                if (!isString(name) || name.getAsString().isEmpty() || name.getAsString().length() > MAX_OPMODE_NAME) {
                    throw new Invalid("name must be the OpMode's name");
                }
                message.name = name.getAsString();
            }
        } else if (message.type.equals("gamepad")) {
            message.gamepadId = gamepadId(raw);
            message.gamepadSentAt = finite(raw, "t");
            long buttons = integer(raw, "buttons");
            if (buttons < 0 || buttons > GamepadState.ALL_BUTTONS) {
                throw new Invalid("buttons is out of range");
            }
            message.gamepad = new GamepadState(finite(raw, "lx"), finite(raw, "ly"),
                    finite(raw, "rx"), finite(raw, "ry"), finite(raw, "lt"), finite(raw, "rt"), (int) buttons);
        } else if (message.type.equals("gamepadRelease")) {
            message.gamepadId = gamepadId(raw);
        } else {
            throw new Invalid("unknown message type");
        }
        return message;
    }

    /**
     * Gson reads nested values by calling itself, so a frame full of brackets
     * would overflow the stack, which ends the robot controller app.
     */
    private static void checkDepth(String text) throws Invalid {
        int depth = 0;
        boolean quoted = false;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (quoted) {
                if (c == '\\') {
                    i++;
                } else if (c == '"') {
                    quoted = false;
                }
            } else if (c == '"') {
                quoted = true;
            } else if (c == '{' || c == '[') {
                if (++depth > MAX_DEPTH) {
                    throw new Invalid("message is nested too deeply");
                }
            } else if (c == '}' || c == ']') {
                depth--;
            }
        }
    }

    private static JsonObject readObject(String text) throws Invalid {
        checkDepth(text);
        try {
            JsonReader reader = new JsonReader(new StringReader(text));
            reader.setLenient(false);
            if (reader.peek() != JsonToken.BEGIN_OBJECT) {
                throw new Invalid("message must be an object");
            }
            JsonElement element = GSON.getAdapter(JsonElement.class).read(reader);
            if (reader.peek() != JsonToken.END_DOCUMENT) {
                throw new Invalid("unexpected text after the message");
            }
            return element.getAsJsonObject();
        } catch (IOException | RuntimeException e) {
            throw new Invalid("not valid JSON");
        }
    }

    private static boolean isString(JsonElement element) {
        return element != null && element.isJsonPrimitive()
                && element.getAsJsonPrimitive().isString();
    }

    private static boolean isNumber(JsonElement element) {
        return element != null && element.isJsonPrimitive()
                && element.getAsJsonPrimitive().isNumber();
    }

    private static double finite(JsonObject raw, String name) throws Invalid {
        JsonElement element = raw.get(name);
        double number = isNumber(element) ? element.getAsDouble() : Double.NaN;
        if (Double.isNaN(number) || Double.isInfinite(number)) {
            throw new Invalid(name + " must be a number");
        }
        return number;
    }

    private static int gamepadId(JsonObject raw) throws Invalid {
        long id = integer(raw, "id");
        if (id != 1 && id != 2) {
            throw new Invalid("id must be 1 or 2");
        }
        return (int) id;
    }

    private static long integer(JsonObject raw, String name) throws Invalid {
        JsonElement element = raw.get(name);
        if (isNumber(element)) {
            try {
                BigDecimal number = new BigDecimal(element.getAsString());
                if (number.abs().compareTo(MAX_SAFE) <= 0
                        && (number.signum() == 0 || number.stripTrailingZeros().scale() <= 0)) {
                    return number.longValue();
                }
            } catch (NumberFormatException e) {
                // Reported below.
            }
        }
        throw new Invalid(name + " must be a whole number");
    }

    private static JsonObject message(String type) {
        JsonObject object = new JsonObject();
        object.addProperty("type", type);
        return object;
    }

    private static String text(JsonObject object) {
        return GSON.toJson(object);
    }

    static String hello(String server, String version) {
        JsonObject object = message("hello");
        object.addProperty("protocol", PROTOCOL_VERSION);
        object.addProperty("server", server);
        object.addProperty("version", version);
        // Always there: the OpMode control may only arrive after this.
        object.add("features", strings(Collections.singletonList("gamepad")));
        return text(object);
    }

    static String pong(JsonElement t) {
        JsonObject object = message("pong");
        object.add("t", t);
        return text(object);
    }

    static String configSchema(long revision, ConfigTree.Snapshot snapshot)
            throws IllegalAccessException {
        JsonArray groups = new JsonArray();
        for (ConfigTree.Group group : snapshot.groups) {
            JsonArray fields = new JsonArray();
            for (ConfigTree.Leaf leaf : group.fields) {
                JsonObject field = new JsonObject();
                field.addProperty("id", leaf.id);
                field.add("path", strings(leaf.path));
                field.addProperty("type", leaf.type.wireName());
                field.add("value", leaf.wire());
                List<String> options = leaf.options();
                if (options != null) {
                    field.add("options", strings(options));
                }
                if (leaf.hasRange()) {
                    field.addProperty("min", leaf.min);
                    field.addProperty("max", leaf.max);
                }
                fields.add(field);
            }
            JsonObject item = new JsonObject();
            item.addProperty("id", group.id);
            item.addProperty("name", group.name);
            item.add("fields", fields);
            groups.add(item);
        }
        JsonObject object = message("configSchema");
        object.addProperty("revision", revision);
        object.add("groups", groups);
        return text(object);
    }

    static String configValues(long revision, java.util.Map<String, JsonElement> changed) {
        JsonArray values = new JsonArray();
        for (java.util.Map.Entry<String, JsonElement> entry : changed.entrySet()) {
            JsonObject item = new JsonObject();
            item.addProperty("id", entry.getKey());
            item.add("value", entry.getValue());
            values.add(item);
        }
        JsonObject object = message("configValues");
        object.addProperty("revision", revision);
        object.add("values", values);
        return text(object);
    }

    static String patchOk(long requestId, String id, JsonElement value) {
        JsonObject object = message("patchResult");
        object.addProperty("requestId", requestId);
        object.addProperty("id", id);
        object.addProperty("ok", true);
        object.add("value", value);
        return text(object);
    }

    static String patchError(long requestId, String id, ErrorCode code, String why) {
        JsonObject error = new JsonObject();
        error.addProperty("code", code.wireName());
        error.addProperty("message", why);
        JsonObject object = message("patchResult");
        object.addProperty("requestId", requestId);
        object.addProperty("id", id);
        object.addProperty("ok", false);
        object.add("error", error);
        return text(object);
    }

    static String opModes(List<OpModeControl.Entry> entries, OpModeControl.State state) {
        JsonArray list = new JsonArray();
        for (OpModeControl.Entry entry : entries) {
            JsonObject item = new JsonObject();
            item.addProperty("name", entry.name);
            item.addProperty("group", entry.group);
            item.addProperty("flavor", entry.flavor);
            list.add(item);
        }
        JsonObject active = new JsonObject();
        active.addProperty("name", state.name == null || state.name.isEmpty() ? null : state.name);
        active.addProperty("status", state.status.name());
        JsonObject object = message("opModes");
        object.add("opModes", list);
        object.add("active", active);
        return text(object);
    }

    static String opModeResult(long requestId, ErrorCode code, String why) {
        JsonObject object = message("opModeResult");
        object.addProperty("requestId", requestId);
        object.addProperty("ok", code == null);
        if (code != null) {
            JsonObject error = new JsonObject();
            error.addProperty("code", code.wireName());
            error.addProperty("message", why);
            object.add("error", error);
        }
        return text(object);
    }

    static String gamepadStatus(int id, GamepadSlots.Status status) {
        JsonObject object = message("gamepadStatus");
        object.addProperty("id", id);
        object.addProperty("state", status.wireName());
        return text(object);
    }

    static String telemetry(TelemetryHub.Frame frame) {
        JsonObject object = message("telemetry");
        object.addProperty("seq", frame.seq);
        object.addProperty("timeMs", frame.timeMs);
        if (frame.pose != null) {
            JsonObject pose = new JsonObject();
            pose.addProperty("x", frame.pose[0]);
            pose.addProperty("y", frame.pose[1]);
            pose.addProperty("heading", frame.pose[2]);
            object.add("pose", pose);
        }
        JsonArray entries = new JsonArray();
        for (String[] entry : frame.entries) {
            JsonObject item = new JsonObject();
            item.addProperty("key", entry[0]);
            item.addProperty("value", entry[1]);
            entries.add(item);
        }
        object.add("entries", entries);
        return text(object);
    }

    static String path(java.util.Map<String, double[][]> paths) {
        JsonArray list = new JsonArray();
        for (java.util.Map.Entry<String, double[][]> entry : paths.entrySet()) {
            JsonArray points = new JsonArray();
            for (double[] point : entry.getValue()) {
                JsonArray pair = new JsonArray();
                pair.add(new JsonPrimitive(point[0]));
                pair.add(new JsonPrimitive(point[1]));
                points.add(pair);
            }
            JsonObject item = new JsonObject();
            item.addProperty("id", entry.getKey());
            item.add("points", points);
            list.add(item);
        }
        JsonObject object = message("path");
        object.add("paths", list);
        return text(object);
    }

    static String error(ErrorCode code, String why) {
        JsonObject object = message("error");
        object.addProperty("code", code.wireName());
        object.addProperty("message", why);
        return text(object);
    }

    private static JsonArray strings(List<String> values) {
        JsonArray array = new JsonArray();
        for (String value : values) {
            array.add(new JsonPrimitive(value));
        }
        return array;
    }
}
