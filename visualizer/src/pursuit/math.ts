/**
 * Port of KodiPursuit's PursuitMath, MotionMath.glide and the parts of MathUtil
 * they use. Millimeters and degrees. At heading 0 field +X is the robot's right
 * and +Y is forward; headings are counterclockwise.
 */
export const EPSILON = 1e-9;
export const MIN_LOOKAHEAD_MM = 1;
const MIN_DECEL = 1e-3;
const MAX_GLIDE_MM = 1500;

export type Pair = [number, number];

export const finiteOr = (value: number, fallback: number) =>
  Number.isFinite(value) ? value : fallback;

export const clamp = (value: number, min: number, max: number) =>
  value < min ? min : value > max ? max : value;

export function wrapAngleDeg(angle: number): number {
  const wrapped = angle - 360 * Math.floor((angle + 180) / 360);
  return wrapped <= -180 && angle > 0 ? 180 : wrapped;
}

export const angleDiffDeg = (target: number, current: number) =>
  wrapAngleDeg(target - current);

export function normalizeDeg360(angle: number): number {
  let wrapped = angle % 360;
  if (wrapped < 0) wrapped += 360;
  return wrapped >= 360 ? 0 : wrapped;
}

/**
 * The point to aim at: along the line from A to B, a lookahead past where the
 * robot projects onto it, longer the further off the line it is.
 */
export function followPoint(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  rx: number,
  ry: number,
  targetR: number,
  targetT: number,
): Pair {
  const radius = Math.max(MIN_LOOKAHEAD_MM, finiteOr(targetR, MIN_LOOKAHEAD_MM));
  const gain = Math.max(0, finiteOr(targetT, 0));
  if (Math.hypot(bx - rx, by - ry) < radius) return [bx, by];

  const dx = bx - ax;
  const dy = by - ay;
  const length = Math.hypot(dx, dy);
  if (length < EPSILON) return [bx, by];
  const ux = dx / length;
  const uy = dy / length;

  const along = (rx - ax) * ux + (ry - ay) * uy;
  const px = ax + ux * along;
  const py = ay + uy * along;
  const lookahead = radius + gain * Math.hypot(px - rx, py - ry);
  const remaining = (bx - px) * ux + (by - py) * uy;

  return remaining > lookahead
    ? [px + ux * lookahead, py + uy * lookahead]
    : [bx, by];
}

/** Where the robot is on the line through A and B, and how far off it is. */
export function closestOnLine(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  rx: number,
  ry: number,
): { x: number; y: number; distance: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const length = Math.hypot(dx, dy);
  if (length < EPSILON) return { x: bx, y: by, distance: Math.hypot(bx - rx, by - ry) };
  const along = ((rx - ax) * dx + (ry - ay) * dy) / length;
  const x = ax + (dx / length) * along;
  const y = ay + (dy / length) * along;
  return { x, y, distance: Math.hypot(x - rx, y - ry) };
}

/** Wheel powers FL, BL, FR, BR for strafe right, forward and clockwise turn. */
export function mecanumMix(
  x: number,
  y: number,
  r: number,
): [number, number, number, number] {
  const fl = y + x + r;
  const bl = y - x + r;
  const fr = y - x - r;
  const br = y + x - r;
  const most = Math.max(1, Math.abs(fl), Math.abs(bl), Math.abs(fr), Math.abs(br));
  return [fl / most, bl / most, fr / most, br / most];
}

export function fieldToRobot(fieldX: number, fieldY: number, heading: number): Pair {
  const h = (heading * Math.PI) / 180;
  const c = Math.cos(h);
  const s = Math.sin(h);
  return [fieldX * c + fieldY * s, -fieldX * s + fieldY * c];
}

export function robotToField(right: number, forward: number, heading: number): Pair {
  const h = (heading * Math.PI) / 180;
  const c = Math.cos(h);
  const s = Math.sin(h);
  return [right * c - forward * s, right * s + forward * c];
}

function axisGlide(velocity: number, decel: number): number {
  if (!Number.isFinite(velocity) || !Number.isFinite(decel) || decel <= 0) return 0;
  const used = Math.max(MIN_DECEL, decel);
  const distance = (Math.sign(velocity) * velocity * velocity) / (2 * used);
  return clamp(distance, -MAX_GLIDE_MM, MAX_GLIDE_MM);
}

/** Where the robot would coast to a stop from here. */
export function glide(
  x: number,
  y: number,
  heading: number,
  vx: number,
  vy: number,
  decelForward: number,
  decelStrafe: number,
): Pair {
  const h = finiteOr(heading, 0);
  const [right, forward] = fieldToRobot(finiteOr(vx, 0), finiteOr(vy, 0), h);
  const [gx, gy] = robotToField(
    axisGlide(right, decelStrafe),
    axisGlide(forward, decelForward),
    h,
  );
  return [x + gx, y + gy];
}
