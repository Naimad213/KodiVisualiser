# Design

The interface borrows from FTC match display graphics: an indigo broadcast bar,
a cool near-white floor and large condensed numerals. Tokens live in
`visualizer/src/app.css`.

## Color

One hue (278) supplies every neutral.

| Token | Use |
|---|---|
| `--bar`, `--bar-raised` | top bar and playback bar |
| `--ground`, `--panel` | page and surfaces |
| `--ink`, `--ink-soft` | text |
| `--accent`, `--accent-soft` | the simulation, selection, primary actions |
| `--live`, `--live-ink`, `--live-soft` | only what the connected robot sends |
| `--warn`, `--bad` | reconnecting, unsaved, rejected |

State is never carried by color alone: each has an icon, a word or a line style.

## Type

Archivo variable, bundled with the app. Body 15px. Numerals that change use
`tabular-nums`; clocks and pose readouts use a condensed width (68-80%).

## Field line grammar

| Line | Meaning |
|---|---|
| thin solid ink | straight legs between waypoints |
| thick indigo | the line the simulated pursuit drives |
| dashed green | path the robot reports |
| wide pale green | where the robot has driven |
| dashed indigo outline | playback robot |
| small indigo ring | where it would coast to a stop |
| solid green body | live robot, grey and dotted when stale |

## Controls

Standard web controls with one shape (`--radius` 6px, `--control` 2rem, 2.6rem on
touch screens). A config value shows pending, saved or rejected next to itself,
and a rejected edit says what the robot still holds.

## Layout

Field on the left, a 24rem panel (20rem below 1100px) with Path, Config and
Telemetry tabs, playback under the field. Below 880px the panel moves under the
field. Phone widths are not supported.
