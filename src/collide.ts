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
