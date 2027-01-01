import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RobotConnection, type Socket } from "../src/live/connection.svelte";
import { BrowserGamepad, type GamepadPage } from "../src/live/gamepad.svelte";
import {
  NEUTRAL,
  held,
  isNeutral,
  readStandard,
  sameValues,
  shortName,
  type PadLike,
} from "../src/live/gamepadMap";
import {
  GAMEPAD_BUTTONS,
  type ActiveOpMode,
  type GamepadId,
  type GamepadSlotState,
  type ServerMessage,
} from "../src/protocol/messages";
import { parseClientMessage } from "../src/protocol/validate";

const XBOX = "Xbox 360 Controller (XInput STANDARD GAMEPAD)";

interface FakePad extends PadLike {
  index: number;
  id: string;
  mapping: string;
  connected: boolean;
  axes: number[];
  buttons: { pressed: boolean; value: number }[];
}

const pad = (index = 0, id = XBOX, mapping = "standard"): FakePad => ({
  index,
  id,
  mapping,
  connected: true,
  axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
});
const press = (p: FakePad, ...indexes: number[]) => {
  for (const i of indexes) p.buttons[i] = { pressed: true, value: 1 };
  return p;
};

describe("reading a standard controller", () => {
  const axis = (value: number) => readStandard({ ...pad(), axes: [value, 0, 0, 0] }).lx;
  const trigger = (value: number) => {
    const p = pad();
    p.buttons[6] = { pressed: value > 0, value };
    return readStandard(p).lt;
  };

  it("takes the axes in order and turns none of them round", () => {
    expect(readStandard({ ...pad(), axes: [1, -1, -1, 1] })).toEqual({
      ...NEUTRAL, lx: 1, ly: -1, rx: -1, ry: 1,
    });
  });

  it("ignores a small offset, starts from 0 past it and still reaches full deflection", () => {
    for (const v of [0, 0.05, -0.05, 0.049]) expect(axis(v)).toBe(0);
    expect(axis(0.06)).toBeGreaterThan(0);
    expect(axis(0.06)).toBeLessThan(0.02);
    expect(axis(-0.06)).toBe(-axis(0.06));
    expect(axis(0.525)).toBeCloseTo(0.5, 3);
    expect(axis(1)).toBe(1);
    expect(axis(-1)).toBe(-1);
    expect(trigger(0.05)).toBe(0);
    expect(trigger(0.525)).toBeCloseTo(0.5, 3);
    expect(trigger(1)).toBe(1);
  });

  it("counts missing and non-finite values as 0 and clamps the rest", () => {
    expect(readStandard({ axes: [], buttons: [] })).toEqual(NEUTRAL);
    for (const v of [NaN, Infinity, -Infinity]) {
      expect(axis(v)).toBe(0);
      expect(trigger(v)).toBe(0);
    }
    expect(axis(1.2)).toBe(1);
    expect(axis(-7)).toBe(-1);
    expect(trigger(3)).toBe(1);
    expect(trigger(-1)).toBe(0);
  });

  it("puts each button on the bit of its FTC name", () => {
    const names: Record<number, (typeof GAMEPAD_BUTTONS)[number]> = {
      0: "a", 1: "b", 2: "x", 3: "y", 4: "left_bumper", 5: "right_bumper",
      8: "back", 9: "start", 10: "left_stick_button", 11: "right_stick_button",
      12: "dpad_up", 13: "dpad_down", 14: "dpad_left", 15: "dpad_right", 16: "guide",
    };
    expect(Object.values(names).sort()).toEqual([...GAMEPAD_BUTTONS].sort());
    for (const [index, name] of Object.entries(names)) {
      expect(readStandard(press(pad(), Number(index))).buttons).toBe(1 << GAMEPAD_BUTTONS.indexOf(name));
    }
    // The triggers are not buttons on the wire.
    expect(readStandard(press(pad(), 6, 7))).toEqual({ ...NEUTRAL, lt: 1, rt: 1 });
  });

  it("agrees with the message both sides are tested on", () => {
    const text = readFileSync(
      new URL("../../protocol/fixtures/client/gamepad.json", import.meta.url), "utf8",
    );
    const { buttons } = JSON.parse(text);
    // a, right_bumper and guide.
    expect(readStandard(press(pad(), 0, 5, 16)).buttons).toBe(buttons);
  });

  it("knows a pad at rest and equal values", () => {
    expect(isNeutral(readStandard(pad()))).toBe(true);
    for (const changed of [{ ly: 0.1 }, { rt: 0.1 }, { buttons: 4 }]) {
      const values = { ...NEUTRAL, ...changed };
      expect(isNeutral(values)).toBe(false);
      expect(sameValues(values, NEUTRAL)).toBe(false);
      expect(sameValues(values, { ...values })).toBe(true);
    }
  });

  it("names what is not at rest, by the same rule", () => {
    expect(held({ ...pad(), axes: [0.05, 0.123, 0, -0.5] })).toEqual([
      "Left stick Y is at 0.12", "Right stick Y is at -0.50",
    ]);
    expect(held(press(pad(), 0, 4, 7, 10, 12))).toEqual([
      "Right trigger is at 1.00", "Button A is pressed", "Left bumper is pressed",
      "Left stick button is pressed", "D-pad up is pressed",
    ]);
    expect(held(pad())).toEqual([]);
  });

  it("shortens the names browsers give", () => {
    expect(shortName(XBOX)).toBe("Xbox 360 Controller");
    expect(shortName("Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)")).toBe("Wireless Controller");
    expect(shortName("054c-0ce6-Wireless Controller")).toBe("Wireless Controller");
    expect(shortName(" ")).toBe("Controller");
    expect(shortName("x".repeat(80)).length).toBeLessThanOrEqual(28);
  });
});

type Sent = Record<string, unknown> & { type: string };

class FakeSocket implements Socket {
  sent: Sent[] = [];
  /** Pings that have no answer yet, and when they came. */
  asked: { t: number; at: number }[] = [];
  bufferedAmount = 0;
  onopen: Socket["onopen"] = null;
  onmessage: Socket["onmessage"] = null;
  onclose: Socket["onclose"] = null;
  onerror: Socket["onerror"] = null;
  send(data: string) {
    const message: Sent = JSON.parse(data);
    this.sent.push(message);
    if (message.type === "ping") this.asked.push({ t: message.t as number, at: this.now() });
  }
  constructor(private now: () => number) {}
  /** Answer the pings that are at least this old, in order. */
  answer(roundTrip: number) {
    while (this.asked.length > 0 && this.now() - this.asked[0].at >= roundTrip) {
      this.say({ type: "pong", t: this.asked.shift()!.t });
    }
  }
  close() {}
  say(message: ServerMessage) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

class FakeDocument extends EventTarget {
  hidden = false;
  focused = true;
  hasFocus() {
    return this.focused;
  }
}

describe("driving from the browser", () => {
  let clock: number;
  let sockets: FakeSocket[];
  let link: RobotConnection;
  let pads: (FakePad | null)[];
  let window: EventTarget;
  let document: FakeDocument;
  let secure: boolean;
  let getGamepads: () => (FakePad | null)[];
  let gamepad: BrowserGamepad;
  /** Timers the connection keeps by itself. */
  let idleTimers: number;
  /** How long the robot's answer to a ping takes. */
  let roundTrip: number;

  const socket = () => sockets.at(-1)!;
  /** Everything sent about gamepads, without the time each frame carries. */
  const frames = (from = socket()) =>
    from.sent.filter((m) => m.type.startsWith("gamepad")).map(({ t: _, ...rest }) => rest);
  const probes = () => socket().sent.filter((m) => m.type === "ping");
  const last = () => frames().at(-1);
  const wait = (ms: number) => {
    for (let t = 0; t < ms; t += 20) {
      clock += 20;
      sockets.at(-1)?.answer(roundTrip);
      vi.advanceTimersByTime(20);
    }
  };
  const hello = (features: string[] | undefined = ["gamepad"]) =>
    socket().say({ type: "hello", protocol: 1, server: "test", version: "1", features });
  const opMode = (name: string | null, status: ActiveOpMode["status"]) =>
    socket().say({ type: "opModes", opModes: [], active: { name, status } });
  const status = (state: GamepadSlotState, id: GamepadId = 1) =>
    socket().say({ type: "gamepadStatus", id, state });
  const neutral = (id: GamepadId = 1) => ({ type: "gamepad", id, ...NEUTRAL });
  const release = (id: GamepadId = 1) => ({ type: "gamepadRelease", id });

  /** On, centred, and driving a running OpMode. */
  function driving(id: GamepadId = 1) {
    opMode("Drive", "RUNNING");
    gamepad.turnOn(id);
    status("yours", id);
    wait(20);
    expect(gamepad.state).toBe("on");
  }
  const stick = (value: number) => (pads[0]!.axes[1] = value);

  beforeEach(() => {
    vi.useFakeTimers();
    clock = 0;
    roundTrip = 0;
    sockets = [];
    pads = [pad()];
    window = new EventTarget();
    document = new FakeDocument();
    secure = true;
    getGamepads = () => pads;
    link = new RobotConnection(
      () => {
        sockets.push(new FakeSocket(() => clock));
        return socket();
      },
      () => clock,
    );
    const page: GamepadPage = {
      now: () => clock,
      every: (ms, run) => {
        const timer = setInterval(run, ms);
        return () => clearInterval(timer);
      },
      getGamepads: () => getGamepads(),
      window,
      document,
      get secure() {
        return secure;
      },
    };
    gamepad = new BrowserGamepad(link, page);
    link.connect("ws://robot:8030");
    socket().onopen?.({});
    hello();
    opMode(null, "STOPPED");
    idleTimers = vi.getTimerCount();
  });

  afterEach(() => {
    gamepad.turnOff();
    link.disconnect();
  });

  it("sends nothing until it is turned on", () => {
    stick(-1);
    opMode("Drive", "RUNNING");
    wait(500);
    expect(gamepad.state).toBe("off");
    expect(frames()).toEqual([]);
  });

  describe("centre first", () => {
    it("holds the robot still until the pad was at rest once", () => {
      opMode("Drive", "RUNNING");
      stick(-1);
      gamepad.turnOn(1);
      status("yours");
      wait(300);
      expect(gamepad.state).toBe("centring");
      expect(frames().length).toBeGreaterThan(2);
      for (const frame of frames()) expect(frame).toEqual(neutral());
      stick(0);
      wait(20);
      expect(gamepad.state).toBe("on");
      stick(-1);
      wait(20);
      expect(last()).toEqual({ ...neutral(), ly: -1 });
    });

    it("also waits for a held button or trigger", () => {
      opMode("Drive", "RUNNING");
      press(pads[0]!, 0);
      gamepad.turnOn(1);
      status("yours");
      wait(100);
      expect(gamepad.state).toBe("centring");
      pads[0] = press(pad(), 7);
      wait(100);
      expect(gamepad.state).toBe("centring");
    });

    it.each<[string, () => void]>([
      ["another OpMode", () => opMode("Other", "RUNNING")],
      ["a stop", () => opMode(null, "STOPPED")],
      ["leaving RUNNING", () => opMode("Drive", "INIT")],
      ["the page's own Stop", () => link.runOpMode("stop")],
    ])("asks for it again after %s, without waiting for the next poll", (_, change) => {
      driving();
      stick(-1);
      wait(20);
      expect(last()).toMatchObject({ ly: -1 });
      change();
      expect(gamepad.state).toBe("centring");
      expect(last()).toEqual(neutral());
      wait(300);
      expect(last()).toEqual(neutral());
      stick(0);
      wait(20);
      stick(-1);
      wait(20);
      expect(last()).toMatchObject({ ly: -1 });
    });

    it("does not lurch when Start is pressed with a stick held", () => {
      opMode("Drive", "INIT");
      gamepad.turnOn(1);
      status("yours");
      wait(20);
      stick(-1);
      wait(20);
      expect(last()).toMatchObject({ ly: -1 });
      link.runOpMode("start");
      // The neutral frame goes out before the command.
      expect(socket().sent.at(-2)).toMatchObject(neutral());
      expect(socket().sent.at(-1)).toMatchObject({ type: "opMode", action: "start" });
      opMode("Drive", "RUNNING");
      wait(200);
      expect(gamepad.state).toBe("centring");
      expect(last()).toEqual(neutral());
    });

    /** The robot takes nothing after a change until it has seen a zero sent after it. */
    it("sends a zero after every change, also when one just went out", () => {
      opMode("Drive", "INIT");
      gamepad.turnOn(1);
      status("yours");
      wait(20);
      const before = frames().length;
      opMode("Drive", "RUNNING");
      expect(frames().slice(before)).toEqual([neutral()]);
      status("driverStation");
      expect(frames().slice(before)).toEqual([neutral(), neutral()]);
    });

    it("carries on by itself at a start with the pad at rest", () => {
      opMode("Drive", "INIT");
      gamepad.turnOn(1);
      status("yours");
      wait(20);
      opMode("Drive", "RUNNING");
      wait(20);
      expect(gamepad.state).toBe("on");
    });

    it("keeps driving when the robot repeats the same state", () => {
      driving();
      stick(-1);
      wait(20);
      opMode("Drive", "RUNNING");
      expect(gamepad.state).toBe("on");
      expect(last()).toMatchObject({ ly: -1 });
    });

    it("sends only zeros while no OpMode receives them", () => {
      gamepad.turnOn(1);
      status("noOpMode");
      wait(20);
      stick(-1);
      wait(200);
      expect(last()).toEqual(neutral());
      expect(gamepad.message).toMatch(/OpMode/);
      status("yours");
      wait(100);
      expect(last()).toEqual(neutral());
      expect(gamepad.message).toBe("Left stick Y is at -1.00. Let go of everything to start.");
    });

    it("says what is held, without a new text for every reading", () => {
      opMode("Drive", "RUNNING");
      stick(0.12);
      gamepad.turnOn(1);
      status("yours");
      wait(40);
      expect(gamepad.message).toBe("Left stick Y is at 0.12. Let go of everything to start.");
      const texts = new Set<string>();
      for (let i = 0; i < 50; i++) {
        stick(0.12 + i / 100);
        wait(20);
        texts.add(gamepad.message);
      }
      expect(texts.size).toBeGreaterThan(1);
      expect(texts.size).toBeLessThanOrEqual(4);
      press(pads[0]!, 1);
      wait(20);
      expect(gamepad.message).toMatch(/^Left stick Y is at 0\.\d\d, Button B is pressed\. Let go/);
      pads = [pad()];
      wait(20);
      expect(gamepad.message).toMatch(/^On/);
      expect(gamepad.state).toBe("on");
    });
  });

  describe("sending", () => {
    it("sends a change at the next poll and repeats a held value within 100 ms", () => {
      driving();
      stick(-0.5);
      wait(20);
      const before = frames().length;
      expect(last()).toMatchObject({ ly: expect.closeTo(-0.474, 3) });
      wait(1000);
      const repeats = frames().length - before;
      expect(repeats).toBeGreaterThanOrEqual(10);
      expect(repeats).toBeLessThan(20);
      stick(-1);
      wait(20);
      expect(last()).toMatchObject({ ly: -1 });
      const sent = socket().sent.filter((m) => m.type === "gamepad");
      for (const frame of sent) {
        expect(parseClientMessage(JSON.stringify(frame))).toEqual({ ok: true, message: frame });
      }
      // Each says when it was sent.
      expect(sent.at(-1)!.t).toBe(clock);
    });

    it("drives gamepad 2 when that is chosen", () => {
      driving(2);
      stick(1);
      wait(20);
      expect(last()).toEqual({ ...neutral(2), ly: 1 });
      gamepad.turnOff();
      expect(last()).toEqual(release(2));
    });

    it("does not queue on a slow link, and lets go when that lasts", () => {
      driving();
      socket().bufferedAmount = 100_000;
      const before = frames().length;
      stick(-1);
      wait(100);
      expect(frames()).toHaveLength(before);
      expect(gamepad.state).toBe("on");
      wait(300);
      expect(gamepad.state).toBe("off");
      expect(frames().slice(before)).toEqual([neutral(), release()]);
      expect(gamepad.reason).toMatch(/slow/);
    });

    it("still sends a zero at once on a slow link", () => {
      driving();
      stick(-1);
      wait(20);
      socket().bufferedAmount = 100_000;
      stick(0);
      wait(20);
      expect(last()).toEqual(neutral());
    });
  });

  describe("a slow link", () => {
    const turnOnAtRest = () => {
      opMode("Drive", "RUNNING");
      gamepad.turnOn(1);
      status("yours");
    };

    it("asks for an answer about every 200 ms while on, and not otherwise", () => {
      wait(900);
      expect(probes()).toHaveLength(1);
      driving();
      const before = probes().length;
      wait(2000);
      // Ten of its own and the two that go out each second anyway.
      expect(probes().length - before).toBeGreaterThanOrEqual(11);
      expect(probes().length - before).toBeLessThanOrEqual(13);
      gamepad.turnOff();
      const after = probes().length;
      wait(900);
      expect(probes().length - after).toBeLessThanOrEqual(1);
    });

    it("does not move anything before an answer came in under 250 ms", () => {
      roundTrip = 260;
      turnOnAtRest();
      wait(1000);
      expect(gamepad.state).toBe("centring");
      expect(gamepad.message).toMatch(/slow/);
      stick(-1);
      wait(100);
      expect(last()).toEqual(neutral());
      stick(0);
      roundTrip = 240;
      wait(500);
      expect(gamepad.state).toBe("on");
      expect(gamepad.message).toMatch(/On/);
    });

    it("does not count an answer from before it was turned on", () => {
      roundTrip = 200;
      turnOnAtRest();
      wait(180);
      gamepad.turnOff();
      turnOnAtRest();
      wait(40);
      expect(gamepad.state).toBe("centring");
      wait(180);
      expect(gamepad.state).toBe("on");
    });

    it("turns off when an answer is missing for 500 ms, and lets go", () => {
      driving();
      stick(-1);
      wait(20);
      roundTrip = 2000;
      const before = frames().length;
      let elapsed = 0;
      while (gamepad.state === "on" && elapsed < 3000) {
        wait(20);
        elapsed += 20;
      }
      expect(elapsed).toBeGreaterThan(480);
      // The next question may have been up to 200 ms away.
      expect(elapsed).toBeLessThanOrEqual(740);
      expect(gamepad.reason).toMatch(/too slow/);
      expect(frames().slice(before).slice(-2)).toEqual([neutral(), release()]);
      wait(3000);
      expect(gamepad.state).toBe("off");
    });

    it("turns off for an answer that took too long, even if no poll saw it missing", () => {
      driving();
      roundTrip = Infinity;
      wait(300);
      const { t } = socket().asked[0];
      clock = t + 501;
      socket().say({ type: "pong", t });
      expect(gamepad.state).toBe("off");
      expect(gamepad.reason).toMatch(/too slow/);
    });

    it("turns off with that reason when the link was slow from the start, and can try again", () => {
      roundTrip = 2000;
      turnOnAtRest();
      wait(600);
      expect(gamepad.state).toBe("off");
      expect(gamepad.reason).toMatch(/too slow/);
      expect(frames().filter((f) => f.type === "gamepad")).toEqual(
        frames().filter((f) => f.type === "gamepad").map(() => neutral()),
      );
      roundTrip = 20;
      wait(3000);
      driving();
    });

    it("keeps driving at an ordinary round trip", () => {
      roundTrip = 60;
      turnOnAtRest();
      wait(5000);
      expect(gamepad.state).toBe("on");
    });
  });

  describe("turning off", () => {
    const event = (type: string, from: EventTarget = window) => from.dispatchEvent(new Event(type));
    const unplug = (p: FakePad) =>
      window.dispatchEvent(Object.assign(new Event("gamepaddisconnected"), { gamepad: p }));

    it.each<[string, RegExp, () => void]>([
      ["the user", /You turned it off/, () => gamepad.turnOff()],
      ["window blur", /window/, () => event("blur")],
      ["a page that lost the focus unnoticed", /window/, () => ((document.focused = false), wait(20))],
      ["a hidden page", /hidden/, () => ((document.hidden = true), event("visibilitychange", document))],
      ["leaving the page", /page/, () => event("pagehide")],
      ["an unplugged controller", /disconnected/, () => unplug(pads[0]!)],
      ["a controller no longer listed", /disconnected/, () => ((pads = [null]), wait(20))],
      ["a controller listed as not connected", /disconnected/, () => ((pads[0]!.connected = false), wait(20))],
      ["another controller on its index", /disconnected/, () => {
        pads = [press(pad(0, "Other (STANDARD GAMEPAD)"), 0)];
        wait(20);
      }],
      ["the robot letting go", /robot/i, () => status("released")],
      ["another app holding the gamepad", /Another app/, () => status("taken")],
      ["an error while reading", /could not be read/, () => {
        getGamepads = () => {
          throw new Error("no");
        };
        wait(20);
      }],
      ["a poll gap", /paused/, () => ((clock += 300), vi.advanceTimersByTime(20))],
      ["the page connecting elsewhere", /connection/i, () => link.disconnect()],
    ])("%s: one zero, one release, then nothing", (_, why, end) => {
      driving();
      stick(-1);
      wait(20);
      const from = socket();
      const before = frames(from).length;
      end();
      expect(gamepad.state).toBe("off");
      expect(gamepad.reason).toMatch(why);
      wait(1000);
      expect(frames(from).slice(before)).toEqual([neutral(), release()]);
      expect(gamepad.state).toBe("off");
    });

    it("leaves no timer or listener behind", () => {
      driving();
      expect(vi.getTimerCount()).toBeGreaterThan(idleTimers);
      gamepad.turnOff();
      expect(vi.getTimerCount()).toBe(idleTimers);
      const { reason } = gamepad;
      event("blur");
      event("pagehide");
      unplug(pads[0]!);
      expect(gamepad.reason).toBe(reason);
    });

    it("stays off when a lost connection comes back", () => {
      driving();
      const old = socket();
      const before = frames().length;
      old.onclose?.({});
      expect(gamepad.state).toBe("off");
      expect(gamepad.reason).toMatch(/connection/i);
      wait(600);
      socket().onopen?.({});
      hello();
      opMode("Drive", "RUNNING");
      wait(300);
      expect(link.state).toBe("live");
      expect(socket()).not.toBe(old);
      expect(frames()).toEqual([]);
      expect(frames(old)).toHaveLength(before);
    });

    it("turns off when a send finds the socket broken", () => {
      driving();
      socket().send = () => {
        throw new Error("closed");
      };
      stick(-1);
      wait(20);
      expect(gamepad.state).toBe("off");
      expect(link.state).toBe("waiting");
    });

    it("turns off when another robot answers on the same socket", () => {
      driving();
      hello([]);
      expect(gamepad.state).toBe("off");
    });

    it("ignores another controller being unplugged and statuses about the other gamepad", () => {
      driving();
      unplug(pad(1));
      status("released", 2);
      status("taken", 2);
      expect(gamepad.state).toBe("on");
    });

    it("is not turned off by the answer to its last release", () => {
      driving();
      gamepad.turnOff();
      gamepad.turnOn(1);
      status("released");
      status("yours");
      wait(20);
      expect(gamepad.state).toBe("on");
    });
  });

  it("stays on but still while a Driver Station gamepad has the place", () => {
    driving();
    stick(-1);
    wait(20);
    status("driverStation");
    expect(last()).toEqual(neutral());
    wait(300);
    expect(gamepad.state).toBe("centring");
    expect(gamepad.message).toBe(
      "Not in use: a controller at the Driver Station has gamepad 1. Unplug it there, or turn this off and choose Gamepad 2.",
    );
    // At rest is not enough while the other one has it.
    stick(0);
    wait(40);
    stick(-1);
    wait(200);
    expect(last()).toEqual(neutral());
    status("yours");
    wait(200);
    expect(last()).toEqual(neutral());
    stick(0);
    wait(20);
    stick(-1);
    wait(20);
    expect(last()).toMatchObject({ ly: -1 });
  });

  describe("refusing", () => {
    const refused = (why: RegExp) => {
      gamepad.turnOn(1);
      expect(gamepad.state).toBe("off");
      expect(gamepad.reason).toMatch(why);
      wait(200);
      expect(frames()).toEqual([]);
    };

    it("a robot without the feature", () => {
      hello([]);
      refused(/robot/i);
    });

    it("no connection", () => {
      link.disconnect();
      refused(/robot/i);
    });

    it("no controller", () => {
      pads = [null, null];
      refused(/Connect a controller by USB or Bluetooth and press a button on it/);
    });

    it("a controller with another layout", () => {
      pads = [pad(0, "Old Stick", "")];
      refused(/Old Stick.*layout.*Logitech.*X\/D switch/);
    });

    it("says that as soon as the controller is chosen, and no longer once another one is", () => {
      const TEXT = /^Old Stick cannot be used.*X\/D switch/;
      pads = [pad(0, "Old Stick", "")];
      const stop = gamepad.watch();
      expect(gamepad.message).toMatch(TEXT);
      refused(TEXT);
      // Once, not twice.
      expect(gamepad.message).toBe(gamepad.reason);
      pads = [pad(0, "Old Stick", ""), pad(1)];
      wait(200);
      expect(gamepad.message).toBe("Off");
      gamepad.choose(0);
      expect(gamepad.message).toMatch(TEXT);
      gamepad.choose(1);
      expect(gamepad.message).toBe("Off");
      stop();
    });

    it("suggests another browser when a page without https sees no controller", () => {
      pads = [];
      const stop = gamepad.watch();
      expect(gamepad.message).not.toMatch(/Chrome/);
      stop();
      secure = false;
      refused(/press a button on it.*Chrome or Edge/);
      expect(gamepad.message).toBe(gamepad.reason);
    });

    it("a browser that does not let the page read controllers", () => {
      getGamepads = () => {
        throw new TypeError("navigator.getGamepads is not a function");
      };
      refused(/browser/);
    });
  });

  describe("several controllers", () => {
    const B = "Wireless Controller (STANDARD GAMEPAD)";

    it("takes the first standard one that was touched, and keeps it", () => {
      pads = [pad(0, "Old Stick", ""), pad(1), pad(2, B)];
      const stop = gamepad.watch();
      expect(gamepad.pads.map((p) => p.name)).toEqual(["Old Stick", "Xbox 360 Controller", "Wireless Controller"]);
      expect(gamepad.chosen?.index).toBe(1);
      press(pads[2]!, 0);
      wait(200);
      expect(gamepad.chosen?.index).toBe(2);
      press(pads[1]!, 0);
      wait(200);
      expect(gamepad.chosen?.index).toBe(2);
      stop();
      expect(vi.getTimerCount()).toBe(idleTimers);
    });

    it("uses the one the user picks, and does not switch while on", () => {
      pads = [pad(0), pad(1, B)];
      const stop = gamepad.watch();
      gamepad.choose(1);
      opMode("Drive", "RUNNING");
      gamepad.turnOn(1);
      status("yours");
      wait(20);
      gamepad.choose(0);
      stick(-1);
      wait(40);
      expect(last()).toEqual(neutral());
      pads[1]!.axes[0] = 1;
      wait(20);
      expect(last()).toMatchObject({ lx: 1 });
      stop();
    });

    it("forgets a picked controller that left", () => {
      pads = [pad(0), pad(1, B)];
      const stop = gamepad.watch();
      gamepad.choose(1);
      pads = [pad(0), pad(1, "Other (STANDARD GAMEPAD)")];
      wait(200);
      expect(gamepad.chosen?.index).toBe(0);
      stop();
    });
  });
});
