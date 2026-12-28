import { HANDLING } from './cars';
import { collideWalls } from './collide';
import { CarState, G, STEP, stepCar, type Input } from './physics';
import type { Track } from './track';

export type Level = 'easy' | 'medium' | 'hard';

/** What the drivers dare to do, in g, and their top speed in m/s. */
const SKILL: Record<Level, { corner: number; brake: number; top: number }> = {
  easy: { corner: 0.75, brake: 0.6, top: 42 },
  medium: { corner: 1.05, brake: 0.85, top: 50 },
  hard: { corner: 1.4, brake: 1.15, top: 70 },
};
const PACE = [1, 0.97, 0.94]; // the front car on the grid is the fastest
export const OPPONENTS = PACE.length;

const LINE = 3; // sample the start line is on
const ROOM = 2.7; // sideways distance to pass another car, m
const CAREFUL = 6; // braking behind other cars, m/s^2
const h = HANDLING.race;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Starting place `slot` (0 = front): track sample and sideways offset. */
export const gridSlot = (track: Track, slot: number) => ({ sample: (track.n - 4 * Math.floor(slot / 2)) % track.n, offset: slot % 2 ? -3 : 3 });

/** Where a car is in the race. */
export interface Racer {
  car: CarState;
  offset: number; // sideways, positive = left
  distance: number; // samples driven since the start line, negative before it
}

/** Racing line and the highest safe speed at every track sample. */
export class Plan {
  readonly line: Float32Array;
  readonly speed: Float32Array;

  constructor(track: Track, level: Level) {
    const { n, curve, iceLeft, iceRight, spec } = track;
    const skill = SKILL[level];
    const edge = spec.halfWidth - 1.2;
    // Towards the inside of corners, and around ice on the side with more room
    const wanted = curve.map((c, i) => {
      const inside = clamp(c * 130, -3.5, 3.5);
      if (iceLeft[i] <= iceRight[i]) return inside;
      const [left, right] = [edge - iceLeft[i], iceRight[i] + edge];
      if (Math.max(left, right) < 1.5) return inside; // no way around
      return left > right ? Math.max(inside, iceLeft[i] + 1.8) : Math.min(inside, iceRight[i] - 1.8);
    });
    this.line = wanted.map((_, i) => {
      let sum = 0;
      for (let k = -8; k <= 8; k++) sum += wanted[(i + k + n) % n];
      return clamp(sum / 17, -edge, edge);
    });
    const grip = curve.map((_, i) => ([-1, 0, 1].some((o) => track.icy(i, this.line[i] + o)) ? 0.3 : spec.grip));
    this.speed = curve.map((c, i) => Math.min(skill.top, Math.sqrt((skill.corner * grip[i] * G) / Math.max(Math.abs(c), 1e-4))));
    // Twice around backwards, so braking also starts early enough across the start line
    const step = track.length / n;
    for (let k = 2 * n - 1; k >= 0; k--) {
      const i = k % n;
      this.speed[i] = Math.min(this.speed[i], Math.sqrt(this.speed[(i + 1) % n] ** 2 + 2 * skill.brake * grip[i] * G * step));
    }
  }
}

/** Computer driver. Uses the same car and physics as the player. */
export class Opponent implements Racer {
  readonly car = new CarState();
  readonly prev = { x: 0, z: 0, yaw: 0 }; // one step ago, to draw the car between steps
  readonly input: Input = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  sample = 0;
  offset = 0;
  distance = 0;
  finish = 0; // race time at the finish, 0 while driving
  private position: number;
  private lane = 0; // sideways offset the driver is heading for
  private stuck = 0; // seconds without getting anywhere
  private furthest = -Infinity;
  private readonly pace: number;

  constructor(private readonly track: Track, private readonly plan: Plan, slot: number) {
    const { sample, offset } = gridSlot(track, slot);
    this.pace = PACE[slot];
    this.put(sample, offset);
    this.position = sample;
    this.distance = sample > track.n / 2 ? sample - track.n - LINE : sample - LINE;
  }

  private put(i: number, offset: number) {
    const { x, z, yaw } = this.track;
    this.car.reset(x[i] + Math.cos(yaw[i]) * offset, z[i] - Math.sin(yaw[i]) * offset, yaw[i]);
    this.sample = i;
    this.offset = this.lane = offset;
    this.remember();
  }

  private remember() {
    this.prev.x = this.car.x;
    this.prev.z = this.car.z;
    this.prev.yaw = this.car.yaw;
  }

  step(others: Racer[]) {
    const { car, track } = this;
    this.remember();
    this.drive(others);
    track.probe(car.x, car.z, this.sample);
    stepCar(car, h, this.input, track.ground(car.speed));
    collideWalls(car, h, track, this.sample);
    track.probe(car.x, car.z, this.sample);
    this.sample = track.index;
    this.offset = track.offset;
    const position = track.index + track.along;
    const n = track.n;
    this.distance += ((position - this.position + n * 1.5) % n) - n / 2;
    this.position = position;

    this.stuck += STEP;
    if (this.distance > this.furthest + 2) {
      this.furthest = this.distance;
      this.stuck = 0;
    } else if (this.stuck > 4) {
      this.stuck = 0;
      this.furthest = this.distance;
      this.put(this.sample, clamp(this.offset, -5, 5));
    }
  }

  private drive(others: Racer[]) {
    const { car, track, plan, input } = this;
    const { n } = track;
    const metres = track.length / n;
    const ahead = (this.sample + 3 + Math.round(car.speed / 5)) % n;
    const edge = track.spec.halfWidth - 1.2;
    let lane = plan.line[ahead];
    let limit = plan.speed[this.sample] * this.pace;
    for (const o of others) {
      if (o === this) continue;
      // Being a lap apart doesn't matter for getting past each other
      const gap = ((((o.distance - this.distance) % n) + n * 1.5) % n - n / 2) * metres;
      if (gap < -5 || gap > 10 + car.speed * 1.2 || Math.abs(o.offset - lane) > ROOM) continue;
      if (gap > 5 && o.car.speed > car.speed + 1) continue; // pulling away
      const sides = [o.offset + ROOM, o.offset - ROOM].filter((s) => Math.abs(s) <= edge);
      // The side this car is already on, or whichever has room
      lane = sides.sort((a, b) => Math.abs(a - this.offset) - Math.abs(b - this.offset))[0] ?? lane;
      const blocked = gap > 3 && Math.abs(o.offset - this.offset) < 2;
      if (blocked) limit = Math.min(limit, Math.sqrt(o.car.speed ** 2 + 2 * CAREFUL * Math.max(0, gap - 6)));
    }
    this.lane += clamp(lane - this.lane, -4 * STEP, 4 * STEP);
    const x = track.x[ahead] + Math.cos(track.yaw[ahead]) * this.lane;
    const z = track.z[ahead] - Math.sin(track.yaw[ahead]) * this.lane;
    const aim = wrap(Math.atan2(x - car.x, z - car.z) - car.yaw);
    input.steer = clamp(aim * 5, -1, 1);
    input.throttle = car.speed < limit ? 1 : 0;
    input.brake = car.speed > limit + 1 ? 1 : 0;
  }
}
