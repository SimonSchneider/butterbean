const MAX_COUNTER = 0xffff;
/** Matches maxClockSkew on the server. */
const MAX_SKEW = 60_000;

/**
 * Hands out stamps that sort by time: 12 hex digits of Unix milliseconds, 4 of
 * a counter, a dash, and this device's id. It never goes back, and never falls
 * behind a stamp it has seen, so an edit always beats what it was based on.
 */
export class Clock {
  /** Server time minus this device's time. */
  offset = 0;
  private ms = 0;
  private counter = 0;
  readonly device: string;
  private readonly wall: () => number;

  constructor(device: string, wall: () => number = Date.now) {
    this.device = device;
    this.wall = wall;
  }

  next(): string {
    const now = Math.round(this.wall() + this.offset);
    if (now > this.ms) {
      this.ms = now;
      this.counter = 0;
    } else if (this.counter < MAX_COUNTER) {
      this.counter++;
    } else {
      this.ms++;
      this.counter = 0;
    }
    return `${hex(this.ms, 12)}${hex(this.counter, 4)}-${this.device}`;
  }

  observe(stamp: string): void {
    const ms = parseInt(stamp.slice(0, 12), 16);
    const counter = parseInt(stamp.slice(12, 16), 16);
    if (ms > this.ms || (ms === this.ms && counter > this.counter)) {
      this.ms = ms;
      this.counter = counter;
    }
  }

  /** Recovers from having run ahead, once nothing with such a stamp is left. */
  settle(): void {
    const now = Math.round(this.wall() + this.offset);
    if (this.ms > now + MAX_SKEW) {
      this.ms = now;
      this.counter = 0;
    }
  }
}

function hex(n: number, width: number): string {
  return n.toString(16).padStart(width, "0");
}

/** A random id of 8 characters. Every open tab counts as its own device. */
export function newDeviceId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}
