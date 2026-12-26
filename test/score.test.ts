import { expect, it } from 'vitest';
import { CarState, STEP } from '../src/physics';
import { Score } from '../src/score';

const car = (drift: number, speed = 20) => Object.assign(new CarState(), { drift, speed });
const run = (score: Score, s: CarState, seconds: number, road = true) => {
  for (let t = 0; t < seconds; t += STEP) score.update(s, road, STEP);
};

it('banks a combo once the link window runs out', () => {
  const score = new Score();
  run(score, car(0.6), 2);
  expect(score.combo).toBeGreaterThan(100);
  run(score, car(0), 1);
  expect(score.total).toBe(0);
  run(score, car(0), 1);
  expect(score.total).toBeGreaterThan(100);
  expect(score.best).toBe(score.total);
});

it('raises the multiplier when drifts are linked', () => {
  const score = new Score();
  run(score, car(0.6), 1.5);
  run(score, car(-0.6), 1);
  expect(score.multiplier).toBe(2);
});

it('loses the combo on a spin and earns nothing off the road', () => {
  const score = new Score();
  run(score, car(0.6), 2);
  run(score, car(2.5), 0.1);
  run(score, car(0.6), 3, false);
  run(score, car(0), 3);
  expect(score.total).toBe(0);
});
