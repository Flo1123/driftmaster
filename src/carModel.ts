import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Cockpit, EYE } from './cockpit';
import type { CarState } from './physics';

// The body is lofted from a few curves. Lamps, vents and shut lines are projected onto it, so they follow its shape.

export type Finish = 'gloss' | 'metallic' | 'matte' | 'pearl';
export type Livery = 'none' | 'stripes' | 'roof' | 'hood' | 'lower';
export interface Paint {
  color: string;
  finish: Finish;
  livery: Livery;
  color2: string;
  smoke: string;
}

type Curve = [at: number, value: number][];

// All in metres, z runs from tail to nose
const TOP: Curve = [
  [-2.24, 0.8], [-2.2, 0.87], [-2.1, 0.925], [-1.9, 0.945], [-1.5, 0.95], [-0.6, 0.93], [0.7, 0.9], [1.25, 0.845],
  [1.65, 0.765], [1.9, 0.695], [2.06, 0.635], [2.17, 0.575], [2.24, 0.51], [2.28, 0.44],
];
const WIDTH: Curve = [
  [-2.24, 0.55], [-2.21, 0.66], [-2.14, 0.755], [-2.0, 0.825], [-1.75, 0.865], [-1.2, 0.885], [-0.2, 0.865], [0.8, 0.865],
  [1.4, 0.87], [1.7, 0.85], [1.92, 0.795], [2.07, 0.71], [2.17, 0.61], [2.24, 0.49], [2.28, 0.36],
];
const SILL: Curve = [[-2.24, 0.33], [-2.0, 0.25], [-1.6, 0.19], [0, 0.17], [1.9, 0.17], [2.15, 0.185], [2.28, 0.23]];
const CROWN = 0.075; // how much hood and deck curve down to the shoulder
const SECTION: [across: number, up: number][] = [[0.95, 0], [0.985, 0.2], [1, 0.45], [0.985, 0.72], [0.93, 0.92], [0.86, 1]];
const AXLES = [1.27, -1.28];
const FLARE = 0.045;
const CABIN = { front: 0.78, roofFront: -0.08, roofRear: -0.68, tail: -1.78, roof: 1.235, belt: 0.775, top: 0.535, pillar: -0.42, quarter: -1.12 };
const WHEEL_R = 0.32;
const ARCH_R = 0.362;
const NOSE = 2.28;
const TAIL = -2.24;
const ROWS = SECTION.length + 2; // side rows, shoulder blend, hood, centre line
const { clamp } = THREE.MathUtils;

/** Smooth curve through the points (cubic with averaged tangents). */
function sample(curve: Curve, at: number) {
  if (at <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [z1, v1] = curve[i];
    if (at > z1) continue;
    const [z0, v0] = curve[i - 1];
    const [zp, vp] = curve[i - 2] ?? curve[i - 1];
    const [zn, vn] = curve[i + 1] ?? curve[i];
    const d = z1 - z0;
    const m0 = ((v1 - vp) / (z1 - zp)) * d;
    const m1 = ((vn - v0) / (zn - z0)) * d;
    const t = (at - z0) / d;
    const t2 = t * t;
    const t3 = t2 * t;
    return v0 * (2 * t3 - 3 * t2 + 1) + m0 * (t3 - 2 * t2 + t) + v1 * (3 * t2 - 2 * t3) + m1 * (t3 - t2);
  }
  return curve[curve.length - 1][1];
}

const rowX = new Float32Array(ROWS + 1);
const rowY = new Float32Array(ROWS + 1);
const spline = (a: Float32Array, u: number, last: number) => {
  const i = Math.min(last - 1, Math.floor(u));
  const t = u - i;
  const [p1, p2] = [a[i], a[i + 1]];
  const m1 = i ? (p2 - a[i - 1]) / 2 : p2 - p1;
  const m2 = i + 2 <= last ? (a[i + 2] - p1) / 2 : p2 - p1;
  return p1 + t * (m1 + t * (3 * (p2 - p1) - 2 * m1 - m2 + t * (m1 + m2 - 2 * (p2 - p1))));
};
const CENTRE = ROWS - 1;

/** Point on the body without wheel arches. u runs 0 (sill) to CENTRE (centre line), side is +1 or -1. */
function smoothPoint(z: number, u: number, side: number, out: THREE.Vector3) {
  let half = sample(WIDTH, z);
  for (const axle of AXLES) half += FLARE * Math.exp(-(((z - axle) / 0.4) ** 2));
  const sill = sample(SILL, z);
  const top = sample(TOP, z);
  const crown = Math.min(CROWN, (top - sill) * 0.3);
  const shoulder = top - crown;
  const n = SECTION.length;
  for (let i = 0; i < n; i++) {
    rowX[i] = SECTION[i][0] * half;
    rowY[i] = sill + (shoulder - sill) * SECTION[i][1];
  }
  rowX[n] = half * 0.5;
  rowY[n] = shoulder + crown * 0.86;
  rowX[n + 1] = 0;
  rowY[n + 1] = top;
  return out.set(spline(rowX, u, CENTRE) * side, spline(rowY, u, CENTRE), z);
}

const probe = new THREE.Vector3();
/** Finds the row where the body reaches height y (it only gets higher from sill to centre line). */
function rowAtHeight(z: number, y: number) {
  let lo = 0;
  let hi = CENTRE;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (smoothPoint(z, mid, 1, probe).y < y) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Squeezes the side rows up above the wheel arch, so the panel is cut open but keeps its shape. */
function cutArch(z: number, u: number) {
  const axle = AXLES.find((a) => Math.abs(z - a) < ARCH_R);
  const last = SECTION.length - 1;
  if (axle === undefined || u >= last) return u;
  const sill = sample(SILL, z);
  const shoulder = smoothPoint(z, last, 1, probe).y;
  const arch = Math.max(sill, WHEEL_R + Math.sqrt(ARCH_R ** 2 - (z - axle) ** 2));
  const share = (smoothPoint(z, u, 1, probe).y - sill) / (shoulder - sill);
  return rowAtHeight(z, arch + (shoulder - arch) * share);
}

const range = (from: number, to: number, steps: number) => Array.from({ length: steps + 1 }, (_, i) => from + ((to - from) * i) / steps);

function geometry(positions: number[], index: number[], normals?: number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  if (normals) g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  else g.computeVertexNormals();
  return g;
}

function gridIndex(columns: number, rows: number, keep = (_c: number, _r: number) => true) {
  const index: number[] = [];
  for (let c = 0; c < columns - 1; c++)
    for (let r = 0; r < rows - 1; r++) {
      if (!keep(c, r)) continue;
      const p = c * rows + r;
      index.push(p, p + 1, p + rows, p + 1, p + rows + 1, p + rows);
    }
  return index;
}

function bodyGeometry() {
  const zs = [...range(TAIL, -2.0, 8), ...range(-2.0, 1.85, 46).slice(1), ...range(1.85, NOSE, 14).slice(1)];
  for (const a of AXLES) for (const k of [0.25, 0.5, 0.72, 0.88, 0.97, 0.9999, 1.004]) zs.push(a + ARCH_R * k, a - ARCH_R * k);
  zs.sort((p, q) => p - q);
  const us = [...range(0, SECTION.length - 1, 12), ...range(SECTION.length - 1, CENTRE, 5).slice(1)];
  // From the left sill over the roof line to the right sill
  const ring = [...us.map((u) => [u, 1]), ...us.slice(0, -1).reverse().map((u) => [u, -1])];
  const pos: number[] = [];
  const nor: number[] = [];
  const [p, a, b, c, d] = Array.from({ length: 5 }, () => new THREE.Vector3());
  for (const z of zs)
    for (const [u, side] of ring) {
      const at = cutArch(z, u);
      smoothPoint(z, at, side, p);
      pos.push(p.x, p.y, p.z);
      // Normal of the smooth surface, so the arch cut leaves no creases in the reflections
      smoothPoint(z, Math.min(CENTRE, at + 0.15), 1, a).sub(smoothPoint(z, Math.max(0, at - 0.15), 1, b));
      smoothPoint(z + 0.015, at, 1, c).sub(smoothPoint(z - 0.015, at, 1, d));
      a.cross(c).normalize();
      nor.push(at >= CENTRE ? 0 : a.x * side, a.y, a.z);
    }
  // The end caps share the shell's edge normals, so there is no visible seam
  const cap = (z: number, flip: boolean) => {
    const points = [0, (sample(SILL, z) + sample(TOP, z)) / 2, z];
    const index: number[] = [];
    for (const [u, side] of ring) points.push(...smoothPoint(z, u, side, p).toArray());
    for (let i = 1; i <= ring.length; i++) {
      const n = (i % ring.length) + 1;
      index.push(0, flip ? n : i, flip ? i : n);
    }
    const edge = flip ? nor.slice(0, ring.length * 3) : nor.slice(-ring.length * 3);
    return geometry(points, index, [0, 0, flip ? -1 : 1, ...edge]);
  };
  return [geometry(pos, gridIndex(zs.length, ring.length), nor), cap(NOSE, false), cap(TAIL, true)];
}

// --- Projections: turn a point drawn on a side, top, front or rear view into a point on the body
type View = (a: number, b: number) => THREE.Vector3;
const sideView = (side: number): View => (z, y) => smoothPoint(z, rowAtHeight(z, y), side, new THREE.Vector3());
const topView: View = (x, z) => {
  let lo = SECTION.length - 2;
  let hi = CENTRE;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (smoothPoint(z, mid, 1, probe).x > Math.abs(x)) lo = mid;
    else hi = mid;
  }
  return smoothPoint(z, lo, Math.sign(x) || 1, new THREE.Vector3()).setX(x);
};
const endView = (end: number): View => (x, y) => {
  let inside = end > 0 ? 1.4 : -1.4;
  let outside = end;
  const covers = (z: number) => y < sample(TOP, z) && y > sample(SILL, z) && smoothPoint(z, rowAtHeight(z, y), 1, probe).x >= Math.abs(x);
  if (covers(end)) return new THREE.Vector3(x, y, end);
  for (let i = 0; i < 12; i++) {
    const mid = (inside + outside) / 2;
    if (covers(mid)) inside = mid;
    else outside = mid;
  }
  return new THREE.Vector3(x, y, inside);
};
const frontView = endView(NOSE);
const rearView = endView(TAIL);

/** Lifts a panel off the body and makes sure it faces outwards. */
function raise(g: THREE.BufferGeometry, lift: number) {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  let facing = 0;
  for (let i = 0; i < p.count; i++) facing += n.getX(i) * p.getX(i) + n.getY(i) * (p.getY(i) - 0.45) + n.getZ(i) * (p.getZ(i) - clamp(p.getZ(i), -1.5, 1.5));
  if (facing < 0) {
    g.index!.array.reverse();
    g.computeVertexNormals();
  }
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + n.getX(i) * lift, p.getY(i) + n.getY(i) * lift, p.getZ(i) + n.getZ(i) * lift);
  return g;
}

/** Rounded panel. round: 2 = ellipse, 6 = nearly a rectangle. lean shears it sideways. */
function decal(view: View, a: number, b: number, halfA: number, halfB: number, round = 2, lift = 0.005, lean = 0) {
  const around = 36;
  const rings = [0.25, 0.5, 0.7, 0.85, 1];
  const pos = view(a, b).toArray() as number[];
  const index: number[] = [];
  rings.forEach((r, k) => {
    for (let i = 0; i < around; i++) {
      const t = (i / around) * Math.PI * 2;
      const u = Math.sign(Math.cos(t)) * Math.abs(Math.cos(t)) ** (2 / round) * r;
      const v = Math.sign(Math.sin(t)) * Math.abs(Math.sin(t)) ** (2 / round) * r;
      pos.push(...view(a + halfA * u + lean * v, b + halfB * v).toArray());
      const p = 1 + k * around + i;
      const q = 1 + k * around + ((i + 1) % around);
      if (!k) index.push(0, p, q);
      else index.push(p - around, p, q, p - around, q, q - around);
    }
  });
  return raise(geometry(pos, index), lift);
}

/** Thin line through points on a view. */
function line(view: View, points: [number, number][], width = 0.007, closed = false) {
  const path = closed ? [...points, points[0]] : points;
  const pos: number[] = [];
  let count = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const [[a0, b0], [a1, b1]] = [path[i], path[i + 1]];
    const len = Math.hypot(a1 - a0, b1 - b0);
    const [na, nb] = [((b0 - b1) / len) * width * 0.5, ((a1 - a0) / len) * width * 0.5];
    const steps = Math.max(1, Math.ceil(len / 0.07));
    for (let k = i ? 1 : 0; k <= steps; k++) {
      const a = a0 + ((a1 - a0) * k) / steps;
      const b = b0 + ((b1 - b0) * k) / steps;
      pos.push(...view(a - na, b - nb).toArray(), ...view(a + na, b + nb).toArray());
      count++;
    }
  }
  return raise(geometry(pos, gridIndex(count, 2)), 0.003);
}

const pair = (make: (side: number) => THREE.BufferGeometry) => [make(1), make(-1)];
const box = (w: number, h: number, d: number, x: number, y: number, z: number, rx = 0) => new THREE.BoxGeometry(w, h, d).rotateX(rx).translate(x, y, z);

function cabinGeometry() {
  const { front, roofFront, roofRear, tail, roof, belt, top, pillar, quarter } = CABIN;
  const line: Curve = [
    [tail, sample(TOP, tail) - 0.012], [-1.25, 1.112], [roofRear, roof - 0.022], [-0.36, roof], [roofFront, roof - 0.03],
    [0.36, 1.09], [front, sample(TOP, front) - 0.012],
  ];
  const zs = [...range(tail, quarter, 7), ...range(quarter, roofRear, 6).slice(1), ...range(roofRear, pillar - 0.035, 4).slice(1),
    ...range(pillar + 0.035, roofFront, 5), ...range(roofFront, front, 12).slice(1)];
  const half = [0, 0.3, 0.62, 0.86, 1, 1.35, 1.7, 2, 2.5, 3];
  const ring = [...half.map((u) => [u, 1]), ...half.slice(0, -1).reverse().map((u) => [u, -1])];
  const pos: number[] = [];
  for (const z of zs) {
    const h = sample(line, z);
    const low = sample(TOP, z) - CROWN - 0.012;
    const f = clamp((h - low) / (roof - low), 0, 1);
    const w = belt + (top - belt) * f;
    // Belt line, top of the side glass, roof rail, crown of the roof
    const xs = [belt - 0.03 * (1 - f), w + 0.012, w - 0.055, 0];
    const ys = [low, Math.max(low, h - 0.095), h - 0.03, h];
    // Screens bulge outwards, seen from above
    const bow = z > roofFront ? 0.13 * ((z - roofFront) / (front - roofFront)) : z < roofRear ? -0.1 * ((roofRear - z) / (roofRear - tail)) : 0;
    for (const [u, side] of ring) {
      const i = Math.min(2, Math.floor(u));
      const t = u - i;
      const x = xs[i] + (xs[i + 1] - xs[i]) * t;
      const y = i < 2 ? ys[i] + (ys[i + 1] - ys[i]) * t : ys[2] + (ys[3] - ys[2]) * (1 - (1 - t) ** 2);
      pos.push((x + (i === 0 ? 0.03 * Math.sin(Math.PI * t) * f : 0)) * side, y, z + bow * (1 - (x / belt) ** 2));
    }
  }
  const rows = ring.length;
  const isGlass = (c: number, r: number) => {
    const mid = (zs[c] + zs[c + 1]) / 2;
    const k = r < (rows - 1) / 2 ? r : rows - 2 - r;
    if (k < 4) return mid > quarter && Math.abs(mid - pillar) > 0.03 && (k > 0 || mid < front - 0.1);
    if (k < 7) return false; // roof rails and screen pillars
    return mid > roofFront || mid < roofRear;
  };
  const whole = geometry(pos, gridIndex(zs.length, rows));
  const cut = (keep: (c: number, r: number) => boolean) => geometry(pos, gridIndex(zs.length, rows, keep), Array.from(whole.attributes.normal.array));
  return { glass: cut(isGlass), roof: cut((c, r) => !isGlass(c, r)) };
}

/** Wing blade with a rounded profile and drooping tips. */
function wingGeometry() {
  const profile = [[-0.15, 0], [-0.13, 0.014], [-0.04, 0.024], [0.06, 0.02], [0.11, 0.004], [0.06, -0.004], [-0.04, -0.002], [-0.15, 0]];
  const xs = range(0.8, -0.8, 28);
  const pos: number[] = [];
  for (const x of xs) {
    const e = Math.abs(x) / 0.8;
    const chord = 1 - 0.35 * e ** 6;
    for (const [c, h] of profile) pos.push(x, 1.17 - 0.1 * e ** 5 + h - c * 0.16, -2.03 - c * -chord - 0.06 * e ** 3);
  }
  return geometry(pos, gridIndex(xs.length, profile.length).reverse());
}

/** Flat blade that follows the nose. */
function splitterGeometry() {
  const zs = range(1.68, NOSE, 14);
  const pos: number[] = [];
  for (const z of zs) {
    const x = sample(WIDTH, z) + 0.03;
    const at = z + 0.045;
    pos.push(-x, 0.15, at, -x, 0.178, at, x, 0.178, at, x, 0.15, at);
  }
  const index = gridIndex(zs.length, 4);
  const e = (zs.length - 1) * 4;
  index.push(e, e + 1, e + 2, e, e + 2, e + 3);
  return geometry(pos, index);
}

function merge(parts: THREE.BufferGeometry[], part?: number) {
  return mergeGeometries(
    parts.map((p) => {
      const g = p.index ? p.toNonIndexed() : p;
      g.deleteAttribute('uv');
      if (part !== undefined) g.setAttribute('part', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(part), 1));
      return g;
    }),
  );
}

function tint(g: THREE.BufferGeometry, hex: number) {
  const n = g.index ? g.toNonIndexed() : g;
  n.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const a = new Float32Array(n.attributes.position.count * 3);
  for (let i = 0; i < a.length; i += 3) c.toArray(a, i);
  return n.setAttribute('color', new THREE.BufferAttribute(a, 3));
}

function wheelGeometry() {
  const lathe = (points: [r: number, x: number][]) =>
    new THREE.LatheGeometry(points.map(([r, x]) => new THREE.Vector2(r, x)), 36).rotateZ(-Math.PI / 2);
  const rim = 0xc9ccd2;
  const parts = [
    tint(lathe([[0.226, 0.115], [0.25, 0.128], [0.285, 0.128], [0.309, 0.118], [WHEEL_R, 0.095], [WHEEL_R, -0.1], [0.3, -0.125], [0.226, -0.12]]), 0x131215),
    tint(lathe([[0.2, 0.05], [0.212, 0.1], [0.231, 0.121], [0.233, 0.112]]), 0xe4e6ea), // polished lip
    tint(lathe([[0.205, -0.11], [0.205, 0.07]]), 0x55575c), // barrel
    tint(lathe([[0, 0.012], [0.165, 0.012], [0.165, -0.01]]), 0x7d7f84), // brake disc
    tint(lathe([[0, 0.092], [0.03, 0.092], [0.042, 0.08], [0.052, 0.05]]), rim), // hub
  ];
  for (let i = 0; i < 5; i++)
    for (const k of [-1, 1]) {
      // Tapered twin spokes, dished towards the hub
      const spoke = new THREE.BoxGeometry(0.026, 0.178, 0.034, 1, 3, 1);
      const p = spoke.attributes.position;
      for (let v = 0; v < p.count; v++) {
        const out = clamp(p.getY(v) / 0.178 + 0.5, 0, 1);
        p.setXYZ(v, p.getX(v) + 0.062 + 0.026 * out ** 1.5, 0.036 + out * 0.176, p.getZ(v) * (1.05 - 0.35 * out) + k * (0.012 + 0.03 * out));
      }
      spoke.computeVertexNormals();
      parts.push(tint(spoke.rotateX((i / 5) * Math.PI * 2), rim));
    }
  for (let i = 0; i < 5; i++) {
    const a = ((i + 0.5) / 5) * Math.PI * 2;
    parts.push(tint(new THREE.CylinderGeometry(0.007, 0.007, 0.02, 6).rotateZ(Math.PI / 2).translate(0.078, Math.cos(a) * 0.03, Math.sin(a) * 0.03), 0x2b2c30));
  }
  return mergeGeometries(parts);
}

/** Soft dark patch that grounds the car, whatever the sun does. */
function contactShadow() {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.7, 5.5).rotateX(-Math.PI / 2).translate(0, 0.02, 0),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -24,
      vertexShader: `varying vec2 p; void main() { p = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec2 p; void main() { vec2 e = smoothstep(1.0, 0.45, abs(p)); gl_FragColor = vec4(0.03, 0.02, 0.05, e.x * e.y * 0.72); }`,
    }),
  );
  mesh.renderOrder = 5;
  return mesh;
}

const LIVERY_ID: Record<Livery, number> = { none: 0, stripes: 1, roof: 2, hood: 3, lower: 4 };

export class CarModel {
  readonly root = new THREE.Group();
  /** See-through copy of the body for the best lap. */
  readonly ghost: THREE.Mesh;
  readonly body = new THREE.Group();
  private readonly cockpit = new Cockpit();
  private readonly glass: THREE.Mesh;
  private readonly inside = { value: 0 };
  private readonly wheels: { hub: THREE.Group; spin: THREE.Mesh; side: number; front: boolean }[] = [];
  private readonly paint = new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide });
  private readonly color2 = { value: new THREE.Color() };
  private readonly livery = { value: 0 };
  private readonly brakeLamp = new THREE.MeshStandardMaterial({ color: 0x5a0a08, emissive: 0xff2414, roughness: 0.25, side: THREE.DoubleSide });
  private frontSpin = 0;
  private rearSpin = 0;
  private roll = 0;
  private rollSpeed = 0;
  private pitch = 0;
  private pitchSpeed = 0;

  constructor() {
    const cabin = cabinGeometry();
    const mirror = (k: number) => new THREE.SphereGeometry(1, 16, 10).scale(0.1, 0.062, 0.075).translate(k * 0.86, 1.0, 0.45);
    const paintGeometry = mergeGeometries([
      merge([...bodyGeometry(), ...pair(mirror)], 0),
      merge([cabin.roof], 1),
      merge([wingGeometry()], 2),
    ]);

    const door: [number, number][] = [[0.66, 0.82], [0.66, 0.4], [0.58, 0.245], [-0.42, 0.245], [-0.5, 0.36], [-0.55, 0.835]];
    const black = [
      ...pair((k) => line(sideView(k), door)),
      ...pair((k) => line(sideView(k), [[0.86, 0.32], [0.84, 0.76]])), // fender
      ...pair((k) => line(sideView(k), [[-1.93, 0.79], [-1.9, 0.3]])), // rear bumper
      ...pair((k) => decal(sideView(k), -0.38, 0.72, 0.075, 0.02, 4)), // handles
      ...pair((k) => decal(sideView(k), 0.765, 0.52, 0.028, 0.085, 5, 0.004, 0.025)), // fender vents
      line(topView, [[-0.6, 0.86], [-0.62, 1.4], [-0.5, 1.98], [0, 2.1], [0.5, 1.98], [0.62, 1.4], [0.6, 0.86]]), // hood
      line(topView, [[-0.63, -1.88], [0.63, -1.88]]), // boot
      ...pair((k) => decal(topView, k * 0.3, 1.28, 0.1, 0.15, 4, 0.004, k * -0.02)), // hood vents
      decal(frontView, 0, 0.3, 0.36, 0.068, 5), // intake
      ...pair((k) => decal(frontView, k * 0.55, 0.3, 0.095, 0.058, 4)),
      decal(frontView, 0, 0.455, 0.25, 0.013, 6), // grille
      ...pair((k) => decal(frontView, k * 0.55, 0.555, 0.17, 0.052, 3.4, 0.008, k * -0.03)), // lamp housings
      decal(rearView, 0, 0.7, 0.64, 0.072, 4, 0.01), // tail lamp panel
      decal(rearView, 0, 0.385, 0.42, 0.045, 5),
      line(rearView, [[-0.72, 0.565], [0.72, 0.565]]),
      splitterGeometry(),
      ...pair((k) => box(0.05, 0.075, 1.74, k * 0.855, 0.172, 0)), // skirts
      ...pair((k) => box(0.022, 0.05, 1.5, k * 0.885, 0.15, 0)),
      box(1.3, 0.48, 3.3, 0, 0.43, 0), // inside of the wheel arches
      ...[-0.45, -0.15, 0.15, 0.45].map((x) => box(0.014, 0.09, 0.3, x, 0.3, -2.06)), // diffuser
      box(1.1, 0.02, 0.34, 0, 0.3, -2.02, 0.2),
      new THREE.CircleGeometry(0.055, 20).rotateY(Math.PI).translate(-0.52, 0.29, -2.26),
      ...pair((k) => box(0.022, 0.24, 0.11, k * 0.5, 1.05, -2.02, -0.12)), // wing pylons
      ...pair((k) => box(0.12, 0.022, 0.045, k * 0.77, 0.965, 0.45)), // mirror arms
      ...pair((k) => box(0.4, 0.012, 0.018, k * 0.24, sample(TOP, 0.84) + 0.006, 0.86)), // wipers
    ];
    const chrome = [
      new THREE.CylinderGeometry(0.058, 0.058, 0.2, 20, 1, true).rotateX(Math.PI / 2).translate(-0.52, 0.29, -2.2),
      new THREE.TorusGeometry(0.058, 0.007, 6, 20).translate(-0.52, 0.29, -2.3),
      ...pair((k) => new THREE.SphereGeometry(1, 14, 8).scale(0.082, 0.047, 0.006).translate(k * 0.86, 1.0, 0.3735)), // mirror glass
      ...pair((k) => decal(frontView, k * 0.47, 0.557, 0.046, 0.04, 2, 0.012)), // lamp reflectors
      ...pair((k) => decal(frontView, k * 0.6, 0.557, 0.053, 0.041, 2, 0.012)),
    ];
    const lamps = [
      ...pair((k) => decal(frontView, k * 0.47, 0.557, 0.03, 0.026, 2, 0.016)),
      ...pair((k) => decal(frontView, k * 0.6, 0.557, 0.035, 0.027, 2, 0.016)),
      ...pair((k) => decal(rearView, k * 0.2, 0.7, 0.05, 0.026, 3, 0.015)), // reversing lamps
    ];
    const amber = pair((k) => decal(frontView, k * 0.57, 0.445, 0.085, 0.016, 4, 0.006));
    const tail = [
      ...pair((k) => decal(rearView, k * 0.54, 0.7, 0.064, 0.05, 2.4, 0.018)),
      ...pair((k) => decal(rearView, k * 0.375, 0.7, 0.066, 0.05, 2.4, 0.016)),
      box(0.36, 0.012, 0.012, 0, sample(TOP, -2.1) + 0.012, -2.12), // high brake light
    ];

    const add = (g: THREE.BufferGeometry, m: THREE.Material, shadow = false) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = shadow;
      this.body.add(mesh);
      return mesh;
    };
    const solid = (options: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, ...options });
    add(paintGeometry, this.paint, true);
    this.glass = add(merge([cabin.glass]), solid({ color: 0x0a0c12, roughness: 0.04, metalness: 0.55, envMapIntensity: 1.3 }), true);
    add(merge(black), solid({ color: 0x0e0e11, roughness: 0.55 }));
    add(merge(chrome), solid({ color: 0xc8cad0, roughness: 0.18, metalness: 0.95 }));
    add(merge(lamps), solid({ color: 0xffffff, emissive: 0xffe9c8, emissiveIntensity: 1.1, roughness: 0.1 }));
    add(merge(amber), solid({ color: 0xff8a1e, emissive: 0xff6a00, emissiveIntensity: 0.35, roughness: 0.2 }));
    add(merge(tail), this.brakeLamp);

    add(decal(rearView, 0, 0.49, 0.17, 0.045, 8, 0.012), solid({ color: 0xe9e4d6, roughness: 0.5 })); // number plate

    this.paint.onBeforeCompile = (shader) => {
      shader.uniforms.uColor2 = this.color2;
      shader.uniforms.uLivery = this.livery;
      shader.uniforms.uInside = this.inside;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float part; varying float vPart; varying vec3 vObj; varying float vUp;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = part; vObj = position; vUp = normal.y;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uColor2; uniform float uLivery; uniform float uInside; varying float vPart; varying vec3 vObj; varying float vUp;')
        .replace('#include <color_fragment>', `
          // The body shell is closed under the cabin: open it up for the cockpit, which also has its own pillars
          if (uInside > 0.5 && vPart > 0.5 && vPart < 1.5) discard;
          if (uInside > 0.5 && vPart < 0.5 && vUp > 0.3 && vObj.z < 0.8 && vObj.z > -1.75 && abs(vObj.x) < 0.77) discard;
          float second = 0.0;
          float isRoof = step(0.5, vPart) * step(vPart, 1.5);
          float isHood = step(vPart, 0.5) * step(0.8, vObj.z) * step(0.5, vUp) * step(abs(vObj.x), mix(0.6, 0.5, smoothstep(1.4, 1.98, vObj.z)));
          if (uLivery > 3.5) second = step(vPart, 0.5) * step(vObj.y, 0.5);
          else if (uLivery > 2.5) second = isHood;
          else if (uLivery > 1.5) second = isRoof;
          else if (uLivery > 0.5) second = step(abs(abs(vObj.x) - 0.17), 0.1);
          diffuseColor.rgb = mix(diffuseColor.rgb, uColor2, second);`)
        .replace('#include <opaque_fragment>', 'if (!gl_FrontFacing) outgoingLight = uInside > 0.5 ? vec3(0.022, 0.018, 0.026) : vec3(0.008);\n#include <opaque_fragment>'); // inside of the shell
    };

    const wheel = wheelGeometry();
    const wheelMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.45, side: THREE.DoubleSide });
    const caliper = new THREE.BoxGeometry(0.05, 0.17, 0.07).translate(0, 0, -0.135);
    const caliperMaterial = new THREE.MeshStandardMaterial({ color: 0xd9a21b, roughness: 0.4 });
    for (const front of [true, false])
      for (const side of [1, -1]) {
        const hub = new THREE.Group();
        hub.position.set(side * 0.785, WHEEL_R, front ? AXLES[0] : AXLES[1]);
        const flip = new THREE.Group();
        if (side < 0) flip.rotation.y = Math.PI;
        const spin = new THREE.Mesh(wheel, wheelMaterial);
        spin.castShadow = true;
        this.root.add(hub.add(flip.add(spin), new THREE.Mesh(caliper, caliperMaterial)));
        this.wheels.push({ hub, spin, side, front });
      }
    this.body.add(this.cockpit.group);
    this.root.add(this.body, contactShadow());

    this.ghost = new THREE.Mesh(
      mergeGeometries([paintGeometry.clone().deleteAttribute('part'), merge([cabin.glass])]),
      new THREE.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0.32, fog: false }),
    );
    this.ghost.renderOrder = 9;
    this.ghost.visible = false;
  }

  setPaint(p: Paint) {
    const m = this.paint;
    m.color.set(p.color);
    this.color2.value.set(p.color2);
    this.livery.value = LIVERY_ID[p.livery];
    m.metalness = { gloss: 0, metallic: 0.72, matte: 0, pearl: 0.35 }[p.finish];
    m.roughness = { gloss: 0.35, metallic: 0.36, matte: 0.72, pearl: 0.3 }[p.finish];
    m.clearcoat = p.finish === 'matte' ? 0 : 1;
    m.clearcoatRoughness = 0.03;
    m.iridescence = p.finish === 'pearl' ? 0.9 : 0;
    m.iridescenceIOR = 1.7;
  }

  /** Shows the interior and lets the camera look out of the car. */
  setInside(inside: boolean) {
    this.inside.value = inside ? 1 : 0;
    this.glass.visible = !inside;
    this.cockpit.group.visible = inside;
  }

  /** Turns a point relative to the driver's eyes into world space. */
  fromEyes(out: THREE.Vector3) {
    return out.add(EYE).applyMatrix4(this.body.matrixWorld);
  }

  /** firm: race suspension, less body movement. */
  update(s: CarState, braking: boolean, firm: boolean, dt: number) {
    this.frontSpin += (s.forward / WHEEL_R) * dt;
    this.rearSpin += s.wheelSpeed * dt;
    for (const w of this.wheels) {
      if (w.front) w.hub.rotation.y = s.steer;
      w.spin.rotation.x = (w.front ? this.frontSpin : this.rearSpin) * w.side;
    }
    // The body hangs on springs, so it leans in, overshoots a little and settles
    const [stiffness, damping, lean] = firm ? [260, 24, 0.0028] : [110, 11, 0.0085];
    this.rollSpeed += (stiffness * (s.ay * lean - this.roll) - damping * this.rollSpeed) * dt;
    this.roll = clamp(this.roll + this.rollSpeed * dt, -0.1, 0.1);
    this.pitchSpeed += (stiffness * (-s.ax * lean * 0.75 - this.pitch) - damping * this.pitchSpeed) * dt;
    this.pitch = clamp(this.pitch + this.pitchSpeed * dt, -0.05, 0.06);
    this.body.rotation.set(this.pitch, 0, this.roll);
    this.cockpit.update(s);
    this.brakeLamp.emissiveIntensity = braking ? 2.6 : 0.4;
  }
}
