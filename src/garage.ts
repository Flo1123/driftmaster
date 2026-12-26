import type { Finish, Livery, Paint } from './carModel';
import { store, type Save } from './save';

const BODY = ['#e8641b', '#c4161c', '#f2b01e', '#1f6b4a', '#3a4fa0', '#6b3f8f', '#f2eee6', '#8d9299', '#1b1a20'];
const SMOKE = ['#f3ece4', '#ff8a5c', '#ff6f9f', '#ffd35c', '#7fd6b0', '#7fb2ff', '#b58cff'];
const FINISHES: Record<Finish, string> = { gloss: 'Gloss', metallic: 'Metallic', matte: 'Matte', pearl: 'Pearl' };
const LIVERIES: Record<Livery, string> = { none: 'None', stripes: 'Stripes', roof: 'Roof', hood: 'Hood', lower: 'Lower' };

/** Builds the garage panel and calls onChange whenever the paint changes. */
export function setupGarage(save: Save, onChange: () => void) {
  const form = document.getElementById('paint') as HTMLFormElement;
  const swatches = (legend: string, name: keyof Paint, colors: string[]) =>
    `<fieldset data-colors="${name}"><legend>${legend}</legend><div class="row">${colors
      .map((c) => `<label><input type="radio" name="${name}" value="${c}" aria-label="${legend} ${c}"><span class="swatch" style="background:${c}"></span></label>`)
      .join('')}<input type="color" data-custom="${name}" aria-label="Custom ${legend.toLowerCase()}"></div></fieldset>`;
  const chips = (legend: string, name: keyof Paint, options: Record<string, string>) =>
    `<fieldset><legend>${legend}</legend><div class="row">${Object.entries(options)
      .map(([v, label]) => `<label><input type="radio" name="${name}" value="${v}"><span class="chip">${label}</span></label>`)
      .join('')}</div></fieldset>`;
  form.innerHTML =
    swatches('Body color', 'color', BODY) +
    chips('Finish', 'finish', FINISHES) +
    chips('Second color on', 'livery', LIVERIES) +
    swatches('Second color', 'color2', BODY) +
    swatches('Tire smoke', 'smoke', SMOKE);

  const show = () => {
    const { paint } = save;
    form.querySelectorAll<HTMLInputElement>('input[type=radio]').forEach((r) => (r.checked = paint[r.name as keyof Paint] === r.value));
    form.querySelectorAll<HTMLInputElement>('input[type=color]').forEach((c) => (c.value = paint[c.dataset.custom as keyof Paint]));
    form.querySelector<HTMLElement>('[data-colors=color2]')!.hidden = paint.livery === 'none';
  };
  form.oninput = (e) => {
    const el = e.target as HTMLInputElement;
    save.paint = { ...save.paint, [el.dataset.custom ?? el.name]: el.value };
    store(save);
    show();
    onChange();
  };
  show();
}
