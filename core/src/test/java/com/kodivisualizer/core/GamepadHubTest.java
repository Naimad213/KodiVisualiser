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

        /** Whether the pad holds anything but zeros. */
        boolean moving(int id) {
            GamepadState pad = pads[id - 1];
            return pad != null && (pad.leftStickX != 0 || pad.leftStickY != 0 || pad.rightStickX != 0
                    || pad.rightStickY != 0 || pad.leftTrigger != 0 || pad.rightTrigger != 0 || pad.buttons != 0);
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

    /** The clock of the apps, in milliseconds; it has nothing to do with the robot's. */
    private double appTime() {
        return clock.nanos / 1e6 + 7_000_000;
    }

    private void frame(App client, int id, double ly, double sentAt) {
        hub.receive(client, "{\"type\":\"gamepad\",\"id\":" + id + ",\"t\":" + sentAt + ",\"lx\":0,\"ly\":" + ly
                + ",\"rx\":0,\"ry\":0,\"lt\":0,\"rt\":0,\"buttons\":" + (ly == 0 ? 0 : 1) + "}");
    }

    /** A frame that arrives as soon as it was sent. With `ly` 0 it is neutral. */
    private void frame(App client, int id, double ly) {
        frame(client, id, ly, appTime());
    }

    /** A claim with the controller at rest, as the app makes it, and then a stick held at -0.5. */
    private void drive(App client, int id) {
        frame(client, id, 0);
        frame(client, id, -0.5);
        assertTrue(robotOf(link).moving(id));
    }

    private static Robot robotOf(OpModeLink link) {
        return (Robot) link.control();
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
        frame(app, 1, 0);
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
        drive(app, 1);
        frame(app, 1, -40);
        assertEquals(-1, robot.pads[0].leftStickY, 0);
    }

    @Test
    public void aBadFrameChangesNothing() {
        hub.receive(app, "{\"type\":\"gamepad\",\"id\":1,\"lx\":0}");
        assertEquals(0, robot.calls.size());
        assertTrue(app.types.contains("error"));
    }

    @Test
    public void aSecondAppIsRefusedAndHasNoEffect() {
        drive(app, 1);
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
        drive(app, 1);
        clock.pass(200);
        frame(other, 1, 0);
        clock.pass(100);
        hub.watchGamepads();
        assertFalse(robot.moving(1));
        drive(other, 1);
        assertEquals(Arrays.asList("1 taken", "1 yours"), other.states);
    }

    @Test
    public void releaseZeroesAndFrees() {
        drive(app, 1);
        release(app, 1);
        assertFalse(robot.moving(1));
        release(app, 1);
        assertEquals(Arrays.asList("1 yours", "1 released"), app.states);
        drive(other, 1);
        assertEquals(Arrays.asList("1 yours"), other.states);
    }

    /** Frames of one app arrive in order, so one after a release was sent after it, on purpose. */
    @Test
    public void aFrameAfterAReleaseIsANewClaimThatTheWatchdogStillCovers() {
        drive(app, 1);
        release(app, 1);
        drive(app, 1);
        assertEquals(Arrays.asList("1 yours", "1 released", "1 yours"), app.states);
        clock.pass(300);
        hub.watchGamepads();
        assertFalse(robot.moving(1));
    }

    @Test
    public void aDisconnectZeroesBothAndLaterFramesAreIgnored() {
        drive(app, 1);
        drive(app, 2);
        hub.remove(app);
        assertFalse(robot.moving(1));
        assertFalse(robot.moving(2));
        // Read from the socket before it was cut.
        frame(app, 1, 0);
        frame(app, 1, -0.5);
        assertFalse(robot.moving(1));
        drive(other, 1);
        assertEquals(Arrays.asList("1 yours"), other.states);
    }

    @Test
    public void anotherAppsDisconnectChangesNothing() {
        drive(app, 1);
        frame(other, 1, -0.5);
        hub.remove(other);
        assertTrue(robot.moving(1));
    }

    @Test
    public void theWatchdogStopsAt300Milliseconds() {
        drive(app, 1);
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
        drive(app, 1);
        clock.pass(200);
        drive(app, 2);
        clock.pass(100);
        hub.watchGamepads();
        assertFalse(robot.moving(1));
        assertTrue(robot.moving(2));
    }

    /** What an app sends every 20 ms, arriving `lag` milliseconds late. */
    private void late(double lag, double ly) {
        clock.pass(20);
        frame(app, 1, ly, appTime() - lag);
        hub.watchGamepads();
    }

    @Test
    public void aFrameUpTo200MillisecondsLateStillCounts() {
        drive(app, 1);
        for (int i = 0; i < 50; i++) {
            late(199, -0.7);
        }
        assertEquals(-0.7, robot.pads[0].leftStickY, 1e-6);
    }

    @Test
    public void lagThatGrowsSteadilyStopsTheRobotWhileFramesKeepArriving() {
        drive(app, 1);
        int lag = 0;
        int stopped = -1;
        // Each frame takes 5 ms longer than the one before, so none is ever missing.
        for (int elapsed = 20; elapsed <= 4000; elapsed += 20) {
            lag += 5;
            late(lag, -0.5);
            if (robot.moving(1)) {
                assertEquals("moved again", -1, stopped);
            } else if (stopped < 0) {
                stopped = elapsed;
            }
        }
        // 200 ms of lag after 800 ms, and then 300 ms without a frame that counts.
        assertEquals(1100, stopped, 20);
        assertEquals(Arrays.asList("1 yours", "1 released"), app.states);
    }

    @Test
    public void lagThatAppearsAtOnceStopsTheRobot() {
        drive(app, 1);
        for (int i = 1; i <= 14; i++) {
            late(2000, -1);
            assertEquals(-0.5, robot.pads[0].leftStickY, 0);
        }
        late(2000, -1);
        assertFalse(robot.moving(1));
        assertEquals(Arrays.asList("1 yours", "1 released"), app.states);
    }

    /** The app starts on a slow link that then gets faster: the delay is counted from its best. */
    @Test
    public void theLeastDelayIsTheOneToBeat() {
        double start = appTime();
        frame(app, 1, 0, start - 150);
        clock.pass(20);
        frame(app, 1, 0);
        frame(app, 1, -0.5);
        assertTrue(robot.moving(1));
        clock.pass(20);
        frame(app, 1, -0.9, appTime() - 210);
        assertEquals(-0.5, robot.pads[0].leftStickY, 0);
    }

    /** Zero is always safe, but an old one proves nothing about now. */
    @Test
    public void aLateNeutralFrameZeroesButKeepsNothingAlive() {
        drive(app, 1);
        clock.pass(250);
        frame(app, 1, 0, appTime() - 2000);
        assertFalse(robot.moving(1));
        assertEquals(Arrays.asList("1 yours"), app.states);
        clock.pass(50);
        hub.watchGamepads();
        assertEquals(Arrays.asList("1 yours", "1 released"), app.states);
    }

    @Test
    public void aLateNeutralFrameDoesNotCountAsRest() {
        drive(app, 1);
        robot.start();
        link.changed();
        robot.init("Lift");
        link.changed();
        clock.pass(20);
        // Sent before the change, so it says nothing about the stick after it.
        frame(app, 1, 0, appTime() - 500);
        frame(app, 1, -0.5);
        assertFalse(robot.moving(1));
        frame(app, 1, 0);
        frame(app, 1, -0.5);
        assertTrue(robot.moving(1));
    }

    /** The two clocks never run at exactly the same speed. */
    private void drives(double partsPerMillion) {
        frame(app, 1, 0);
        double start = appTime();
        long began = clock.nanos;
        double sentAt = start;
        for (int i = 1; i <= 3 * 3600 * 10; i++) {
            clock.pass(100);
            sentAt = start + (clock.nanos - began) / 1e6 * (1 + partsPerMillion / 1e6);
            // The network adds up to 40 ms.
            frame(app, 1, i % 2 == 0 ? -0.5 : -0.6, sentAt - i * 7 % 40);
            assertEquals("frame " + i, i % 2 == 0 ? -0.5 : -0.6, robot.pads[0].leftStickY, 1e-6);
            hub.watchGamepads();
        }
        assertEquals(Arrays.asList("1 yours"), app.states);
        // After all that time late is still late.
        clock.pass(20);
        frame(app, 1, -1, sentAt - 250);
        assertEquals(-0.5, robot.pads[0].leftStickY, 0);
    }

    @Test
    public void threeHoursWithASlowAppClockStopNothing() {
        drives(-200);
    }

    @Test
    public void threeHoursWithAFastAppClockStopNothing() {
        drives(200);
    }

    @Test
    public void anAppClockThatJumpsBackStops() {
        drive(app, 1);
        for (int i = 0; i < 15; i++) {
            late(60_000, -0.9);
        }
        assertFalse(robot.moving(1));
        assertEquals(Arrays.asList("1 yours", "1 released"), app.states);
    }

    @Test
    public void anAppClockThatJumpsForwardHasToRestFirstAndCannotGoBack() {
        drive(app, 1);
        late(-60_000, -0.9);
        assertFalse(robot.moving(1));
        // With the old clock again, everything is a minute late.
        for (int i = 0; i < 15; i++) {
            late(0, -0.9);
            assertFalse(robot.moving(1));
        }
        assertEquals("1 released", app.states.get(app.states.size() - 1));
    }

    @Test
    public void anAppClockThatStandsStillStops() {
        drive(app, 1);
        double frozen = appTime();
        for (int i = 0; i < 30; i++) {
            clock.pass(20);
            frame(app, 1, -0.5, frozen);
            hub.watchGamepads();
        }
        assertFalse(robot.moving(1));
    }

    /** Numbers so large that adding time to them changes nothing would never be late. */
    @Test
    public void anAbsurdTimeIsNeverInTime() {
        for (double absurd : new double[] {1e300, -1e300, 1e17}) {
            App client = new App();
            hello(client);
            frame(client, 1, 0, absurd);
            frame(client, 1, -0.5, absurd);
            assertFalse(robot.moving(1));
            assertEquals(0, client.states.size());

            drive(client, 1);
            frame(client, 1, -0.9, absurd);
            assertEquals(-0.5, robot.pads[0].leftStickY, 0);
            frame(client, 1, 0, absurd);
            assertFalse(robot.moving(1));
            clock.pass(300);
            hub.watchGamepads();
            assertEquals(Arrays.asList("1 yours", "1 released"), client.states);
        }
    }

    /** The network held 2 s of frames back and then delivers them all at once. */
    private void burst(double stalledAt) {
        for (int sent = 20; sent <= 2000; sent += 20) {
            frame(app, 1, sent % 40 == 0 ? 0 : -1, stalledAt + sent);
            assertFalse(robot.moving(1));
        }
    }

    @Test
    public void aBurstAfterAStallMovesNothingUntilTheAppLetsGo() {
        drive(app, 1);
        double stalledAt = appTime();
        for (int i = 0; i < 40; i++) {
            clock.pass(50);
            hub.watchGamepads();
        }
        assertEquals(Arrays.asList("1 yours", "1 released"), app.states);
        burst(stalledAt);
        // Even frames that are in time do not count before the release.
        frame(app, 1, 0);
        frame(app, 1, -1);
        assertFalse(robot.moving(1));
        assertEquals(Arrays.asList("1 yours", "1 released"), app.states);

        release(app, 1);
        drive(app, 1);
        assertEquals(Arrays.asList("1 yours", "1 released", "1 yours"), app.states);
    }

    @Test
    public void aBurstCannotTakeTheGamepadFromTheNextApp() {
        drive(app, 1);
        double stalledAt = appTime();
        clock.pass(300);
        hub.watchGamepads();
        clock.pass(1700);
        frame(other, 1, 0);
        frame(app, 1, 0, stalledAt + 20);
        frame(app, 1, -1, stalledAt + 40);
        assertFalse(robot.moving(1));
        frame(other, 1, -0.3);
        frame(app, 1, 0, stalledAt + 60);
        release(app, 1);
        assertEquals(-0.3, robot.pads[0].leftStickY, 1e-6);
        assertEquals(Arrays.asList("1 yours"), other.states);
        assertEquals(Arrays.asList("1 yours", "1 released"), app.states);
        // It let go, so now it is asking.
        frame(app, 1, 0);
        assertEquals("1 taken", app.states.get(2));

        // The other gamepad was not part of it.
        drive(app, 2);
    }

    /** The robot itself stalled: its reader may run before its watchdog. */
    @Test
    public void aFrameCannotHideTheSilenceBeforeIt() {
        drive(app, 1);
        clock.pass(2000);
        frame(app, 1, -1);
        assertFalse(robot.moving(1));
        assertEquals(Arrays.asList("1 yours", "1 released"), app.states);
        // The same for one who asks in that moment.
        drive(other, 1);
    }

    @Test
    public void anAppThatComesBackOnANewSocketStartsAfresh() {
        drive(app, 1);
        clock.pass(300);
        hub.watchGamepads();
        hub.remove(app);
        App again = new App();
        hello(again);
        drive(again, 1);
    }

    @Test
    public void anAppCutWhileItIsToldThatItWasSilentClaimsNothing() {
        drive(app, 1);
        app.onStatus = new Runnable() {
            @Override
            public void run() {
                hub.remove(app);
            }
        };
        clock.pass(300);
        frame(app, 1, 0);
        frame(app, 1, -1);
        assertFalse(robot.moving(1));
        drive(other, 1);
    }

    @Test
    public void aClientThatHasNotSaidHelloIsIgnored() {
        App stranger = new App();
        frame(stranger, 1, -0.5);
        release(stranger, 1);
        assertEquals(0, robot.calls.size());
        assertEquals(0, stranger.types.size());
        drive(app, 1);
        assertEquals(Arrays.asList("1 yours"), app.states);
    }

    @Test
    public void aStickHeldAtTheClaimMovesNothingBeforeItWasAtRest() {
        frame(app, 1, -0.5);
        frame(app, 1, -0.5);
        assertFalse(robot.moving(1));
        assertEquals(Arrays.asList("1 yours"), app.states);
        // The next claim starts over, also right after a rest.
        frame(app, 1, 0);
        release(app, 1);
        frame(app, 1, -0.5);
        assertFalse(robot.moving(1));
        drive(app, 1);
    }

    /** Zeroed at the change itself, and held there until the controller was at rest. */
    private void mustRest() {
        assertFalse(robot.moving(1));
        for (int i = 0; i < 20; i++) {
            clock.pass(20);
            frame(app, 1, -0.5);
            hub.watchGamepads();
            assertFalse(robot.moving(1));
        }
        frame(app, 1, 0);
        frame(app, 1, -0.5);
        assertTrue(robot.moving(1));
    }

    /** Someone presses Start on the Driver Station while a stick is held in the browser. */
    @Test
    public void aStickHeldThroughStartMovesNothingBeforeItWasAtRest() {
        robot.init("Drive");
        link.changed();
        drive(app, 1);
        robot.start();
        link.changed();
        mustRest();
        assertEquals(Arrays.asList("1 yours"), app.states);
    }

    @Test
    public void aStickHeldThroughStopAndInitMovesNothingBeforeItWasAtRest() {
        drive(app, 1);
        robot.stop();
        link.changed();
        assertFalse(robot.moving(1));
        robot.init("Drive");
        link.changed();
        mustRest();
        robot.start();
        link.changed();
        mustRest();
    }

    @Test
    public void aStickHeldThroughAnUnannouncedStartMovesNothing() {
        robot.init("Drive");
        link.changed();
        drive(app, 1);
        robot.start();
        // No callback and no watchdog in between: the frame itself has to notice.
        frame(app, 1, -0.5);
        mustRest();
    }

    @Test
    public void anOpModeThatStopsLosesTheValuesAtOnce() {
        drive(app, 1);
        robot.stop();
        link.changed();
        assertFalse(robot.moving(1));
        // The app still holds the gamepad, but nothing receives it.
        frame(app, 1, 0);
        frame(app, 1, -0.5);
        assertFalse(robot.moving(1));
        frame(other, 1, 1);
        assertEquals(Arrays.asList("1 taken"), other.states);
        assertEquals(Arrays.asList("1 yours", "1 noOpMode"), app.states);

        robot.init("Drive");
        link.changed();
        mustRest();
        assertEquals("1 yours", app.states.get(2));
    }

    @Test
    public void anotherOpModeStartsWithoutTheOldValues() {
        drive(app, 1);
        robot.init("Lift");
        link.changed();
        mustRest();
    }

    @Test
    public void theSameOpModeInitialisedAgainStartsWithoutTheOldValues() {
        drive(app, 1);
        robot.init("Drive");
        link.changed();
        mustRest();
    }

    @Test
    public void theWatchdogNoticesAnOpModeChangeNobodyAnnounced() {
        drive(app, 1);
        robot.init("Lift");
        hub.watchGamepads();
        mustRest();
    }

    @Test
    public void anAppCommandZeroesWithoutWaitingForTheWatchdog() {
        drive(app, 1);
        hub.receive(other, "{\"type\":\"opMode\",\"requestId\":1,\"action\":\"stop\"}");
        assertFalse(robot.moving(1));
    }

    /** Like the SDK, whose event loop carries a stop out up to half a second after it was asked. */
    private static final class LateRobot extends Robot {
        boolean movingWhenAsked;
        boolean refuses;

        @Override
        public void stop() {
            movingWhenAsked = moving(1);
            if (refuses) {
                throw new IllegalStateException("not now");
            }
        }

        void stopNow() {
            state = new State("", Status.STOPPED);
        }
    }

    private LateRobot lateRobot() {
        LateRobot late = new LateRobot();
        link.setControl(late);
        drive(app, 1);
        return late;
    }

    private void askToStop(App client) {
        hub.receive(client, "{\"type\":\"opMode\",\"requestId\":1,\"action\":\"stop\"}");
    }

    /** Neither the held stick nor one pushed again after a rest may reach the OpMode. */
    private void staysZero(LateRobot late) {
        for (int i = 0; i < 20; i++) {
            clock.pass(20);
            frame(app, 1, i % 5 == 0 ? 0 : -0.5);
            hub.watchGamepads();
            assertFalse(late.moving(1));
        }
    }

    @Test
    public void aStopZeroesBeforeTheRobotIsAskedAndUntilItHasStopped() {
        LateRobot late = lateRobot();
        askToStop(other);
        assertFalse(late.movingWhenAsked);
        staysZero(late);
        assertEquals(Arrays.asList("1 yours", "1 noOpMode"), app.states);

        late.stopNow();
        link.changed();
        late.init("Drive");
        link.changed();
        frame(app, 1, 0);
        frame(app, 1, -0.5);
        assertTrue(late.moving(1));
    }

    /** Start was pressed just before Stop, and the robot still carries it out first. */
    @Test
    public void aStartThatOvertakesTheStopMovesNothing() {
        LateRobot late = new LateRobot();
        late.init("Drive");
        link.setControl(late);
        drive(app, 1);
        askToStop(app);
        late.start();
        link.changed();
        staysZero(late);
    }

    @Test
    public void aStopThatTheRobotRefusedKeepsTheGamepadAtZero() {
        LateRobot late = lateRobot();
        late.refuses = true;
        askToStop(app);
        staysZero(late);
    }

    /** The Driver Station put another OpMode in its place, and the stop itself went unseen. */
    @Test
    public void anotherOpModeAfterAStopCanBeDriven() {
        LateRobot late = lateRobot();
        askToStop(app);
        late.init("Lift");
        link.changed();
        frame(app, 1, 0);
        frame(app, 1, -0.5);
        assertTrue(late.moving(1));
    }

    @Test
    public void aStopWhenNothingRunsDoesNotHoldTheNextOpMode() {
        LateRobot late = new LateRobot();
        late.stopNow();
        link.setControl(late);
        askToStop(app);
        late.init("Drive");
        link.changed();
        drive(app, 1);
    }

    @Test
    public void theDriverStationWinsAndLeavesTheAppAtRest() {
        robot.driverStation = true;
        frame(app, 1, 0);
        frame(app, 1, -0.5);
        assertFalse(robot.moving(1));
        robot.driverStation = false;
        mustRest();
        robot.driverStation = true;
        frame(app, 1, -0.5);
        assertEquals(Arrays.asList("1 driverStation", "1 yours", "1 driverStation"), app.states);
        robot.driverStation = false;
        robot.pads[0] = null;
        mustRest();
    }

    @Test
    public void aControlMayBeMissingAndArriveLater() {
        link.setControl(null);
        frame(app, 1, 0);
        frame(app, 1, -0.5);
        assertEquals(Arrays.asList("1 noOpMode"), app.states);
        assertFalse(robot.moving(1));
        link.setControl(robot);
        mustRest();
        assertEquals(Arrays.asList("1 noOpMode", "1 yours"), app.states);
    }

    @Test
    public void aControlThatIsTakenAwayIsZeroedFirst() {
        drive(app, 1);
        Robot next = new Robot();
        link.setControl(next);
        assertFalse(robot.moving(1));
        frame(app, 1, -0.5);
        assertFalse(next.moving(1));
        drive(app, 1);
    }

    @Test
    public void aControlThatThrowsWhileApplyingIsZeroed() {
        robot.applyThrows = true;
        frame(app, 1, 0);
        frame(app, 1, -0.5);
        assertFalse(robot.moving(1));
        assertEquals(Arrays.asList("1 noOpMode"), app.states);
        // Said once, not 50 times a second.
        assertEquals(1, warnings.size());
        robot.applyThrows = false;
        mustRest();
    }

    @Test
    public void aResetThatThrowsStillFreesAndIsTriedAgain() {
        drive(app, 1);
        drive(app, 2);
        robot.resetThrows = true;
        clock.pass(300);
        hub.watchGamepads();
        assertEquals(Arrays.asList("1 yours", "2 yours", "1 released", "2 released"), app.states);
        assertTrue(robot.moving(1));

        // Until the old values are gone nobody writes new ones.
        robot.calls.clear();
        frame(other, 1, 0);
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
        final boolean[] gone = {false};
        final Robot broken = new Robot() {
            @Override
            public State state() {
                if (gone[0]) {
                    throw new IllegalStateException("gone");
                }
                return super.state();
            }
        };
        link.setControl(broken);
        drive(app, 1);
        gone[0] = true;
        hub.watchGamepads();
        assertFalse(broken.moving(1));
        frame(app, 1, 0);
        frame(app, 1, -0.5);
        assertFalse(broken.moving(1));
    }

    @Test
    public void closingZeroesAndTakesNothingMore() {
        drive(app, 1);
        hub.close();
        assertFalse(robot.moving(1));
        frame(app, 1, 0);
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
        frame(app, 1, 0);
        frame(app, 1, -0.5);
        assertFalse(robot.moving(1));
        drive(other, 1);
        assertEquals(Arrays.asList("1 yours"), other.states);
    }

    /** A control whose apply waits, to catch another thread in the middle of it. */
    private static final class Slow extends Robot {
        final CountDownLatch inside = new CountDownLatch(1);
        final CountDownLatch go = new CountDownLatch(1);

        @Override
        public GamepadResult applyGamepad(int id, GamepadState pad) {
            if (pad.leftStickY == 0) {
                return super.applyGamepad(id, pad);
            }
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
        frame(app, 1, 0);
        slow.calls.clear();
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
            drive(app, 1);
            // An answer to a ping must not wait either: the app takes a late one for a slow link.
            hub.receive(app, "{\"type\":\"ping\",\"t\":1}");
            assertTrue(app.types.contains("pong"));
            clock.pass(300);
            hub.watchGamepads();
            assertFalse(busy.moving(1));
            release(app, 1);
            drive(app, 1);
            release(app, 1);
            assertFalse(busy.moving(1));
            drive(app, 1);
            hub.remove(app);
            assertFalse(busy.moving(1));
        } finally {
            go.countDown();
            holder.join();
        }
    }
}
