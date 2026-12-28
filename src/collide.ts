import type { Handling } from './cars';
import type { CarState } from './physics';
import type { Track } from './track';

const HALF_WIDTH = 0.9;
const OVERHANG = 0.85;

/** Pushes the car out of the barriers. Returns the impact speed in m/s, 0 if it didn't touch. */
export function collideWalls(s: CarState, h: Handling, track: Track, hint: number): number {
  let hit = 0;
  for (let c = 0; c < 4; c++) {
    const lx = c < 2 ? h.a + OVERHANG : -h.b - OVERHANG;
    const ly = c % 2 ? HALF_WIDTH : -HALF_WIDTH;
    const sin = Math.sin(s.yaw);
    const cos = Math.cos(s.yaw);
    const rx = lx * sin + ly * cos;
    const rz = lx * cos - ly * sin;
    const offset = track.locate(s.x + rx, s.z + rz, hint);
    const depth = Math.abs(offset) - track.spec.wall;
    if (depth <= 0) continue;
    // Normal points back to the road
    const side = -Math.sign(offset);
    const nx = Math.cos(track.yaw[track.index]) * side;
    const nz = -Math.sin(track.yaw[track.index]) * side;
    s.x += nx * depth;
    s.z += nz * depth;
    // Yaw rate w about +y moves a point at (rx, rz) by (w*rz, -w*rx)
    const pvx = s.vx + s.yawRate * rz;
    const pvz = s.vz - s.yawRate * rx;
    const vn = pvx * nx + pvz * nz;
    if (vn >= 0) continue;
    const arm = rz * nx - rx * nz;
    const j = (-1.25 * vn) / (1 / h.mass + (arm * arm) / h.inertia);
    // Scrape along the wall
    const tx = -nz;
    const tz = nx;
    const vt = pvx * tx + pvz * tz;
    const jt = -Math.sign(vt) * Math.min(0.15 * j, Math.abs(vt) * h.mass * 0.3);
    const armT = rz * tx - rx * tz;
    s.vx += (j * nx + jt * tx) / h.mass;
    s.vz += (j * nz + jt * tz) / h.mass;
    s.yawRate += (j * arm + jt * armT) / h.inertia;
    hit = Math.max(hit, -vn);
  }
  return hit;
}

const RADIUS = 0.92;
const DISCS = [-1.36, -0.68, 0, 0.68, 1.36]; // a car seen from above is this row of discs, m from its middle

/** Pushes two cars apart. Returns the impact speed in m/s, 0 if they didn't touch. */
export function collideCars(a: CarState, b: CarState, h: Handling): number {
  if ((a.x - b.x) ** 2 + (a.z - b.z) ** 2 > 25) return 0;
  let gap = Infinity;
  let [px, pz, qx, qz] = [0, 0, 0, 0];
  for (const i of DISCS)
    for (const j of DISCS) {
      const [ax, az] = [a.x + Math.sin(a.yaw) * i, a.z + Math.cos(a.yaw) * i];
      const [bx, bz] = [b.x + Math.sin(b.yaw) * j, b.z + Math.cos(b.yaw) * j];
      const d = Math.hypot(ax - bx, az - bz);
      if (d < gap) [gap, px, pz, qx, qz] = [d, ax, az, bx, bz];
    }
  const depth = RADIUS * 2 - gap;
  if (depth <= 0) return 0;
  // Normal points from b to a
  const nx = gap > 1e-6 ? (px - qx) / gap : 1;
  const nz = gap > 1e-6 ? (pz - qz) / gap : 0;
  a.x += (nx * depth) / 2;
  a.z += (nz * depth) / 2;
  b.x -= (nx * depth) / 2;
  b.z -= (nz * depth) / 2;
  // Same impulse on both cars where they touch, see collideWalls()
  const [cx, cz] = [(px + qx) / 2, (pz + qz) / 2];
  const armA = (cz - a.z) * nx - (cx - a.x) * nz;
  const armB = (cz - b.z) * nx - (cx - b.x) * nz;
  const vn = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz + a.yawRate * armA - b.yawRate * armB;
  if (vn >= 0) return 0;
  const j = (-1.2 * vn) / (2 / h.mass + (armA ** 2 + armB ** 2) / h.inertia);
  a.vx += (j * nx) / h.mass;
  a.vz += (j * nz) / h.mass;
  a.yawRate += (j * armA) / h.inertia;
  b.vx -= (j * nx) / h.mass;
  b.vz -= (j * nz) / h.mass;
  b.yawRate -= (j * armB) / h.inertia;
  return -vn;
}
