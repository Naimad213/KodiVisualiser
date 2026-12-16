/**
 * Port of KodiPursuit's KF: a one-number Kalman filter. Q is how fast the real
 * value moves away from the model, R is how much the sensor is distrusted. The
 * robot runs one of these per velocity axis, about every 10 ms.
 */
export class KF {
  #q = 0;
  #r = 0;
  #p = 1;
  #x = 0;

  constructor(q: number, r: number, initial: number) {
    this.setNoise(q, r);
    this.#x = Number.isFinite(initial) ? initial : 0;
  }

  setNoise(q: number, r: number): void {
    this.#q = Number.isFinite(q) ? Math.max(0, q) : 0;
    this.#r = Number.isFinite(r) ? Math.max(0, r) : 0;
  }

  reset(value: number): void {
    this.#x = Number.isFinite(value) ? value : 0;
    this.#p = 1;
  }

  update(measurement: number): number {
    if (!Number.isFinite(measurement)) return this.#x;
    this.#p += this.#q;
    const denominator = this.#p + this.#r;
    if (denominator <= 0) {
      // No noise at all: the measurement is the truth (0 / 0 would poison the state).
      this.#x = measurement;
      this.#p = 0;
      return this.#x;
    }
    const gain = this.#p / denominator;
    this.#x += gain * (measurement - this.#x);
    this.#p = (1 - gain) * this.#p;
    return this.#x;
  }
}

/** The robot loop the filter runs in, which the lag figures are measured in. */
export const FILTER_STEP_MS = 10;

export interface FilterFacts {
  /** False when either value is 0: the robot then uses the raw velocity. */
  on: boolean;
  /** The share of each new reading that gets through once settled, 0 to 1. */
  gain: number;
  /** Time for a sudden change to show 95% in the output, in milliseconds. */
  settleMs: number;
  /** Noise left in the output, against noise going in, 0 to 1. */
  noiseLeft: number;
}

/**
 * What a Q and R do once the filter has settled. The gain is the root of
 * P^2 - Q P - Q R = 0 over the prediction variance P, and the filter then acts
 * like an exponential average with that gain.
 */
export function filterFacts(q: number, r: number): FilterFacts {
  if (!(q > 0) || !(r > 0)) return { on: false, gain: 1, settleMs: 0, noiseLeft: 1 };
  const variance = (q + Math.sqrt(q * q + 4 * q * r)) / 2;
  const gain = variance / (variance + r);
  const steps = gain >= 1 ? 1 : Math.log(0.05) / Math.log(1 - gain);
  return {
    on: true,
    gain,
    settleMs: Math.ceil(steps) * FILTER_STEP_MS,
    noiseLeft: Math.sqrt(gain / (2 - gain)),
  };
}
