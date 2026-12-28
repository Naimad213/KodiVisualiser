import { describe, expect, it } from "vitest";
import { tidyValue, whole } from "../src/live/format";

describe("tidyValue", () => {
  it.each(["1.2E-7", "-1e-6", "+3e-9", "0.000001", "-0.0", "0", ".000001", " 1e-7 ", "1e-400"])(
    "shows %j as 0",
    (text) => {
      expect(tidyValue(text)).toBe("0");
    },
  );

  it.each([
    "1e-5",
    "0.00001",
    "-3.5",
    "0.250",
    " 12 ",
    "812 mm/s",
    "1e-7 mm",
    "0.0 / 0.0",
    "",
    "  ",
    ".",
    "-",
    "NaN",
    "Infinity",
    "null",
    "0x0",
    "1e",
  ])("leaves %j alone", (text) => {
    expect(tidyValue(text)).toBe(text);
  });
});

describe("whole", () => {
  it.each([
    [0, "0"],
    [-0, "0"],
    [-0.3, "0"],
    [0.4, "0"],
    [12.6, "13"],
    [-12.6, "-13"],
  ])("shows %d as %s", (value, text) => {
    expect(whole(value)).toBe(text);
  });
});
