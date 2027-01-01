/*
 * MOD LOG
 * - 2026-12-28 | 2979949 | pre-release | BrowserGamepad: poll browser controller, enforce centring, and auto-stop on focus or link loss.
 * - 2026-12-28 | e821358 | pre-release | #poll, #answered, #send: probe link RTT and shut off on slow or stale answers.
 * - 2027-01-01 | pre-release | pre-release | message, #controllerProblem, #showHeld: say what to do about a Driver Station controller, what is not at rest, and a controller or browser that cannot be used.
 */
/**
 * Drives gamepad 1 or 2 of the robot from a controller on this computer.
 *
 * This moves a real robot, so whatever is unclear here stops it. Only the user
 * turns it on, everything unexpected turns it off, and after each change of the
 * OpMode the controller has to be seen at rest before it moves anything. The robot
 * enforces the same and ignores late frames, but it cannot see lag that was there
 * from the start; this page can, because it times the robot's answers.
 */
import type { GamepadId, GamepadSlotState, GamepadValues } from "../protocol/messages";
import type { RobotConnection } from "./connection.svelte";
import { NEUTRAL, held, isNeutral, readStandard, sameValues, shortName, type PadLike } from "./gamepadMap";

const POLL_MS = 20;
/** A held value is repeated this often; the robot lets go after 300 ms of silence. */
const REPEAT_MS = 100;
/** How often the robot is asked for an answer. */
const PROBE_MS = 200;
/** An answer this quick is needed once before anything moves. */
const QUICK_MS = 250;
/** An answer that takes longer than this turns it off. */
const TOO_SLOW_MS = 500;
/** With nothing read, or nothing sent, for this long the robot is no longer under control. */
const LOST_MS = 250;
/** How often to look for controllers while the page only offers them. */
const SCAN_MS = 100;
/** How often the shown travel of a held stick follows it, so that it can be read, and read out. */
const HELD_MS = 500;

export const CENTRE_TEXT = "Centre the sticks and release all buttons to start";
export const SLOW_TEXT = "Waiting: the robot answers too slowly";
const TOO_SLOW_TEXT = "Turned off: the connection is too slow to drive.";
export const CONNECT_TEXT = "Connect a controller by USB or Bluetooth and press a button on it";
const INSECURE_TEXT =
  `${CONNECT_TEXT}. If none shows up, open this page in Chrome or Edge: other browsers may hide controllers from a page without https.`;
const BLOCKED_TEXT = "This browser does not let this page read controllers. Try Chrome or Edge.";

/** The parts of the browser's `Gamepad` used here. */
interface BrowserPad extends PadLike {
  readonly index: number;
  readonly id: string;
  readonly mapping: string;
  readonly connected: boolean;
}

/** What this needs from the page, so tests can stand one in. */
export interface GamepadPage {
  now(): number;
  /** Run again and again until the returned function is called. */
  every(ms: number, run: () => void): () => void;
  getGamepads(): readonly (BrowserPad | null)[];
  /** The page came over https or from this computer. */
  readonly secure: boolean;
  window: EventTarget;
  document: EventTarget & { readonly hidden: boolean; hasFocus(): boolean };
}

const browserPage = (): GamepadPage => ({
  now: () => performance.now(),
  every: (ms, run) => {
    const timer = setInterval(run, ms);
    return () => clearInterval(timer);
  },
  getGamepads: () => navigator.getGamepads(),
  secure: window.isSecureContext,
  window,
  document,
});

/** A connected controller. Its index alone may belong to another one later. */
export interface Controller {
  index: number;
  id: string;
  name: string;
  standard: boolean;
}

const same = (a: { index: number; id: string }, b: { index: number; id: string }) =>
  a.index === b.index && a.id === b.id;

export class BrowserGamepad {
  /** `centring`: on, but sending only zeros until the controller was seen at rest. */
  state = $state<"off" | "centring" | "on">("off");
  /** What the robot last said about the gamepad, since it was turned on. */
  status = $state<GamepadSlotState | null>(null);
  /** Which of the robot's gamepads this drives. */
  id = $state<GamepadId>(1);
  /** Why it is off, or null before it was ever on. */
  reason = $state<string | null>(null);
  /** The controllers the browser shows; it hides them until a button is pressed. */
  pads = $state.raw<Controller[]>([]);
  /** The browser does not let this page read controllers at all. */
  blocked = $state(false);

  /** The robot answers, but not yet quickly enough to start. */
  #slow = $state(false);
  /** What is not at rest while that is waited for, or null. */
  #held = $state<string | null>(null);
  #heldAt = -Infinity;
  /** `reason` is about the controllers here, which may have changed since. */
  #aboutController = $state(false);
  #picked = $state.raw<Controller | null>(null);
  #touched = $state.raw<Controller | null>(null);

  /** The controller that would be used: the user's choice, else the first one touched. */
  chosen: Controller | null = $derived.by(() => {
    const here = (c: Controller | null) => this.pads.find((p) => c && same(p, c));
    return (
      here(this.#picked) ??
      here(this.#touched) ??
      this.pads.find((p) => p.standard) ??
      this.pads[0] ??
      null
    );
  });

  /** The state in words. */
  message: string = $derived.by(() => {
    if (this.state === "off") {
      const reason = this.#aboutController ? null : this.reason;
      return [reason, this.#controllerProblem()].filter(Boolean).join(" ") || "Off";
    }
    if (this.status === "driverStation") {
      const other = this.id === 1 ? 2 : 1;
      return `Not in use: a controller at the Driver Station has gamepad ${this.id}. Unplug it there, or turn this off and choose Gamepad ${other}.`;
    }
    if (this.status === "noOpMode") return "Waiting: no OpMode is initialized or running";
    if (this.state === "centring" && this.#slow) return SLOW_TEXT;
    if (this.state === "centring" && this.#held) return `${this.#held}. Let go of everything to start.`;
    return this.state === "centring" ? CENTRE_TEXT : `On: driving gamepad ${this.id}`;
  });

  #link: RobotConnection;
  #page: () => GamepadPage;
  /** The controller in use. */
  #bound: Controller | null = null;
  #cleanups: (() => void)[] = [];
  #lastPoll = 0;
  /** The last frame that went out, and when. */
  #sent: GamepadValues | null = null;
  #sentAt = 0;
  /** When each question to the robot that has no answer yet was asked, oldest first. */
  #asked: number[] = [];
  #askedAt = -Infinity;
  /** An answer was quick since this was turned on. */
  #quick = false;

  constructor(link: RobotConnection, page?: GamepadPage) {
    this.#link = link;
    this.#page = page ? () => page : browserPage;
    link.gamepadListener = {
      status: (id, state) => this.#robotSaid(id, state),
      opModeMoved: () => this.#centre(),
      linkEnded: () => this.#off("The connection to the robot ended."),
      answered: (t) => this.#answered(t),
    };
  }

  /** Keep `pads` up to date until the returned function is called. */
  watch(): () => void {
    this.#scan();
    return this.#page().every(SCAN_MS, () => this.#scan());
  }

  /** Use the controller at this index. Not while on: that would skip centring. */
  choose(index: number): void {
    if (this.state !== "off") return;
    this.#picked = this.pads.find((p) => p.index === index) ?? null;
  }

  /** Call this only for a click of the user. */
  turnOn(id: GamepadId): void {
    if (this.state !== "off") return;
    this.#scan();
    const refusal = this.#refusal();
    const problem = refusal ? null : this.#controllerProblem();
    this.#aboutController = problem !== null;
    if (refusal || problem) {
      this.reason = refusal ?? problem;
      return;
    }
    const page = this.#page();
    this.#bound = this.chosen;
    this.id = id;
    this.status = null;
    this.reason = null;
    this.#sent = null;
    this.#held = null;
    this.#lastPoll = this.#sentAt = page.now();
    this.#askedAt = -Infinity;
    this.#quick = this.#slow = false;
    this.state = "centring";
    this.#listen(page.window, "blur", () => this.#off("Turned off: the window lost the focus."));
    this.#listen(page.window, "pagehide", () => this.#off("Turned off: the page was left."));
    this.#listen(page.window, "gamepaddisconnected", (event) => {
      const gone = (event as Partial<GamepadEvent>).gamepad;
      if (gone && this.#bound && same(gone, this.#bound)) this.#unplugged();
    });
    this.#listen(page.document, "visibilitychange", () => {
      if (page.document.hidden) this.#hidden();
    });
    this.#cleanups.push(page.every(POLL_MS, () => this.#poll(page)));
    this.#poll(page);
  }

  turnOff(): void {
    this.#off("You turned it off.");
  }

  #refusal(): string | null {
    if (this.#link.state !== "live") return "Connect to the robot first.";
    if (!this.#link.hasGamepad) return "This robot does not take a gamepad from the browser.";
    return null;
  }

  /** Why no controller here can be used. Shown before the click too. */
  #controllerProblem(): string | null {
    if (this.blocked) return BLOCKED_TEXT;
    if (!this.chosen) return this.#page().secure ? CONNECT_TEXT : INSECURE_TEXT;
    if (!this.chosen.standard) {
      return `${this.chosen.name} cannot be used: the browser does not know its button layout. Some Logitech controllers have an X/D switch: set it to X.`;
    }
    return null;
  }

  #connected(page: GamepadPage): BrowserPad[] {
    return [...page.getGamepads()].filter((p): p is BrowserPad => p !== null && p.connected);
  }

  #scan(): void {
    let found: BrowserPad[] = [];
    try {
      found = this.#connected(this.#page());
      this.blocked = false;
    } catch {
      this.blocked = true;
    }
    const known = this.pads;
    if (found.length !== known.length || !found.every((p, i) => same(p, known[i]))) {
      this.pads = found.map((p) => ({
        index: p.index,
        id: p.id,
        name: shortName(p.id),
        standard: p.mapping === "standard",
      }));
    }
    const here = (c: Controller | null) => c !== null && this.pads.some((p) => same(p, c));
    if (this.#picked && !here(this.#picked)) this.#picked = null;
    if (!here(this.#touched)) {
      const touched = found.findIndex((p) => p.mapping === "standard" && !isNeutral(readStandard(p)));
      const next = this.pads[touched] ?? null;
      if (next !== this.#touched) this.#touched = next;
    }
  }

  #poll(page: GamepadPage): void {
    if (this.state === "off") return;
    try {
      const now = page.now();
      // The computer slept or the browser held the timers back: what was held then may not be now.
      if (now - this.#lastPoll > LOST_MS) return this.#off("Turned off: the page was paused for a moment.");
      this.#lastPoll = now;
      if (this.#link.state !== "live") return this.#off("The connection to the robot ended.");
      if (page.document.hidden) return this.#hidden();
      if (!page.document.hasFocus()) return this.#off("Turned off: the window lost the focus.");
      const pad = this.#connected(page).find((p) => this.#bound && same(p, this.#bound));
      if (!pad || pad.mapping !== "standard") return this.#unplugged();
      if (this.#asked.length > 0 && now - this.#asked[0] > TOO_SLOW_MS) return this.#off(TOO_SLOW_TEXT);
      if (now - this.#askedAt >= PROBE_MS) {
        this.#askedAt = now;
        this.#asked.push(now);
        this.#link.probe(now);
      }
      const values = readStandard(pad);
      if (this.state === "centring" && this.status === "yours" && this.#quick && isNeutral(values)) {
        this.state = "on";
      }
      this.#showHeld(pad, now);
      this.#send(this.state === "on" ? values : NEUTRAL, now);
    } catch {
      this.#off("Turned off: the controller could not be read.");
    }
  }

  #showHeld(pad: BrowserPad, now: number): void {
    const items = this.state === "centring" ? held(pad) : [];
    const text = items.join(", ") || null;
    const names = (from: string | null) => from?.replace(/ is at -?[\d.]+/g, "");
    // The numbers move with every reading; the rest is shown at once.
    if (text === this.#held || (names(text) === names(this.#held) && now - this.#heldAt < HELD_MS)) return;
    this.#held = text;
    this.#heldAt = now;
  }

  #answered(t: number): void {
    const index = this.#asked.indexOf(t);
    // From before it was last turned off.
    if (index < 0) return;
    this.#asked.splice(index, 1);
    const took = this.#page().now() - t;
    if (took > TOO_SLOW_MS) return this.#off(TOO_SLOW_TEXT);
    if (took < QUICK_MS) this.#quick = true;
    this.#slow = !this.#quick;
  }

  /** Send what changed, or repeat it before the robot thinks this page is gone. */
  #send(values: GamepadValues, now: number, always = false): void {
    const waited = now - this.#sentAt;
    // Counts the wait for the next poll, which would be too late.
    if (!always && this.#sent && sameValues(values, this.#sent) && waited + POLL_MS < REPEAT_MS) return;
    if (this.#link.sendGamepad(this.id, values)) {
      this.#sent = values;
      this.#sentAt = now;
    } else if (waited > LOST_MS) {
      this.#off(TOO_SLOW_TEXT);
    }
  }

  /** Stop at once, and send only zeros until the controller was seen at rest. */
  #centre(): void {
    if (this.state === "off") return;
    this.state = "centring";
    // Always, because the robot takes nothing until it has seen a zero after the change.
    this.#send(NEUTRAL, this.#page().now(), true);
  }

  #robotSaid(id: GamepadId, state: GamepadSlotState): void {
    if (this.state === "off" || id !== this.id) return;
    if (state === "released") {
      // The robot answers a new claim before it can end it, so this one is about the last time.
      if (this.status === null) return;
      return this.#off("Turned off: nothing from this page reached the robot in time for a moment.");
    }
    if (state === "taken") return this.#off(`Another app is driving gamepad ${id}.`);
    this.status = state;
    if (state !== "yours") this.#centre();
  }

  #hidden(): void {
    this.#off("Turned off: the page was hidden.");
  }

  #unplugged(): void {
    this.#off("Turned off: the controller disconnected.");
  }

  /** The only way out of on: one zero, one release, then silence. */
  #off(reason: string): void {
    if (this.state === "off") return;
    // First, because sending can end the connection and come back here.
    this.state = "off";
    this.reason = reason;
    this.#aboutController = false;
    this.status = null;
    this.#bound = null;
    this.#asked = [];
    for (const cleanup of this.#cleanups.splice(0)) cleanup();
    this.#link.sendGamepad(this.id, NEUTRAL);
    this.#link.releaseGamepad(this.id);
  }

  #listen(target: EventTarget, type: string, run: (event: Event) => void): void {
    target.addEventListener(type, run);
    this.#cleanups.push(() => target.removeEventListener(type, run));
  }
}
