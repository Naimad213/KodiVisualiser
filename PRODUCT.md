# Product

<!-- impeccable:product-schema 1 -->

Facts here come from the approved plan (PLAN.md). The user asked for no further
interview, so anything marked "inferred" has not been confirmed by them.

## Platform

web

## Users

FTC robotics team members, mostly high school students, with a mentor now and
then (inferred). They use the app on a laptop or tablet next to a practice
field, connected to the robot's Wi-Fi, while an OpMode runs and the robot is
moving. Two jobs: plan waypoint paths for their KodiPursuit follower on the
BIOBUZZ field, and watch the robot live while changing `@Config` values.

## Product Purpose

One tool that plans autonomous paths and tunes a running robot. Success means a
team changes a value, sees the robot react on the field, and never leaves the
page.

## Positioning

The path planner and the live dashboard share one field, so the planned path,
the robot and the path the code is following are drawn on top of each other.

## Operating Context

Served by the robot at `http://192.168.43.1:8080/kodi`, with no internet. Also
run on a computer against the mock robot. Workshop or competition-pit lighting,
often bright and uneven (inferred). The robot may disconnect at any moment.

## Capabilities and Constraints

- Svelte 5, TypeScript, Vite. Everything the page needs is bundled; nothing is
  fetched from the internet.
- Laptop and tablet widths. Phone layouts are not supported.
- BIOBUZZ field only. Field coordinates are millimeters from the bottom-left corner,
  counterclockwise from +x. Waypoints are millimeters from the start pose, as
  passed to `goTo`.
- Path files are `.kodi.json`. Keys the app does not know are kept.

## Brand Commitments

The name KodiVisualizer, shown with the Kodikas Robotics identity (team 24032):
magenta `#D94194`, lime `#B3FA3C`, white, Upheaval TT, Montserrat, and the pixel
K and wordmark. The user supplied the identity files and asked for the whole
interface to follow them.

## Evidence on Hand

The BIOBUZZ field image in `visualizer/public/fields`. A mock robot
(`npm run mock`) produces live pose, telemetry and config values.

## Product Principles

- The field is the main thing on screen; everything else serves it.
- Never show a value as saved until the robot says so.
- Say what state the connection is in at all times.
- A project file is never damaged by opening and saving it.

## Accessibility & Inclusion

Readable in bright rooms, usable with a keyboard, and state never carried by
color alone (inferred).

## Credit

The app grew from the Pedro Pathing Visualizer, which is credited in the README and NOTICE. The follower it plans and simulates is the team's own KodiPursuit.
