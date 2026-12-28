import { afterEach, expect, it, vi } from 'vitest';
import { load } from '../src/save';
import { TRACKS } from '../src/track';

const names = TRACKS.map((t) => t.name);
const stored = (save: object | null) => vi.stubGlobal('localStorage', { getItem: () => save && JSON.stringify(save) });
afterEach(() => vi.unstubAllGlobals());

it('starts fresh with opponents off', () => {
  stored(null);
  expect(load(names)).toMatchObject({ track: names[0], opponents: 'off', raceLaps: 3 });
});

it('keeps records from before there were several tracks', () => {
  const laps = { race: { time: 60, splits: [1], path: [1, 2, 3] } };
  stored({ track: 'Sunset Ring 2', best: 1234, laps });
  const save = load(names);
  expect(save.records['Sunset Ring 2']).toEqual({ best: 1234, laps });
  expect(save.records['Frost Ring 1']).toEqual({ best: 0, laps: {} });
});

it('falls back to the first track when the saved one is gone', () => {
  stored({ track: 'Old Ring', records: {} });
  expect(load(names).track).toBe(names[0]);
});
