import type { Paint } from './carModel';
import type { Mode } from './cars';
import type { LapRecord } from './lap';

export interface Save {
  mode: Mode;
  best: number; // drift combo
  manual: boolean;
  paint: Paint;
  track: string; // lap records belong to this track
  laps: Partial<Record<Mode, LapRecord>>;
}

const KEY = 'driftmaster';

export function load(track: string): Save {
  const stored = JSON.parse(localStorage.getItem(KEY) ?? '{}');
  const paint = stored.paint?.kaze ?? stored.paint; // older saves kept one paint per car
  return {
    mode: stored.mode ?? 'drift',
    best: stored.best ?? 0,
    manual: stored.manual ?? false,
    paint: { color: '#e8641b', finish: 'metallic', livery: 'none', color2: '#1b1a20', smoke: '#f3ece4', ...paint },
    track,
    laps: stored.track === track ? stored.laps : {},
  };
}

export const store = (save: Save) => localStorage.setItem(KEY, JSON.stringify(save));
