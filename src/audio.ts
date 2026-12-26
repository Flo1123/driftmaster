import engineUrl from './engine-worklet.js?url&no-inline';
import { REDLINE, type CarState } from './physics';

/** Engine, tires and wind, all synthesised. Must be created from a key press or click. */
export class CarAudio {
  private readonly ctx = new AudioContext();
  private readonly master = this.ctx.createGain();
  private readonly tires: { gain: GainNode; tone: BiquadFilterNode }[];
  private readonly wind = this.ctx.createGain();
  private engine?: AudioWorkletNode;
  private muted = false;
  private active = false;

  constructor() {
    const { ctx } = this;
    this.master.gain.value = 0;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.ratio.value = 5;
    this.master.connect(limiter).connect(ctx.destination);

    // Browsers only offer worklets on https and localhost; without one the game just has no engine sound
    ctx.audioWorklet?.addModule(engineUrl).then(() => {
      this.engine = new AudioWorkletNode(ctx, 'engine', { numberOfInputs: 0, outputChannelCount: [1] });
      const body = ctx.createBiquadFilter();
      body.type = 'peaking';
      body.frequency.value = 170;
      body.gain.value = 5;
      const air = ctx.createBiquadFilter();
      air.type = 'highshelf';
      air.frequency.value = 5200;
      air.gain.value = -7;
      const gain = ctx.createGain();
      gain.gain.value = 0.95;
      this.engine.connect(body).connect(air).connect(gain).connect(this.master);
    });

    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    noise.start();
    // A narrow band squeals, a wide one scrubs
    this.tires = [9, 1.2].map((q) => {
      const tone = ctx.createBiquadFilter();
      tone.type = 'bandpass';
      tone.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      noise.connect(tone).connect(gain).connect(this.master);
      return { gain, tone };
    });
    const low = ctx.createBiquadFilter();
    low.frequency.value = 520;
    this.wind.gain.value = 0;
    noise.connect(low).connect(this.wind).connect(this.master);
  }

  update(s: CarState, onRoad: boolean) {
    const t = this.ctx.currentTime;
    if (this.engine) {
      const p = this.engine.parameters;
      const limiter = s.rpm > REDLINE * 0.985 && (t * 15) % 1 < 0.5;
      p.get('rpm')!.setValueAtTime(s.rpm, t);
      p.get('throttle')!.setValueAtTime(s.throttle, t);
      p.get('cut')!.setValueAtTime(s.shiftTimer > 0 || limiter ? 1 : 0, t);
    }
    const slide = Math.max(s.slide, s.frontSlide * 0.7);
    const [squeal, scrub] = this.tires;
    const amount = Math.max(0, slide - 2.5);
    squeal.gain.gain.setTargetAtTime(onRoad ? Math.min(0.42, amount * 0.045) : 0, t, 0.06);
    squeal.tone.frequency.setTargetAtTime(820 + Math.min(slide, 18) * 22 + Math.sin(t * 31) * 18, t, 0.05);
    scrub.gain.gain.setTargetAtTime(onRoad ? Math.min(0.16, amount * 0.014) : Math.min(0.3, s.speed * 0.014), t, 0.06);
    scrub.tone.frequency.setTargetAtTime(onRoad ? 1500 : 260, t, 0.05);
    this.wind.gain.setTargetAtTime(Math.min(0.3, (s.speed / 70) ** 2 * 0.5), t, 0.1);
  }

  setActive(active: boolean) {
    this.active = active;
    if (active) this.ctx.resume();
    // Once faded out, stop the audio thread instead of synthesising silence
    else setTimeout(() => !this.active && this.ctx.suspend(), 500);
    this.master.gain.setTargetAtTime(active && !this.muted ? 0.6 : 0, this.ctx.currentTime, 0.08);
  }

  toggleMute() {
    this.muted = !this.muted;
    this.setActive(true);
  }
}
