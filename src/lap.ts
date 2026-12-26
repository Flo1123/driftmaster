export interface LapRecord {
  time: number;
  splits: number[]; // time at every track sample
  path: number[]; // x, z, yaw at PATH_RATE per second, replayed as the ghost
}

export const PATH_RATE = 20;
const START = 3; // sample the start line is on

export function formatTime(t: number) {
  const ms = Math.round(t * 1000);
  return `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
}

/** Times laps. Progress has to be driven sample by sample, so a lap can't be skipped or reversed. */
export class LapTimer {
  time = 0;
  progress = 0; // samples since the line, negative before the first crossing
  valid = true;
  last = 0;
  delta = 0; // against the best lap at the same spot
  finished = 0; // counts completed laps
  improved = false; // whether the last completed lap was a new best
  private position = -1;
  private splits: number[] = [];
  private path: number[] = [];

  constructor(private readonly samples: number, public best?: LapRecord) {}

  /** Call when the car is put down on the track before the line. */
  place(position: number) {
    this.position = position;
    this.progress = position - START;
    if (this.progress > this.samples / 2) this.progress -= this.samples;
    this.clear(0);
  }

  private clear(time: number) {
    this.time = time;
    this.delta = 0;
    this.valid = true;
    this.splits = [];
    this.path = [];
  }

  update(position: number, x: number, z: number, yaw: number, dt: number) {
    const n = this.samples;
    let d = position - this.position;
    if (d > n / 2) d -= n;
    else if (d < -n / 2) d += n;
    this.position = position;
    const before = this.progress;
    this.progress += d;
    if (this.progress < 0) {
      // Backed over the line: the lap starts again at the next crossing
      if (before >= 0) this.clear(0);
      return;
    }
    if (before < 0) this.time = (this.progress / d) * dt;
    else this.time += dt;

    if (this.progress >= n && this.splits.length >= n - 1) {
      const extra = ((this.progress - n) / d) * dt;
      this.last = this.time - extra;
      while (this.splits.length < n) this.splits.push(this.last);
      this.improved = this.valid && (!this.best || this.last < this.best.time);
      if (this.improved) this.best = { time: this.last, splits: this.splits, path: this.path };
      this.finished++;
      this.progress -= n;
      this.clear(extra);
    }
    while (this.splits.length <= this.progress && this.splits.length < n) this.splits.push(this.time);
    if (this.time * PATH_RATE >= this.path.length / 3) this.path.push(x, z, yaw);
    if (this.best) this.delta = this.time - this.best.splits[Math.min(n - 1, Math.floor(this.progress))];
  }
}
