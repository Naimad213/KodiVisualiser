# Install KodiVisualizer

You need a FtcRobotController project on FTC SDK 12.0.0, with Android Studio. The
app plans and simulates paths for KodiPursuit (it grew from the Pedro Pathing
Visualizer, credited in the [README](../README.md#credits-and-license)); the library itself depends on
nothing but the FTC SDK.

## 1. Add the dependency

Open `build.dependencies.gradle` in the root of your FtcRobotController and add one
repository and one dependency:

```gradle
repositories {
    maven { url 'https://naimad213.github.io/KodiVisualiser/maven' }
}
dependencies {
    implementation 'io.github.naimad213:kodivisualizer:2.1.1'
}
```

Sync Gradle while your computer is on the internet, not on the robot's Wi-Fi.

### Building from source (optional)

If you are modifying KodiVisualizer itself and want to test local changes before publishing, build the library into a folder on your computer:

```sh
cd KodiVisualiser
npm --prefix visualizer ci
npm --prefix visualizer run build
./gradlew publishAllPublicationsToKodiRepository
```

Then use that folder as the repository, with forward slashes also on Windows:

```gradle
maven { url 'C:/path/to/KodiVisualiser/build/maven' }
```

## 2. Mark values to edit

Put `@Config` on a class. Its `public static` fields that are not `final` appear in
the app's Config tab.

```java
import com.kodivisualizer.Config;

@Config
public class DriveTuning {
    public static double kP = 0.1;
    public static boolean fieldCentric = true;
    public static int[] liftPositions = {0, 400, 900};
}
```

Supported: `boolean`, `byte`, `short`, `int`, `long`, `float`, `double`, their boxed
types, `String`, enums, arrays of these, and your own objects with public fields, up
to four levels deep. `char` and library collections such as lists are skipped, and
the robot log says why.

Your code reads the value the next time it uses the field. Java only guarantees that
for a plain field if your loop calls `KodiVisualizer.update()`, or if the field is
`volatile`.

Change values inside your config objects rather than replacing the objects while an
OpMode runs. An edit that lands on a replaced object is reported as failed.

If your classes already use FTC Dashboard's `@Config` (KodiPursuit's `KodiConfig`
does) or Panels' `@Configurable`, they show up in the Config tab as they are. Both
are recognised by name, so nothing extra is added to your app. A field can be left
out with Panels' `@IgnoreConfigurable`.

The app also lists the robot's OpModes under the top bar. Pick one, press Init,
then Start, and Stop to end it. The SDK's own "Test Gamepad" and "Test Hardware" are
in the Utility group. Starting an OpMode from the app runs the robot's
motors just as the Driver Station does, so check that the area is clear first.
The page has no password, like FTC Dashboard, so use it on the robot's own Wi-Fi.

## 3. Send the robot's position

With KodiPursuit's `KodiRobot`, `robot.update()` already calls `KodiVisualizer.poseFromStart(...)`, sends `rawSpeed`, `filteredSpeed`, and `pathStatus`, and calls `KodiVisualizer.update()` automatically—just set `.startPose(900, 300, 90)` on `KodiRobot.Builder`.

If you use the lower-level classes without `KodiRobot` (`Point` and `MotionState` are in `org.firstinspires.ftc.teamcode.kodi.utils`,
`KodiRobot` in `...kodi.wrappers`, `MyRobot` in `...templates`):

```java
// Once: where the robot starts on the field, in millimeters, and which way it faces,
// in degrees counterclockwise from +x. 90 is "up the field".
KodiVisualizer.startAt(900, 300, 90);

// In your loop:
Point p = robot.pose();
KodiVisualizer.poseFromStart(p.x, p.y, p.theta);
KodiVisualizer.update();
```

This assumes your localization reads `(0, 0, 0)` at the start, as in
`AutoTemplate`. The app's exported code includes the `startAt` line.

For a position you already have in field coordinates, send millimeters:

```java
KodiVisualizer.pose(xMm, yMm, headingRadians);
KodiVisualizer.update();
```

Field coordinates are millimeters from the bottom left corner, heading in radians,
counterclockwise from +x. Add `KodiVisualizer.put("status", status)` for any value
you want to read in the Telemetry tab. To tune the velocity filter from a real
run, also send the speeds in mm/s, raw and filtered:

```java
KodiVisualizer.put("rawSpeed", Math.hypot(motion.vx, motion.vy));
KodiVisualizer.put("filteredSpeed", Math.hypot(motion.fvx, motion.fvy));
```

The tuner's "Raw speed" and "Filtered speed" lines are read too. On the Tune tab,
press Record, run a test, press Stop, and the Velocity filter chart can show the
recording. To draw the path your code is following,
use `path` for field coordinates or `pathFromStart` for the start frame:

```java
KodiVisualizer.pathFromStart("auto", new double[][] {{0, 0}, {0, 700}, {900, 750}});
```

## 4. Open the app

Deploy, connect your laptop to the robot's Wi-Fi and open
`http://192.168.43.1:8080/kodi`. The app connects to the robot by itself. With a
Control Hub on another address, use that address in place of `192.168.43.1`.

## Turning it off

`KodiVisualizer.setEnabled(false)` stops the server and the web page. The robot
controller app remembers this until you call `setEnabled(true)`. Turn it off or
remove the dependency for matches, and read the current Competition Manual.

## If something does not work

| What you see | What to check |
|---|---|
| The page does not load | The robot controller app was restarted after deploying, and you are on its Wi-Fi |
| "Reconnecting" at the top | The address in the box is the robot's, and nothing else uses port 8030 |
| No values in Config | The class has `@Config`, and its fields are `public static` and not `final` |
| The robot did not send its OpModes | The robot has the newest KodiVisualizer, and its app was restarted after the install |
| No OpMode bar at all, in 2.1.0 or older | SDK 12's two `@Utility` OpModes hide it. Update, or add `@Disabled` to both |
| The controller is "not in use" | A Driver Station controller holds that gamepad. Unplug it there, or use the other one |
| Pose does not move | Your loop calls `pose` and then `update` |

The robot log has lines starting with `KodiVisualizer` for anything it could not do.

## Not yet verified

These need a Control Hub or a clean project, and nobody has run them yet.

On a Control Hub:

- [ ] The app starts with the dependency added, and the log has no KodiVisualizer errors
- [ ] `http://192.168.43.1:8080/kodi` loads the app
- [ ] Classes with `@Config` appear in the Config tab
- [ ] An edit changes how a running OpMode behaves
- [ ] The robot's pose follows the real robot
- [ ] A KodiPursuit run on the robot matches the simulated run closely enough to plan with
- [ ] The OpMode bar lists every OpMode, and Init, Start and Stop work from it
- [ ] Stop in the app stops the wheels at once, also with no Driver Station connected
- [ ] A controller in the browser drives a linear OpMode and an iterative one
- [ ] The wheels stop within half a second when Wi-Fi drops while a stick is held
- [ ] A stick held in the browser moves nothing when Start is pressed on the Driver Station
- [ ] `setEnabled(false)` stops the page and the server, also after a restart

After publishing to GitHub Pages:

- [ ] A clean FtcRobotController builds with the `https://` repository line
- [ ] An older version still resolves after a newer one is published

## For maintainers: publishing

1. Push your changes to the GitHub repository `Naimad213/KodiVisualiser`. Its name
   is spelled with an s, while the library is `kodivisualizer` with a z.
2. Set `version` in `build.gradle` and `VERSION` in `KodiVisualizer.java`, then push
   a tag with the same number, such as `v0.1.0`. The Publish workflow adds that
   version to the `gh-pages` branch.
3. In the repository's settings, turn on GitHub Pages for the `gh-pages` branch.

The workflow refuses to overwrite a version that is already there.
