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
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** Who may drive a gamepad, and everything that must stop it. */
public class GamepadHubTest {
    private static final class App implements Hub.Client {
        final List<String> states = Collections.synchronizedList(new ArrayList<String>());
        final List<String> types = Collections.synchronizedList(new ArrayList<String>());
        String hello;
        Runnable onStatus;

        @Override
        public void send(String text) {
            JsonObject message = new JsonParser().parse(text).getAsJsonObject();
            String type = message.get("type").getAsString();
            types.add(type);
            if (type.equals("hello")) {
                hello = text;
            }
            if (type.equals("gamepadStatus")) {
                states.add(message.get("id").getAsInt() + " " + message.get("state").getAsString());
                if (onStatus != null) {
                    onStatus.run();
                }
            }
        }

        @Override
        public void telemetry(String message) {
        }

        @Override
        public void finish() {
        }
    }

    /** An SDK stand-in: two pads that keep what was written until they are reset. */
    private static class Robot implements OpModeControl {
        final GamepadState[] pads = new GamepadState[2];
        final List<String> calls = Collections.synchronizedList(new ArrayList<String>());
        volatile State state = new State("Drive", Status.RUNNING);
        boolean driverStation;
        boolean applyThrows;
        boolean resetThrows;

        @Override
        public List<Entry> list() {
            return Arrays.asList(new Entry("Drive", "Match", "TELEOP"), new Entry("Lift", "Match", "TELEOP"));
        }

        @Override
        public State state() {
            return state;
        }

        @Override
        public void init(String name) {
            state = new State(name, Status.INIT);
        }

        @Override
        public void start() {
            state = new State(state.name, Status.RUNNING);
        }

        @Override
        public void stop() {
            state = new State("", Status.STOPPED);
        }

        @Override
        public GamepadResult applyGamepad(int id, GamepadState pad) {
            if (driverStation) {
                return GamepadResult.DRIVER_STATION;
            }
            pads[id - 1] = pad;
            calls.add("apply " + id);
            if (applyThrows) {
                throw new IllegalStateException("half written");
            }
            return GamepadResult.APPLIED;
        }

        @Override
        public void resetGamepad(int id) {
            if (resetThrows) {
                throw new IllegalStateException("not now");
            }
            pads[id - 1] = null;
            calls.add("reset " + id);
        }

        boolean moving(int id) {
            return pads[id - 1] != null;
        }
    }

    private static final class Clock implements GamepadSlots.Clock {
        volatile long nanos = 5;

        @Override
        public long nanos() {
            return nanos;
        }

        void pass(long millis) {
            nanos += TimeUnit.MILLISECONDS.toNanos(millis);
        }
    }

    private final Robot robot = new Robot();
    private final OpModeLink link = new OpModeLink();
    private final Clock clock = new Clock();
    private final App app = new App();
    private final App other = new App();
    private final List<String> warnings = Collections.synchronizedList(new ArrayList<String>());
    private Hub hub;

    @Before
    public void setUp() {
        hub = new Hub(new ConfigTree(Log.STDERR), new TelemetryHub(), link, new Log() {
            @Override
            public void warn(String message) {
                warnings.add(message);
            }
        }, clock);
        link.setControl(robot);
        hello(app);
        hello(other);
    }

    private void hello(App client) {
        hub.receive(client, "{\"type\":\"hello\",\"protocol\":1}");
    }

    private void frame(App client, int id, double ly) {
        hub.receive(client, "{\"type\":\"gamepad\",\"id\":" + id + ",\"lx\":0,\"ly\":" + ly
                + ",\"rx\":0,\"ry\":0,\"lt\":0,\"rt\":0,\"buttons\":1}");
    }

    private void release(App client, int id) {
        hub.receive(client, "{\"type\":\"gamepadRelease\",\"id\":" + id + "}");
    }

    @Test
    public void saysInHelloThatItTakesGamepads() {
        assertTrue(app.hello, app.hello.contains("\"features\":[\"gamepad\"]"));
        App early = new App();
        link.setControl(null);
        hello(early);
        assertTrue(early.hello, early.hello.contains("\"features\":[\"gamepad\"]"));
    }

    @Test
    public void aFrameClaimsAFreeGamepadAndIsApplied() {
        frame(app, 1, -0.5);
        assertEquals(-0.5, robot.pads[0].leftStickY, 0);
        assertTrue(robot.pads[0].pressed(GamepadState.A));
        assertFalse(robot.moving(2));
        frame(app, 1, -0.6);
        frame(app, 1, -0.7);
        // Told once, not with every frame.
        assertEquals(Arrays.asList("1 yours"), app.states);
        assertEquals(0, other.states.size());
    }

    @Test
    public void aStickOutOfRangeIsClamped() {
        frame(app, 1, -40);
        assertEquals(-1, robot.pads[0].leftStickY, 0);
    }

    @Test
    public void aBadFrameChangesNothing() {
        hub.receive(app, "{\"type\":\"gamepad\",\"id\":1,\"lx\":0}");
        assertFalse(robot.moving(1));
        assertTrue(app.types.contains("error"));
    }

    @Test
    public void aSecondAppIsRefusedAndHasNoEffect() {
        frame(app, 1, -0.5);
        frame(other, 1, 1);
        frame(other, 1, 1);
        assertEquals(-0.5, robot.pads[0].leftStickY, 0);
        assertEquals(Arrays.asList("1 taken"), other.states);

        // It cannot release the first one's gamepad either.
        release(other, 1);
        assertTrue(robot.moving(1));
        assertEquals(Arrays.asList("1 taken", "1 released"), other.states);
        // Asking again is a new question, so it is answered again.
        frame(other, 1, 1);
        assertEquals("1 taken", other.states.get(2));

        // The other gamepad is free.
        frame(other, 2, 1);
        assertEquals("2 yours", other.states.get(3));
        assertEquals(Arrays.asList("1 yours"), app.states);
    }

    @Test
    public void aRefusedAppDoesNotKeepTheOwnersGamepadAlive() {
        frame(app, 1, -0.5);
        clock.pass(200);
        frame(other, 1, 1);
        clock.pass(100);
        hub.watchGamepads();
        assertFalse(robot.moving(1));
        frame(other, 1, 1);
        assertEquals(Arrays.asList("1 taken", "1 yours"), other.states);
    }

    @Test
    public void releaseZeroesAndFrees() {
        frame(app, 1, -0.5);
        release(app, 1);
        assertFalse(robot.moving(1));
        release(app, 1);
        assertEquals(Arrays.asList("1 yours", "1 released"), app.states);
        frame(other, 1, 1);
        assertEquals(Arrays.asList("1 yours"), other.states);
    }

    /** Frames of one app arrive in order, so one after a release was sent after it, on purpose. */
    @Test
    public void aFrameAfterAReleaseIsANewClaimThatTheWatchdogStillCovers() {
        frame(app, 1, -0.5);
        release(app, 1);
        frame(app, 1, -0.4);
        assertTrue(robot.moving(1));
        assertEquals(Arrays.asList("1 yours", "1 released", "1 yours"), app.states);
        clock.pass(300);
        hub.watchGamepads();
        assertFalse(robot.moving(1));
    }

    @Test
    public void aDisconnectZeroesBothAndLaterFramesAreIgnored() {
        frame(app, 1, -0.5);
        frame(app, 2, -0.5);
        hub.remove(app);
        assertFalse(robot.moving(1));
        assertFalse(robot.moving(2));
        // Read from the socket before it was cut.
        frame(app, 1, -0.5);
        assertFalse(robot.moving(1));
        frame(other, 1, 1);
        assertEquals(Arrays.asList("1 yours"), other.states);
    }

    @Test
    public void anotherAppsDisconnectChangesNothing() {
        frame(app, 1, -0.5);
        frame(other, 1, -0.5);
        hub.remove(other);
        assertTrue(robot.moving(1));
    }

    @Test
    public void theWatchdogStopsAt300Milliseconds() {
        frame(app, 1, -0.5);
        clock.pass(299);
        hub.watchGamepads();
        assertTrue(robot.moving(1));
        // A frame starts the wait again.
        frame(app, 1, -0.5);
        clock.pass(299);
        hub.watchGamepads();
        assertTrue(robot.moving(1));
        clock.pass(1);
        hub.watchGamepads();
        assertFalse(robot.moving(1));
        assertEquals(Arrays.asList("1 yours", "1 released"), app.states);
        hub.watchGamepads();
        assertEquals(2, app.states.size());
    }

    @Test
    public void theWatchdogTreatsEachGamepadAlone() {
        frame(app, 1, -0.5);
        clock.pass(200);
        frame(app, 2, -0.5);
        clock.pass(100);
        hub.watchGamepads();
        assertFalse(robot.moving(1));
        assertTrue(robot.moving(2));
    }

    @Test
    public void aClientThatHasNotSaidHelloIsIgnored() {
        App stranger = new App();
        frame(stranger, 1, -0.5);
        release(stranger, 1);
        assertFalse(robot.moving(1));
        assertEquals(0, stranger.types.size());
        frame(app, 1, -0.5);
        assertEquals(Arrays.asList("1 yours"), app.states);
    }

    @Test
    public void anOpModeThatStopsLosesTheValuesAtOnce() {
        frame(app, 1, -0.5);
        robot.stop();
        link.changed();
        assertFalse(robot.moving(1));
        // The app still holds the gamepad, but nothing receives it.
        frame(app, 1, -0.5);
        assertFalse(robot.moving(1));
        frame(other, 1, 1);
        assertEquals(Arrays.asList("1 taken"), other.states);
        assertEquals(Arrays.asList("1 yours", "1 noOpMode"), app.states);

        robot.init("Drive");
        link.changed();
        assertFalse(robot.moving(1));
        frame(app, 1, -0.5);
        assertTrue(robot.moving(1));
        assertEquals("1 yours", app.states.get(2));
    }

    @Test
    public void anotherOpModeStartsWithoutTheOldValues() {
        frame(app, 1, -0.5);
        robot.init("Lift");
        link.changed();
        assertFalse(robot.moving(1));
    }

    @Test
    public void theSameOpModeInitialisedAgainStartsWithoutTheOldValues() {
        frame(app, 1, -0.5);
        robot.init("Drive");
        link.changed();
        assertFalse(robot.moving(1));
    }

    /** Start is not a new OpMode; a Driver Station gamepad carries over as well. */
    @Test
    public void startingTheInitialisedOpModeKeepsTheGamepad() {
        robot.init("Drive");
        link.changed();
        frame(app, 1, -0.5);
        robot.start();
        link.changed();
        assertTrue(robot.moving(1));
    }

    @Test
    public void theWatchdogNoticesAnOpModeChangeNobodyAnnounced() {
        frame(app, 1, -0.5);
        robot.init("Lift");
        hub.watchGamepads();
        assertFalse(robot.moving(1));
    }

    @Test
    public void anAppCommandZeroesWithoutWaitingForTheWatchdog() {
        frame(app, 1, -0.5);
        hub.receive(other, "{\"type\":\"opMode\",\"requestId\":1,\"action\":\"stop\"}");
        assertFalse(robot.moving(1));
    }

    @Test
    public void theDriverStationWins() {
        robot.driverStation = true;
        frame(app, 1, -0.5);
        assertFalse(robot.moving(1));
        robot.driverStation = false;
        frame(app, 1, -0.5);
        robot.driverStation = true;
        frame(app, 1, -0.5);
        assertEquals(Arrays.asList("1 driverStation", "1 yours", "1 driverStation"), app.states);
    }

    @Test
    public void aControlMayBeMissingAndArriveLater() {
        link.setControl(null);
        frame(app, 1, -0.5);
        assertEquals(Arrays.asList("1 noOpMode"), app.states);
        assertFalse(robot.moving(1));
        link.setControl(robot);
        frame(app, 1, -0.5);
        assertTrue(robot.moving(1));
        assertEquals(Arrays.asList("1 noOpMode", "1 yours"), app.states);
    }

    @Test
    public void aControlThatIsTakenAwayIsZeroedFirst() {
        frame(app, 1, -0.5);
        link.setControl(new Robot());
        assertFalse(robot.moving(1));
    }

    @Test
    public void aControlThatThrowsWhileApplyingIsZeroed() {
        robot.applyThrows = true;
        frame(app, 1, -0.5);
        frame(app, 1, -0.5);
        assertFalse(robot.moving(1));
        assertEquals(Arrays.asList("1 noOpMode"), app.states);
        // Said once, not 50 times a second.
        assertEquals(1, warnings.size());
    }

    @Test
    public void aResetThatThrowsStillFreesAndIsTriedAgain() {
        frame(app, 1, -0.5);
        frame(app, 2, -0.5);
        robot.resetThrows = true;
        clock.pass(300);
        hub.watchGamepads();
        assertEquals(Arrays.asList("1 yours", "2 yours", "1 released", "2 released"), app.states);
        assertTrue(robot.moving(1));

        // Until the old values are gone nobody writes new ones.
        robot.calls.clear();
        frame(other, 1, 1);
        assertEquals(Arrays.asList("1 noOpMode"), other.states);
        assertEquals(0, robot.calls.size());

        robot.resetThrows = false;
        hub.watchGamepads();
        assertFalse(robot.moving(1));
        assertFalse(robot.moving(2));
    }

    @Test
    public void aStateThatThrowsCountsAsNoOpMode() {
        final Robot broken = new Robot() {
            @Override
            public State state() {
                if (calls.contains("apply 1")) {
                    throw new IllegalStateException("gone");
                }
                return super.state();
            }
        };
        link.setControl(broken);
        frame(app, 1, -0.5);
        assertTrue(broken.moving(1));
        hub.watchGamepads();
        assertFalse(broken.moving(1));
        frame(app, 1, -0.5);
        assertFalse(broken.moving(1));
    }

    @Test
    public void closingZeroesAndTakesNothingMore() {
        frame(app, 1, -0.5);
        hub.close();
        assertFalse(robot.moving(1));
        frame(app, 1, -0.5);
        assertFalse(robot.moving(1));
    }

    /** What a connection does when its queue is full: it removes itself inside send(). */
    @Test
    public void anAppThatIsCutWhileBeingToldLosesTheGamepad() {
        app.onStatus = new Runnable() {
            @Override
            public void run() {
                hub.remove(app);
            }
        };
        frame(app, 1, -0.5);
        assertFalse(robot.moving(1));
        frame(other, 1, 1);
        assertEquals(Arrays.asList("1 yours"), other.states);
    }

    /** A control whose apply waits, to catch another thread in the middle of it. */
    private static final class Slow extends Robot {
        final CountDownLatch inside = new CountDownLatch(1);
        final CountDownLatch go = new CountDownLatch(1);

        @Override
        public GamepadResult applyGamepad(int id, GamepadState pad) {
            inside.countDown();
            try {
                go.await();
            } catch (InterruptedException e) {
                throw new IllegalStateException(e);
            }
            return super.applyGamepad(id, pad);
        }
    }

    private void race(Slow slow, Runnable stopping) throws Exception {
        link.setControl(slow);
        Thread applying = new Thread(new Runnable() {
            @Override
            public void run() {
                frame(app, 1, -0.5);
            }
        });
        applying.start();
        slow.inside.await();
        Thread stopper = new Thread(stopping);
        stopper.start();
        // It either waits for the frame, or has already finished before it.
        while (stopper.getState() != Thread.State.BLOCKED && stopper.getState() != Thread.State.TERMINATED) {
            Thread.sleep(1);
        }
        slow.go.countDown();
        applying.join();
        stopper.join();
        assertEquals(Arrays.asList("apply 1", "reset 1"), slow.calls);
        assertFalse(slow.moving(1));
    }

    @Test(timeout = 10_000)
    public void aFrameBeingAppliedCannotOutliveADisconnect() throws Exception {
        race(new Slow(), new Runnable() {
            @Override
            public void run() {
                hub.remove(app);
            }
        });
    }

    @Test(timeout = 10_000)
    public void aFrameBeingAppliedCannotOutliveItsOpMode() throws Exception {
        final Slow slow = new Slow();
        race(slow, new Runnable() {
            @Override
            public void run() {
                // The SDK's own thread, inside its callback.
                slow.stop();
                link.changed();
            }
        });
    }

    /** list() is read under the hub's lock, so this holds that lock as a long config walk would. */
    @Test(timeout = 10_000)
    public void aBusyHubDelaysNoStop() throws Exception {
        final CountDownLatch inside = new CountDownLatch(1);
        final CountDownLatch go = new CountDownLatch(1);
        final Robot busy = new Robot() {
            @Override
            public List<Entry> list() {
                if (Thread.currentThread().getName().equals("busy")) {
                    inside.countDown();
                    try {
                        go.await();
                    } catch (InterruptedException e) {
                        throw new IllegalStateException(e);
                    }
                }
                return super.list();
            }
        };
        link.setControl(busy);
        Thread holder = new Thread("busy") {
            @Override
            public void run() {
                hub.publishOpModes();
            }
        };
        holder.start();
        inside.await();
        try {
            frame(app, 1, -0.5);
            assertTrue(busy.moving(1));
            clock.pass(300);
            hub.watchGamepads();
            assertFalse(busy.moving(1));
            frame(app, 1, -0.5);
            release(app, 1);
            assertFalse(busy.moving(1));
            frame(app, 1, -0.5);
            hub.remove(app);
            assertFalse(busy.moving(1));
        } finally {
            go.countDown();
            holder.join();
        }
    }
}
