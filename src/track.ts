import { G, type Ground } from './physics';

// A track is a list of corners [x, z, radius, height] joined by straights. Add another entry to add a map.
// Where it crosses itself, the higher part becomes a bridge.

export interface TrackSpec {
  name: string; // records are saved under this name, so change it when the layout changes
  title: string;
  blurb: string;
  winter: boolean;
  grip: number; // of the road, 1 = warm asphalt
  /** The start line is on the straight after the first corner. */
  corners: [x: number, z: number, radius: number, height: number][];
  halfWidth: number;
  wall: number; // distance from centre line to barrier
  tunnel: Stretch;
  /** Ice fields, between two sideways offsets from the centre line (positive = left). */
  ice: (Stretch & { right: number; left: number })[];
}

/** Part of the track, in metres after the end of a corner. */
interface Stretch {
  after: number;
  from: number;
  to: number;
}

export const SUNSET_RING: TrackSpec = {
  name: 'Sunset Ring 2',
  title: 'Sunset Ring',
  blurb: 'Warm asphalt, a bridge and a tunnel.',
  winter: false,
  grip: 1,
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
  ice: [],
};

export const FROST_RING: TrackSpec = {
  name: 'Frost Ring 1',
  title: 'Frost Ring',
  blurb: 'Cold asphalt between snow banks. Brake before the ice, not on it.',
  winter: true,
  grip: 0.86,
  halfWidth: 7.5,
  wall: 13,
  corners: [
    [-240, -170, 46, 2],
    [170, -170, 60, 3],
    [262, -40, 44, 9],
    [150, 40, 40, 15],
    [212, 190, 46, 21],
    [30, 214, 44, 23],
    [-10, 70, 38, 17],
    [-112, 62, 38, 14],
    [-140, 206, 42, 12],
    [-276, 180, 44, 7],
    [-236, 10, 60, 4],
  ],
  tunnel: { after: 5, from: 10, to: 62 },
  ice: [
    { after: 0, from: 190, to: 232, right: -8, left: 1 },
    { after: 1, from: 18, to: 50, right: -1, left: 8 },
    { after: 2, from: 16, to: 52, right: -8, left: 0.5 },
    { after: 3, from: 30, to: 76, right: -3.5, left: 3.5 },
    { after: 4, from: 40, to: 82, right: -1, left: 8 },
    { after: 7, from: 24, to: 56, right: -8, left: 1 },
    { after: 9, from: 20, to: 84, right: -8, left: 8 },
    { after: 10, from: 22, to: 60, right: -8, left: 0 },
  ],
};

export const TRACKS = [SUNSET_RING, FROST_RING];

const ICE_GRIP = 0.34;
const VERGE_GRIP = 0.68; // share of the road's grip that is left beside it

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
  iceRight: Float32Array; // edges of the ice field, both 0 where there is none
  iceLeft: Float32Array;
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

    this.iceRight = array();
    this.iceLeft = array();
    for (const { after, from, to, right, left } of spec.ice) {
      const steps = Math.round((to - from) / SPACING);
      for (let k = 1; k < steps; k++) {
        const i = wrap(cornerEnd[after] + Math.round(from / SPACING) + k);
        // Round at both ends, with uneven edges
        const taper = Math.min(1, Math.sin((Math.PI * k) / steps) * 1.6) ** 0.5;
        const middle = (left + right) / 2;
        const half = ((left - right) / 2) * taper;
        this.iceRight[i] = middle - half + 0.45 * Math.sin(k * 1.1 + after) * taper;
        this.iceLeft[i] = middle + half + 0.45 * Math.sin(k * 0.8 + after * 2) * taper;
      }
    }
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

  /** Whether there is ice at this offset, between sample i (whole) and the next or previous one (along). */
  icy(i: number, offset: number, along = 0) {
    const j = (i + (along < 0 ? -1 : 1) + this.n) % this.n;
    const t = Math.abs(along);
    const mix = (a: Float32Array) => a[i] + (a[j] - a[i]) * t;
    return offset > mix(this.iceRight) && offset < mix(this.iceLeft);
  }

  /** What a car at this speed stands on, from the last probe(). */
  ground(speed: number): Ground {
    const rough = Math.abs(this.offset) >= this.spec.halfWidth + 1;
    const icy = !rough && this.icy(this.index, this.offset, this.along);
    return { grip: icy ? ICE_GRIP : this.spec.grip * (rough ? VERGE_GRIP : 1), rough, icy, gx: this.gx, gz: this.gz, load: this.load(speed) };
  }

  /** Share of its weight the car presses on the road at this speed, from the last probe(). */
  load(speed: number) {
    const v2 = (speed * speed) / G;
    return Math.max(0.45, Math.min(1.8, 1 + v2 * this.dip + v2 * Math.abs(this.curve[this.index] * this.tilt)));
  }
}
