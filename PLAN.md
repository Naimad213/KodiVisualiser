# KodiVisualizer plan

## Requirements from the user

- Define the typed WebSocket JSON protocol before application code. It is in this file, under "Protocol, version 1".
- Include a local mock WebSocket server.
- Draw architecture diagrams with the `diagram-design` skill and design the interface with the `impeccable` skill.
- Run all AI-written prose (README, docs, UI text, comments) through `humanizer` and `watermarks-remover`. Use only the deterministic cleanup of invisible characters from `watermarks-remover`: no model rewrite and nothing from its `stealer/` folder. Its hook stays in the default `check` mode.
- Borrow the math and reusable code from `../Visualizer-main` (Pedro Pathing visualizer, Svelte 5 and TypeScript, Apache 2.0). Keep LICENSE and NOTICE. Build the look from zero.
- Ship it as a dependency that other teams import onto their robots.

## Constraints

- `../Visualizer-main` has no git history. Treat it as read-only.
- Downloads are approved for the Android compile check only: an FtcRobotController clone in a scratch folder, SDK platform 30, build tools and Gradle libraries. A Google licence prompt is the user's to accept.
- Do not push, create a GitHub repository or publish.
- `C:\Users\oknvs` is itself a git repository. Run git only inside this folder's own repository.

## Goal

One tool that plans Pedro Pathing autonomous paths and also works like FTC Dashboard: it draws the robot live on the field and lets you change `@Config` values while code runs. Other FTC teams install it as a Gradle dependency.

## Acceptance criteria

1. A team adds one Maven repository line and one `implementation` line to FtcRobotController, puts `@Config` on a class, and the project builds. The APK contains the web app.
2. The browser app connects over WebSocket, draws pose and path telemetry on the field, and lists every supported `@Config` field (see "Java behaviour").
3. Editing a value in the browser changes the Java static field, and the app shows the stored value or the reason it was rejected.
4. The whole app can be exercised without a Control Hub, against a mock server and against the real Java server running on the desktop.
5. The protocol is typed and defined before application code. Java and TypeScript test the same JSON fixtures.
6. The app lets you plan paths, play them back, open and save `.pp` files and export Java code.
7. Prose written for this project (README, docs, UI text, comments) passes the `humanizer` rules and the invisible character cleanup from `watermarks-remover`.

## Non-goals for 0.1.0

Obstacles and the collision view, the optimizer, the pen tool, the curve-through generator, GIF and image export, multi-file overlays, onion layers, ruler and protractor, custom field and robot images, and the piecewise heading editor. Project files that use these still open, and saving keeps their data. OnBot Java classes and hot-reload tools are not supported. Phone layouts are not supported; laptop and tablet widths are.

## Starting point

- The logic comes from the Pedro Pathing visualizer copy at `../Visualizer-main` (Apache 2.0, Svelte 5 and TypeScript). LICENSE and NOTICE come with it, and NOTICE records the changes.
- The FTC SDK hooks follow FTC Dashboard (MIT): `@OnCreate`, `@WebHandlerRegistrar`, a `DexFile` scan for annotated classes, and NanoWSD. Source: `FtcDashboard.java` in `acmerobotics/ftc-dashboard`.
- FTC SDK on `master` is 12.0.0, compileSdk 30, minSdk 24, Java 8.
- Pedro Pathing is at 3.0.2. `Follower.pose()` returns the current pose. Coordinates are inches from the bottom-left corner, heading in radians, counterclockwise from +x.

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
  examples/                 sample OpMode with Pedro and @Config
  docs/                     install guide and diagrams
```

Two Java modules so that `core` can be tested and run on a desktop with no Android classes. Teams still add one dependency line; `core` arrives with it.

## Borrowed and new

Borrowed into `visualizer/src/core`, keeping the original folder names. This is the import closure of what version 0.1.0 uses, checked against the source:

- `types.ts`, `config/`, `io/`
- `model/commands.ts`, `model/curve.ts`, `model/mirror.ts`
- `sim/motionProfile.ts`, `sim/pose.ts`
- `utils/animation.ts`, `color.ts`, `filename.ts`, `headingInterpolation.ts`, `ids.ts`, `math.ts`, `normalize.ts`, `pathTraversal.ts`, `settingsPersistence.ts`, `timeCalculator.ts`
- `lib/codegen/`, `lib/scene/stroke.ts`
- `view/viewport.ts`, `view/fieldMap.ts`, `view/snap.ts`, `view/scene/svgPath.ts`
- `state/project.svelte.ts`, `state/editor.svelte.ts`, `state/playback.svelte.ts`
- the tests that cover these files, with their fixtures and golden output, and the field images. Image URLs become relative so the app works under `/kodi/`.

Three files are edited so that nothing outside this list is imported, and `io/project.ts` is edited to keep the `settings` block of files from before 2.0.0 (as `legacySettings`), which the original drops on save:

- `state/editor.svelte.ts`: remove the optimizer methods and the `optimizing` flag, the pen stroke state and `commitPenStroke`, and `curveThroughAll`. That drops its imports of `lib/optimizer`, `lib/pen` and `lib/toast`.
- `state/playback.svelte.ts`: remove overlays and collisions. That drops its imports of `state/overlays.svelte.ts` and `model/collision.ts`.
- `config/defaults.ts` and `view/fieldMap.ts`: relative image URLs.

Every component, the layout and the styling are new.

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

export interface Pose { x: number; y: number; heading: number }  // inches, inches, radians; all finite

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

`npm run mock` serves protocol 1 on `localhost:8030`: a robot driving a path with the borrowed motion math, sample `@Config` groups that cover every type, edits that change how it drives, and real error replies. `npm run dev` connects to it by default. The app derives the default address from the page host when the robot serves it, and the address can be edited.

## Interface

Designed with the `impeccable` skill. A connection bar (address, state, latency), the field with path editing and live overlay (robot, trail, robot-sent paths), a side panel with Path, Config and Telemetry tabs, and a playback bar. The Config tab groups fields by class, has search, applies a value on Enter or blur (toggles at once), and shows pending, saved and rejected states.

Architecture and message-flow diagrams are made with the `diagram-design` skill and live in `docs/`.

## Order of work

1. Protocol types, validators and fixtures.
2. Borrowed logic and its tests.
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
| Planner, automated | `npm test` | a project with obstacles, piecewise heading and waits survives open, edit and save with that data unchanged; playback duration and Java export match the golden files |
| Planner, by hand | built-in browser | add a path, drag its end point and a control point, change the heading type, undo and redo, play and scrub, save a `.pp`, reopen it, export Java |
| Prose | `node scripts/check-prose.mjs` over files written for this project | no invisible characters; `humanizer` pass recorded |
| Dependency | publish to a local Maven directory; in a scratch clone of FtcRobotController add the repository, the dependency and the sample OpMode; `gradlew assembleDebug` | build passes; APK has the classes and `assets/kodi` |

Not verifiable here: behaviour on a Control Hub (class scan, lifecycle hooks, asset serving) and downloading from GitHub Pages before it is published. The install guide ends with a checklist for both.

## Toolchain

Node 22, npm 11, Python 3.12. Android Studio is installed; the Android SDK has no platforms or build tools yet. `gradle` and `gh` are not on PATH, so Gradle runs through the wrapper (its files copied from the FtcRobotController clone) with Android Studio's bundled JDK. Android SDK platform 30 and build tools are downloaded for the dependency check. A Google licence prompt, if one appears, is for the user to accept.

## Risks

- The class scan and lifecycle hooks are only proven on a real robot.
- The interface covers less than the original visualizer at first.
- The user's home folder is itself a git repository. All git work stays inside this repository.
