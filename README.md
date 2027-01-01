# KodiVisualizer

KodiVisualizer draws your FTC robot on the BIOBUZZ field while code runs, lets you
change `@Config` values from the browser, and plans paths for the KodiPursuit
follower on the same field. You add it to your robot controller app as one Gradle
dependency.

![The app: the BIOBUZZ field with waypoints and the robot on the left, the path panel on the right](docs/app.png)

Version 2.1.1 builds into a clean FtcRobotController, and runs against the mock robot and against the same Java server on a computer.

## Add it to your robot

You only need the Gradle dependency. You do not need to clone or import this repository.

In `build.dependencies.gradle`:

```gradle
repositories {
    maven { url 'https://naimad213.github.io/KodiVisualiser/maven' }
}
dependencies {
    implementation 'io.github.naimad213:kodivisualizer:2.1.1'
}
```

Sync Gradle while your computer is connected to the internet (not the robot's Wi-Fi). To build the library from source, see [docs/install.md](docs/install.md).

### 1. Change values live with `@Config`

Put `@Config` on any class whose tuning values you want to adjust from the browser while an OpMode is running. Every `public static` non-`final` field shows up in the app's **Config** tab so you can change it on the fly without redeploying:

```java
import com.kodivisualizer.Config;

@Config
public class DriveTuning {
    public static double kP = 0.1;   // editable live in the browser
}
```

If your project already uses FTC Dashboard's `@Config` or Panels' `@Configurable`, those classes show up automatically too.

> [!TIP]
> The robot forgets live edits when it restarts. The **Your values** card in the **Config** tab keeps every changed value in your browser and writes it as Java: press **Copy code** and paste it into `setConstants()`. For KodiPursuit that is `KodiConfig.applyPursuitConstants(...)` and `KodiConfig.applyTolerance(...)` with your numbers filled in. After a restart the card can also send your own edits to the robot again.

### 2. Send the robot's pose and telemetry

Call `KodiVisualizer.startAt(x, y, heading)` once with where the robot starts on the field (in millimeters and degrees). Then send its pose and any telemetry values inside your loop:

```java
Point p = robot.pose();                       // KodiPursuit: mm and degrees
KodiVisualizer.poseFromStart(p.x, p.y, p.theta);
KodiVisualizer.put("lift", lift.position());
KodiVisualizer.update();                      // once per loop
```

If you use a different follower with field coordinates, call `KodiVisualizer.pose(x, y, headingRadians)` instead.

### 3. Open the dashboard

Deploy your code, connect your laptop to the robot's Wi-Fi, and open `http://192.168.43.1:8080/kodi`. A complete example OpMode is in [examples/KodiSample.java](examples/KodiSample.java).

## What you can do in the app

* Watch the robot, the trail it has driven and any path your code sends with
  `KodiVisualizer.path` or `pathFromStart`.
* Edit booleans, numbers, strings and enums, including fields inside objects and
  arrays, while the robot runs. A value shows as saved only after the robot
  confirms it. Classes marked with this library's `@Config`, FTC Dashboard's
  `@Config` or Panels' `@Configurable` all show up, so existing classes such as
  KodiPursuit's `KodiConfig` need no changes.
* See all changed values in one card, kept in the browser after a restart, and copy
  them as Java for `setConstants()`. Undo your own edits one by one or together.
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
  The field inverts to dark tiles in dark mode while keeping alliance colors.
* Mirror a whole path to the other alliance or to the other half of the field
  with one button each, so a path is drawn once.
* Save paths as `.kodi.json` files and export the Java calls for KodiPursuit.

The simulation is a port of the follower's own classes, checked against runs
recorded from them. The simulated drive has no inertia, battery sag or wheel slip,
so a real robot lags behind it.

Not in this version: curved paths, other seasons' fields, other path followers
and obstacle checks. OnBot Java classes are not supported, and
the layout needs a laptop or tablet.

## Drive with a controller from the browser

A game controller on your computer can stand in for gamepad 1 or 2 of the OpMode,
in the pit and on the bench. It does not replace the Driver Station or its stop
button, so keep the Driver Station within reach, and it is not for matches.

1. Lift the robot so its wheels are off the ground until you know what the sticks do.
2. Pair the controller with the computer by Bluetooth, or plug it in, and press a
   button on it. Browsers hide a controller until then.
3. Next to the OpMode buttons choose Gamepad 1 or 2 and press **Use controller**.
   You turn it on each time; the app never does it by itself.
4. Let go of the sticks and buttons once. Nothing moves before that, and it is
   needed again whenever an OpMode is initialized, started or stopped, also from
   the Driver Station.

The controller turns off when the app's window loses focus, when the controller
disconnects, when the connection ends, and on a bad link: when the robot takes more
than half a second to answer. The robot ignores values that arrive over 0.2 seconds
later than usual, and sets the gamepad to zero when none arrived in time for about
0.3 seconds. After any of these, press **Use controller** again. What neither can see:

* A toggle your robot code remembers, such as an intake that one press turns on,
  keeps running until you press Stop.
* When a Bluetooth controller loses power or goes out of range, the computer can take
  a few seconds to notice, and a stick held at that moment counts as still held.

Unplug the gamepads at the Driver Station first. One that is active there wins on its
own number, and one on the other number makes the browser's drop to zero briefly.

If the app says the browser does not let it read controllers, use Chrome or Edge.
The robot serves the app over plain `http`, where Firefox turns controllers off.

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

## Troubleshooting

If KodiVisualizer looks broken, shows overlapping controls, or displays an old layout in your regular browser window (especially when it works normally in an Incognito/Private window), the cause is almost always browser-side state:

### 1. A leftover Service Worker (most common on `localhost`)
If you previously ran another web app (such as a React PWA, Next.js build, or Vite preview) on the same `localhost` port, a background Service Worker can remain registered and serve stale files even after starting KodiVisualizer.

**How to fix:**
1. Open the KodiVisualizer tab and press `F12` to open DevTools.
2. Go to the **Application** tab.
3. In the left sidebar, select **Storage**, make sure **Unregister service workers** is checked, and click **Clear site data**.
4. Hard reload the page (`Ctrl + Shift + R`).

### 2. Aggressive CSS/JS browser cache
Your regular browser profile may be holding onto an older stylesheet or JavaScript bundle.

**How to fix:**
1. Open DevTools (`F12`) and go to the **Network** tab.
2. Check **Disable cache** at the top (keeps caching off while DevTools is open).
3. Right-click the browser refresh button and select **Empty Cache and Hard Reload**.

### 3. A browser extension injecting styles or blocking scripts
Extensions such as Dark Reader, ad blockers (e.g. uBlock Origin), font changers, or custom CSS injectors do not run in Incognito by default and can break the visualizer layout or dark theme.

**How to fix:**
1. Open `chrome://extensions` (or your browser's extensions page).
2. Disable styling, dark-mode, or privacy extensions for `localhost` or `192.168.43.1`, then refresh the page.

### 4. Saved `localStorage` or cookies corrupting UI state
Stored theme settings, robot addresses, or layout preferences from an older version can leave the UI in a bad state. Clicking **Clear site data** in step 1 automatically clears `localStorage` and cookies for that origin as well.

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
