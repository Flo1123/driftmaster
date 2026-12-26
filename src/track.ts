import { G } from './physics';

// A track is a list of corners [x, z, radius, height] joined by straights. Add another entry to add a map.
// Where it crosses itself, the higher part becomes a bridge.

export interface TrackSpec {
  name: string;
  /** The start line is on the straight after the first corner. */
  corners: [x: number, z: number, radius: number, height: number][];
  halfWidth: number;
  wall: number; // distance from centre line to barrier
  tunnel: { after: number; from: number; to: number }; // metres after the end of that corner
}

export const SUNSET_RING: TrackSpec = {
  name: 'Sunset Ring 2',
  halfWidth: 7.5,
  wall: 13,
  corners: [
    [-268, 0, 40, 1],
    [212, 0, 52, 2],
    [252, 122, 36, 9],
    [148, 104, 27, 13],
    [138, 218, 46, 18],
    [-2, 226, 50, 15],
    [-42, 96, 56, 12],
    [8, -104, 56, 6],
    [-52, -208, 48, 1],
    [-172, -196, 34, 3],
    [-152, -98, 28, 9],
    [-272, -92, 34, 4],
  ],
  tunnel: { after: 4, from: -14, to: 58 },
};

const SPACING = 2.5;
const BANKING = 2.6; // slope per 1/m of curvature

export class Track {
  n = 0;
  x: Float32Array;
  z: Float32Array;
  yaw: Float32Array; // direction of travel, unwrapped
  curve: Float32Array; // 1/radius, positive = left
  y: Float32Array;
  grade: Float32Array; // uphill slope
  bend: Float32Array; // vertical curvature, positive in dips
  bank: Float32Array; // sideways slope, height gained per metre to the left
  bridge: Uint8Array;
  tunnel: Uint8Array;
  length = 0;
  // Result of the last locate() or probe() call
  index = 0;
  offset = 0; // sideways distance from the centre line, positive = left
  along = 0; // fraction of a sample past `index`, -0.5..0.5
  height = 0;
  gx = 0; // slope of the surface along world x and z
  gz = 0;
  dip = 0;
  tilt = 0;

  constructor(readonly spec: TrackSpec) {
    const xs: number[] = [];
    const zs: number[] = [];
    const keys: [sample: number, height: number][] = [];
    const cornerEnd: number[] = [];
    const c = spec.corners;
    const m = c.length;
    const arcs = c.map(([x, z, r], i) => {
      const [px, pz] = c[(i + m - 1) % m];
      const [nx, nz] = c[(i + 1) % m];
      const inYaw = Math.atan2(x - px, z - pz);
      let turn = Math.atan2(nx - x, nz - z) - inYaw;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      return { x, z, r, inYaw, turn, tangent: r * Math.tan(Math.abs(turn) / 2) };
    });
    arcs.forEach((p, i) => {
      const q = arcs[(i + 1) % m];
      cornerEnd[i] = xs.length;
      const yaw = p.inYaw + p.turn;
      const ex = p.x + Math.sin(yaw) * p.tangent;
      const ez = p.z + Math.cos(yaw) * p.tangent;
      const len = Math.hypot(q.x - p.x, q.z - p.z) - p.tangent - q.tangent;
      if (len < 0) throw new Error(`${spec.name}: corners ${i} and ${i + 1} are too close for their radii`);
      const straight = Math.max(1, Math.round(len / SPACING));
      for (let k = 0; k < straight; k++) {
        xs.push(ex + (Math.sin(yaw) * len * k) / straight);
        zs.push(ez + (Math.cos(yaw) * len * k) / straight);
      }
      const side = Math.sign(q.turn);
      const cx = q.x - Math.sin(q.inYaw) * q.tangent + Math.cos(q.inYaw) * q.r * side;
      const cz = q.z - Math.cos(q.inYaw) * q.tangent - Math.sin(q.inYaw) * q.r * side;
      const steps = Math.round((q.r * Math.abs(q.turn)) / SPACING);
      keys.push([xs.length + steps / 2, c[(i + 1) % m][3]]);
      for (let k = 0; k < steps; k++) {
        const at = q.inYaw + (q.turn * k) / steps;
        xs.push(cx - Math.cos(at) * q.r * side);
        zs.push(cz + Math.sin(at) * q.r * side);
      }
    });
    const n = (this.n = xs.length);
    const wrap = (i: number) => (i + n * 2) % n;
    const array = () => new Float32Array(n);
    this.x = new Float32Array(xs);
    this.z = new Float32Array(zs);
    this.yaw = array();
    this.curve = array();
    this.grade = array();
    this.bend = array();
    this.bridge = new Uint8Array(n);
    this.tunnel = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const p = wrap(i - 1);
      const q = wrap(i + 1);
      this.length += Math.hypot(xs[q] - xs[i], zs[q] - zs[i]);
      const raw = Math.atan2(xs[q] - xs[p], zs[q] - zs[p]);
      const prev = i ? this.yaw[i - 1] : raw;
      this.yaw[i] = prev + Math.atan2(Math.sin(raw - prev), Math.cos(raw - prev));
    }
    for (let i = 0; i < n; i++) {
      const d = this.yaw[wrap(i + 2)] - this.yaw[wrap(i - 2)];
      this.curve[i] = Math.atan2(Math.sin(d), Math.cos(d)) / (4 * SPACING);
    }

    const blur = (a: Float32Array, reach: number) => {
      const out = array();
      for (let i = 0; i < n; i++) {
        for (let k = -reach; k <= reach; k++) out[i] += a[wrap(i + k)];
        out[i] /= reach * 2 + 1;
      }
      return out;
    };
    // Heights: straight lines between the corner heights, then smoothed into hills
    const raw = array();
    keys.forEach(([from, h0], k) => {
      const [next, h1] = keys[(k + 1) % keys.length];
      const span = (next - from + n) % n;
      for (let i = 0; i <= span; i++) raw[wrap(Math.round(from) + i)] = h0 + ((h1 - h0) * i) / span;
    });
    this.y = blur(blur(raw, 11), 11);
    for (let i = 0; i < n; i++) this.grade[i] = (this.y[wrap(i + 1)] - this.y[wrap(i - 1)]) / (2 * SPACING);
    for (let i = 0; i < n; i++) this.bend[i] = (this.grade[wrap(i + 2)] - this.grade[wrap(i - 2)]) / (4 * SPACING);
    this.bank = blur(blur(this.curve, 6), 6).map((v) => -v * BANKING);

    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        if (this.y[i] < this.y[j] + 4) continue;
        if (Math.hypot(xs[i] - xs[j], zs[i] - zs[j]) < spec.wall * 2 + 8) this.bridge[i] = 1;
      }
    const { after, from, to } = spec.tunnel;
    for (let d = from; d <= to; d += SPACING) this.tunnel[wrap(cornerEnd[after] + Math.round(d / SPACING))] = 1;
  }

  /** Nearest centre-line sample. Searches near `hint`, or everywhere when hint < 0. */
  locate(x: number, z: number, hint: number) {
    const n = this.n;
    const span = hint < 0 ? n : 17;
    const start = hint < 0 ? 0 : hint - 8 + n;
    let best = Infinity;
    for (let k = 0; k < span; k++) {
      const i = (start + k) % n;
      const d = (x - this.x[i]) ** 2 + (z - this.z[i]) ** 2;
      if (d < best) {
        best = d;
        this.index = i;
      }
    }
    const i = this.index;
    this.offset = (x - this.x[i]) * Math.cos(this.yaw[i]) - (z - this.z[i]) * Math.sin(this.yaw[i]);
    return this.offset;
  }

  /** Like locate(), and also works out the road surface under that point. */
  probe(x: number, z: number, hint: number) {
    const o = this.locate(x, z, hint);
    const i = this.index;
    const sin = Math.sin(this.yaw[i]);
    const cos = Math.cos(this.yaw[i]);
    const ahead = (x - this.x[i]) * sin + (z - this.z[i]) * cos;
    const f = Math.max(-0.5, Math.min(0.5, ahead / (SPACING * (1 - o * this.curve[i]))));
    const j = (i + (f < 0 ? -1 : 1) + this.n) % this.n;
    const t = Math.abs(f);
    const mix = (a: Float32Array) => a[i] + (a[j] - a[i]) * t;
    const bank = (this.tilt = mix(this.bank));
    const grade = mix(this.grade);
    this.along = f;
    this.height = mix(this.y) + bank * o;
    this.gx = grade * sin + bank * cos;
    this.gz = grade * cos - bank * sin;
    this.dip = mix(this.bend);
  }

  /** Share of its weight the car presses on the road at this speed, from the last probe(). */
  load(speed: number) {
    const v2 = (speed * speed) / G;
    return Math.max(0.45, Math.min(1.8, 1 + v2 * this.dip + v2 * Math.abs(this.curve[this.index] * this.tilt)));
  }
}
