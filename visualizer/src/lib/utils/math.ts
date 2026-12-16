// Adapted from the Pedro Pathing Visualizer, Apache License 2.0. See NOTICE.
import { FIELD_SIZE } from "../config/defaults";

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampFieldCoordinate(value: number): number {
  return clamp(value, 0, FIELD_SIZE);
}
