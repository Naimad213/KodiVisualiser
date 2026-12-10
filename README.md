# KodiVisualizer

KodiVisualizer draws your FTC robot on the field while code runs, lets you change
`@Config` values from the browser, and plans Pedro Pathing autonomous paths on the
same field. You add it to your robot controller app as one Gradle dependency.

![The app: the field with the robot and its path on the left, config values on the right](docs/app.jpg)

Version 0.1.0 has not been published or tried on a Control Hub yet. It builds into
a clean FtcRobotController, and it runs against the mock robot and against the same
Java server on a computer.

## Add it to your robot

In `build.dependencies.gradle`:

```gradle
repositories {
    maven { url 'https://naimad213.github.io/KodiVisualizer/maven' }
}
dependencies {
    implementation 'io.github.naimad213:kodivisualizer:0.1.0'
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
follower.update();
Pose pose = follower.pose();
KodiVisualizer.pose(pose.x(), pose.y(), pose.heading());
KodiVisualizer.put("lift", lift.position());
KodiVisualizer.update();          // once per loop
```

Deploy, join the robot's Wi-Fi and open `http://192.168.43.1:8080/kodi`. A complete
OpMode is in [examples/KodiSample.java](examples/KodiSample.java).

## What you can do in the app

* Watch the robot, the trail it has driven and any path your code sends with
  `KodiVisualizer.path`.
* Edit booleans, numbers, strings and enums, including fields inside objects and
  arrays. A value shows as saved only after the robot confirms it.
* Draw paths with Bezier control points, set how the heading changes, play them
  back, open and save `.pp` files, and export Java or Kotlin.

Not in this version: obstacles and collision checks, the path optimizer, the pen
tool, GIF export, several files at once, the ruler and protractor, custom field
images and editing piecewise headings. A file that uses any of these still opens,
and saving it keeps that data. OnBot Java classes are not supported, and the layout
needs a laptop or tablet.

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

Apache License 2.0. The path model, motion math, code export and field images come
from the Pedro Pathing Visualizer. The way the library hooks into the FTC SDK
follows FTC Dashboard. [NOTICE](NOTICE) lists the details.
