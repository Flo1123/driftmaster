import { expect, it } from 'vitest';
import { actionFor, assign, bindable, DEFAULT_KEYS, keyName } from '../src/keys';

it('has no duplicate default keys', () => {
  const all = Object.values(DEFAULT_KEYS).flat().filter(Boolean);
  expect(new Set(all).size).toBe(all.length);
});

it('assigns, swaps and clears keys without touching the defaults', () => {
  const free = assign(DEFAULT_KEYS, 'shiftUp', 1, 'ShiftLeft');
  expect(free.shiftUp).toEqual(['KeyE', 'ShiftLeft']);
  const swapped = assign(free, 'shiftUp', 0, 'KeyW');
  expect(swapped.shiftUp[0]).toBe('KeyW');
  expect(swapped.throttle).toEqual(['ArrowUp', 'KeyE']);
  expect(assign(free, 'shiftUp', 0, 'ShiftLeft').shiftUp).toEqual(['ShiftLeft', 'KeyE']);
  expect(assign(free, 'shiftUp', 0, 'KeyE').shiftUp).toEqual(['KeyE', 'ShiftLeft']);
  const cleared = assign(free, 'mute', 0, '');
  expect(cleared.mute).toEqual(['', '']);
  expect(cleared.handbrake).toEqual(['Space', '']);
  expect(actionFor(cleared, 'KeyM')).toBeUndefined();
  expect(DEFAULT_KEYS.shiftUp).toEqual(['KeyE', '']);
});

it('refuses system keys and names the rest', () => {
  expect(['Escape', 'ControlLeft', 'MetaLeft', 'AltRight', ''].some(bindable)).toBe(false);
  expect(['ShiftLeft', 'KeyZ', 'Numpad4', 'Space'].every(bindable)).toBe(true);
  expect(['KeyZ', 'Digit3', 'Numpad4', 'PageUp', 'ArrowUp', ''].map(keyName)).toEqual(['Z', '3', 'Num 4', 'Page Up', '↑', '–']);
});
