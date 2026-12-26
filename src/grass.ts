import * as THREE from 'three';
import type { Track } from './track';

const CHUNK = 12; // track samples per patch of blades
const REACH = 58; // blades shrink into the ground up to this distance, m
const BLADES = 4; // per tuft

/** Tileable texture of overlapping blades, seen from above. */
export function grassTexture(rnd: () => number) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgb(116,124,66)';
  ctx.fillRect(0, 0, size, size);
  ctx.lineCap = 'round';
  for (let i = 0; i < 11000; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const a = rnd() * Math.PI * 2;
    const len = 5 + rnd() * 11;
    const light = 0.72 + rnd() * 0.56;
    const dry = rnd() < 0.12 ? 26 : 0;
    ctx.strokeStyle = `rgba(${(112 + dry) * light},${(126 + dry * 0.4) * light},${62 * light},0.55)`;
    ctx.lineWidth = 0.8 + rnd() * 1.1;
    // Repeat strokes that cross an edge on the other side, so the tile has no seams
    for (const ox of [0, x < 16 ? size : x > size - 16 ? -size : NaN])
      for (const oy of [0, y < 16 ? size : y > size - 16 ? -size : NaN]) {
        if (Number.isNaN(ox + oy)) continue;
        ctx.beginPath();
        ctx.moveTo(x + ox, y + oy);
        ctx.lineTo(x + ox + Math.cos(a) * len, y + oy + Math.sin(a) * len);
        ctx.stroke();
      }
  }
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Slow colour variation across the map, about -1..1. */
export const patchiness = (x: number, z: number) =>
  0.5 * Math.sin(x * 0.11 + 2 * Math.sin(z * 0.043)) + 0.3 * Math.sin(z * 0.17 + x * 0.05) + 0.2 * Math.sin(x * 0.41 - z * 0.33);

/** Bridges and the tunnel have no soil. */
export const paved = (track: Track, i: number) => track.bridge[i] || track.tunnel[i];

/** Mown strip between the road and the barriers. */
export function vergeGeometry(track: Track) {
  const { halfWidth: hw, wall } = track.spec;
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const index: number[] = [];
  const soil = new THREE.Color(1.75, 1.2, 1.45); // multiplies the green texture into dry earth
  const c = new THREE.Color();
  const across = [hw, hw + 0.35, hw + 0.9, hw + 1.7, (hw + wall) / 2 + 0.6, wall - 0.7, wall];
  for (const side of [1, -1])
    for (let i = 0; i <= track.n; i++) {
      const k = i % track.n;
      across.forEach((o, r) => {
        const x = track.x[k] + Math.cos(track.yaw[k]) * o * side;
        const z = track.z[k] - Math.sin(track.yaw[k]) * o * side;
        pos.push(x, track.y[k] + track.bank[k] * o * side, z);
        uv.push(x / 3.4, z / 3.4);
        const stripe = Math.sin((i * Math.PI) / 5) > 0 ? 1.06 : 0.92;
        c.setScalar(stripe * (1 + 0.1 * patchiness(x, z)));
        // Worn to bare soil beside the asphalt, more so where cars run wide
        const wear = (r === 0 ? 0.95 : r === 1 ? 0.7 : r === 2 ? 0.3 : 0) * (0.75 + 0.45 * patchiness(x * 2.3, z * 2.3)) + Math.abs(track.curve[k]) * (r < 4 ? 9 : 0);
        c.lerp(soil, Math.min(1, Math.max(0, wear)));
        if (r === across.length - 1) c.multiplyScalar(0.72); // shade at the foot of the barrier
        col.push(c.r, c.g, c.b);
      });
      if (i === track.n || paved(track, k) || paved(track, (k + 1) % track.n)) continue;
      const row = (side > 0 ? 0 : (track.n + 1) * across.length) + i * across.length;
      for (let r = 0; r + 1 < across.length; r++) {
        const [a, b, d, e] = [row + r, row + r + 1, row + r + across.length, row + r + 1 + across.length];
        if (side > 0) index.push(a, d, b, d, e, b);
        else index.push(a, b, d, d, b, e);
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** 3D blades along the track, split into patches so only the nearby ones are drawn. */
export class Grass {
  readonly group = new THREE.Group();
  private readonly time = { value: 0 };

  constructor(track: Track, rnd: () => number, terrain: (x: number, z: number) => number) {
    const { halfWidth: hw, wall } = track.spec;
    const material = this.material();
    const tuft = this.tuft(rnd);
    for (let from = 0; from < track.n; from += CHUNK) {
      const spots: number[] = [];
      const centre = new THREE.Vector3();
      const grow = (side: number, near: number, far: number, count: number, height: (o: number) => number, outside: boolean) => {
        for (let k = 0; k < count; k++) {
          const at = from + rnd() * Math.min(CHUNK, track.n - from);
          const i = Math.floor(at);
          const j = (i + 1) % track.n;
          if (paved(track, i) || paved(track, j)) continue;
          const f = at - i;
          const o = near + rnd() * (far - near);
          const mix = (a: Float32Array) => a[i] + (a[j] - a[i]) * f;
          const spread = (q: number) => track.x[q] + Math.cos(track.yaw[q]) * o * side;
          const spreadZ = (q: number) => track.z[q] - Math.sin(track.yaw[q]) * o * side;
          const x = spread(i) + (spread(j) - spread(i)) * f;
          const z = spreadZ(i) + (spreadZ(j) - spreadZ(i)) * f;
          const y = outside ? terrain(x, z) : mix(track.y) + mix(track.bank) * o * side;
          spots.push(x, y - 0.01, z, height(o) * (0.65 + rnd() * 0.6) * (1 + 0.25 * patchiness(x, z)));
        }
      };
      for (const side of [1, -1]) {
        const kerb = Math.abs(track.curve[from]) > 0.008 || Math.abs(track.curve[(from + CHUNK - 1) % track.n]) > 0.008;
        // Short where it is mown, tall where the mower can't reach
        grow(side, hw + (kerb ? 1.15 : 0.45), wall - 0.5, 1250, () => 0.125, false);
        grow(side, wall - 0.6, wall - 0.08, 260, () => 0.2, false);
        grow(side, wall + 0.5, wall + 5.5, 520, (o) => 0.42 - (o - wall) * 0.03, true);
      }
      if (!spots.length) continue;
      const count = spots.length / 4;
      for (let k = 0; k < spots.length; k += 4) centre.add(new THREE.Vector3(spots[k], spots[k + 1], spots[k + 2]));
      centre.divideScalar(count);
      // Shuffle, so that drawing only the first part thins the grass out evenly
      for (let k = count - 1; k > 0; k--) {
        const j = Math.floor(rnd() * (k + 1));
        for (let v = 0; v < 4; v++) [spots[k * 4 + v], spots[j * 4 + v]] = [spots[j * 4 + v], spots[k * 4 + v]];
      }
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', tuft.position);
      g.setAttribute('normal', tuft.normal);
      g.setAttribute('color', tuft.color);
      g.setAttribute('spot', new THREE.InstancedBufferAttribute(new Float32Array(spots), 4));
      g.instanceCount = count;
      g.boundingSphere = new THREE.Sphere(centre, 28);
      const mesh = new THREE.Mesh(g, material);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  /** Share of the blades to draw, 0..1. */
  setDensity(density: number) {
    this.group.visible = density > 0;
    for (const mesh of this.group.children as THREE.Mesh[]) {
      const g = mesh.geometry as THREE.InstancedBufferGeometry;
      g.instanceCount = Math.floor(g.attributes.spot.count * density);
    }
  }

  update(camera: THREE.Vector3, time: number) {
    if (!this.group.visible) return;
    this.time.value = time;
    for (const mesh of this.group.children as THREE.Mesh[]) {
      const { center, radius } = mesh.geometry.boundingSphere!;
      mesh.visible = center.distanceToSquared(camera) < (REACH + radius) ** 2;
    }
  }

  /** A few single-triangle blades, 1 m tall, scaled per tuft in the shader. */
  private tuft(rnd: () => number) {
    const position: number[] = [];
    const normal: number[] = [];
    const color: number[] = [];
    for (let b = 0; b < BLADES; b++) {
      const a = ((b + rnd() * 0.7) / BLADES) * Math.PI * 2;
      const [dx, dz] = [Math.cos(a), Math.sin(a)];
      const tall = 0.7 + rnd() * 0.3;
      const [cx, cz] = [dz * 0.5 * rnd(), -dx * 0.5 * rnd()];
      const w = 0.13;
      position.push(cx - dx * w, 0, cz - dz * w, cx + dx * w, 0, cz + dz * w, cx * 1.5 + dz * 0.35, tall, cz * 1.5 - dx * 0.35);
      // Lit like the ground it stands on, so blades and texture blend
      normal.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      color.push(0.62, 0.62, 0.62, 0.62, 0.62, 0.62, 1.3, 1.3, 1.3);
    }
    return {
      position: new THREE.Float32BufferAttribute(position, 3),
      normal: new THREE.Float32BufferAttribute(normal, 3),
      color: new THREE.Float32BufferAttribute(color, 3),
    };
  }

  private material() {
    const m = new THREE.MeshLambertMaterial({ color: 0x788043, vertexColors: true, side: THREE.DoubleSide });
    m.onBeforeCompile = (shader) => {
      shader.uniforms.time = this.time;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 spot; uniform float time;')
        .replace('#include <begin_vertex>', `
          float seed = fract(sin(dot(spot.xz, vec2(12.9898, 78.233))) * 43758.5453);
          float turn = seed * 6.2832;
          float near = 1.0 - smoothstep(${(REACH * 0.55).toFixed(1)}, ${REACH.toFixed(1)}, distance(cameraPosition, spot.xyz));
          // Short grass gets wider tufts, so it still covers the ground
          vec3 transformed = vec3(position.x, 0.0, position.z) * (0.09 + spot.w * 0.5);
          transformed.xz = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * transformed.xz;
          transformed.y = position.y * spot.w * near;
          transformed.xz += vec2(sin(time * 1.7 + spot.x * 0.35 + seed), cos(time * 1.3 + spot.z * 0.3)) * position.y * spot.w * 0.14;
          transformed += spot.xyz;
          vColor.rgb *= mix(vec3(0.82, 0.95, 0.8), vec3(1.22, 1.08, 0.95), fract(seed * 7.31));`);
      // Both sides of a blade are lit from above
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    };
    return m;
  }
}
