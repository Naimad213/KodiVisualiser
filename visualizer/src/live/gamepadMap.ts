/*
 * MOD LOG
 * - 2026-12-28 | 2979949 | pre-release | readStandard, travel, shortName: map W3C standard controller axes and buttons with dead zone.
 * - 2027-01-01 | pre-release | pre-release | held: name what is not at rest.
 */
/** From a browser's controller to the values the robot takes. */
import { GAMEPAD_BUTTONS, type GamepadValues } from "../protocol/messages";

/** The parts of the browser's `Gamepad` read here. */
export interface PadLike {
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
}

/** Travel that counts as rest, since worn sticks do not come back to exactly 0. */
const DEAD_ZONE = 0.05;
const LEFT_TRIGGER = 6;
const RIGHT_TRIGGER = 7;
/** Where each button sits in the W3C "standard" layout. */
const STANDARD_INDEX: Record<(typeof GAMEPAD_BUTTONS)[number], number> = {
  a: 0,
  b: 1,
  x: 2,
  y: 3,
  left_bumper: 4,
  right_bumper: 5,
  back: 8,
  start: 9,
  left_stick_button: 10,
  right_stick_button: 11,
  dpad_up: 12,
  dpad_down: 13,
  dpad_left: 14,
  dpad_right: 15,
  guide: 16,
};
const NAME_LIMIT = 28;

export const NEUTRAL: Readonly<GamepadValues> = { lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0, buttons: 0 };
const NAMES = Object.keys(NEUTRAL) as (keyof GamepadValues)[];

/** Past the dead zone the travel left is stretched over 0 to 1, so there is no jump at its edge. */
function travel(value: number | undefined, min: -1 | 0): number {
  if (value === undefined || !Number.isFinite(value)) return 0;
  const size = Math.min(1, Math.abs(value));
  if (size <= DEAD_ZONE || (value < 0 && min === 0)) return 0;
  // Three digits are finer than a stick; more would only make every poll a change.
  const scaled = Math.round(((size - DEAD_ZONE) / (1 - DEAD_ZONE)) * 1000) / 1000;
  return value < 0 && scaled > 0 ? -scaled : scaled;
}

/** The values of a controller whose mapping is "standard". */
export function readStandard({ axes, buttons }: PadLike): GamepadValues {
  return {
    lx: travel(axes[0], -1),
    ly: travel(axes[1], -1),
    rx: travel(axes[2], -1),
    ry: travel(axes[3], -1),
    lt: travel(buttons[LEFT_TRIGGER]?.value, 0),
    rt: travel(buttons[RIGHT_TRIGGER]?.value, 0),
    buttons: GAMEPAD_BUTTONS.reduce(
      (mask, name, bit) => (buttons[STANDARD_INDEX[name]]?.pressed ? mask | (1 << bit) : mask),
      0,
    ),
  };
}

const ANALOG: [keyof GamepadValues, string, (pad: PadLike) => number | undefined][] = [
  ["lx", "Left stick X", (pad) => pad.axes[0]],
  ["ly", "Left stick Y", (pad) => pad.axes[1]],
  ["rx", "Right stick X", (pad) => pad.axes[2]],
  ["ry", "Right stick Y", (pad) => pad.axes[3]],
  ["lt", "Left trigger", (pad) => pad.buttons[LEFT_TRIGGER]?.value],
  ["rt", "Right trigger", (pad) => pad.buttons[RIGHT_TRIGGER]?.value],
];

/** "Left bumper" from "left_bumper", "D-pad up" from "dpad_up" and "Button A" from "a". */
function buttonName(name: string): string {
  if (name.length === 1) return `Button ${name.toUpperCase()}`;
  const words = name.replaceAll("_", " ").replace("dpad", "d-pad");
  return words[0].toUpperCase() + words.slice(1);
}

/** What keeps a controller from counting as at rest, in words, with the travel the browser reports. */
export function held(pad: PadLike): string[] {
  const values = readStandard(pad);
  return [
    ...ANALOG.filter(([key]) => values[key] !== 0).map(([, name, raw]) => `${name} is at ${raw(pad)!.toFixed(2)}`),
    ...GAMEPAD_BUTTONS.filter((_, bit) => values.buttons & (1 << bit)).map((name) => `${buttonName(name)} is pressed`),
  ];
}

export function sameValues(a: GamepadValues, b: GamepadValues): boolean {
  return NAMES.every((name) => a[name] === b[name]);
}

export function isNeutral(values: GamepadValues): boolean {
  return sameValues(values, NEUTRAL);
}

/** "Xbox 360 Controller" from "Xbox 360 Controller (XInput STANDARD GAMEPAD)" or "045e-028e-Xbox 360 Controller". */
export function shortName(id: string): string {
  const name = id
    .replace(/^[0-9a-f]{1,4}-[0-9a-f]{1,4}-/i, "")
    .replace(/\s*\([^()]*\)\s*$/, "")
    .trim();
  if (!name) return "Controller";
  return name.length > NAME_LIMIT ? `${name.slice(0, NAME_LIMIT - 3).trimEnd()}...` : name;
}
