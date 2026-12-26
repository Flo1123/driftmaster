import { beforeAll, expect, it } from 'vitest';

const RATE = 48000;
let Engine: new () => { process(i: unknown, o: Float32Array[][], p: Record<string, number[]>): boolean };

beforeAll(async () => {
  Object.assign(globalThis, { sampleRate: RATE, AudioWorkletProcessor: class {}, registerProcessor: (_: string, c: typeof Engine) => (Engine = c) });
  // @ts-expect-error plain JavaScript that runs in the audio thread
  await import('../src/engine-worklet.js');
});

function render(engine: InstanceType<typeof Engine>, seconds: number, rpm: number, throttle: number) {
  const all = new Float32Array(Math.floor((seconds * RATE) / 128) * 128);
  for (let i = 0; i < all.length; i += 128) engine.process([], [[all.subarray(i, i + 128)]], { rpm: [rpm], throttle: [throttle], cut: [0] });
  return all;
}
const level = (a: Float32Array) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
function tone(a: Float32Array, hz: number) {
  let re = 0;
  let im = 0;
  a.forEach((v, i) => {
    re += v * Math.cos((2 * Math.PI * hz * i) / RATE);
    im += v * Math.sin((2 * Math.PI * hz * i) / RATE);
  });
  return Math.hypot(re, im) / a.length;
}

it('stays clean and fires three times per revolution', () => {
  for (const rpm of [950, 3000, 5000, 7300]) {
    const engine = new Engine();
    render(engine, 0.5, rpm, 1);
    const loud = render(engine, 1, rpm, 1);
    const quiet = render((render(engine, 0.8, rpm, 0), engine), 1, rpm, 0);
    expect(loud.every((v) => Number.isFinite(v) && Math.abs(v) < 0.99)).toBe(true);
    const fire = tone(loud, rpm / 20);
    console.log(`${rpm} rpm: load ${level(loud).toFixed(2)}, coast ${level(quiet).toFixed(2)}, firing ${fire.toFixed(3)}, half order ${tone(loud, rpm / 40).toFixed(3)}, off-order ${tone(loud, rpm / 20 / 1.37).toFixed(4)}`);
    expect(level(loud)).toBeGreaterThan(0.05);
    expect(level(loud)).toBeGreaterThan(level(quiet));
    expect(fire).toBeGreaterThan(tone(loud, rpm / 20 / 1.37) * 8);
  }
});
