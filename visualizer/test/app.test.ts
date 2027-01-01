import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppState } from "../src/view/app.svelte";

describe("with storage blocked", () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let opened: string[];

  beforeEach(() => {
    opened = [];
    // Reading the property itself throws, as in a browser that blocks site data.
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("blocked");
      },
    });
    vi.stubGlobal("window", { location: { hostname: "192.168.43.1", port: "8080", pathname: "/kodi/" } });
    vi.stubGlobal(
      "WebSocket",
      class {
        constructor(url: string) {
          opened.push(url);
        }
        close() {}
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });

  it("starts at the page's own robot and connects to what the user types", () => {
    const app = new AppState();
    app.start();
    expect(app.address).toBe("192.168.43.1:8030");
    app.address = "10.0.0.2";
    app.connect();
    expect(opened).toEqual(["ws://192.168.43.1:8030", "ws://10.0.0.2:8030"]);
    expect(app.link.state).toBe("connecting");
    app.link.disconnect();
  });
});
