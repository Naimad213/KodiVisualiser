package com.kodivisualizer.core;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class OpModeHubTest {
    private static final class Fake implements Hub.Client {
        final List<JsonObject> messages = new ArrayList<>();

        @Override
        public void send(String message) {
            messages.add(new JsonParser().parse(message).getAsJsonObject());
        }

        @Override
        public void telemetry(String message) {
        }

        @Override
        public void finish() {
        }

        JsonObject last(String type) {
            JsonObject found = null;
            for (JsonObject message : messages) {
                if (message.get("type").getAsString().equals(type)) {
                    found = message;
                }
            }
            assertTrue("no " + type, found != null);
            return found;
        }

        int count(String type) {
            int n = 0;
            for (JsonObject message : messages) {
                if (message.get("type").getAsString().equals(type)) {
                    n++;
                }
            }
            return n;
        }
    }

    /** An SDK stand-in: it moves through INIT, RUNNING and STOPPED like the real one. */
    private static class Robot implements OpModeControl {
        String name = "";
        Status status = Status.STOPPED;
        String refuse;
        final List<String> calls = new ArrayList<>();

        @Override
        public List<Entry> list() {
            return Arrays.asList(new Entry("Auto Blue", "Match", "AUTONOMOUS"),
                    new Entry("Drive", "Match", "TELEOP"));
        }

        @Override
        public State state() {
            return new State(name, status);
        }

        @Override
        public void init(String opMode) throws Failed {
            calls.add("init " + opMode);
            if (refuse != null) {
                throw new Failed(refuse);
            }
            name = opMode;
            status = Status.INIT;
        }

        @Override
        public void start() {
            calls.add("start");
            status = Status.RUNNING;
        }

        @Override
        public void stop() {
            calls.add("stop");
            status = Status.STOPPED;
        }

        @Override
        public GamepadResult applyGamepad(int id, GamepadState state) {
            return GamepadResult.NO_OP_MODE;
        }

        @Override
        public void resetGamepad(int id) {
        }
    }

    private final Robot robot = new Robot();
    private final OpModeLink link = new OpModeLink();
    private Hub hub;
    private final Fake app = new Fake();

    @Before
    public void setUp() {
        hub = new Hub(new ConfigTree(Log.STDERR), new TelemetryHub(), link, Log.STDERR);
    }

    private void hello(Fake client) {
        hub.receive(client, "{\"type\":\"hello\",\"protocol\":1}");
    }

    private JsonObject command(String body) {
        app.messages.clear();
        hub.receive(app, "{\"type\":\"opMode\",\"requestId\":7," + body + "}");
        return app.last("opModeResult");
    }

    private static String code(JsonObject result) {
        return result.get("ok").getAsBoolean() ? "ok"
                : result.getAsJsonObject("error").get("code").getAsString();
    }

    @Test
    public void tellsAClientTheListWhenItArrivesAfterHello() {
        hello(app);
        assertEquals(0, app.count("opModes"));
        link.setControl(robot);
        JsonObject message = app.last("opModes");
        assertEquals(2, message.getAsJsonArray("opModes").size());
        assertEquals("Auto Blue", message.getAsJsonArray("opModes").get(0).getAsJsonObject().get("name").getAsString());
        assertTrue(message.getAsJsonObject("active").get("name").isJsonNull());
        assertEquals("STOPPED", message.getAsJsonObject("active").get("status").getAsString());
    }

    @Test
    public void sendsTheListInHelloWhenThereIsAControl() {
        link.setControl(robot);
        hello(app);
        assertEquals(1, app.count("opModes"));
    }

    @Test
    public void walksThroughInitStartAndStop() {
        link.setControl(robot);
        hello(app);
        assertEquals("ok", code(command("\"action\":\"init\",\"name\":\"Drive\"")));
        assertEquals("INIT", app.last("opModes").getAsJsonObject("active").get("status").getAsString());
        assertEquals("Drive", app.last("opModes").getAsJsonObject("active").get("name").getAsString());

        assertEquals("ok", code(command("\"action\":\"start\"")));
        assertEquals("RUNNING", app.last("opModes").getAsJsonObject("active").get("status").getAsString());

        assertEquals("ok", code(command("\"action\":\"stop\"")));
        assertEquals("STOPPED", app.last("opModes").getAsJsonObject("active").get("status").getAsString());
        assertEquals(Arrays.asList("init Drive", "start", "stop"), robot.calls);
    }

    /** The SDK stops on its event loop, a moment after it was asked. Until then the OpMode still counts as running. */
    @Test
    public void aStopThatTakesAMomentIsReportedWhenItHappened() {
        Robot slow = new Robot() {
            @Override
            public void stop() {
                calls.add("stop");
            }
        };
        slow.name = "Drive";
        slow.status = OpModeControl.Status.RUNNING;
        link.setControl(slow);
        hello(app);
        assertEquals("ok", code(command("\"action\":\"stop\"")));
        assertEquals(0, app.count("opModes"));
        // An init now would take the place of the stop.
        assertEquals("bad_state", code(command("\"action\":\"init\",\"name\":\"Auto Blue\"")));
        // Asking again is allowed.
        assertEquals("ok", code(command("\"action\":\"stop\"")));
        assertEquals(Arrays.asList("stop", "stop"), slow.calls);

        slow.name = "";
        slow.status = OpModeControl.Status.STOPPED;
        link.changed();
        assertEquals("STOPPED", app.last("opModes").getAsJsonObject("active").get("status").getAsString());
        assertEquals("ok", code(command("\"action\":\"init\",\"name\":\"Auto Blue\"")));
    }

    /** An init may be on its way that the state does not show yet, so a stop is never held back. */
    @Test
    public void aStopReachesTheRobotEvenWhenNothingSeemsToRun() {
        link.setControl(robot);
        hello(app);
        assertEquals("ok", code(command("\"action\":\"stop\"")));
        assertEquals(Arrays.asList("stop"), robot.calls);
    }

    @Test
    public void refusesWhatTheStateDoesNotAllow() {
        link.setControl(robot);
        hello(app);
        assertEquals("bad_state", code(command("\"action\":\"start\"")));
        assertEquals("unknown_opmode", code(command("\"action\":\"init\",\"name\":\"Nope\"")));
        assertEquals("ok", code(command("\"action\":\"init\",\"name\":\"Drive\"")));
        assertEquals("bad_state", code(command("\"action\":\"init\",\"name\":\"Auto Blue\"")));
        assertEquals(Arrays.asList("init Drive"), robot.calls);
    }

    @Test
    public void passesOnWhyTheRobotRefused() {
        link.setControl(robot);
        hello(app);
        robot.refuse = "The Driver Hub is busy.";
        JsonObject result = command("\"action\":\"init\",\"name\":\"Drive\"");
        assertEquals("apply_failed", code(result));
        assertEquals("The Driver Hub is busy.", result.getAsJsonObject("error").get("message").getAsString());
    }

    @Test
    public void saysSoWhenThereIsNoControl() {
        hello(app);
        assertEquals("unsupported", code(command("\"action\":\"stop\"")));
    }

    @Test
    public void ignoresCommandsBeforeHelloAndBadOnes() {
        link.setControl(robot);
        hub.receive(app, "{\"type\":\"opMode\",\"requestId\":1,\"action\":\"stop\"}");
        assertEquals(0, app.messages.size());
        assertEquals(0, robot.calls.size());

        hello(app);
        app.messages.clear();
        hub.receive(app, "{\"type\":\"opMode\",\"requestId\":1,\"action\":\"explode\"}");
        assertEquals("bad_message", app.last("error").get("code").getAsString());
        hub.receive(app, "{\"type\":\"opMode\",\"requestId\":1,\"action\":\"init\"}");
        assertEquals(2, app.count("error"));
        assertEquals(0, robot.calls.size());
    }

    @Test
    public void tellsEveryoneOnlyWhenSomethingChanged() {
        link.setControl(robot);
        Fake other = new Fake();
        hello(app);
        hello(other);
        other.messages.clear();
        link.changed();
        assertEquals(0, other.count("opModes"));
        robot.name = "Drive";
        robot.status = OpModeControl.Status.RUNNING;
        link.changed();
        assertEquals(1, other.count("opModes"));
    }

    /** Two apps send init at once; the robot must be asked once, and the other told to stop it first. */
    @Test
    public void letsOnlyOneOfTwoSimultaneousInitsThrough() throws Exception {
        final java.util.concurrent.CountDownLatch inside = new java.util.concurrent.CountDownLatch(1);
        final java.util.concurrent.CountDownLatch release = new java.util.concurrent.CountDownLatch(1);
        final Robot slow = new Robot() {
            @Override
            public void init(String opMode) throws Failed {
                inside.countDown();
                try {
                    release.await();
                } catch (InterruptedException e) {
                    throw new Failed("interrupted");
                }
                super.init(opMode);
            }
        };
        link.setControl(slow);
        final Fake one = new Fake();
        final Fake two = new Fake();
        hello(one);
        hello(two);
        Thread first = new Thread(new Runnable() {
            @Override
            public void run() {
                hub.receive(one, "{\"type\":\"opMode\",\"requestId\":1,\"action\":\"init\",\"name\":\"Drive\"}");
            }
        });
        first.start();
        inside.await();
        Thread second = new Thread(new Runnable() {
            @Override
            public void run() {
                hub.receive(two, "{\"type\":\"opMode\",\"requestId\":2,\"action\":\"init\",\"name\":\"Auto Blue\"}");
            }
        });
        second.start();
        Thread.sleep(150);
        release.countDown();
        first.join(5000);
        second.join(5000);
        assertEquals(Arrays.asList("init Drive"), slow.calls);
        assertEquals("ok", code(one.last("opModeResult")));
        assertEquals("bad_state", code(two.last("opModeResult")));
    }

    /** A stand-in whose list can change, like the real one while OpModes register. */
    private static class Listing extends Robot {
        volatile List<Entry> entries = Collections.emptyList();

        @Override
        public List<Entry> list() {
            return entries;
        }
    }

    private static List<OpModeControl.Entry> drive() {
        return Arrays.asList(new OpModeControl.Entry("Drive", "Match", "TELEOP"));
    }

    private static int listed(JsonObject message) {
        return message.getAsJsonArray("opModes").size();
    }

    @Test
    public void sendsAListThatAppearsLaterToAConnectedClient() {
        Listing late = new Listing();
        link.setControl(late);
        hello(app);
        assertEquals(0, listed(app.last("opModes")));
        app.messages.clear();

        late.entries = drive();
        hub.publishOpModes();
        assertEquals(1, listed(app.last("opModes")));

        // Nothing changed since, so nothing more is sent.
        hub.publishOpModes();
        hub.publishOpModes();
        assertEquals(1, app.count("opModes"));
    }

    @Test
    public void sendsTheListAgainWhenAControlIsAttachedAgain() {
        link.setControl(robot);
        hello(app);
        app.messages.clear();
        link.setControl(robot);
        assertEquals(1, app.count("opModes"));
        assertEquals(2, listed(app.last("opModes")));
    }

    /** One thread has read the old list when another publishes the new one. The new one must come last. */
    @Test(timeout = 10_000)
    public void anOlderListNeverArrivesAfterANewerOne() throws Exception {
        final CountDownLatch readOld = new CountDownLatch(1);
        final CountDownLatch release = new CountDownLatch(1);
        final AtomicReference<Thread> slow = new AtomicReference<>();
        Listing control = new Listing() {
            @Override
            public State state() {
                // Called after list(), so the slow thread already holds the old list.
                if (Thread.currentThread() == slow.get()) {
                    readOld.countDown();
                    try {
                        release.await();
                    } catch (InterruptedException e) {
                        throw new IllegalStateException(e);
                    }
                }
                return super.state();
            }
        };
        link.setControl(control);
        hello(app);
        // Make the old list worth sending again, so a late one would be seen.
        control.name = "Drive";
        app.messages.clear();

        Runnable publish = new Runnable() {
            @Override
            public void run() {
                hub.publishOpModes();
            }
        };
        Thread first = new Thread(publish);
        Thread second = new Thread(publish);
        slow.set(first);
        first.start();
        readOld.await();
        control.entries = drive();
        second.start();
        // The second either waits for the first, or gets its message out before it.
        while (second.getState() != Thread.State.BLOCKED && second.getState() != Thread.State.TERMINATED) {
            Thread.sleep(1);
        }
        release.countDown();
        first.join();
        second.join();
        assertEquals(1, listed(app.last("opModes")));
    }
}
