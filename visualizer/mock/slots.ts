/**
 * Who drives gamepad 1 and 2 of the pretend robot: the same rules as
 * GamepadSlots.java, which says why they are so, without a Driver Station.
 */
import type {
  ActiveOpMode,
  GamepadId,
  GamepadMessage,
  GamepadSlotState,
  GamepadValues,
} from "../src/protocol/messages";
import { NEUTRAL, isNeutral } from "../src/live/gamepadMap";

/** An app without a frame in time for this long loses its gamepad. */
const SILENCE_MS = 300;
/** A frame that took this much longer than the quickest one of its claim is too old to act on. */
const LATE_MS = 200;
/** How much later the quickest frame may seem per millisecond, as the two clocks drift apart. */
const DRIFT = 0.001;

/** The parts of the robot this needs. `active` is another object after every change. */
export interface Drivable {
  active(): ActiveOpMode;
  /** False if there is no OpMode to receive the values. */
  applyGamepad(id: GamepadId, values: GamepadValues): boolean;
  resetGamepad(id: GamepadId): void;
}

interface Slot<Client> {
  id: GamepadId;
  owner: Client | null;
  lastFrame: number;
  /** The least of (arrival - time sent) in this claim, let rise by DRIFT up to `delayAt`. */
  leastDelay: number;
  delayAt: number;
  /** Zeros are applied until the app was seen at rest. */
  needsRest: boolean;
  told: Map<Client, GamepadSlotState>;
  /** Apps that fell silent here and have not let go since. */
  lapsed: Set<Client>;
}

export class GamepadSlots<Client> {
  #slots = ([1, 2] as const).map((id): Slot<Client> => ({
    id,
    owner: null,
    lastFrame: 0,
    leastDelay: 0,
    delayAt: 0,
    needsRest: true,
    told: new Map(),
    lapsed: new Set(),
  }));
  #robot: Drivable;
  #say: (client: Client, id: GamepadId, state: GamepadSlotState) => void;
  #now: () => number;
  #active: ActiveOpMode;

  constructor(
    robot: Drivable,
    say: (client: Client, id: GamepadId, state: GamepadSlotState) => void,
    now: () => number = () => performance.now(),
  ) {
    this.#robot = robot;
    this.#say = say;
    this.#now = now;
    this.#active = robot.active();
  }

  frame(client: Client, { type: _, id, t, ...values }: GamepadMessage): void {
    const slot = this.#slots[id - 1];
    const now = this.#now();
    this.#endIfSilent(slot, now);
    if (slot.lapsed.has(client)) return;
    if (slot.owner !== null && slot.owner !== client) return this.#tell(slot, client, "taken");
    const absurd = Math.abs(t) > Number.MAX_SAFE_INTEGER;
    if (slot.owner === null) {
      if (absurd) return;
      slot.owner = client;
      slot.needsRest = true;
      slot.leastDelay = now - t;
      slot.delayAt = now;
    }
    const late = absurd || this.#late(slot, now, t);
    const neutral = isNeutral(values);
    if (!late) slot.lastFrame = now;
    else if (!neutral) return;
    this.opModeMoved();
    if (neutral && !late) slot.needsRest = false;
    const applied = this.#robot.applyGamepad(id, slot.needsRest ? NEUTRAL : values);
    if (!applied) slot.needsRest = true;
    this.#tell(slot, client, applied ? "yours" : "noOpMode");
  }

  release(client: Client, id: GamepadId): void {
    const slot = this.#slots[id - 1];
    slot.lapsed.delete(client);
    if (slot.owner === client) this.#free(slot);
    this.#tell(slot, client, "released");
  }

  remove(client: Client): void {
    for (const slot of this.#slots) {
      slot.told.delete(client);
      slot.lapsed.delete(client);
      if (slot.owner === client) this.#free(slot);
    }
  }

  /** Zero both gamepads if the OpMode or its status changed. */
  opModeMoved(): void {
    const active = this.#robot.active();
    if (active === this.#active) return;
    this.#active = active;
    for (const slot of this.#slots) {
      slot.needsRest = true;
      this.#robot.resetGamepad(slot.id);
    }
  }

  /** The watchdog; call it every few milliseconds. */
  watch(): void {
    this.opModeMoved();
    for (const slot of this.#slots) this.#endIfSilent(slot, this.#now());
  }

  #late(slot: Slot<Client>, now: number, t: number): boolean {
    const delay = now - t;
    const least = slot.leastDelay + (now - slot.delayAt) * DRIFT;
    slot.leastDelay = Math.min(least, delay);
    slot.delayAt = now;
    // Everything before this was late without showing it, or the app's clock jumped.
    if (delay < least - LATE_MS) slot.needsRest = true;
    return delay > least + LATE_MS;
  }

  #endIfSilent(slot: Slot<Client>, now: number): void {
    const silent = slot.owner;
    if (silent === null || now - slot.lastFrame < SILENCE_MS) return;
    slot.lapsed.add(silent);
    this.#free(slot);
    this.#tell(slot, silent, "released");
  }

  #free(slot: Slot<Client>): void {
    slot.owner = null;
    this.#robot.resetGamepad(slot.id);
  }

  #tell(slot: Slot<Client>, client: Client, state: GamepadSlotState): void {
    if ((slot.told.get(client) ?? "released") === state) return;
    slot.told.set(client, state);
    this.#say(client, slot.id, state);
  }
}
