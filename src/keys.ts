export const ACTIONS = {
  throttle: 'Accelerate',
  brake: 'Brake / reverse',
  left: 'Steer left',
  right: 'Steer right',
  handbrake: 'Handbrake',
  shiftUp: 'Shift up',
  shiftDown: 'Shift down',
  gearbox: 'Automatic / manual',
  reset: 'Reset car',
  restart: 'Restart session',
  camera: 'Change camera',
  mute: 'Sound on / off',
  fps: 'Show FPS',
};
export type Action = keyof typeof ACTIONS;
/** Two keys per action, '' = unassigned. Values are physical keys (KeyboardEvent.code). */
export type Bindings = Record<Action, [string, string]>;

export const DEFAULT_KEYS: Bindings = {
  throttle: ['ArrowUp', 'KeyW'],
  brake: ['ArrowDown', 'KeyS'],
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  handbrake: ['Space', ''],
  shiftUp: ['KeyE', ''],
  shiftDown: ['KeyQ', ''],
  gearbox: ['KeyG', ''],
  reset: ['KeyR', ''],
  restart: ['KeyT', ''],
  camera: ['KeyC', ''],
  mute: ['KeyM', ''],
  fps: ['KeyF', ''],
};

/** Escape opens the menu. Ctrl, Alt and Cmd trigger browser and system shortcuts, such as Ctrl+W. */
export const bindable = (code: string) => code !== '' && !/^(Escape|Control|Alt|Meta|OS)/.test(code);

export const actionFor = (keys: Bindings, code: string) =>
  (Object.keys(keys) as Action[]).find((a) => keys[a].includes(code));

/** Assigns a key. If another slot already uses it, the two swap. */
export function assign(keys: Bindings, action: Action, slot: number, code: string): Bindings {
  const next = structuredClone(keys);
  const old = next[action][slot];
  if (code) for (const a of Object.keys(next) as Action[]) next[a] = next[a].map((c) => (c === code ? old : c)) as [string, string];
  next[action][slot] = code;
  return next;
}

const NAMES: Record<string, string> = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift', '': '–',
};
// Shows the letter that is printed on the key, e.g. Y and Z on a German keyboard. Only some browsers can tell.
let layout: { get(code: string): string | undefined } | undefined;
export async function loadLayout() {
  layout = await (navigator as { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } }).keyboard?.getLayoutMap().catch(() => undefined);
}
export const keyName = (code: string) =>
  NAMES[code] ?? layout?.get(code)?.toUpperCase() ?? code.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ').replace(/([a-z])([A-Z])/g, '$1 $2');
