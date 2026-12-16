# KodiVisualizer plan

## Requirements from the user

- Define the typed WebSocket JSON protocol before application code. It is in this file, under "Protocol, version 1".
- Include a local mock WebSocket server.
- Draw architecture diagrams with the `diagram-design` skill and design the interface with the `impeccable` skill.
- Run all AI-written prose (README, docs, UI text, comments) through `humanizer` and `watermarks-remover`. Use only the deterministic cleanup of invisible characters from `watermarks-remover`: no model rewrite and nothing from its `stealer/` folder. Its hook stays in the default `check` mode.
- Borrow a few helpers from the Pedro Pathing Visualizer (`../Visualizer-main`, Svelte 5 and TypeScript, Apache 2.0) and credit it. Keep LICENSE and NOTICE. Build the look from zero.
- Ship it as a dependency that other teams import onto their robots.

## Constraints

- `../Visualizer-main` has no git history. Treat it as read-only.
- Downloads are approved for the Android compile check only: an FtcRobotController clone in a scratch folder, SDK platform 30, build tools and Gradle libraries. A Google licence prompt is the user's to accept.
- Do not push, create a GitHub repository or publish.
- `C:\Users\oknvs` is itself a git repository. Run git only inside this folder's own repository.

## Change of 2026-12-15: calibration

The user asked for the visualizer to work for calibration as well, with the robot's Kalman filter, and for the arm values to go because the main visualizer has no arm or subsystem.

- The sample `ArmConfig` class in the Java harness and the `ArmConstants` group in the mock robot are removed, with their tests. The wire types they covered (`long`, strings, arrays, infinities) stay covered by the protocol tests and the Java config tests.
- `KF` is ported to `visualizer/src/pursuit/kalman.ts` and checked against the Java class on four Q and R pairs. The simulated robot now filters its velocity per axis like the robot does, so the predicted stop point lags as on the robot.
- A Tune tab joins the side panel. It loads the on-robot tuner's four test paths, measures the simulated run with ports of `PathMetrics`, `TuningAdvice` and `GlideAdvice` (checked against recorded Java results), and can record a run from the robot's telemetry to judge it the same way, from the pose it started at. A velocity filter chart shows a noisy simulated run, or speeds recorded from the robot, through the filter with the chosen Q and R. A glide calculator and plan-to-robot copying for the pursuit values complete it.
- The robot reports speeds as telemetry entries `rawSpeed` and `filteredSpeed` (mm/s), or the tuner's "Raw speed" and "Filtered speed" lines. Nothing changes in the Java library.
- The field draws the follower's working (the line A to B, the closest point, the point it steers at, the targetR circle) while the Geometry or Tune tab is open.
- Limits: the recorded-speed preview filters the speed, where the robot filters each direction, and holds each telemetry reading for the robot's 100 Hz steps. The simulation has no inertia, so glide cannot be calibrated in it, only on the robot.

## Change of 2026-12-16: Dashboard annotations and OpMode control

The user pointed to the FTControl Panels project and asked for `@Config` to work properly for live tuning, for OpMode selection to be added, and for the rest to stay. The choice made with the user: learn from Panels and write fresh code (its licence is non-commercial and requires the licence to travel with copied code, which would not fit this Apache 2.0 repository), and credit FTControl in the README and NOTICE.

- Finding: KodiPursuit's `KodiConfig` uses FTC Dashboard's `@Config`, which the library ignored, so the Config tab would have been empty on the user's robot. `ConfigAnnotations` now recognises, by class name and with no dependency, this library's `@Config`, Dashboard's `@Config`, and Panels' `@Configurable` (with its `@IgnoreConfigurable` on classes and fields). A name in the annotation's `value` is used as the group name.
- Protocol 1 gains messages, so older apps and robots keep working with each other: `opMode` (app to robot: `init` with a name, `start`, `stop`, each with a request id), `opModes` (robot to app: the list and the active OpMode's name and status `INIT`, `RUNNING` or `STOPPED`, sent on hello and after every change) and `opModeResult`. New error codes: `unknown_opmode`, `bad_state`, `unsupported`. Fixtures are shared by both test suites.
- The hub checks the rules itself: init needs a listed name and a stopped robot, start needs an initialised OpMode, stop is always allowed. It calls the OpMode control outside its lock, because the SDK may call back while it waits.
- The Android module implements `OpModeControl` with the SDK's `OpModeManagerImpl`, `RegisteredOpModes` and the manager's notifications, and attaches again whenever the robot restarts through `@OnCreateEventLoop`. The SDK's idle OpMode counts as stopped. The harness and the mock robot have stand-ins.
- The app shows an OpMode bar under the top bar when the robot sends its OpModes: a grouped list, the status, Init, Start and Stop. In the Config tab it shows the values changed since the connection began with Copy as Java and Reset all, and a reset button on each changed value.
- Not verified: anything on a Control Hub, including the OpMode calls against a real OpModeManager.

## Change of 2026-12-10: millimeters everywhere

At the user's request every length is in millimeters. This replaces "inches" wherever the text below still says it:

- The field is 3594.1 mm square (141.5 in). Protocol `pose` and `path` points, `KodiVisualizer.pose`, `.path` and `.startAt`, the start pose and the robot size are all millimeters. Headings are unchanged.
- `poseMm` and `pathMm` are renamed `poseFromStart` and `pathFromStart`, since every method now takes millimeters.
- The frame formulas lose their `/ 25.4`: `fieldX = sx + x cos(h-90) + y cos h`, `fieldY = sy + x sin(h-90) + y sin h`.
- Path files are version 2. A version 1 file has its start pose and robot size converted from inches when it is opened.
- The protocol stays version 1: nothing built before this change was published or put on a robot.

## Change of 2026-12-10: the planner follows KodiPursuit

After version 0.1.0 was built, the user asked for the app to work only on the BIOBUZZ field and for the robot's movement to follow their own pure pursuit follower (`KodiPursuit`). Two choices were confirmed by the user: the planner is waypoints only, and the simulation starts from the tuning values in their tests. This section and the passages marked "(changed)" replace the curve planner described by the first approved plan: the app plans KodiPursuit waypoints only. The protocol, the Java server, live telemetry and `@Config` tuning are unchanged.

### Source of truth

The follower in `C:\Users\oknvs\AndroidStudioProjects\KodiPursuit`, read only: `PursuitController`, `PursuitParams`, `KodiPID`, `PursuitMath` (`followPoint`, `mecanumMix`, `fieldToRobot`, `robotToField`) and `MotionMath.glide`. Its `KodiConfig` values are all 0 on purpose, so the app starts from `TestParams.tuned()`: `targetR` 350, `targetT` 1.5, `hV vV` 0.7, `hA vA` 1.0, `hBr vBr` 300, `rV` 0.3, `rA` 0.5, `rBr` 30, `toleranceXY` 30, `toleranceR` 3, `timeoutSec` 10, glide decelerations 2000 and 3000, `kalmanQ` 0.1, `kalmanR` 1. The two filter values are editable, saved and exported with the rest, but the filter is not simulated.

### Frames and units

- The field is 3594.1 mm square (141.5 in), origin bottom left, heading counterclockwise from +x. (units changed)
- A path has a start pose on the field (millimeters, degrees) and waypoints in the **robot's start frame**: x millimetres to the robot's right, y millimetres forward, heading in degrees counterclockwise from the start heading, or empty for "keep the heading target". These are exactly the arguments of `goTo`.
- **Two heading conventions.** The field counts headings from +x. The follower counts from its own +Y: in `PursuitMath.robotToField`, heading 0 faces +Y with +X to the right. The follower's frame is the robot's frame at the start, where its localization reads `(0, 0, 0)` (as in `AutoTemplate`). So a follower heading `theta` is field heading `h + theta`, where `h` is the field heading the robot starts with, and the follower's whole frame is the field frame turned by `h - 90`.
- With start `(sx, sy, h)`: `fieldX = sx + x cos(h-90) + y cos h`, `fieldY = sy + x sin(h-90) + y sin h`. (units changed) At `h = 90` this is `sx + x, sy + y`; at `h = 0` (facing +x) the robot's right is field -y. Waypoint headings and `poseFromStart` headings are `theta` and need no other conversion; exported `goTo` calls use the stored numbers unchanged. `protocol/fixtures/frames.json` holds the app and the library to the same cases. A team whose localization starts at another pose must convert it to this frame first; the guide says so.

### Port and simulation

- `visualizer/src/pursuit/` ports the five classes above to TypeScript without changing their behaviour.
- The simulated drive follows the real `KodiMecanumDrive`, not the simpler model in the follower's tests: field power is turned into the robot frame (`fieldToRobot`) and mixed by `mecanumMix`, which scales the wheels when they would pass 1. The motion is read back from the wheels as `strafe = (fl - bl - fr + br) / 4`, `forward = (fl + bl + fr + br) / 4`, `turn = (fl + bl - fr - br) / 4` (clockwise), times 1200 mm/s and 400 deg/s (the figures the follower's tests use), with no inertia. Steps of 10 ms, at most 60 s. The Kalman velocity filter is not simulated; the glide prediction uses the simulated velocity.
- The port is compared, step by step, with runs recorded from the Java classes themselves (`visualizer/test/golden/pursuit.json`): a small program compiled against copies of the classes, using the drive model above, so the same model runs on both sides. One recorded run turns and drives at full power, where the mix matters.

### The planner

- Place, drag, reorder and delete waypoints; set the start pose; edit every pursuit value and the drive figures; play the run. Playback shows the simulated robot, the path it actually drives, the predicted stop point, and how the run ended (`FINISHED`, `TIMED_OUT`, `NOT_TUNED`, or still running at 60 s).
- Files are `.kodi.json`: `{format: "kodi-path", version: 2, start, waypoints, pursuit, drive}`; version 1 stored the start and robot size in inches. Keys the app does not know are written back unchanged.
- Export writes Java for KodiPursuit: the `KodiConfig.setPursuitConstants` and `setTolerance` calls, `goTo(...).execute()`, and the `KodiVisualizer.startAt` line.

### Library and mock

- `KodiVisualizer.startAt(xMm, yMm, headingDegrees)`, `.poseFromStart(xMm, yMm, headingDegrees)` and `.pathFromStart(id, points)` convert KodiPursuit coordinates to field coordinates with the formula above, so a team does not do it by hand. `pose` and `path` take field millimeters. (units and names changed)
- The mock robot drives a BIOBUZZ route with the same port. Its Config tab has a `KodiConfig` group with the follower's field names, and editing them changes how it drives. It keeps a second group that covers the other wire types.

### Removed

Bezier curves, heading modes, `.pp` files, the earlier Java and Kotlin export, the other field images, and the borrowed model, motion, project-file and code generation code with its tests. Git history keeps them. What is still borrowed: the field image, the viewport and snapping helpers, the undo history and the playback clock.

## Goal

One tool that plans waypoint paths for the team's pure pursuit follower on the BIOBUZZ field (changed) and also works like FTC Dashboard: it draws the robot live on the field and lets you change `@Config` values while code runs. Other FTC teams install it as a Gradle dependency.

## Acceptance criteria

1. A team adds one Maven repository line and one `implementation` line to FtcRobotController, puts `@Config` on a class, and the project builds. The APK contains the web app.
2. The browser app connects over WebSocket, draws pose and path telemetry on the field, and lists every supported `@Config` field (see "Java behaviour").
3. Editing a value in the browser changes the Java static field, and the app shows the stored value or the reason it was rejected.
4. The whole app can be exercised without a Control Hub, against a mock server and against the real Java server running on the desktop.
5. The protocol is typed and defined before application code. Java and TypeScript test the same JSON fixtures.
6. (changed) The app lets you plan waypoint paths on the BIOBUZZ field, play them back as the KodiPursuit follower would drive them, open and save `.kodi.json` files and export Java for KodiPursuit.
7. Prose written for this project (README, docs, UI text, comments) passes the `humanizer` rules and the invisible character cleanup from `watermarks-remover`.

## Non-goals for 0.1.0

(changed) Curved paths, other seasons' fields, other path followers, obstacle or collision checks, and simulating motor inertia, battery sag or wheel slip. The Kalman filter is simulated since the calibration change. OnBot Java classes and hot-reload tools are not supported. Phone layouts are not supported; laptop and tablet widths are.

## Starting point

- (changed: see the 2026-12-10 section) The remaining borrowed code comes from the Pedro Pathing Visualizer (Apache 2.0, Svelte 5 and TypeScript). LICENSE and NOTICE come with it, NOTICE records the changes, and the README credits Pedro Pathing.
- The FTC SDK hooks follow FTC Dashboard (MIT): `@OnCreate`, `@WebHandlerRegistrar`, a `DexFile` scan for annotated classes, and NanoWSD. Source: `FtcDashboard.java` in `acmerobotics/ftc-dashboard`.
- FTC SDK on `master` is 12.0.0, compileSdk 30, minSdk 24, Java 8.
- KodiPursuit reports `pose()` in millimeters from where the robot started, heading in degrees, counterclockwise. The library takes field millimeters and radians, or the start frame through `poseFromStart`. (changed)

## Layout

```
KodiVisualizer/
  protocol/fixtures/        JSON samples shared by TypeScript and Java tests
  visualizer/               Svelte 5, TypeScript, Vite
    src/protocol/           message types and validators
    src/core/               borrowed logic, same internal folders as the original
    src/live/               connection and live state
    src/view/               new interface
    mock/                   Node mock robot server
    test/
  core/                     pure Java 8 library: annotation, reflection, protocol, server
  kodivisualizer/           Android library: SDK lifecycle, class scan, assets
  settings.gradle, build.gradle, gradlew
  .github/workflows/        test on push, publish on version tag
  examples/                 sample OpMode with KodiPursuit and @Config
  docs/                     install guide and diagrams
```

Two Java modules so that `core` can be tested and run on a desktop with no Android classes. Teams still add one dependency line; `core` arrives with it.

## Borrowed and new

(changed) Still borrowed from the Pedro Pathing visualizer, under `visualizer/src/lib`: `view/viewport.ts`, `view/snap.ts`, `view/scene/svgPath.ts` (`polylinePath`), `utils/animation.ts`, `utils/math.ts`, `state/project.svelte.ts` (undo history, made generic) and the BIOBUZZ field image. LICENSE and NOTICE stay, and NOTICE records the changes. `visualizer/src/pursuit` is a port of the user's own KodiPursuit classes. Every component, the layout and the styling are new.

## Protocol, version 1

These types are written before any application code. They are copied to `visualizer/src/protocol/messages.ts`, which is the reference from then on. Each message is one JSON text frame holding one object with a `type`.

```ts
export const PROTOCOL_VERSION = 1;
export const DEFAULT_PORT = 8030;

export type FieldType = 'boolean' | 'int' | 'long' | 'float' | 'double' | 'string' | 'enum';

/** `long` is a decimal string. Non-finite `float` and `double` are "NaN", "Infinity" or "-Infinity". */
export type WireValue = boolean | number | string | null;

export interface ConfigField {
  id: string;          // opaque to the app
  path: string[];      // display only: ["PID", "kP"] or ["positions", "2"]
  type: FieldType;
  value: WireValue;
  options?: string[];  // enum only
  min?: number;        // int only (byte and short ranges)
  max?: number;
}

export interface ConfigGroup { id: string; name: string; fields: ConfigField[] }

export interface Pose { x: number; y: number; heading: number }  // field millimeters, millimeters, radians; all finite

export interface TelemetryEntry { key: string; value: string }

export interface RobotPath { id: string; points: [number, number][] }

export type ErrorCode =
  | 'unknown_field' | 'bad_type' | 'out_of_range' | 'bad_option'
  | 'apply_failed' | 'stale_schema' | 'bad_message' | 'protocol_mismatch';

export interface ProtocolError { code: ErrorCode; message: string }

export type ClientMessage =
  | { type: 'hello'; protocol: number }
  | { type: 'ping'; t: number }
  | { type: 'patchConfig'; requestId: number; revision: number; id: string; value: Exclude<WireValue, null> };

export type ServerMessage =
  | { type: 'hello'; protocol: number; server: string; version: string }
  | { type: 'pong'; t: number }
  | { type: 'configSchema'; revision: number; groups: ConfigGroup[] }
  | { type: 'configValues'; revision: number; values: { id: string; value: WireValue }[] }
  | { type: 'patchResult'; requestId: number; id: string; ok: true; value: WireValue }
  | { type: 'patchResult'; requestId: number; id: string; ok: false; error: ProtocolError }
  | { type: 'telemetry'; seq: number; timeMs: number; pose?: Pose; entries: TelemetryEntry[] }
  | { type: 'path'; paths: RobotPath[] }   // replaces the whole set
  | { type: 'error'; code: ErrorCode; message: string };
```

Session order: the app sends `hello`; the robot answers `hello`, `configSchema` and the current `path`; telemetry follows. A client that has not said `hello` gets nothing and cannot patch. A version mismatch gets `error protocol_mismatch` and a close.

Rules both sides follow:

- `string` and `enum` values may be `null` when read. A patch may not send `null`.
- A `configValues` message whose `revision` differs from the current schema's is ignored.
- `patchConfig.revision` is the revision of the schema the user was looking at. The robot first walks the config tree again, so a change made by robot code since the last walk raises the revision, and then rejects a patch whose revision differs with `stale_schema`. The walk, the check and the write happen under one lock.
- A patch is applied by the connection's reader thread as it arrives. The robot queues no patches, so a disconnect leaves nothing to discard. The app drops its pending patches when the connection ends.
- A receiver ignores fields it does not know. A message with an unknown `type` or a wrong field type is dropped by the app and answered with `error bad_message` by the robot. The robot also answers `bad_message` to a message nested more than 8 levels deep.
- The app pings every second and reconnects with growing delays (0.5 s up to 5 s). On reconnect it replaces all config state and drops pending patches, so a stale edit is never replayed.

## Java behaviour

Annotation: `com.kodivisualizer.Config`, on a class, with an optional display name. The group id is the binary class name, so two classes with the same simple name stay separate.

Which fields appear:

- `public static` and not `final`.
- `boolean`, `byte`, `short`, `int`, `long`, `float`, `double` and their boxed types, `String`, enums. `char` and `Character` are not supported: they are skipped and logged like any other unsupported type.
- Arrays of supported types, and objects whose class is outside `java.`, `javax.`, `android.` and `kotlin.`. Their public, non-static, non-final, non-transient fields become leaf fields. Depth limit 4, with cycle detection.
- Anything else is skipped and logged once.

The server walks the tree again every 250 ms. If the set of ids changes (an array was resized, an object replaced with `null`), it raises `revision` and resends the schema. Otherwise it sends only changed values. A patch is applied by looking up the id in the current tree. Names sent by a client are never resolved by reflection.

Robot code does not take the server's lock, so it can replace an array or a config object while a patch is being written. After writing, the server resolves the id again from the static field and compares every object on the way, by reference. If any differs, the write went to a detached object: the server tries to put the previous value back into that object, skipping this if the field there no longer holds the value the server wrote, and answers `apply_failed` ("replaced while writing, try again"). Otherwise the result carries the value read back through that second path.

What this does and does not promise, stated in the guide: without a lock that robot code also takes, no write from another thread is atomic with robot code. `ok` means the active config held the value just after the write. `apply_failed` after a replacement means the edit did not reach the config the robot holds now. It promises nothing about the old object: robot code may have read the new value from it, and the restore is best effort, since it cannot tell the server's write from a robot write of the same value and would then overwrite that too. Robot code that replaces or reassigns a config value afterwards overrides the edit, and the next `configValues` shows what the robot holds. Teams are told to change values inside config objects instead of replacing the objects while an OpMode runs. This is the same class of limit FTC Dashboard has, which also writes without a lock.

Writes happen on a server thread, so Java's memory model matters:

- The server writes a `volatile` counter after each patch and `KodiVisualizer.update()` reads it. Robot code that calls `update()` in its loop is therefore guaranteed to see a patched value after the first `update()` that follows the write, including array elements and nested fields.
- In the other direction `update()` writes a second `volatile` counter that the config walk reads first, so the walk sees values robot code wrote before that `update()`.
- Without `update()`, a field needs to be `volatile` for the same guarantee. A plain field is usually seen on the next loop, as with FTC Dashboard, but Java does not promise it. The install guide says both.

Telemetry API: `KodiVisualizer.pose(x, y, heading)`, `.put(key, value)`, `.path(id, points)`, `.clearPaths()`, `.update()`. `update()` never blocks: it publishes a snapshot, and a sender sends at most one every 50 ms. Each client has its own writer thread. Telemetry is latest-wins; control messages are queued in order; a client whose control queue overflows is closed.

Server: NanoWSD on port 8030 with a 70 s read timeout, so a throttled background tab is not dropped. Incoming frames over 64 KiB are rejected.

Origin check, applied before the WebSocket upgrade:

- no `Origin` header (not a browser): allowed;
- `localhost`, `127.0.0.1` or `[::1]` on any port: allowed;
- the robot's own page: the origin host is a private IPv4 literal, equals the host the socket was opened on, and uses port 8080;
- everything else: refused. Requiring an IP literal also blocks DNS rebinding.

Anyone on the robot's Wi-Fi can still connect, the same as FTC Dashboard.

`KodiVisualizer.setEnabled(false)` stops the server and stops serving the page, and the choice is saved across restarts. The guide says to disable it or remove the dependency for matches and to check the current Competition Manual.

Android module: `@OnCreate` starts the server and scans for `@Config` on a background thread. `@WebHandlerRegistrar` serves `assets/kodi` under `/kodi/` on port 8080 and redirects `/kodi` to `/kodi/`.

## Publishing

- Coordinates: `io.github.naimad213:kodivisualizer:0.1.0`, plus `io.github.naimad213:kodivisualizer-core:0.1.0`.
- FTC SDK artifacts are `compileOnly`. `nanohttpd-websocket:2.3.1` is a dependency with NanoHTTPD excluded, because the SDK provides it. Gson is `compileOnly` too: `RobotCore` 12.0.0 ships `gson-2.8.0.jar` inside its AAR, so a Gson dependency of ours would give every team duplicate classes. Only the Gson 2.8.0 API is used, and tests run against 2.8.0.
- Gradle `maven-publish` writes to a local directory. A GitHub Actions workflow publishes that directory to GitHub Pages on a `v*` tag.
- Gradle copies `visualizer/dist` into the AAR assets and fails with a clear message if the web build is missing.
- Creating the GitHub repository, enabling Pages and pushing are not part of this build.

## Mock server

(changed) `npm run mock` serves protocol 1 on `localhost:8030`: a robot driving a BIOBUZZ route with the ported pursuit follower, a `KodiConfig` group and a group covering the other types, edits that change how it drives, and real error replies. `npm run dev` connects to it by default. The app derives the default address from the page host when the robot serves it, and the address can be edited.

## Interface

Designed with the `impeccable` skill. A connection bar (address, state, latency), the BIOBUZZ field with waypoint editing and live overlay (robot, trail, robot-sent paths), a side panel with Path, Config and Telemetry tabs, and a playback bar. (changed) The Config tab groups fields by class, has search, applies a value on Enter or blur (toggles at once), and shows pending, saved and rejected states.

Architecture and message-flow diagrams are made with the `diagram-design` skill and live in `docs/`.

## Order of work

1. Protocol types, validators and fixtures.
2. Borrowed logic and its tests. (changed: later replaced by the pursuit port)
3. Mock server.
4. Java `core`, tests and desktop harness.
5. Interface.
6. Android module, publishing, sample OpMode, dependency proof.
7. Docs, diagrams, prose pass.
8. Fresh Codex inspection, fixes, final proof run.

Commits are local to this repository. Nothing is pushed.

## Verification

| Check | Command | Expected |
|---|---|---|
| Types | `npm run check` in `visualizer/` | no errors |
| Unit tests | `npm test` in `visualizer/` | borrowed tests, fixture tests, live-state and mock tests pass |
| Web build | `npm run build` | `dist/` produced |
| Java core | `gradlew :core:test` | fixtures, nested, array, enum, `final` skipped, bad patch, origin and slow-client tests pass |
| Both halves | `gradlew :core:runHarness`, then the browser app against it | connect, patch, telemetry work |
| Browser | built-in browser against the mock | robot moves; patch acknowledged and behaviour changes; bad value rejected; stop and restart the mock to see disconnect and reconnect; screenshots at laptop and tablet widths |
| Pursuit port (changed) | `npm test` | the port matches the runs recorded from the Java classes: same status and step count, poses and powers within 0.000001 |
| Planner, automated (changed) | `npm test` | field and robot frames convert both ways; a file keeps unknown keys through open, edit and save; exported Java matches a golden file |
| Planner, by hand (changed) | built-in browser | add and drag waypoints, set a heading, change a tuning value, undo and redo, play and scrub, save, reopen, export Java |
| Prose | `node scripts/check-prose.mjs` over files written for this project | no invisible characters; `humanizer` pass recorded |
| Dependency | publish to a local Maven directory; in a scratch clone of FtcRobotController add the repository, the dependency and the sample OpMode; `gradlew assembleDebug` | build passes; APK has the classes and `assets/kodi` |

Not verifiable here: behaviour on a Control Hub (class scan, lifecycle hooks, asset serving) and downloading from GitHub Pages before it is published. The install guide ends with a checklist for both.

## Toolchain

Node 22, npm 11, Python 3.12. Android Studio is installed; the Android SDK has no platforms or build tools yet. `gradle` and `gh` are not on PATH, so Gradle runs through the wrapper (its files copied from the FtcRobotController clone) with Android Studio's bundled JDK. Android SDK platform 30 and build tools are downloaded for the dependency check. A Google licence prompt, if one appears, is for the user to accept.

## Risks

- The class scan and lifecycle hooks are only proven on a real robot.
- The interface covers less than the original visualizer at first.
- The user's home folder is itself a git repository. All git work stays inside this repository.
