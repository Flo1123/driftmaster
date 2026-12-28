import { describe, expect, it } from 'vitest';
import { HANDLING } from '../src/cars';
import { collideCars } from '../src/collide';
import { gridSlot, Opponent, OPPONENTS, Plan, type Level, type Racer } from '../src/opponents';
import { CarState, STEP } from '../src/physics';
import { Track, TRACKS } from '../src/track';

const h = HANDLING.race;

describe.each(TRACKS)('opponents on $title', (spec) => {
  const track = new Track(spec);
  const field = (level: Level) => {
    const plan = new Plan(track, level);
    return Array.from({ length: OPPONENTS }, (_, i) => new Opponent(track, plan, i));
  };
  const step = (cars: Opponent[], others: Racer[] = cars) => {
    cars.forEach((o) => o.step(others));
    cars.forEach((o, i) => cars.slice(i + 1).forEach((p) => collideCars(o.car, p.car, h)));
  };

  it('start behind the line', () => {
    field('easy').forEach((o) => expect(o.distance).toBeLessThan(0));
    expect(gridSlot(track, OPPONENTS).sample).toBeGreaterThan(track.n / 2);
  });

  it('race three laps, faster on every level', () => {
    const times = (['easy', 'medium', 'hard'] as const).map((level) => {
      const cars = field(level);
      const finish = cars.map(() => 0);
      let off = 0;
      let widest = 0;
      let t = 0;
      for (; t < 400 && finish.includes(0); t += STEP) {
        step(cars);
        cars.forEach((o, i) => {
          if (!finish[i] && o.distance >= track.n * 3) finish[i] = t;
          widest = Math.max(widest, Math.abs(o.offset));
          if (Math.abs(o.offset) > spec.halfWidth) off += STEP;
        });
      }
      console.log(`${spec.title} ${level}: ${finish.map((f) => (f / 3).toFixed(1)).join(' / ')} s per lap, widest ${widest.toFixed(1)} m, off the road ${off.toFixed(1)} s`);
      expect(finish).not.toContain(0);
      expect(off).toBeLessThan(3);
      return Math.min(...finish);
    });
    expect(times[1]).toBeLessThan(times[0] * 0.95);
    expect(times[2]).toBeLessThan(times[1] * 0.95);
  });

  it('get past a car that is parked on their line', () => {
    const plan = new Plan(track, 'medium');
    const at = 60;
    const offset = plan.line[at];
    const parked: Racer = { car: new CarState(), offset, distance: at - 3 };
    parked.car.reset(track.x[at] + Math.cos(track.yaw[at]) * offset, track.z[at] - Math.sin(track.yaw[at]) * offset, track.yaw[at]);
    const o = new Opponent(track, plan, 0);
    let hit = 0;
    for (let t = 0; t < 20; t += STEP) {
      step([o], [parked, o]);
      hit = Math.max(hit, collideCars(o.car, parked.car, h));
    }
    expect(o.distance).toBeGreaterThan(at + 20);
    expect(hit).toBeLessThan(1);
  });
});

describe('contact', () => {
  const pair = (bx: number, bz: number, bYaw: number) => {
    const [a, b] = [new CarState(), new CarState()];
    b.reset(bx, bz, bYaw);
    return [a, b];
  };
  const energy = (s: CarState) => 0.5 * h.mass * (s.vx ** 2 + s.vz ** 2) + 0.5 * h.inertia * s.yawRate ** 2;

  it('leaves cars alone that do not touch', () => {
    const [a, b] = pair(2, 0, 0);
    expect(collideCars(a, b, h)).toBe(0);
  });

  it('separates cars from any side, without adding energy', () => {
    for (let k = 0; k < 40; k++) {
      const [a, b] = pair(Math.sin(k) * 1.7, Math.cos(k) * 3, k * 0.7);
      a.vx = Math.sin(k) * 20;
      a.vz = Math.cos(k) * 20;
      const momentum = a.vx + b.vx;
      const before = energy(a) + energy(b);
      for (let i = 0; i < 40; i++) collideCars(a, b, h);
      expect(collideCars(a, b, h)).toBeLessThan(0.5);
      expect(energy(a) + energy(b)).toBeLessThanOrEqual(before + 1e-6);
      expect(a.vx + b.vx).toBeCloseTo(momentum, 6);
    }
  });
});
