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
moving. Two jobs: plan Pedro Pathing autonomous paths, and watch the robot live
while changing `@Config` values.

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
- Field coordinates are Pedro Pathing's: inches from the bottom-left corner,
  heading in radians, counterclockwise from +x.
- Project files are `.pp` / `.pp.json`. Data the app cannot edit is kept.

## Brand Commitments

The name KodiVisualizer. No logo, colors or type are set; the look is built from
zero and must not copy the Pedro Pathing visualizer it borrows logic from.

## Evidence on Hand

Field images for recent seasons in `visualizer/public/fields`. A mock robot
(`npm run mock`) produces live pose, telemetry and config values.

## Product Principles

- The field is the main thing on screen; everything else serves it.
- Never show a value as saved until the robot says so.
- Say what state the connection is in at all times.
- A project file is never damaged by opening and saving it.

## Accessibility & Inclusion

Readable in bright rooms, usable with a keyboard, and state never carried by
color alone (inferred).
