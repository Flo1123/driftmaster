import type { CarState } from './physics';

const DEG = 180 / Math.PI;
const LINK_TIME = 1.6; // seconds you have to start the next drift before the combo is banked

export class Score {
  total = 0;
  combo = 0;
  multiplier = 1;
  angle = 0;
  drifting = false;
  link = 0; // seconds left to link
  message = '';
  messageId = 0; // changes with every new message
  private chain = 0; // seconds of drifting in this combo
  private direction = 0;

  constructor(public best = 0) {}

  update(s: CarState, onRoad: boolean, dt: number) {
    this.angle = Math.abs(s.drift) * DEG;
    if (this.angle > 115 && s.speed > 3) return this.lose('Spun out');
    this.drifting = onRoad && s.speed > 7 && this.angle > 12;
    if (this.drifting) {
      const dir = Math.sign(s.drift);
      if (this.direction && dir !== this.direction) this.chain += 2; // linking left into right pays
      this.direction = dir;
      this.chain += dt;
      this.multiplier = Math.min(8, 1 + Math.floor(this.chain / 3));
      this.combo += Math.min(this.angle, 60) * s.speed * 0.25 * this.multiplier * dt;
      this.link = LINK_TIME;
    } else if (this.combo > 0) {
      this.link -= dt;
      if (this.link <= 0) this.bank();
    }
  }

  lose(reason: string) {
    if (this.combo > 50) this.say(`${reason}, combo lost`);
    this.clear();
  }

  private bank() {
    const points = Math.round(this.combo);
    if (points > 50) {
      this.total += points;
      const record = points > this.best;
      if (record) this.best = points;
      this.say(`${record ? 'New best' : 'Banked'} ${points.toLocaleString('en-US')}`);
    }
    this.clear();
  }

  private clear() {
    this.combo = this.chain = this.link = this.direction = 0;
    this.multiplier = 1;
    this.drifting = false;
  }

  private say(text: string) {
    this.message = text;
    this.messageId++;
  }
}
