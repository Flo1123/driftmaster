import { expect, it } from 'vitest';
import { formatTime, LapTimer } from '../src/lap';

const DT = 1 / 120;
const drive = (t: LapTimer, from: number, samples: number, perSecond: number) => {
  let p = from;
  for (let i = 0; i < Math.abs(samples / perSecond) * 120; i++) t.update((p = (p + perSecond * DT + 700) % 700), p, 0, 0, DT);
  return p;
};

it('times a lap from line to line', () => {
  const t = new LapTimer(700);
  t.place(690);
  let p = drive(t, 690, 12, 10);
  expect(t.time).toBe(0);
  p = drive(t, p, 702, 10);
  expect(t.finished).toBe(1);
  expect(t.last).toBeCloseTo(70, 2);
  expect(t.best!.splits).toHaveLength(700);
  drive(t, p, 703, 14);
  expect(t.last).toBeCloseTo(50, 0);
  expect(t.improved).toBe(true);
});

it('ignores crossing the line backwards and invalid laps', () => {
  const t = new LapTimer(700);
  t.place(0);
  let p = drive(t, 0, 20, 10);
  p = drive(t, p, 60, -10);
  expect(t.finished).toBe(0);
  t.place(0);
  t.valid = false;
  drive(t, 0, 706, 10);
  expect(t.finished).toBe(1);
  expect(t.best).toBeUndefined();
});

it('restarts the lap when the car backs over the line', () => {
  const t = new LapTimer(700);
  t.place(0);
  let p = drive(t, 0, 10, 10);
  expect(t.time).toBeGreaterThan(0.5);
  p = drive(t, p, 12, -10);
  expect(t.time).toBe(0);
  p = drive(t, p, 2 + 3 + 700, 10);
  expect(t.finished).toBe(1);
  expect(t.last).toBeCloseTo(70, 1);
});

it('formats times', () => {
  expect(formatTime(83.4567)).toBe('1:23.457');
  expect(formatTime(59.9996)).toBe('1:00.000');
});
