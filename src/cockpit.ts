import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { REDLINE, type CarState } from './physics';

// Seen from the driver's seat, looking along +z: left is +x.
const SEAT = 0.33;
export const EYE = new THREE.Vector3(SEAT, 1.09, -0.26);
const WHEEL = new THREE.Vector3(SEAT, 0.8, 0.2);
const TILT = 0.36; // wheel leans towards the driver
const RADIUS = 0.172;
const TURN = 2.1; // steering wheel angle per road wheel angle
const MAX_RPM = 8000;
const MAX_KMH = 280;
const SWEEP = Math.PI * 1.5;

function tint(g: THREE.BufferGeometry, hex: number) {
  const n = g.index ? g.toNonIndexed() : g;
  n.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const a = new Float32Array(n.attributes.position.count * 3);
  for (let i = 0; i < a.length; i += 3) c.toArray(a, i);
  return n.setAttribute('color', new THREE.BufferAttribute(a, 3));
}

/** Panel that runs across the car with the given outline [z, y]. */
function sweep(outline: [number, number][], from: number, to: number) {
  const pos: number[] = [];
  const steps = 10;
  for (let k = 0; k < steps; k++)
    for (let i = 0; i + 1 < outline.length; i++) {
      const p = (s: number, [z, y]: [number, number]) => {
        const x = from + ((to - from) * s) / steps;
        return [x, y, z - 0.09 * (Math.abs(x) / 0.72) ** 3];
      };
      const [a, b, c, d] = [p(k, outline[i]), p(k, outline[i + 1]), p(k + 1, outline[i + 1]), p(k + 1, outline[i])];
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function dialTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0b0b0f';
  ctx.fillRect(0, 0, 1024, 512);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const dial = (cx: number, max: number, step: number, unit: number, name: string, red: number) => {
    const at = (v: number, r: number) => {
      const a = -Math.PI / 2 - SWEEP / 2 + (v / max) * SWEEP;
      return [cx + Math.cos(a) * r, 256 + Math.sin(a) * r] as const;
    };
    for (let v = 0; v <= max + 0.01; v += step / 2) {
      const major = Math.round(v / (step / 2)) % 2 === 0;
      ctx.strokeStyle = v >= red ? '#ff5a36' : '#fff1dc';
      ctx.lineWidth = major ? 9 : 4;
      ctx.beginPath();
      ctx.moveTo(...at(v, 226));
      ctx.lineTo(...at(v, major ? 192 : 206));
      ctx.stroke();
      if (!major) continue;
      ctx.fillStyle = ctx.strokeStyle;
      ctx.font = `700 ${max > 100 && unit === 1 ? 34 : 48}px sans-serif`;
      ctx.fillText(String(Math.round(v / unit)), ...at(v, 152));
    }
    ctx.fillStyle = '#c9b3ab';
    ctx.font = '600 28px sans-serif';
    ctx.fillText(name, cx, 356);
  };
  dial(256, MAX_RPM, 1000, 1000, '×1000 rpm', REDLINE - 400);
  dial(768, MAX_KMH, 40, 1, 'km/h', Infinity);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Interior. Only visible in the cockpit camera, so it costs nothing in the other views. */
export class Cockpit {
  readonly group = new THREE.Group();
  private readonly wheel = new THREE.Group();
  private readonly rev: THREE.Mesh;
  private readonly speedo: THREE.Mesh;

  constructor() {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = this.group) => {
      const mesh = new THREE.Mesh(g, m);
      parent.add(mesh);
      return mesh;
    };

    const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const gauge = { y: 0.836, z: 0.3 };
    add(
      mergeGeometries([
        tint(sweep([[0.86, 0.872], [0.62, 0.9], [0.45, 0.908], [0.375, 0.892]], -0.74, 0.74), 0x2a2830),
        tint(sweep([[0.375, 0.892], [0.35, 0.86], [0.38, 0.74], [0.45, 0.62]], -0.74, 0.74), 0x3a3740),
        tint(sweep([[0.345, 0.835], [0.35, 0.822]], -0.7, 0.7), 0xe2492f), // trim line
        // Slim windshield pillars, the ones of the body would block too much from in here
        ...[1, -1].map((k) => {
          const path = new THREE.CatmullRomCurve3([[0.55, 1.19, -0.6], [0.55, 1.18, -0.12], [0.62, 1.04, 0.36], [0.76, 0.84, 0.74]].map(([x, y, z]) => new THREE.Vector3(k * x, y, z)));
          return tint(new THREE.TubeGeometry(path, 16, 0.012, 6), 0x2a2730);
        }),
        // Binnacle around the dials
        tint(box(0.32, 0.012, 0.05, SEAT, gauge.y + 0.08, gauge.z + 0.015), 0x141318),
        ...[1, -1].map((k) => tint(box(0.012, 0.172, 0.05, SEAT + k * 0.154, gauge.y, gauge.z + 0.015), 0x141318)),
        tint(box(0.26, 0.15, 0.03, -0.02, 0.785, 0.345), 0x121116), // centre console
        ...[-0.09, -0.02, 0.05].map((x) => tint(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 12).rotateX(Math.PI / 2).translate(x, 0.76, 0.32), 0x8c8f96)),
        ...[-0.35, -0.55].map((x) => tint(box(0.13, 0.045, 0.02, x, 0.845, 0.335), 0x09090b)), // vents
        ...[1, -1].map((k) => tint(box(0.05, 0.2, 1.15, k * 0.735, 0.79, -0.08), 0x201e25)), // door tops
        tint(box(0.018, 0.04, 0.018, 0, 1.17, 0.105), 0x0e0e11),
        tint(new THREE.SphereGeometry(1, 16, 8).scale(0.075, 0.021, 0.014).translate(0, 1.14, 0.1), 0x0e0e11), // mirror
        tint(new THREE.SphereGeometry(1, 20, 8).scale(0.068, 0.0165, 0.006).translate(0, 1.14, 0.087), 0x9a8794),
        tint(new THREE.CylinderGeometry(0.03, 0.035, 0.3, 12).rotateX(Math.PI / 2 + TILT).translate(SEAT, 0.755, 0.34), 0x0e0e11), // steering column
      ]),
      material,
    );

    const dials = new THREE.PlaneGeometry(0.29, 0.145).rotateY(Math.PI).translate(SEAT, gauge.y, gauge.z);
    add(dials, new THREE.MeshBasicMaterial({ map: dialTexture(), toneMapped: false }));
    const needle = new THREE.BoxGeometry(0.0035, 0.056, 0.002).translate(0, 0.02, 0);
    const glow = new THREE.MeshBasicMaterial({ color: 0xff6a3d, toneMapped: false });
    [this.rev, this.speedo] = [1, -1].map((k) => {
      const mesh = add(needle, glow);
      mesh.position.set(SEAT + k * 0.0725, gauge.y, gauge.z - 0.005);
      return mesh;
    });

    // Steering wheel in its own plane
    const spoke = (a: number) => new THREE.BoxGeometry(0.03, RADIUS - 0.03, 0.01).translate(0, (RADIUS + 0.03) / 2, 0.006).rotateZ(a);
    const parts = [
      tint(new THREE.TorusGeometry(RADIUS, 0.0145, 10, 44), 0x17161b),
      ...[Math.PI / 2, -Math.PI / 2, Math.PI].map((a) => tint(spoke(a), 0x55575e)),
      tint(new THREE.CylinderGeometry(0.045, 0.05, 0.03, 20).rotateX(Math.PI / 2), 0x201e25),
      tint(new THREE.TorusGeometry(0.03, 0.004, 6, 20).translate(0, 0, -0.016), 0xe2492f),
      tint(new THREE.BoxGeometry(0.012, 0.03, 0.031).translate(0, RADIUS, 0), 0xe2492f), // centre mark
    ];
    add(mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p))), material, this.wheel);
    this.wheel.position.copy(WHEEL);
    this.wheel.rotation.order = 'XYZ';
    this.group.add(this.wheel);
    this.group.visible = false;
  }

  update(s: CarState) {
    if (!this.group.visible) return;
    this.wheel.rotation.set(TILT, 0, -s.steer * TURN);
    this.rev.rotation.z = (Math.min(1, s.rpm / MAX_RPM) - 0.5) * SWEEP;
    this.speedo.rotation.z = (Math.min(1, (s.speed * 3.6) / MAX_KMH) - 0.5) * SWEEP;
  }
}
