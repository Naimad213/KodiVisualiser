import { describe, expect, it } from "vitest";
import { nextMode, readMode, resolve } from "../src/view/theme.svelte";

describe("theme", () => {
  it("reads only the modes it knows", () => {
    expect(readMode("dark")).toBe("dark");
    expect(readMode("light")).toBe("light");
    expect(readMode("system")).toBe("system");
    expect(readMode(null)).toBe("system");
    expect(readMode("purple")).toBe("system");
  });

  it("cycles system, light, dark and back", () => {
    expect(nextMode("system")).toBe("light");
    expect(nextMode("light")).toBe("dark");
    expect(nextMode("dark")).toBe("system");
  });

  it("follows the system only in system mode", () => {
    expect(resolve("system", true)).toBe("dark");
    expect(resolve("system", false)).toBe("light");
    expect(resolve("light", true)).toBe("light");
    expect(resolve("dark", false)).toBe("dark");
  });
});
