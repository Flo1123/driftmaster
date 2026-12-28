import { expect, it } from 'vitest';
import { HANDLING, type Handling } from '../src/cars';
import { CarState, G, STEP, stepCar, type Ground } from '../src/physics';
import { FROST_RING, SUNSET_RING, Track } from '../src/track';

const track = new Track(FROST_RING);
const middle = (i: number) => (track.iceLeft[i] + track.iceRight[i]) / 2;
const probe = (i: number, offset: number) => {
  track.probe(track.x[i] + Math.cos(track.yaw[i]) * offset, track.z[i] - Math.sin(track.yaw[i]) * offset, i);
  return track.ground(0);
};
const icy = Array.from({ length: track.n }, (_, i) => i).filter((i) => track.iceLeft[i] - track.iceRight[i] > 4);

it('puts ice where the fields are, and nowhere else', () => {
  expect(icy.length).toBeGreaterThan(60);
  for (const i of icy) expect(probe(i, middle(i)).icy).toBe(true);
  for (let i = 0; i < track.n; i++) if (track.iceLeft[i] === 0 && track.iceRight[i] === 0) expect(probe(i, 0).icy).toBe(false);
  expect(new Track(SUNSET_RING).iceLeft.some((v) => v !== 0)).toBe(false);
});

it('makes ice much more slippery than the cold road, and snow slow', () => {
  const road = probe(0, 0);
  const ice = probe(icy[5], middle(icy[5]));
  const verge = probe(0, 10);
  expect(road).toMatchObject({ rough: false, icy: false });
  expect(verge).toMatchObject({ rough: true, icy: false });
  const flat = (g: Ground) => ({ ...g, gx: 0, gz: 0, load: 1 });
  const start = () => Object.assign(new CarState(), { vz: 20, wheelSpeed: 20 / 0.32, gear: 2 });
  const stop = (h: Handling, g: Ground) => {
    const s = start();
    for (let t = 0; t < 20 && s.speed > (t ? 1 : -1); t += STEP) stepCar(s, h, { throttle: 0, brake: 1, steer: 0, handbrake: false }, flat(g));
    return s.z;
  };
  const corner = (h: Handling, g: Ground) => {
    const s = start();
    for (let t = 0; t < 1; t += STEP) stepCar(s, h, { throttle: 0, brake: 0, steer: 1, handbrake: false }, flat(g));
    return (s.speed * s.yawRate) / G;
  };
  for (const h of Object.values(HANDLING)) {
    expect(stop(h, ice)).toBeGreaterThan(stop(h, road) * 2);
    expect(corner(h, ice)).toBeLessThan(corner(h, road) * 0.6);
  }
});
