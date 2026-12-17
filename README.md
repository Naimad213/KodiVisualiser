# KodiVisualizer

KodiVisualizer draws your FTC robot on the BIOBUZZ field while code runs, lets you
change `@Config` values from the browser, and plans paths for the KodiPursuit
follower on the same field. You add it to your robot controller app as one Gradle
dependency.

![The app: the BIOBUZZ field with waypoints and the robot on the left, the path panel on the right](docs/app.jpg)

Version 1.0.0 builds into a clean FtcRobotController, and runs against the mock robot and against the same Java server on a computer.

## Add it to your robot

In `build.dependencies.gradle`:

```gradle
repositories {
    maven { url 'https://naimad213.github.io/KodiVisualiser/maven' }
}
dependencies {
    implementation 'io.github.naimad213:kodivisualizer:1.0.0'
}
```

That address starts working once the project is published. Until then, build the
library yourself and point `url` at the folder (see [docs/install.md](docs/install.md)).

Mark the values you want to edit and report where the robot is:

```java
@Config
public class DriveTuning {
    public static double kP = 0.1;   // public, static and not final
}
```

```java
Point p = robot.pose();                       // KodiPursuit: mm and degrees
KodiVisualizer.poseFromStart(p.x, p.y, p.theta);
KodiVisualizer.put("lift", lift.position());
KodiVisualizer.update();                      // once per loop
```

Call `KodiVisualizer.startAt(x, y, heading)` once, with where the robot starts on
the field in millimeters and degrees. With another follower, send field coordinates
instead: `KodiVisualizer.pose(x, y, headingRadians)`.

Deploy, join the robot's Wi-Fi and open `http://192.168.43.1:8080/kodi`. A complete
OpMode is in [examples/KodiSample.java](examples/KodiSample.java).

## What you can do in the app

* Watch the robot, the trail it has driven and any path your code sends with
  `KodiVisualizer.path` or `pathFromStart`.
* Edit booleans, numbers, strings and enums, including fields inside objects and
  arrays, while the robot runs. A value shows as saved only after the robot
  confirms it. Classes marked with this library's `@Config`, FTC Dashboard's
  `@Config` or Panels' `@Configurable` all show up, so existing classes such as
  KodiPursuit's `KodiConfig` need no changes.
* See which values you changed, reset one or all of them, and copy the changes as
  Java lines, since an edit made while testing is lost when the robot restarts.
* Choose an OpMode, initialize it, start it and stop it from the app, with its
  status shown, like the Driver Hub.
* Place `goTo` waypoints and watch how the pursuit follower drives them, with its
  lookahead, braking and tolerances. Change any tuning value and the run updates.
* Calibrate on the Tune tab. Load the tuner's test paths (forward, strafe, turn,
  square), see the overshoot, sideways drift, turn overshoot and time with the same
  hints the on-robot tuner prints, and record a run from the robot to put its
  numbers beside the simulation. The Geometry tab and the field show how the
  follower picks the point it steers at.
* Tune the velocity filter. `kalmanQ` and `kalmanR` run through a port of the
  robot's Kalman filter, on a noisy simulated run or on speeds recorded from the
  robot, and a glide calculator turns a measured coast into `glideDecelFwd` or
  `glideDecelStrafe`. Plan values and the robot's can be copied either way.
* Switch between a light and a dark theme with the button in the top bar. It
  follows the system until you pick one, and the choice is kept in the browser.
  The field stays light in both.
* Mirror a whole path to the other alliance or to the other half of the field
  with one button each, so a path is drawn once.
* Save paths as `.kodi.json` files and export the Java calls for KodiPursuit.

The simulation is a port of the follower's own classes, checked against runs
recorded from them. The simulated drive has no inertia, battery sag or wheel slip,
so a real robot lags behind it.

Not in this version: curved paths, other seasons' fields, other path followers
and obstacle checks. OnBot Java classes are not supported, and
the layout needs a laptop or tablet.

## Before a match

Anyone on the robot's Wi-Fi can open the app and change values, as with FTC
Dashboard. Turn it off with `KodiVisualizer.setEnabled(false)` (the setting is kept
across restarts) or remove the dependency, and read the current Competition Manual.

## How it fits together

![The browser app talks to the library inside the robot controller app](docs/architecture.svg)

The app and the robot exchange JSON over a WebSocket on port 8030. The message
types are in [visualizer/src/protocol/messages.ts](visualizer/src/protocol/messages.ts),
with sample messages in [protocol/fixtures](protocol/fixtures) that both the
TypeScript and the Java tests read.

![Message flow: hello, config schema, telemetry, an edit and a reconnect](docs/protocol.svg)

## Development

You need Node 22 and, for the Java side, JDK 17 or newer and the Android SDK.

```sh
cd visualizer
npm ci
npm run mock      # a simulated robot on localhost:8030
npm run dev       # the app on localhost:5173, in a second terminal
npm run check && npm test && npm run build
```

From the repository root:

```sh
./gradlew :core:test                     # Java tests
./gradlew :core:runHarness               # the real server with a simulated loop
npm --prefix visualizer run check:robot  # check what a running server sends
```

| Folder | Contents |
|---|---|
| `visualizer/` | the web app (Svelte 5, TypeScript) and the mock robot |
| `core/` | Java 8: `@Config`, protocol and server, with no Android code |
| `kodivisualizer/` | Android library: SDK hooks, class scan and the packaged web app |
| `protocol/fixtures/` | sample messages shared by both test suites |

## Credits and license

Apache License 2.0, except the Kodikas Robotics name and logo, which belong to the
team. [NOTICE](NOTICE) lists the details.

* **KodiPursuit** by the Kodikas Robotics team is the follower this app plans and
  simulates. The pursuit simulation, the velocity filter and the tuning advice are
  ports of its classes.
* **[Pedro Pathing](https://pedropathing.com)** and its
  [Pedro Pathing Visualizer](https://github.com/Pedro-Pathing/Visualizer) came first.
  This app grew from the visualizer, and the BIOBUZZ field image, the viewport,
  snapping, undo history and playback clock are adapted from it under the Apache
  License 2.0. Thank you to the Pedro Pathing team and to the visualizer's authors.
* **FTC Dashboard** is the model for how the library hooks into the FTC SDK and for
  `@Config` tuning.
* **FTControl Panels**, by Lazar of team 19234 ByteForce, inspired the OpMode
  control and the list of changed values. Based on FTControl, bylazar.com:
  [ftcontrol/ftcontrol-panels](https://github.com/ftcontrol/ftcontrol-panels),
  [docs](https://ftcontrol.bylazar.com). No FTControl code was copied; the
  OpMode control and `@Configurable` support were written fresh against the public
  FTC SDK.
