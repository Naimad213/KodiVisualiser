# Design

The interface uses the Kodikas Robotics identity: magenta, lime and white, the
pixel K and wordmark, Upheaval for headings and figures, and Montserrat for text
read in small sizes. Tokens live in `visualizer/src/app.css`, and the logo and
Upheaval in `visualizer/src/brand`.

## Color

| Token | Value | Use |
|---|---|---|
| `--magenta` | `#D94194` | top bar, logo on light ground |
| `--magenta-deep` | `#A62F73` | headings, the simulation, selection, buttons |
| `--lime` | `#B3FA3C` | the live robot, play, figures on dark |
| `--night` | `#2B2A2A` | playback bar |
| `--ink`, `--ink-soft` | `#1C1B18`, `#57524F` | text |
| `--ground`, `--panel` | `#F8F3F6`, white | page and surfaces |
| `--live-ink` | `#3F6600` | the robot's lines and text on white |
| `--warn`, `--bad` | amber, red | reconnecting, rejected |

Two contrast limits come with the brand colors. White on `#D94194` is about 4:1,
so only the logo and filled controls sit on it, and small text uses the deeper
magenta. Lime is never used for text or thin lines on white.

State is never carried by color alone: each has an icon, a word or a line style.

## Themes

Light and dark share one set of tokens; `data-theme` on `<html>` picks the values
(`index.html` sets it before first paint, `view/theme.svelte.ts` keeps it). The
top bar and playback bar keep the brand colors in both. In dark, `--accent` and
`--magenta-text` are a brighter pink (7:1 on the panel) and `--on-accent` is dark.
The field picture is inverted in dark (gray tiles, light grid lines, hues turned
back), and what is drawn on it uses the theme colors.

## Type

Upheaval for section headings, tabs, the connection state, the playback clock and
the pose readout. It has capitals only, so it is not used for names that come from
code. Montserrat for everything else, with `tabular-nums` on changing numbers.

## Field line grammar

| Line | Meaning |
|---|---|
| thin solid ink | straight legs between waypoints |
| thick deep magenta | the line the simulated pursuit drives |
| dashed dark green | path the robot reports |
| lime with a dark edge | where the robot has driven |
| dashed magenta outline | playback robot |
| small magenta ring | where it would coast to a stop |
| lime square with the K | live robot, grey and dotted when stale |

## Controls

Standard web controls with one shape (`--radius` 8px, `--control` 2rem, 2.6rem on
touch screens). A config value shows pending, saved or rejected next to itself,
and a rejected edit says what the robot still holds.

## Layout

Field on the left, a 24rem panel (20rem below 1100px) with Path, Geometry, Tune,
Config and Telemetry tabs, playback under the field. Below 880px the panel moves under the
field. Phone widths are not supported.

The field image and some drawing helpers come from the Pedro Pathing Visualizer; see the README credits.
