import type { Paint } from './carModel';
import type { Mode } from './cars';
import { DEFAULT_KEYS, type Bindings } from './keys';
import type { LapRecord } from './lap';
import type { Level } from './opponents';

export type Quality = 'low' | 'medium' | 'high';

export interface Records {
  best: number; // drift combo
  laps: Partial<Record<Mode, LapRecord>>;
}

export interface Save {
  mode: Mode;
  manual: boolean;
  quality: Quality;
  view: number; // camera
  keys: Bindings;
  paint: Paint;
  track: string;
  opponents: Level | 'off';
  raceLaps: number; // length of a race against opponents
  records: Record<string, Records>; // by track name
}

const KEY = 'driftmaster';

export function load(tracks: string[]): Save {
  const stored = JSON.parse(localStorage.getItem(KEY) ?? '{}');
  const paint = stored.paint?.kaze ?? stored.paint; // older saves kept one paint per car
  // Older saves only had records for one track
  const records: Record<string, Records> = stored.records ?? (stored.track ? { [stored.track]: { best: stored.best ?? 0, laps: stored.laps ?? {} } } : {});
  for (const name of tracks) records[name] ??= { best: 0, laps: {} };
  return {
    mode: stored.mode ?? 'drift',
    manual: stored.manual ?? false,
    quality: stored.quality ?? 'high',
    view: stored.view ?? 0,
    keys: { ...structuredClone(DEFAULT_KEYS), ...stored.keys },
    paint: { color: '#e8641b', finish: 'metallic', livery: 'none', color2: '#1b1a20', smoke: '#f3ece4', ...paint },
    track: tracks.includes(stored.track) ? stored.track : tracks[0],
    opponents: stored.opponents ?? 'off',
    raceLaps: stored.raceLaps ?? 3,
    records,
  };
}

export const store = (save: Save) => localStorage.setItem(KEY, JSON.stringify(save));
