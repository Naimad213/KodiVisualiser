// Adapted from the Pedro Pathing Visualizer, Apache License 2.0. See NOTICE.
import { FIELD_SIZE } from "../config/defaults";

/** Converts field millimeters to screen pixels along one axis, and back. */
export interface Axis {
  (millimeters: number): number;
  invert(pixels: number): number;
}

/** The field drawn as a `size`-pixel square with +y pointing up. */
export interface Viewport {
  size: number;
  x: Axis;
  y: Axis;
}

export function createViewport(size: number): Viewport {
  const scale = size / FIELD_SIZE;
  const x: Axis = Object.assign((mm: number) => mm * scale, {
    invert: (pixels: number) => pixels / scale,
  });
  const y: Axis = Object.assign((mm: number) => size - mm * scale, {
    invert: (pixels: number) => (size - pixels) / scale,
  });
  return { size, x, y };
}
