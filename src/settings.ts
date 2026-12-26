import { ACTIONS, assign, bindable, DEFAULT_KEYS, keyName, loadLayout, type Action } from './keys';
import { store, type Quality, type Save } from './save';

/** Fills the settings dialog: quality and key bindings. */
export function setupSettings(save: Save, onQuality: () => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#settings')!;
  const list = dialog.querySelector<HTMLElement>('#keys')!;
  let swallowSpace = false;
  let waiting: { action: Action; slot: number } | undefined;

  const show = () => {
    list.replaceChildren(
      ...(Object.keys(ACTIONS) as Action[]).map((action) => {
        const row = document.createElement('div');
        const name = document.createElement('span');
        name.textContent = ACTIONS[action];
        row.append(name);
        save.keys[action].forEach((code, slot) => {
          const b = document.createElement('button');
          const active = waiting?.action === action && waiting.slot === slot;
          b.type = 'button';
          b.textContent = active ? 'Press a key' : keyName(code);
          b.classList.toggle('waiting', active);
          b.setAttribute('aria-label', `${ACTIONS[action]}, key ${slot + 1}: ${code ? keyName(code) : 'none'}`);
          b.onclick = () => {
            waiting = { action, slot };
            show();
          };
          row.append(b);
          if (active) queueMicrotask(() => b.focus());
        });
        return row;
      }),
    );
  };
  const finish = (code?: string) => {
    const { action, slot } = waiting!;
    if (code !== undefined) {
      save.keys = assign(save.keys, action, slot, code);
      store(save);
    }
    waiting = undefined;
    show();
    (list.children[Object.keys(ACTIONS).indexOf(action)].children[slot + 1] as HTMLElement).focus();
  };

  dialog.addEventListener('keydown', (e) => {
    // Holding Enter must not click a slot and then bind itself to it
    if (e.repeat && list.contains(e.target as Node)) return e.preventDefault();
    if (!waiting || e.metaKey || e.ctrlKey) return;
    e.preventDefault(); // also keeps Escape from closing the dialog
    swallowSpace = e.code === 'Space';
    if (e.code === 'Escape') finish();
    else if (e.code === 'Delete' || e.code === 'Backspace') finish('');
    else if (bindable(e.code)) finish(e.code);
  });
  // Space would click the button again when it is released
  dialog.addEventListener('keyup', (e) => {
    if (e.code !== 'Space' || !swallowSpace) return;
    swallowSpace = false;
    e.preventDefault();
  });
  dialog.addEventListener('close', () => {
    waiting = undefined;
    show();
  });
  dialog.querySelector<HTMLElement>('#default-keys')!.onclick = () => {
    save.keys = structuredClone(DEFAULT_KEYS);
    waiting = undefined;
    store(save);
    show();
  };

  dialog.querySelectorAll<HTMLInputElement>('input[name=quality]').forEach((o) => {
    o.checked = o.value === save.quality;
    o.onchange = () => {
      save.quality = o.value as Quality;
      store(save);
      onQuality();
    };
  });
  show();
  loadLayout().then(show);
  return () => {
    dialog.showModal();
    dialog.querySelector<HTMLElement>('input:checked')!.focus();
  };
}
