import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Grass, grassTexture, patchiness, paved, vergeGeometry } from './grass';
import type { Quality } from './save';
import type { Track } from './track';

const SUN = new THREE.Vector3(-0.62, 0.4, -0.55).normalize();
const TERRAIN = 1100; // side length, m
const CELLS = 150;
const SHADOW_SPAN = 42;
const CELL = 380; // scenery is split into squares this big, so what is out of view isn't drawn

export const QUALITY: Record<Quality, { pixels: number; shadows: number; grass: number }> = {
  low: { pixels: 1, shadows: 0, grass: 0 },
  medium: { pixels: 1.35, shadows: 1024, grass: 0.5 },
  high: { pixels: 1.75, shadows: 2048, grass: 0.85 },
};

type RGB = [number, number, number];
interface Look {
  haze: number;
  sky: { low: RGB; middle: RGB; high: RGB; glow: RGB; sun: RGB };
  below: number; // ground in the reflections
  skyLight: [sky: number, ground: number, intensity: number];
  sunLight: [color: number, intensity: number];
  asphalt: RGB;
  soil: RGB; // multiplies the ground texture beside the road
  hills: number;
}
const SUNSET: Look = {
  haze: 0xf3b98c,
  sky: { low: [0.9, 0.49, 0.265], middle: [0.62, 0.36, 0.4], high: [0.12, 0.22, 0.46], glow: [1, 0.55, 0.22], sun: [9, 6.5, 3.6] },
  below: 0x4a3a33,
  skyLight: [0xb9b4e0, 0x7a5a3c, 1.5],
  sunLight: [0xffc48a, 3.4],
  asphalt: [92, 87, 92],
  soil: [1.75, 1.2, 1.45], // dry earth
  hills: 0x8b6a5c,
};
const WINTER: Look = {
  haze: 0xc3d2e4,
  sky: { low: [0.56, 0.66, 0.8], middle: [0.36, 0.5, 0.7], high: [0.12, 0.25, 0.5], glow: [0.5, 0.42, 0.3], sun: [6, 5.4, 4.4] },
  below: 0x9fb0c4,
  skyLight: [0xb4cdf0, 0x8fa0b8, 1.35],
  sunLight: [0xffe6c8, 2.3],
  asphalt: [92, 93, 97],
  soil: [0.6, 0.61, 0.64], // slush
  hills: 0xc6d4e6,
};

/** Small seeded random generator so the scenery is the same every visit. */
function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function tint(g: THREE.BufferGeometry, color: THREE.ColorRepresentation) {
  const n = g.index ? g.toNonIndexed() : g;
  n.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const a = new Float32Array(n.attributes.position.count * 3);
  for (let i = 0; i < a.length; i += 3) c.toArray(a, i);
  return n.setAttribute('color', new THREE.BufferAttribute(a, 3));
}

function skyDome({ sky }: Look) {
  const color = (c: RGB) => ({ value: new THREE.Vector3(...c) });
  return new THREE.Mesh(
    new THREE.SphereGeometry(1200, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { sun: { value: SUN }, low: color(sky.low), middle: color(sky.middle), high: color(sky.high), glow: color(sky.glow), disc: color(sky.sun) },
      vertexShader: `varying vec3 d; void main() { d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec3 d; uniform vec3 sun; uniform vec3 low; uniform vec3 middle; uniform vec3 high; uniform vec3 glow; uniform vec3 disc;
        void main() {
          vec3 n = normalize(d);
          float h = max(n.y, 0.0);
          vec3 c = mix(low, middle, smoothstep(0.0, 0.22, h));
          c = mix(c, high, smoothstep(0.12, 0.75, h));
          float s = max(dot(n, sun), 0.0);
          c += glow * (pow(s, 6.0) * 0.28 + pow(s, 60.0) * 0.5) + disc * smoothstep(0.9988, 0.9994, s);
          float band = sin(n.x * 9.0 + n.y * 46.0) + sin(n.z * 13.0 - n.y * 71.0 + 1.7);
          c = mix(c, c * 1.25 + vec3(0.09, 0.04, 0.02), smoothstep(0.7, 1.7, band) * smoothstep(0.04, 0.14, h) * smoothstep(0.5, 0.2, h) * 0.6);
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
}

function noiseTexture(base: [number, number, number], spread: number, size: number, blotches: number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rnd = seeded(7);
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * spread;
    for (let k = 0; k < 3; k++) img.data[i + k] = base[k] + n;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  for (let i = 0; i < blotches; i++) {
    const r = size * (0.05 + rnd() * 0.12);
    const x = r + rnd() * (size - 2 * r);
    const y = r + rnd() * (size - 2 * r);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const c = rnd() > 0.5 ? '255,240,210' : '0,0,20';
    g.addColorStop(0, `rgba(${c},0.07)`);
    g.addColorStop(1, `rgba(${c},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Splits a mesh into map squares that share its vertices. */
function splitCells(g: THREE.BufferGeometry) {
  const p = g.attributes.position;
  const count = g.index ? g.index.count : p.count;
  const cells = new Map<string, number[]>();
  const vertex = (i: number) => (g.index ? g.index.getX(i) : i);
  for (let i = 0; i < count; i += 3) {
    const [a, b, c] = [vertex(i), vertex(i + 1), vertex(i + 2)];
    const key = `${Math.floor(p.getX(a) / CELL)},${Math.floor(p.getZ(a) / CELL)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push(a, b, c);
  }
  return [...cells.values()].map((index) => {
    const part = new THREE.BufferGeometry();
    for (const name in g.attributes) part.setAttribute(name, g.attributes[name]);
    part.setIndex(index);
    const bounds = new THREE.Box3();
    const v = new THREE.Vector3();
    for (const i of index) bounds.expandByPoint(v.fromBufferAttribute(p, i));
    part.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
    return part;
  });
}

/** Strip along the track between two sideways offsets and heights. */
function ribbon(
  track: Track,
  from: [offset: number, y: number],
  to: [offset: number, y: number],
  color?: (i: number) => THREE.Color | null,
) {
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  for (let i = 0; i < track.n; i++) {
    const c = color?.(i);
    if (c === null) continue;
    const j = (i + 1) % track.n;
    const p = (k: number, [o, y]: [number, number]) => {
      // Beyond the barriers everything stays level with them instead of following the banking further
      const edge = Math.max(-track.spec.wall, Math.min(track.spec.wall, o));
      pos.push(track.x[k] + Math.cos(track.yaw[k]) * o, track.y[k] + track.bank[k] * edge + y, track.z[k] - Math.sin(track.yaw[k]) * o);
      uv.push(o / 8, (k === j ? i + 1 : i) * 0.3125);
      if (c) col.push(c.r, c.g, c.b);
    };
    // offsets grow to the left, so from < to faces up
    p(i, from); p(j, from); p(i, to);
    p(j, from); p(j, to); p(i, to);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (color) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  else g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** Paints the ice fields into the road surface. A separate sheet on top would flicker in the distance. */
function addIce(track: Track, road: THREE.BufferGeometry, material: THREE.Material) {
  const { halfWidth: hw } = track.spec;
  const ice: number[] = []; // offset from the centre line, right and left edge of the ice
  for (let i = 0; i < track.n; i++) {
    const j = (i + 1) % track.n;
    // Same order as the triangles in ribbon()
    for (const [k, o] of [[i, -hw], [j, -hw], [i, hw], [j, -hw], [j, hw], [i, hw]]) ice.push(o, track.iceRight[k], track.iceLeft[k]);
  }
  road.setAttribute('ice', new THREE.Float32BufferAttribute(ice, 3));
  const map = { value: iceTexture() };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.iceMap = map;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 ice; varying vec3 vIce; varying vec2 vIceUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvIce = ice; vIceUv = position.xz / 9.0;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D iceMap; varying vec3 vIce; varying vec2 vIceUv;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        float frozen = smoothstep(0.0, 0.6, min(vIce.x - vIce.y, vIce.z - vIce.x));
        diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(iceMap, vIceUv).rgb, frozen * 0.9);`)
      // Mirrors the sky when seen at a flat angle
      .replace('#include <opaque_fragment>', `float graze = pow(1.0 - max(dot(normalize(vViewPosition), normal), 0.0), 5.0);
        outgoingLight = mix(outgoingLight, vec3(0.42, 0.66, 0.88), frozen * graze * 0.55);
        #include <opaque_fragment>`);
  };
}

function iceTexture() {
  const t = noiseTexture([92, 158, 200], 10, 512, 90);
  const ctx = (t.image as HTMLCanvasElement).getContext('2d')!;
  const rnd = seeded(31);
  ctx.lineCap = 'round';
  for (let i = 0; i < 46; i++) {
    let [x, y, a] = [40 + rnd() * 432, 40 + rnd() * 432, rnd() * Math.PI * 2];
    ctx.strokeStyle = `rgba(244,251,255,${0.25 + rnd() * 0.5})`;
    ctx.lineWidth = 0.8 + rnd() * 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      a += (rnd() - 0.5) * 1.1;
      ctx.lineTo((x += Math.cos(a) * 16), (y += Math.sin(a) * 16));
    }
    ctx.stroke();
  }
  return t;
}

export class World {
  readonly scene = new THREE.Scene();
  private readonly look: Look;
  private readonly grass?: Grass;
  private readonly heights = new Float32Array((CELLS + 1) ** 2);
  private readonly sky: THREE.Mesh;
  private readonly skyLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), SUN).normalize();
  private readonly up = new THREE.Vector3().crossVectors(SUN, this.right);

  constructor(renderer: THREE.WebGLRenderer, private readonly track: Track) {
    const { scene } = this;
    const look = (this.look = track.spec.winter ? WINTER : SUNSET);
    this.sky = skyDome(look);
    this.skyLight = new THREE.HemisphereLight(...look.skyLight);
    this.sunLight = new THREE.DirectionalLight(...look.sunLight);
    scene.fog = new THREE.Fog(look.haze, 160, 880);

    // Reflections come from the sky, rendered once
    const envScene = new THREE.Scene();
    const ground = new THREE.Mesh(new THREE.CircleGeometry(1100, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: look.below }));
    ground.position.y = -30;
    envScene.add(skyDome(look), ground);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(envScene, 0, 1, 2000).texture;
    scene.environmentIntensity = 0.9;
    pmrem.dispose();

    const sun = this.sunLight;
    sun.castShadow = true;
    const cam = sun.shadow.camera;
    cam.left = cam.bottom = -SHADOW_SPAN;
    cam.right = cam.top = SHADOW_SPAN;
    cam.near = 10;
    cam.far = 260;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    scene.add(this.sky, sun, sun.target, this.skyLight);

    this.addGround();
    if (!track.spec.winter) {
      this.grass = new Grass(track, seeded(23), (x, z) => this.terrainAt(x, z));
      scene.add(this.grass.group);
    }
    this.addTrackside();
    this.addTrees();
    this.addHills();
  }

  setQuality(quality: Quality) {
    const { shadows, grass } = QUALITY[quality];
    const { shadow } = this.sunLight;
    this.sunLight.castShadow = shadows > 0;
    if (shadows && shadow.mapSize.x !== shadows) {
      shadow.mapSize.set(shadows, shadows);
      shadow.map?.dispose();
      shadow.map = null;
    }
    this.grass?.setDensity(grass);
  }

  /** Dims the ambient light while the car is in the tunnel. */
  setTunnel(inside: boolean, dt: number) {
    const k = 1 - Math.exp(-5 * dt);
    this.skyLight.intensity += ((inside ? 0.6 : this.look.skyLight[2]) - this.skyLight.intensity) * k;
    this.scene.environmentIntensity += ((inside ? 0.45 : 0.9) - this.scene.environmentIntensity) * k;
  }

  /** Keeps the grass and the sky centred on the camera and the shadow map on the car. */
  follow(car: THREE.Vector3, camera: THREE.Vector3, time: number) {
    this.grass?.update(camera, time);
    this.sky.position.copy(camera);
    // Snap to whole shadow texels, otherwise shadow edges shimmer while driving
    const texel = (SHADOW_SPAN * 2) / this.sunLight.shadow.mapSize.x;
    const r = Math.round(car.dot(this.right) / texel) * texel;
    const u = Math.round(car.dot(this.up) / texel) * texel;
    const d = car.dot(SUN);
    const target = this.sunLight.target.position;
    target.set(0, 0, 0).addScaledVector(this.right, r).addScaledVector(this.up, u).addScaledVector(SUN, d);
    this.sunLight.position.copy(target).addScaledVector(SUN, 140);
  }

  private flat(g: THREE.BufferGeometry, m: THREE.Material, layer: number) {
    // Layers lie on the same plane, so draw them in order and pull each one towards the camera
    m.polygonOffset = true;
    m.polygonOffsetFactor = -layer;
    m.polygonOffsetUnits = -layer * 4;
    for (const part of splitCells(g)) {
      const mesh = new THREE.Mesh(part, m);
      mesh.receiveShadow = true;
      mesh.renderOrder = layer;
      this.scene.add(mesh);
    }
  }

  /** Natural terrain height. Follows the track nearby, rolls gently further away and never pokes through a road. */
  private groundHeight(x: number, z: number) {
    const { track } = this;
    const { wall } = track.spec;
    let sum = 0;
    let weights = 0;
    let near = Infinity;
    let ceiling = Infinity;
    for (let i = 0; i < track.n; i++) {
      const dx = x - track.x[i];
      const dz = z - track.z[i];
      const d2 = dx * dx + dz * dz;
      if (track.bridge[i]) {
        if (d2 < 500) ceiling = Math.min(ceiling, track.y[i] - 2);
        continue;
      }
      const w = 1 / (d2 + 150) ** 2;
      sum += track.y[i] * w;
      weights += w;
      near = Math.min(near, d2);
      if (d2 > (wall + 10) ** 2) continue;
      const sin = Math.sin(track.yaw[i]);
      const cos = Math.cos(track.yaw[i]);
      if (Math.abs(dx * sin + dz * cos) > 5) continue;
      const o = Math.max(-wall, Math.min(wall, dx * cos - dz * sin));
      ceiling = Math.min(ceiling, track.y[i] + track.bank[i] * o - 0.45);
    }
    const away = THREE.MathUtils.smoothstep(Math.sqrt(near), 28, 110);
    const hills = 5 * Math.sin(x * 0.021 + 1) * Math.cos(z * 0.024) + 2.5 * Math.sin(x * 0.05 + z * 0.043);
    return Math.min(ceiling, sum / weights + hills * away);
  }

  /** Height of the drawn terrain mesh, which is a little different from groundHeight() between its corners. */
  private terrainAt(x: number, z: number) {
    const u = (x / TERRAIN + 0.5) * CELLS;
    const v = (z / TERRAIN + 0.5) * CELLS;
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [f, g] = [u - i, v - j];
    const h = (a: number, b: number) => this.heights[b * (CELLS + 1) + a];
    const [a, b, c, d] = [h(i, j), h(i, j + 1), h(i + 1, j + 1), h(i + 1, j)];
    return f + g < 1 ? a + (d - a) * f + (b - a) * g : c + (b - c) * (1 - f) + (d - c) * (1 - g);
  }

  private addGround() {
    const { track } = this;
    const { halfWidth: hw, wall } = track.spec;
    const { winter } = track.spec;
    const grass = new THREE.MeshLambertMaterial({ map: winter ? noiseTexture([214, 223, 236], 14, 512, 40) : grassTexture(seeded(17)), vertexColors: true });
    const plane = new THREE.PlaneGeometry(TERRAIN, TERRAIN, CELLS, CELLS).rotateX(-Math.PI / 2);
    const p = plane.attributes.position;
    const tone: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const [x, z] = [p.getX(i), p.getZ(i)];
      p.setY(i, (this.heights[i] = this.groundHeight(x, z)));
      const v = 0.93 + 0.13 * patchiness(x * 0.45, z * 0.45);
      if (winter) tone.push(v, v, v);
      else tone.push(v * 1.03, v, v * 0.94);
      plane.attributes.uv.setXY(i, x / 5.3, z / 5.3);
    }
    plane.setAttribute('color', new THREE.Float32BufferAttribute(tone, 3));
    plane.computeVertexNormals();
    this.flat(plane, grass, 0);
    this.flat(vergeGeometry(track, new THREE.Color(...this.look.soil)), grass.clone(), 1);

    const road = new THREE.MeshLambertMaterial({ map: noiseTexture(this.look.asphalt, 34, 512, 60) });
    const surface = ribbon(track, [-hw, 0], [hw, 0]);
    if (track.spec.ice.length) addIce(track, surface, road);
    this.flat(surface, road, 2);

    const cream = new THREE.Color(0xf4e6cf);
    const coral = new THREE.Color(0xe2492f);
    const slab = [new THREE.Color(0x8d8286), new THREE.Color(0x857a7f)];
    const pavement = (i: number) => (paved(track, i) || paved(track, (i + 1) % track.n) ? slab[(i >> 1) & 1] : null);
    const kerb = (i: number) => (Math.abs(track.curve[i]) > 0.008 ? (i & 1 ? cream : coral) : null);
    const line = () => cream;
    const marks = [
      ribbon(track, [-wall, 0], [-hw, 0], pavement),
      ribbon(track, [hw, 0], [wall, 0], pavement),
      ribbon(track, [hw - 0.35, 0], [hw - 0.2, 0], line),
      ribbon(track, [0.2 - hw, 0], [0.35 - hw, 0], line),
      ribbon(track, [hw - 0.1, 0], [hw + 1, 0.02], kerb),
      ribbon(track, [-hw - 1, 0.02], [0.1 - hw, 0], kerb),
    ];
    // Checkered start line. The road is still banked here, so every corner of a tile goes down to its surface
    const at = 3;
    const spacing = track.length / track.n;
    for (let row = 0; row < 3; row++)
      for (let k = 0; k < 15; k++) {
        const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(k - 7, 0, row - 1);
        const v = g.attributes.position;
        for (let c = 0; c < v.count; c++) {
          const next = at + Math.sign(v.getZ(c));
          const surface = (i: number) => track.y[i] + track.bank[i] * v.getX(c);
          const f = Math.abs(v.getZ(c)) / spacing;
          v.setY(c, surface(at) + (surface(next) - surface(at)) * f - track.y[at] + 0.01);
        }
        marks.push(this.place(tint(g, (row + k) & 1 ? 0xf4e6cf : 0x1c181f), at));
      }
    marks.forEach((g) => g.deleteAttribute('uv'));
    this.flat(mergeGeometries(marks), new THREE.MeshLambertMaterial({ vertexColors: true }), 3);
  }

  /** Moves geometry modelled around the origin to a centre-line sample. */
  private place(g: THREE.BufferGeometry, i: number, side = 0, turn = 0) {
    const { x, y, z, yaw, bank, spec } = this.track;
    const edge = Math.max(-spec.wall, Math.min(spec.wall, side));
    return g.rotateY(yaw[i] + turn).translate(x[i] + Math.cos(yaw[i]) * side, y[i] + bank[i] * edge, z[i] - Math.sin(yaw[i]) * side);
  }

  private addTrackside() {
    const { track } = this;
    const w = track.spec.wall;
    const concrete = [new THREE.Color(0xd8c7b4), new THREE.Color(0xcdbba8)];
    const accent = [new THREE.Color(0xe2492f), new THREE.Color(0x2f4a68), new THREE.Color(0xf0a63a)];
    const base = (i: number) => concrete[(i >> 1) & 1];
    const stripe = (i: number) => accent[Math.floor(i / 12) % 3];
    const parts: THREE.BufferGeometry[] = [];
    for (const s of [1, -1]) {
      parts.push(
        ribbon(track, [s * w, 0], [s * w, 0.62], base),
        ribbon(track, [s * w, 0.62], [s * w, 0.95], stripe),
        ribbon(track, [s * w, 0.95], [s * (w + 0.35), 0.95], base),
        ribbon(track, [s * (w + 0.35), 0.95], [s * (w + 0.35), -1.3], base),
        ribbon(track, [s * (w + 0.35), -1.3], [s * (w + 0.35), -4], (i) => (track.bridge[i] ? null : base(i))),
      );
    }

    this.addBridge(parts);
    this.addTunnel(parts);
    this.addSigns(parts);

    // Start gantry
    const at = 3;
    for (const s of [1, -1]) parts.push(this.place(tint(new THREE.BoxGeometry(0.6, 7, 0.6).translate(s * 13.7, 3.5, 0), 0x2b2430), at));
    parts.push(this.place(tint(new THREE.BoxGeometry(28, 1.7, 0.7).translate(0, 6.6, 0), 0xe2492f), at));
    for (let k = -6; k <= 6; k++) parts.push(this.place(tint(new THREE.BoxGeometry(1, 0.5, 0.8).translate(k * 2.1, 6.6, 0), k & 1 ? 0xf4e6cf : 0x2b2430), at));

    // Grandstands along the main straight, on the outside
    const rnd = seeded(3);
    const shirts = [0xe2492f, 0xf0a63a, 0xf4e6cf, 0x2f4a68, 0x7a3b52];
    const outside = this.outsideAt(at);
    for (const i of [10, 26, 42]) {
      const stand: THREE.BufferGeometry[] = [];
      for (let r = 0; r < 6; r++) {
        stand.push(tint(new THREE.BoxGeometry(34, 1 + r * 0.8, 1.4).translate(0, (1 + r * 0.8) / 2, r * 1.4), 0xb9a799));
        for (let k = 0; k < 34; k++)
          if (rnd() < 0.62) stand.push(tint(new THREE.BoxGeometry(0.55, 0.9, 0.4).translate(k - 16.5, 1.4 + r * 0.8, r * 1.4), shirts[Math.floor(rnd() * 5)]));
      }
      stand.push(tint(new THREE.BoxGeometry(36, 0.25, 10).rotateX(-0.12).translate(0, 9, 4), 0x2b2430));
      for (const x of [-16, 0, 16]) stand.push(tint(new THREE.BoxGeometry(0.3, 9, 0.3).translate(x, 4.5, 8), 0x2b2430));
      parts.push(...stand.map((g) => this.place(g, i, outside * (w + 5), (outside * Math.PI) / 2)));
    }

    // Tire stacks on the outside of the corners
    const stack = new THREE.CylinderGeometry(0.42, 0.42, 1.1, 8).translate(0, 0.55, 0);
    for (let i = 0; i < track.n; i++) {
      if (Math.abs(track.curve[i]) < 0.015 || i % 2 || track.bridge[i] || track.tunnel[i]) continue;
      parts.push(this.place(tint(stack.clone(), i & 4 ? 0xf4e6cf : 0x2a262c), i, -Math.sign(track.curve[i]) * (w + 0.95)));
    }

    parts.forEach((g) => g.deleteAttribute('uv'));
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    for (const part of splitCells(mergeGeometries(parts))) {
      const mesh = new THREE.Mesh(part, material);
      mesh.castShadow = mesh.receiveShadow = true;
      this.scene.add(mesh);
    }
  }

  private addBridge(parts: THREE.BufferGeometry[]) {
    const { track } = this;
    const w = track.spec.wall + 0.35;
    const steel = new THREE.Color(0xb5452f);
    const under = new THREE.Color(0x5d545c);
    const deck = (c: THREE.Color) => (i: number) => (track.bridge[i] ? c : null);
    parts.push(ribbon(track, [-w, -1.3], [w, -1.3], deck(under)));
    for (const s of [1, -1]) parts.push(ribbon(track, [s * (w + 0.05), -0.2], [s * (w + 0.05), -1.2], deck(steel)));
    // Piers stand just outside the barriers of the road below
    let last = -99;
    for (let i = 0; i < track.n; i++) {
      if (!track.bridge[i]) continue;
      let gap = Infinity;
      let ground = 0;
      for (let j = 0; j < track.n; j++) {
        const d = Math.hypot(track.x[i] - track.x[j], track.z[i] - track.z[j]);
        if (track.y[j] < track.y[i] - 4 && d < gap) {
          gap = d;
          ground = track.y[j];
        }
      }
      if (Math.abs(gap - track.spec.wall - 2.6) > 1.3 || i - last < 6) continue;
      last = i;
      const h = track.y[i] - ground + 1;
      for (const s of [-10, 0, 10]) parts.push(this.place(tint(new THREE.CylinderGeometry(0.8, 0.95, h, 10).translate(0, -1.3 - h / 2, 0), 0xcdbba8), i, s));
      parts.push(this.place(tint(new THREE.BoxGeometry(26, 0.9, 1.9).translate(0, -1.7, 0), 0xb9a799), i));
    }
  }

  private addTunnel(parts: THREE.BufferGeometry[]) {
    const { track } = this;
    const w = track.spec.wall + 0.36;
    const arch: [number, number][] = [[-w, 0], [-w, 3.6], [-w * 0.82, 5.6], [-w * 0.45, 7], [0, 7.4], [w * 0.45, 7], [w * 0.82, 5.6], [w, 3.6], [w, 0]];
    const outer = arch.map(([o, y]): [number, number] => [o * 1.07, y ? y * 1.09 : -2]);
    const inside = [new THREE.Color(0x776a70), new THREE.Color(0x6b5f66)];
    const shell = new THREE.Color(0x9a8a80);
    const { tunnel } = track;
    for (let k = 0; k + 1 < arch.length; k++) {
      parts.push(ribbon(track, arch[k], arch[k + 1], (i) => (tunnel[i] ? inside[(i >> 2) & 1] : null)));
      parts.push(ribbon(track, outer[k], outer[k + 1], (i) => (tunnel[i] ? shell : null)));
    }
    for (let i = 0; i < track.n; i++) {
      const entry = tunnel[i] && !tunnel[(i + track.n - 1) % track.n];
      const exit = !tunnel[i] && tunnel[(i + track.n - 1) % track.n];
      if (!entry && !exit) continue;
      // Portal: a thick arch in the accent colour
      for (let k = 0; k + 1 < arch.length; k++) {
        const [a, b, c, d] = [arch[k], arch[k + 1], outer[k + 1].map((v) => v * 1.08), outer[k].map((v) => v * 1.08)];
        const quad = new THREE.Shape([a, b, c, d].map(([x, y]) => new THREE.Vector2(x, y)));
        const g = new THREE.ExtrudeGeometry(quad, { depth: 1.2, bevelEnabled: false }).translate(0, 0, -0.6);
        parts.push(this.place(tint(g, k & 1 ? 0xf4e6cf : 0xe2492f), i));
      }
    }
    // Light strips glow on their own, so they need a separate material
    const glow = new THREE.Color(0xffdca0);
    const strips = [-1, 1].map((s) => ribbon(track, [s * w * 0.45 - 0.35, 6.86], [s * w * 0.45 + 0.35, 6.86], (i) => (tunnel[i] && i % 3 ? glow : null)));
    this.scene.add(new THREE.Mesh(mergeGeometries(strips), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false })));
  }

  /** Braking boards before the corners and arrows around the outside. */
  private addSigns(parts: THREE.BufferGeometry[]) {
    const { track } = this;
    const { n, curve, spec } = track;
    for (let i = 0; i < n; i++) {
      const c = curve[i];
      if (Math.abs(c) < 0.012 || track.tunnel[i]) continue;
      const outside = -Math.sign(c);
      if (i % 5 === 0) {
        const turn = outside > 0 ? -Math.PI / 2 : Math.PI / 2;
        parts.push(this.place(tint(new THREE.BoxGeometry(2.6, 1.5, 0.12).translate(0, 2, 0), 0x2b2430), i, outside * (spec.wall + 0.2), turn));
        // Two slanted bars form a chevron that points along the corner
        const forward = outside > 0 ? 1 : -1;
        for (const x of [-0.55, 0.35])
          for (const half of [1, -1])
            parts.push(
              this.place(
                tint(new THREE.BoxGeometry(0.75, 0.2, 0.2).rotateZ(half * forward * -0.8).translate((x + 0.1) * forward, 2 + half * 0.26, 0), 0xf0a63a),
                i, outside * (spec.wall + 0.2), turn,
              ),
            );
      }
      if (Math.abs(curve[(i + n - 1) % n]) >= 0.012) continue;
      [1, 2, 3].forEach((count) => {
        const at = (i - count * 14 + n) % n; // 35, 70 and 105 m
        if (Math.abs(curve[at]) > 0.005 || track.tunnel[at] || track.bridge[at]) return;
        parts.push(this.place(tint(new THREE.BoxGeometry(1.1, 1.9, 0.12).translate(0, 2, 0), 0xf4e6cf), at, outside * (spec.wall + 0.9)));
        for (let k = 0; k < count; k++)
          parts.push(this.place(tint(new THREE.BoxGeometry(0.9, 0.24, 0.16).rotateZ(0.5).translate(0, 1.5 + k * 0.5, 0), 0xe2492f), at, outside * (spec.wall + 0.9)));
      });
    }
  }

  /** +1 or -1: the side of sample i that faces away from the middle of the map. */
  private outsideAt(i: number) {
    const { x, z, yaw } = this.track;
    return Math.sign(x[i] * Math.cos(yaw[i]) - z[i] * Math.sin(yaw[i])) || 1;
  }

  private addTrees() {
    const { track } = this;
    const rnd = seeded(11);
    const { winter } = track.spec;
    const pine = mergeGeometries([
      tint(new THREE.CylinderGeometry(0.16, 0.24, 1.6, 5).translate(0, 0.8, 0), 0x5a3a2c),
      tint(new THREE.ConeGeometry(1.7, 3, 7).translate(0, 2.7, 0), 0x4b6238),
      tint(new THREE.ConeGeometry(1.3, 2.6, 7).translate(0, 4.4, 0), 0x587040),
      tint(new THREE.ConeGeometry(0.85, 2.2, 7).translate(0, 6, 0), 0x688048),
    ]);
    // Snow lies on the upper part of every layer
    const snowyPine = (green: number, cover: number) =>
      mergeGeometries([
        tint(new THREE.CylinderGeometry(0.16, 0.24, 1.6, 5).translate(0, 0.8, 0), 0x4a3a34),
        ...[[1.7, 3, 2.7], [1.3, 2.6, 4.4], [0.85, 2.2, 6]].flatMap(([r, h, y]) => [
          tint(new THREE.ConeGeometry(r, h, 7).translate(0, y, 0), green),
          tint(new THREE.ConeGeometry(r * cover, h * cover, 7).translate(0, y + (h * (1 - cover)) / 2 + 0.12, 0), 0xdde7f3),
        ]),
      ]);
    const round = mergeGeometries([
      tint(new THREE.CylinderGeometry(0.2, 0.3, 2.4, 5).translate(0, 1.2, 0), 0x5a3a2c),
      tint(new THREE.IcosahedronGeometry(1.9, 1).scale(1, 0.85, 1).translate(0, 3.7, 0), 0xc47a34),
      tint(new THREE.IcosahedronGeometry(1.2, 1).translate(0.9, 4.9, 0.4), 0xd9973f),
    ]);
    const spots: [number, number][] = [];
    const clear = track.spec.wall + 6;
    while (spots.length < 620) {
      const x = (rnd() - 0.5) * 780;
      const z = (rnd() - 0.5) * 700;
      // Clumps look more natural than an even spread
      if (Math.sin(x * 0.035) + Math.cos(z * 0.041 + 1) + rnd() * 1.4 < 0.7) continue;
      track.locate(x, z, -1);
      const d = Math.hypot(x - track.x[track.index], z - track.z[track.index]);
      const nearStand = track.index < 56 && d < 45;
      if (d > clear && !nearStand) spots.push([x, z]);
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const yAxis = new THREE.Vector3(0, 1, 0);
    const shade = new THREE.Color();
    (winter ? [snowyPine(0x3d5648, 0.72), snowyPine(0x47604f, 0.9)] : [pine, round]).forEach((g, type) => {
      const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
      const cells = Map.groupBy(spots.filter((_, i) => (i % 3 === 0 ? 1 : 0) === type), ([x, z]) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
      for (const mine of cells.values()) {
        const mesh = new THREE.InstancedMesh(g, material, mine.length);
        mine.forEach(([x, z], i) => {
          const s = 0.9 + rnd() * 0.9;
          m.compose(new THREE.Vector3(x, this.groundHeight(x, z) - 0.25, z), q.setFromAxisAngle(yAxis, rnd() * 6.28), new THREE.Vector3(s, s * (0.9 + rnd() * 0.3), s));
          mesh.setMatrixAt(i, m);
          mesh.setColorAt(i, shade.setScalar(0.8 + rnd() * 0.4));
        });
        mesh.castShadow = true;
        this.scene.add(mesh);
      }
    });
  }

  private addHills() {
    const around = 90;
    const rings = [[430, -0.15], [530, 0.45], [620, 1], [770, 0.7]];
    const pos: number[] = [];
    const index: number[] = [];
    rings.forEach(([r, h], k) => {
      for (let i = 0; i < around; i++) {
        const a = (i / around) * Math.PI * 2;
        const n = 0.55 + 0.25 * Math.sin(a * 5 + 1) + 0.16 * Math.sin(a * 13 + k * 2) + 0.12 * Math.sin(a * 29 + k * 5);
        pos.push(Math.sin(a) * r, h * n * 105 - 1, Math.cos(a) * r);
        if (k === rings.length - 1) continue;
        const p = k * around + i;
        const q = k * around + ((i + 1) % around);
        index.push(p, p + around, q, q, p + around, q + around);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(index);
    this.scene.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: this.look.hills, flatShading: true, side: THREE.DoubleSide })));
  }
}
