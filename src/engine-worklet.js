// Synthesises a turbocharged straight-six: every cylinder firing is a pressure pulse sent down an exhaust pipe.
class Engine extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 950, automationRate: 'k-rate' },
      { name: 'throttle', defaultValue: 0, automationRate: 'k-rate' },
      { name: 'cut', defaultValue: 0, automationRate: 'k-rate' }, // 1 while shifting or on the limiter
    ];
  }

  constructor() {
    super();
    this.rpm = 950;
    this.load = 0;
    this.cycle = 0; // 0..6, one step per cylinder firing
    this.cylinder = 0;
    this.amp = 0;
    this.pop = 0;
    this.time = 0; // seconds since the last firing
    // Two banks of three cylinders with pipes of unequal length give the uneven, growling undertone
    this.pipes = [0.0071, 0.0058].map((s) => ({ buffer: new Float32Array(1024), length: Math.round(s * sampleRate), low: 0 }));
    this.write = 0;
    this.balance = [1, 0.9, 1.06, 0.94, 1.03, 0.88];
    this.muffler = 0;
    this.muffler2 = 0;
    this.dcIn = 0;
    this.dcOut = 0;
    this.hiss = 0;
    this.spool = 0;
    this.whistle = 0;
    this.valve = 0; // blow-off valve
    this.valvePhase = 0;
    this.v1 = 0;
    this.v2 = 0;
    this.lastThrottle = 0;
  }

  process(_inputs, outputs, params) {
    const out = outputs[0][0];
    const dt = 1 / sampleRate;
    const throttle = params.throttle[0];
    const cut = params.cut[0] > 0.5;

    // Letting go of the throttle under boost opens the valve
    if (this.lastThrottle > 0.5 && throttle <= 0.5 && this.spool > 0.35) this.valve = this.spool;
    this.lastThrottle = throttle;
    const boost = throttle * Math.min(1, Math.max(0, (this.rpm - 2000) / 3000));
    this.spool += (boost - this.spool) * (1 - Math.exp((-out.length * dt) / (boost > this.spool ? 0.45 : 0.25)));

    for (let i = 0; i < out.length; i++) {
      this.rpm += (params.rpm[0] - this.rpm) * 0.0012;
      this.load += (throttle - this.load) * 0.0012;
      const { rpm, load } = this;
      const period = 20 / rpm; // seconds between firings
      this.cycle += dt / period;
      this.time += dt;
      if (this.cycle >= 1) {
        this.cycle -= 1;
        this.cylinder = (this.cylinder + 1) % 6;
        this.time = this.cycle * period;
        this.amp = (0.3 + 0.7 * load) * this.balance[this.cylinder] * (0.94 + Math.random() * 0.12);
        if (cut) this.amp *= 0.12;
        // Unburnt fuel crackles in the hot exhaust on the overrun
        if (load < 0.25 && rpm > 3600 && Math.random() < 0.07) this.pop = 0.7 + Math.random() * 0.6;
      }

      // Pressure pulse: a sharp rise, then a softer dip while the valve closes
      const t = this.cycle;
      const pulse = t < 0.32 ? Math.sin((Math.PI * t) / 0.32) ** (1 + load) : t < 0.9 ? -0.38 * Math.sin((Math.PI * (t - 0.32)) / 0.58) : 0;
      const white = Math.random() * 2 - 1;
      this.hiss += (white - this.hiss) * 0.35;
      this.pop *= 1 - dt / 0.016;
      const gas = this.amp * pulse * (1 + this.hiss * (0.25 + 0.55 * load)) + this.pop * this.hiss * 1.5;

      // Exhaust pipes: each pulse bounces off the open end, inverted
      let sum = 0;
      const bank = this.cylinder & 1;
      for (let k = 0; k < 2; k++) {
        const p = this.pipes[k];
        const echo = p.buffer[(this.write - p.length + 1024) & 1023];
        p.low += (echo - p.low) * 0.42;
        const v = (k === bank ? gas : 0) - p.low * 0.62;
        p.buffer[this.write] = v;
        sum += v;
      }
      this.write = (this.write + 1) & 1023;

      // Muffler opens up with load and revs
      const open = Math.min(0.75, 0.07 + 0.24 * load + rpm * 0.000028);
      this.muffler += (sum - this.muffler) * open;
      this.muffler2 += (this.muffler - this.muffler2) * Math.min(0.85, open * 1.7);
      this.dcOut = this.muffler2 - this.dcIn + 0.996 * this.dcOut;
      this.dcIn = this.muffler2;
      let s = Math.tanh(this.dcOut * (1.3 + load * 1.5)) * 0.62;

      // Turbo whistle and intake rush
      this.whistle += (2600 + 6200 * this.spool) * dt;
      if (this.whistle > 1) this.whistle -= 1;
      s += this.spool * this.spool * (Math.sin(this.whistle * 6.2832) * 0.011 + (white - this.hiss) * 0.016);

      // Blow-off: fluttering rush of air that falls in pitch
      if (this.valve > 0.01) {
        this.valve *= 1 - dt / 0.17;
        this.valvePhase += 24 * dt;
        const f = 2 * Math.sin((Math.PI * (900 + 2300 * this.valve)) / sampleRate);
        this.v1 += f * (white - this.v1 * 0.5 - this.v2);
        this.v2 += f * this.v1;
        s += this.v1 * this.valve * (0.65 + 0.35 * Math.sin(this.valvePhase * 6.2832)) * 0.2;
      }
      out[i] = Math.max(-1, Math.min(1, s));
    }
    return true;
  }
}

registerProcessor('engine', Engine);
