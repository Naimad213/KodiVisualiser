# Plan review log

## Setup, 2026-12-10

- Loop: claudex-loop 2.1.0, full mode.
- Planner and builder: Claude (Claude Code session). Plan reviewer and final inspector: Codex CLI 0.175.0, model and effort from the CLI's own configuration.
- Plan: PLAN.md. Log: PLAN-REVIEW-LOG.md.
- Limits: 5 plan review rounds, 2 build fix rounds, 2 inspection rounds. Inspection is on.
- Authorization: the user asked for the build and approved the plan in plan mode on 2026-12-10, including downloads for the Android compile check. Pushing and publishing are not authorized.

## Plan review, round 1, 2026-12-10

Reviewer: Codex CLI 0.175.0, read-only. The CLI default model on this PC resolved to `gpt-6-luna`.

Two attempts before this one ended BLOCKED and do not count as review rounds:

1. No file could be read. This PC has no `~/.codex/config.toml`, so every command in read-only mode was "rejected: blocked by policy". The coordinator now adds `-c windows.sandbox="unelevated"` to each Codex call, through a small wrapper around the claudex-loop runner. Checked first: reads work and writes are blocked. No user setting was changed.
2. Files were readable, but the reviewer returned BLOCKED because no code exists yet. The coordinator added a context note saying this is a plan review, naming the sources to check, and chose reasoning effort `high`.

Result: REVISE, plan SHA256 `926d92c171e849ebacd2c4ea568d68694171ccba800e6b7b9196f82336e12091`, session `01a26134-a066-7040-8abf-812f0aff740a`, 106 s.

| Id | Severity | Finding | Disposition |
|---|---|---|---|
| P1 | medium | `patchConfig` carries no schema revision, so a patch can land on a replaced field | Accepted. Added `revision` and error `stale_schema`; walk, check and write under one lock; no patch queue on the robot |
| P2 | medium | No Java memory visibility guarantee for patched fields | Accepted. `volatile` counters read and written by `update()`; plain fields without `update()` documented as not guaranteed |
| P3 | medium | `char` cannot be represented in the protocol | Accepted. `char` and `Character` are unsupported and logged |
| P4 | low | Borrow list does not match the import graph | Accepted. Plan now lists the checked import closure and the edits; `lib/pen` and `model/collision` are left behind |
| P5 | low | No verification for the planner flows | Accepted. Added automated and by-hand rows |

Coverage reported: PLAN.md, the log, the original editor, playback and project state files, and the FtcRobotController build files. Limits reported: no tests run; FTC Dashboard source and Control Hub behaviour not checked.

## Plan review, round 2, 2026-12-10

Resumed session, effort `high`. Result: REVISE, plan SHA256 `30f3e3d70afa98c1d5648b66b921a5796cb287e0ef0432051c87275ed9c59143`, 73 s. Round 1 findings reported as addressed.

| Id | Severity | Finding | Disposition |
|---|---|---|---|
| P6 | medium | Robot code can replace a config object between lookup and write, and the patch reports success on a detached object | Accepted. The server resolves the id again after writing, compares the object chain by reference, and answers `apply_failed` if it changed. The remaining limit is documented |

## Plan review, round 3, 2026-12-10

Resumed session, effort `high`. Result: REVISE, plan SHA256 `bb0a6e04b1abff711325a1a2064cf705013f286f1a3e3f317b08304a99393f0c`, 41 s.

| Id | Severity | Finding | Disposition |
|---|---|---|---|
| P7 | medium | A patch answered `apply_failed` has already written to the detached object | Accepted in part. The server now restores the previous value there, and the plan states exactly what `ok` and `apply_failed` promise. Requiring robot code to take a lock, or refusing nested fields, is rejected: it changes the requested `@Config` behaviour for teams, and FTC Dashboard writes the same way |

## Plan review, round 4, 2026-12-10

Resumed session, effort `high`. Result: REVISE, plan SHA256 `df86211965011b15d30a826696cafa4085c66b1db9e533720daa1dd29d795b9f`, 39 s.

| Id | Severity | Finding | Disposition |
|---|---|---|---|
| P8 | medium | The restore cannot tell the server's write from a robot write of the same value, so the plan promised too much | Accepted. The restore is described as best effort, and `apply_failed` promises only that the active config was not changed |

## Plan review, round 5, 2026-12-10

Resumed session, effort `high`. Result: **APPROVED**, no findings, plan SHA256 `a40d351b2f91e07435db030130825193e3686947feebc8e33773fc073ac3e212`, 40 s. Approval check against the committed PLAN.md run after this round.

Limits the reviewer reported: no tests run (no code yet); Control Hub lifecycle and runtime behaviour unverified.

## Build, 2026-12-10

Builder: Claude, in the host session.

Deviation, found during the build: the approved plan made Gson a normal dependency. `RobotCore` 12.0.0 already bundles `gson-2.8.0.jar` and NanoHTTPD's classes (checked inside the AAR), so Gson is now `compileOnly`. PLAN.md updated.

## Prose pass, 2026-12-10

`humanizer` rules applied to README.md, docs/install.md, DESIGN.md, PRODUCT.md, NOTICE, interface text, error messages and code comments. Changes: an en dash used as an empty-value placeholder, British spellings, one vague error message, one heading, and a NOTICE section for the bundled font, icons and framework.

Invisible characters: `node scripts/check-prose.mjs` and the `watermarks-remover` inspector (deterministic layer only; no rewrite step, nothing from `stealer/`) over 107 files, no findings. The plugin's write hook stayed in `check` mode. It flagged `scripts/check-prose.mjs` once, when that script first held the characters literally; it was rewritten to use code points.

## Plan changes during the build

- Gson is `compileOnly` (see "Deviation" above).
- "Custom field and robot images" added to the non-goals: the approved short plan never listed them, and the new interface does not offer them.

PLAN.md SHA256 after these edits: `1a67f50ecfd1167ebe249e96eb9e24a30e2e4f3074cde82c6c42350c2f4ba0f2`. Not re-reviewed on its own; the code inspection judges the build against this text.

## Verification, 2026-12-10

Run on a fresh clone of commit b74dc7b unless noted.

| Check | Result |
|---|---|
| `npm run check` | 0 errors, 0 warnings |
| `npm test` | 248 of 248 passed |
| `npm run build` | `dist/` produced |
| `gradlew :core:test` | 29 of 29 passed |
| Prose | 107 files, no invisible characters; humanizer pass recorded above |
| Dependency | published to a local Maven folder; a fresh FtcRobotController with the repository, the dependency, the then Pedro-based sample OpMode and the quickstart's `Constants` built with `assembleDebug`, duplicate-class check included; APK holds the classes once each and 17 web files |
| Both halves | `:core:runHarness` with the built app served under `/kodi/`: connected, listed the Java config classes, an edit to `radius` changed the path and motion, an array resized by robot code reloaded the schema, telemetry arrived |
| Browser against the mock | robot moved, edits acknowledged and changed driving, out of range value rejected with a reason, mock stopped and restarted showed Reconnecting then fresh values; screenshots at 1440, 1280, 1024x768 and 768x1024 |
| Planner by hand | added a path, dragged its end and a control point, undo and redo, scrubbed playback, exported Java; save and reopen checked through the page's own file input with 6 obstacles kept |
| Extra | all 18 references from NanoWSD 2.3.1 and the server into NanoHTTPD exist in the copy inside `RobotCore` 12.0.0 |

Not verified: anything on a Control Hub (class scan, lifecycle hooks, serving the web files), GitHub Pages and the two workflows (nothing is pushed), and the exported Java compiled inside a KodiPursuit project.

## Code inspection, round 1, 2026-12-10

Fresh Codex session, read-only, effort `high`, model `gpt-6-luna` (the CLI default here). Base `945d4a3`. Result: REVISE, 186 s. Static review only.

| Id | Severity | Finding | Disposition |
|---|---|---|---|
| KV-1 | medium | Opening a file from before format 2.0 and saving drops its display settings | Accepted. The old `settings` block is kept as `legacySettings`. The original visualizer drops it, so this is a change to a borrowed file, noted in NOTICE |
| KV-2 | medium | A null `String` field cannot be set to an empty string | Accepted. The app now tells an emptied box from an untouched one |

Found by the coordinator while the inspection ran, and fixed in the same round:

| Id | Finding | Fix |
|---|---|---|
| C-1 | Dropping a client from inside a broadcast changed the set being looped over, which would throw | Broadcast over a copy |
| C-2 | A deeply nested message would overflow the stack in Gson and end the robot controller app | Nesting limited to 8 before parsing; client threads catch the overflow |
| C-3 | A hidden browser tab with an idle robot would drop and reconnect once a minute | Silence is measured from an unanswered ping |

Each of the five had a failing test before the fix. After it: 251 web tests and 32 Java tests pass.

PLAN.md SHA256 after the matching edits: `2b5c8fa93119d80a3b0447dc13e47fbe9133b614047b7db8f62e9d62aa1eaa8d`.

## Code inspection, round 2, 2026-12-10

Fresh Codex session, same settings. Result: REVISE, 193 s. It reported the round 1 fixes as correct.

| Id | Severity | Finding | Disposition |
|---|---|---|---|
| KV-6 | medium | `@Config` on a subclass left out inherited public static fields | Accepted, fixed with a test |
| KV-7 | low | An explicit `wss://host:443` was rewritten to port 80 | Accepted, fixed with a test |

The inspection budget for the first build ends here. These two fixes were not inspected on their own; the inspection of the pursuit change below covers the same files.

## Change request, 2026-12-10: follow KodiPursuit, BIOBUZZ only

The user asked for the app to work only on BIOBUZZ and to move the robot with their pure pursuit logic. Asked, they chose a waypoint-only planner and the tuning values from their tests. PLAN.md updated; the replaced passages are marked "(changed)". New budget for this change: one plan review round and one inspection, with fixes.

### Plan review of the change, round 1

Result: REVISE, plan SHA256 `efd2d432e27cf291ed7f082b21b0f57f9387b895fdc7fb1434a4d2672b23cdf0`, 163 s.

| Id | Severity | Finding | Disposition |
|---|---|---|---|
| KODI-001 | high | The two heading conventions and their conversion are not stated | Accepted as a gap in the text. The formulas were right: the follower's frame is the robot's start frame. The plan now says so, with the two worked cases |
| KODI-002 | medium | The follower's tests do not use `mecanumMix`, so "the tests' model with the mix" is undefined | Accepted. The plan now says the real drive's mix, gives the integration formulas, and notes the recorded runs use the same model |

### Plan review of the change, round 2

Result: REVISE, plan SHA256 `30e86034357c92aa3c6e79c8357ab4230ed065d48b1c2410aef1ad65f00ce739`. The round 1 findings were reported as addressed.

| Id | Severity | Finding | Disposition |
|---|---|---|---|
| KODI-003 | medium | `kalmanQ` and `kalmanR` could not be edited or exported | Accepted. Added to the model, the panel, the file and the export |

### Plan review of the change, round 3

Result: **APPROVED**, no findings, plan SHA256 `12e3934e308a6614daf5ba0eefaaa14a1602bedf989ba3d946bb42a6199b79d5`.

## Code inspection of the change, 2026-12-10

Fresh Codex session, read-only, effort `high`, model `gpt-6-luna`. Base `95e7536`, head `f2b5da8`. Result: REVISE, 165 s.

| Id | Severity | Finding | Disposition |
|---|---|---|---|
| KV-8 | low | A very large coordinate in a file exports Java that does not compile | Accepted, fixed with a test. The edit was made after the inspection, so it was not inspected |

It reported no behaviour difference between the port and the Java classes.

## Verification of the change, 2026-12-10

Fresh clone of `f2b5da8` unless noted.

| Check | Result |
|---|---|
| `npm run check`, `npm test`, `npm run build` | 0 errors; 122 of 122 passed; built. After the KV-8 fix: 123 of 123 |
| `gradlew :core:test` | 35 of 35 passed |
| Pursuit port | 7 runs recorded from the Java classes match to six decimals, with the same status and step count |
| Dependency | published locally; the scratch FtcRobotController, with `startAt`, `poseMm` and `pathMm` added to the sample, built with `assembleDebug`; APK holds the web app with the BIOBUZZ image only |
| Browser against the mock | added and dragged waypoints, changed `targetR`, scrubbed playback, exported, undo and redo, saved and reopened, edited a `KodiConfig` value on the mock, set a null text value to an empty string; screenshots at 1280, 1024x768 and 768x1024 |
| Prose | 116 files, no invisible characters |

Not verified: anything on a Control Hub, including whether a real run matches the simulated one; the exported Java compiled inside the KodiPursuit project; GitHub Pages and the workflows.

## Brand and units, 2026-12-10

The user asked for every length in millimeters, and then for the interface to follow the Kodikas Robotics identity. The identity pins color, type and logo, so no design direction was rolled: this is the pinned case of the `impeccable` workflow. Colors were read from the identity file, the logo extracted from it as vectors, and Upheaval taken from the TrueType file installed on this PC. `impeccable`'s detector and the browser checks are recorded below with the verification.

Prose pass (`clean-user-facing-text`): README.md, docs/install.md, DESIGN.md, PRODUCT.md and NOTICE all scored in the `low` density tier (0.03 to 0.15), so by the skill's own rule nothing was rewritten. The deterministic scan found no invisible characters.

## Code inspection of units and branding, 2026-12-10

Fresh Codex session, read-only, effort `high`, model `gpt-6-luna`. Base `61da930`, head `3e81216`. Result: REVISE, 99 s.

| Id | Severity | Finding | Disposition |
|---|---|---|---|
| R1 | medium | PLAN.md still described inches, `/ 25.4` and `poseMm` below the millimeter section | Accepted, passages rewritten |
| R2 | low | The connection error was small white text on the brand magenta | Accepted, now on its own light card |

It reported no remaining inch assumption or double conversion in the code. The two fixes were made after the inspection and were not inspected.

## Verification of units and branding, 2026-12-10

Fresh clone of `3e81216`.

| Check | Result |
|---|---|
| `npm run check`, `npm test`, `npm run build` | 0 errors; 124 of 124 passed; built |
| `gradlew :core:test` | 35 of 35 passed |
| Dependency | published locally; the scratch FtcRobotController with the sample and the start frame helpers built with `assembleDebug`; the APK holds the logo, Montserrat, Upheaval and the licence files |
| Built app under `/kodi/` | logo, both fonts and the field image loaded |
| Browser against the mock | millimeters in fields, telemetry and export; no page or panel overflow at 1024x768 and 768x1024; reconnecting state; header on one row at 1280 |
| Prose | 119 files, no invisible characters |
| `impeccable detect` | one warning, Montserrat as an overused font; kept, because the identity specifies it |

Not verified: anything on a Control Hub, and the terms under which Upheaval may be redistributed.

## Code inspection of calibration, 2026-12-15

Fresh Codex session, read-only, effort `high`, model `gpt-6-luna`. Base `d279eb1`, head `b9bd334`. Result: REVISE.

| Id | Severity | Finding | Disposition |
|---|---|---|---|
| REC-001 | medium | A recording could combine two robot sessions after a disconnect or restart | Accepted: it now ends on a lost connection or a clock that goes back, and says why |
| REC-002 | medium | A telemetry frame without a pose repeated the last position | Accepted: samples are taken only from frames that carried a pose |
| REC-003 | medium | Recorded runs were always judged as finished | Partly: a recording has no follower status, so a run that ends beyond the tolerance gets its own note and the panel says it is judged as if finished |

The fixes have tests (181 web tests pass) and were not inspected again.

Verification: `npm run check`, `npm test`, `npm run build`, `gradlew :core:test :core:compileHarnessJava`; in the browser against the mock robot the Tune tab loaded a test path, recorded the robot and charted the filter, with no console errors and no overflow at 1024x768. Not verified: a Control Hub, a recording from a real robot, the Android build after this change.

## Wording note, 2026-12-15

Earlier entries mention Pedro Pathing because the first plan was built on it. That wording is superseded: the app plans and simulates KodiPursuit only, and Pedro Pathing is credited in NOTICE and the README for the borrowed helpers.

## Code inspection of Dashboard annotations and OpMode control, 2026-12-16

Fresh Codex session, read-only, effort `high`, model `gpt-6-luna`. Base `aa261b8`, head the commit before the fixes. Result: REVISE.

| Id | Severity | Finding | Disposition |
|---|---|---|---|
| R1 | medium | A value that started as null had no reset button and was skipped by Reset all | Partly: the protocol cannot send null, so the button shows, disabled, with the reason, and the Changes box says so |
| R2 | medium | Two apps could both pass the state check before either command ran | Accepted: the check and the SDK call now run under a separate command lock; a test holds one init inside the SDK while a second arrives |
| R3 | medium | Copy as Java wrote enum changes as an unusable comment | Partly: the enum's class is not known to the app, so the line stays a comment, now saying what to write, and the Changes box says so |
| R4 | low | The robot refused OpMode names over 200 characters while the app accepted any | Accepted: both sides use 1000, with a fixture |

It found no code copied from Panels. 207 web tests and 46 Java tests pass after the fixes, which were not inspected again. Not verified: the OpMode calls against a real OpModeManager on a Control Hub.

## KodiPursuit package move, 2026-12-17

The KodiPursuit tree moved `Point`, `MotionState`, `PathStatus` and `PursuitParams` to `kodi.utils`. `examples/KodiSample.java` and the mock robot's config group id were updated. The Java golden files were recorded again from the revised classes: both came out byte for byte the same, so the TypeScript ports still match. The sample compiled against the revised tree in a scratch FtcRobotController. The KodiPursuit working tree had `MathUtil` package-private while `KodiTuner` imports it from another package, so that tree did not compile on its own; the check made `MathUtil` public in the scratch copy only.
