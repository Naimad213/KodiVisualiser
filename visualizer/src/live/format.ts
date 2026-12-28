/*
 * MOD LOG
 * - 2026-12-28 | 2190e6c | pre-release | tidyValue, whole: format tiny float leftovers and -0 as "0".
 */
/** How numbers from the robot are written on screen. */

/** Below this a number is a floating point leftover; TelemetryHub.java uses the same limit. */
const TINY = 1e-5;
const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/** "0" for text that is only a tiny number such as "1.2E-7"; any other text as given. */
export function tidyValue(text: string): string {
  const trimmed = text.trim();
  return PLAIN_NUMBER.test(trimmed) && Math.abs(Number(trimmed)) < TINY ? "0" : text;
}

/** Rounded to a whole number, without the minus sign `toFixed` leaves on "-0". */
export function whole(value: number): string {
  const text = value.toFixed(0);
  return text === "-0" ? "0" : text;
}
