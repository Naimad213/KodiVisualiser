package com.kodivisualizer.core;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.kodivisualizer.Config;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class HubTest {
    public static class Gains {
        public double kP = 1;
    }

    @Config
    public static class Settings {
        public static double speed = 10;
        public static int[] positions = {1, 2};
        public static Gains gains = new Gains();
    }

    private static final class Fake implements Hub.Client {
        final List<JsonObject> messages = new ArrayList<>();
        final List<JsonObject> telemetry = new ArrayList<>();
        boolean finished;

        @Override
        public void send(String message) {
            messages.add(new JsonParser().parse(message).getAsJsonObject());
        }

        @Override
        public void telemetry(String message) {
            telemetry.add(new JsonParser().parse(message).getAsJsonObject());
        }

        @Override
        public void finish() {
            finished = true;
        }

        String types() {
            StringBuilder text = new StringBuilder();
            for (JsonObject message : messages) {
                text.append(message.get("type").getAsString()).append(' ');
            }
            return text.toString().trim();
        }

        JsonObject only(String type) {
            JsonObject found = null;
            for (JsonObject message : messages) {
                if (message.get("type").getAsString().equals(type)) {
                    found = message;
                }
            }
            assertTrue("no " + type + " in " + types(), found != null);
            return found;
        }
    }

    private final TelemetryHub telemetry = new TelemetryHub();
    private Hub hub;
    private final Fake app = new Fake();

    private static String id(String path) {
        return Settings.class.getName() + "/" + path;
    }

    @Before
    public void setUp() {
        Settings.speed = 10;
        Settings.positions = new int[] {1, 2};
        Settings.gains = new Gains();
        ConfigTree tree = new ConfigTree(Log.STDERR);
        tree.setClasses(Arrays.<Class<?>>asList(Settings.class));
        hub = new Hub(tree, telemetry, Log.STDERR);
    }

    private void hello(Fake client) {
        hub.receive(client, "{\"type\":\"hello\",\"protocol\":1}");
    }

    private JsonObject patch(long revision, String path, String value) {
        app.messages.clear();
        hub.receive(app, "{\"type\":\"patchConfig\",\"requestId\":1,\"revision\":" + revision
                + ",\"id\":\"" + id(path) + "\",\"value\":" + value + "}");
        return app.only("patchResult");
    }

    private static String code(JsonObject result) {
        return result.get("ok").getAsBoolean() ? "ok"
                : result.getAsJsonObject("error").get("code").getAsString();
    }

    @Test
    public void answersHelloAndNothingBeforeIt() {
        hub.receive(app, "{\"type\":\"ping\",\"t\":1}");
        hub.receive(app, "{\"type\":\"patchConfig\",\"requestId\":1,\"revision\":1,\"id\":\""
                + id("speed") + "\",\"value\":99}");
        assertEquals(0, app.messages.size());
        assertEquals(10, Settings.speed, 0);

        hello(app);
        assertEquals("hello configSchema path", app.types());
    }

    @Test
    public void closesAClientWithAnotherVersion() {
        hub.receive(app, "{\"type\":\"hello\",\"protocol\":2}");
        assertEquals("protocol_mismatch", app.only("error").get("code").getAsString());
        assertTrue(app.finished);
    }

    @Test
    public void appliesAPatchAndTellsEveryone() {
        Fake other = new Fake();
        hello(app);
        hello(other);
        other.messages.clear();

        JsonObject result = patch(1, "speed", "12.5");
        assertEquals("ok", code(result));
        assertEquals(12.5, result.get("value").getAsDouble(), 0);
        assertEquals(12.5, Settings.speed, 0);
        assertEquals("configValues", other.types());
    }

    @Test
    public void refusesBadPatches() {
        hello(app);
        assertEquals("bad_type", code(patch(1, "speed", "\"fast\"")));
        assertEquals("unknown_field", code(patch(1, "nothing", "1")));
        assertEquals("stale_schema", code(patch(0, "speed", "1")));
        hub.receive(app, "{oops");
        assertEquals("bad_message", app.only("error").get("code").getAsString());
        assertEquals(10, Settings.speed, 0);
    }

    @Test
    public void tellsAboutValuesTheRobotChanged() {
        hello(app);
        app.messages.clear();
        hub.publishConfig();
        assertEquals("", app.types());
        Settings.speed = 3;
        hub.publishConfig();
        assertEquals("configValues", app.types());
    }

    @Test
    public void raisesTheRevisionWhenAnArrayChangesSizeJustBeforeAPatch() {
        hello(app);
        Settings.positions = new int[] {1};
        JsonObject result = patch(1, "positions/0", "5");
        assertEquals("stale_schema", code(result));
        assertEquals(2, app.only("configSchema").get("revision").getAsInt());
        assertEquals(1, Settings.positions[0]);
        assertEquals("ok", code(patch(2, "positions/0", "5")));
    }

    @Test
    public void doesNotReportSuccessWhenTheObjectWasReplacedMidWrite() {
        hello(app);
        final Gains old = Settings.gains;
        hub.afterWrite = new Runnable() {
            @Override
            public void run() {
                Settings.gains = new Gains();
            }
        };
        assertEquals("apply_failed", code(patch(1, "gains/kP", "4")));
        assertEquals("the old object gets its value back", 1, old.kP, 0);
        assertEquals(1, Settings.gains.kP, 0);
    }

    @Test
    public void aClientDroppedInTheMiddleOfABroadcastHurtsNobodyElse() {
        // A client whose queue is full removes itself from inside send().
        final Hub.Client[] dropping = new Hub.Client[1];
        final boolean[] drop = {false};
        dropping[0] = new Hub.Client() {
            @Override
            public void send(String message) {
                if (drop[0]) {
                    hub.remove(dropping[0]);
                }
            }

            @Override
            public void telemetry(String message) {
                send(message);
            }

            @Override
            public void finish() {
            }
        };
        hub.receive(dropping[0], "{\"type\":\"hello\",\"protocol\":1}");
        hello(app);
        app.messages.clear();
        drop[0] = true;

        Settings.speed = 4;
        hub.publishConfig();
        assertEquals("configValues", app.types());
    }

    @Test
    public void sendsTelemetryAndPathsOnlyWhenTheyChange() {
        hello(app);
        app.messages.clear();
        hub.publishTelemetry();
        assertEquals(0, app.telemetry.size());

        telemetry.pose(1, 2, 3);
        telemetry.put("lift", 40);
        telemetry.path("auto", new double[][] {{0, 0}, {1, Double.NaN}, {2, 2}});
        telemetry.update();
        hub.publishTelemetry();
        hub.publishTelemetry();
        assertEquals(1, app.telemetry.size());
        assertEquals("path", app.types());
        assertEquals(2, app.only("path").getAsJsonArray("paths").get(0).getAsJsonObject()
                .getAsJsonArray("points").size());

        telemetry.pose(Double.NaN, 0, 0);
        telemetry.update();
        hub.publishTelemetry();
        assertTrue(!app.telemetry.get(1).has("pose"));
        assertEquals(0, app.telemetry.get(1).getAsJsonArray("entries").size());
    }
}
