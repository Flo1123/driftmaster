import { describe, expect, it } from 'vitest';
import { HANDLING, type Handling, type Mode } from '../src/cars';
import { collideWalls } from '../src/collide';
import { CarState, G, shiftGear, STEP, stepCar, type Ground, type Input } from '../src/physics';
import { SUNSET_RING, Track } from '../src/track';

const DEG = 180 / Math.PI;
const idle: Input = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const FLAT: Ground = { grip: 1, gx: 0, gz: 0, load: 1 };

function run(s: CarState, h: Handling, seconds: number, input: (t: number) => Partial<Input>, each?: (t: number) => void) {
  for (let t = 0; t < seconds; t += STEP) {
    stepCar(s, h, { ...idle, ...input(t) }, FLAT);
    each?.(t);
  }
}
const at = (speed: number, gear = 2) => {
  const s = new CarState();
  s.vz = speed;
  s.wheelSpeed = speed / 0.32;
  s.gear = gear;
  return s;
};
/** A driver with only keys: presses left/right/none to hold a left-hand drift angle, decides 12x per second. */
function keyboardDriver(s: CarState, target: number) {
  let next = 0;
  let steer = 0;
  let throttle = 1;
  let last = -s.drift * DEG;
  return (t: number) => {
    if (t >= next) {
      next = t + 1 / 12;
      const angle = -s.drift * DEG;
      const err = angle + (angle - last) * 12 * 0.3 - target; // looks 0.3 s ahead
      last = angle;
      const inward = Math.sign(target);
      steer = err > 6 ? -1 : err < -6 ? 1 : 0;
      throttle = err * inward > 25 ? 0 : 1;
    }
    return { steer, throttle };
  };
}

describe.each(Object.entries(HANDLING) as [Mode, Handling][])('%s car', (_mode, h) => {
  it('sits still, and drives straight', () => {
    const s = new CarState();
    run(s, h, 2, () => ({}));
    expect(s.speed).toBeLessThan(0.01);
    let t100 = 0;
    run(s, h, 16, () => ({ throttle: 1 }), (t) => {
      if (!t100 && s.speed > 27.8) t100 = t;
    });
    console.log(`0-100: ${t100.toFixed(1)}s  after 16s: ${(s.speed * 3.6).toFixed(0)} km/h gear ${s.gear}`);
    expect(t100).toBeGreaterThan(2);
    expect(t100).toBeLessThan(6);
    expect(Math.abs(s.x)).toBeLessThan(0.1);
  });

  it('does not short-shift from wheelspin', () => {
    const s = new CarState();
    run(s, h, 10, () => ({ throttle: 1 }), () => {
      if (s.speed < 10) expect(s.gear).toBe(1);
      if (s.speed < 16) expect(s.gear).toBeLessThan(3);
    });
    expect(s.gear).toBeGreaterThan(2);
  });

  it('leaves the gears to the driver in manual', () => {
    const s = new CarState();
    run(s, h, 5, () => ({ throttle: 1, manual: true }));
    expect(s.gear).toBe(1);
    shiftGear(s, h, 1);
    expect(s.gear).toBe(2);
    run(s, h, 4, () => ({ throttle: 1, manual: true }));
    shiftGear(s, h, -1); // too fast for first
    expect(s.gear).toBe(2);
    run(s, h, 3, () => (s.speed > 9 ? { brake: 1, manual: true } : { manual: true }));
    shiftGear(s, h, -1);
    expect(s.gear).toBe(1);
  });

  it('brakes to a stop, then reverses', () => {
    const s = at(25);
    run(s, h, 5.5, () => ({ brake: 1 }));
    expect(s.forward).toBeLessThan(-1);
  });

  it('rolls downhill', () => {
    const s = new CarState();
    for (let t = 0; t < 2; t += STEP) stepCar(s, h, idle, { ...FLAT, gz: -0.08 });
    expect(s.forward).toBeGreaterThan(0.7);
  });
});

describe('drift mode', () => {
  const h = HANDLING.drift;

  it('starts, holds and exits a drift using only keys', () => {
    const s = at(20);
    run(s, h, 0.4, () => ({ steer: 1, handbrake: true }));
    const angles: number[] = [];
    run(s, h, 6, keyboardDriver(s, 38), () => angles.push(-s.drift * DEG));
    const held = angles.slice(Math.round(1.2 / STEP));
    console.log(`hold: min ${Math.min(...held).toFixed(0)} max ${Math.max(...held).toFixed(0)} deg, ${(s.speed * 3.6).toFixed(0)} km/h gear ${s.gear}`);
    expect(Math.min(...held)).toBeGreaterThan(20);
    expect(Math.max(...held)).toBeLessThan(60);
    expect(s.speed).toBeGreaterThan(12);
    run(s, h, 2.5, () => ({ throttle: 0.3 }));
    expect(Math.abs(s.drift * DEG)).toBeLessThan(10);
  });

  it('flicks from a left into a right drift quickly', () => {
    const s = at(20);
    run(s, h, 0.4, () => ({ steer: 1, handbrake: true }));
    run(s, h, 2, keyboardDriver(s, 35));
    let done = 0;
    let peak = 0;
    run(s, h, 3, keyboardDriver(s, -35), (t) => {
      if (!done && s.drift * DEG > 20) done = t;
      peak = Math.max(peak, s.drift * DEG);
    });
    console.log(`transition ${done.toFixed(2)}s, peak ${peak.toFixed(0)}`);
    expect(done).toBeGreaterThan(0.3);
    expect(done).toBeLessThan(1.4);
    expect(peak).toBeLessThan(75);
  });

  it('spins if you keep steering in at full throttle, not if you let go', () => {
    const spin = (steer: number) => {
      const s = at(20);
      let max = 0;
      run(s, h, 0.4, () => ({ steer: 1, handbrake: true }));
      run(s, h, 4, () => ({ steer, throttle: 1 }), () => (max = Math.max(max, Math.abs(s.drift * DEG))));
      return max;
    };
    console.log(`greedy ${spin(1).toFixed(0)}, hands off ${spin(0).toFixed(0)}`);
    expect(spin(1)).toBeGreaterThan(100);
    expect(spin(0)).toBeLessThan(75);
  });
});

describe('race mode', () => {
  const h = HANDLING.race;

  it('brakes hard', () => {
    const s = at(50, 5);
    const from = s.z;
    run(s, h, 5, () => (s.speed > 1 ? { brake: 1 } : {}));
    console.log(`180-0 km/h: ${(s.z - from).toFixed(0)} m`);
    expect(s.z - from).toBeLessThan(110);
  });

  it('corners harder at speed and never spins from keys alone', () => {
    const lateral = (speed: number) => {
      const s = at(speed, 4);
      let drift = 0;
      let g = 0;
      run(s, h, 2.5, () => ({ steer: 1, throttle: s.speed < speed ? 1 : 0 }), (t) => {
        drift = Math.max(drift, Math.abs(s.drift * DEG));
        if (t > 1) g = Math.max(g, (s.speed * s.yawRate) / G);
      });
      console.log(`${(speed * 3.6).toFixed(0)} km/h: ${g.toFixed(2)} g, body angle ${drift.toFixed(0)}`);
      expect(drift).toBeLessThan(14);
      return g;
    };
    const slow = lateral(18);
    expect(slow).toBeGreaterThan(1.25);
    expect(lateral(45)).toBeGreaterThan(slow + 0.25);
  });

  it('settles after a quick left-right-left', () => {
    const s = at(35, 4);
    let max = 0;
    run(s, h, 3, (t) => ({ steer: t < 2 ? Math.sign(Math.sin(t * 6)) : 0, throttle: 1 }), () => (max = Math.max(max, Math.abs(s.drift * DEG))));
    expect(max).toBeLessThan(15);
    expect(Math.abs(s.yawRate)).toBeLessThan(0.05);
  });
});

describe('Sunset Ring', () => {
  const track = new Track(SUNSET_RING);
  const { wall } = track.spec;

  it('has room everywhere, clears its bridge and has sane slopes', () => {
    let clearance = Infinity;
    for (let i = 0; i < track.n; i++) {
      expect(Math.abs(1 / track.curve[i])).toBeGreaterThan(wall + 5);
      for (let j = i + 30; j < track.n; j++) {
        if (track.n - j + i < 30) continue;
        const d = Math.hypot(track.x[i] - track.x[j], track.z[i] - track.z[j]);
        const dy = Math.abs(track.y[i] - track.y[j]);
        if (d < wall + 8 && dy > 4) clearance = Math.min(clearance, dy);
        else if (d < wall * 2 + 6 && !track.bridge[i] && !track.bridge[j]) throw new Error(`samples ${i} and ${j} are ${d.toFixed(0)} m apart`);
      }
    }
    const max = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    console.log(
      `length ${track.length.toFixed(0)} m, ${track.n} samples, clearance ${clearance.toFixed(1)} m, grade ${(max(track.grade) * 100).toFixed(1)}%, bank ${(max(track.bank) * 100).toFixed(1)}%, bridge ${track.bridge.reduce((a, b) => a + b, 0)}, tunnel ${track.tunnel.reduce((a, b) => a + b, 0)}`,
    );
    expect(clearance).toBeGreaterThan(6);
    expect(clearance).toBeLessThan(Infinity);
    expect(max(track.grade)).toBeLessThan(0.12);
  });

  it('has a continuous surface', () => {
    for (const side of [-12, 0, 12]) {
      let last = NaN;
      for (let p = 0; p < track.n; p += 0.05) {
        const i = Math.floor(p);
        const j = (i + 1) % track.n;
        const f = p - i;
        const px = (k: number) => track.x[k] + Math.cos(track.yaw[k]) * side;
        const pz = (k: number) => track.z[k] - Math.sin(track.yaw[k]) * side;
        track.probe(px(i) + (px(j) - px(i)) * f, pz(i) + (pz(j) - pz(i)) * f, i);
        if (p) expect(Math.abs(track.height - last)).toBeLessThan(0.05);
        last = track.height;
      }
    }
  });

  /** Drives the centre line, braking early enough for the corners ahead. */
  function lap(h: Handling, cornerG: number, brakeG: number) {
    const s = new CarState();
    s.reset(track.x[0], track.z[0], track.yaw[0]);
    let idx = 0;
    let travelled = 0;
    let t = 0;
    let top = 0;
    let far = 0;
    while (travelled < track.n && t < 200) {
      let limit = Infinity;
      for (let k = 0; k < 50; k++) {
        const c = Math.abs(track.curve[(idx + k) % track.n]);
        limit = Math.min(limit, Math.sqrt((cornerG * G) / Math.max(c, 1e-4) + 2 * brakeG * G * k * 2.5));
      }
      const look = (idx + 3 + Math.round(s.speed / 5)) % track.n;
      const aim = Math.atan2(track.x[look] - s.x, track.z[look] - s.z) - s.yaw;
      const err = Math.atan2(Math.sin(aim), Math.cos(aim));
      track.probe(s.x, s.z, idx);
      const ground = { grip: 1, gx: track.gx, gz: track.gz, load: track.load(s.speed) };
      stepCar(s, h, { ...idle, steer: Math.max(-1, Math.min(1, err * 5)), throttle: s.speed < limit ? 1 : 0, brake: s.speed > limit + 1 ? 1 : 0 }, ground);
      collideWalls(s, h, track, idx);
      track.locate(s.x, s.z, idx);
      travelled += ((track.index - idx + track.n * 1.5) % track.n) - track.n / 2;
      idx = track.index;
      far = Math.max(far, Math.abs(track.offset));
      top = Math.max(top, s.speed);
      t += STEP;
    }
    expect(travelled).toBeGreaterThanOrEqual(track.n);
    return { t, top, far };
  }

  it('can be lapped in both modes, faster in race mode', () => {
    const race = lap(HANDLING.race, 1.3, 1.1);
    const drift = lap(HANDLING.drift, 0.7, 0.5);
    for (const [name, r] of [['race', race], ['drift', drift]] as const)
      console.log(`${name}: ${r.t.toFixed(1)}s, top ${(r.top * 3.6).toFixed(0)} km/h, widest ${r.far.toFixed(1)} m`);
    expect(race.far).toBeLessThan(track.spec.halfWidth);
    expect(race.t).toBeLessThan(drift.t * 0.85);
  });

  it.each(Object.values(HANDLING))('never breaks under random key mashing', (h) => {
    let seed = 5;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const s = new CarState();
    s.reset(track.x[0], track.z[0], track.yaw[0]);
    let idx = 0;
    let input = { ...idle };
    for (let k = 0; k < 120 * 60 * 8; k++) {
      if (random() < 0.02)
        input = { throttle: random() < 0.7 ? 1 : 0, brake: random() < 0.3 ? 1 : 0, steer: Math.floor(random() * 3) - 1, handbrake: random() < 0.15, manual: random() < 0.3 };
      if (random() < 0.01) shiftGear(s, h, random() < 0.5 ? 1 : -1);
      track.probe(s.x, s.z, idx);
      const grip = Math.abs(track.offset) < track.spec.halfWidth + 1 ? 1 : 0.68;
      stepCar(s, h, input, { grip, gx: track.gx, gz: track.gz, load: track.load(s.speed) });
      collideWalls(s, h, track, idx);
      track.locate(s.x, s.z, idx);
      idx = track.index;
      if (!(Math.abs(track.offset) < wall && s.speed < 95 && Math.abs(s.yawRate) < 25 && s.rpm >= 0)) throw new Error(`step ${k}: ${JSON.stringify({ ...s, offset: track.offset })}`);
      const global = track.locate(s.x, s.z, -1);
      if (track.index !== idx && !track.bridge[idx] && !track.bridge[track.index]) throw new Error(`lost the track at step ${k}: ${idx} vs ${track.index}, ${global}`);
    }
  });

  it.each(Object.values(HANDLING))('survives being driven flat out into walls', (h) => {
    const s = new CarState();
    s.reset(track.x[0], track.z[0], track.yaw[0]);
    let idx = 0;
    let hits = 0;
    for (let t = 0; t < 60; t += STEP) {
      stepCar(s, h, { ...idle, throttle: 1, steer: Math.sin(t) }, FLAT);
      if (collideWalls(s, h, track, idx) > 1) hits++;
      track.locate(s.x, s.z, idx);
      idx = track.index;
      expect(Math.abs(track.offset)).toBeLessThan(wall + 0.5);
      expect(s.speed).toBeLessThan(90);
    }
    expect(hits).toBeGreaterThan(0);
  });
});
