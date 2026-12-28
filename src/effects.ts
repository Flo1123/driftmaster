import * as THREE from 'three';

const PUFFS = 420;
const LIFE = 2.3;

/** Tire smoke. The CPU only writes a puff once when it is born, the GPU animates it. */
export class Smoke {
  readonly mesh: THREE.Mesh;
  private readonly birth = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4).fill(-100), 4);
  private readonly drift = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4);
  private readonly uniforms = { time: { value: 0 }, tint: { value: new THREE.Color() } };
  private next = 0;

  constructor() {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('birth', this.birth);
    g.setAttribute('drift', this.drift);
    g.instanceCount = PUFFS;
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: this.uniforms,
        vertexShader: `
          attribute vec4 birth; attribute vec4 drift; uniform float time;
          varying vec2 vUv; varying float vAlpha; varying float vSeed;
          void main() {
            float t = (time - birth.w) / ${LIFE.toFixed(1)};
            if (t < 0.0 || t > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
            float size = mix(0.4, 3.3, sqrt(t));
            vec3 p = birth.xyz + drift.xyz * (1.0 - exp(-3.0 * t)) * 0.7;
            p.y += size * 0.45 + t * 0.9;
            vSeed = fract(birth.w * 7.13 + birth.x);
            float a = vSeed * 6.28 + t * (vSeed - 0.5) * 2.0;
            vUv = mat2(cos(a), -sin(a), sin(a), cos(a)) * position.xy;
            vec4 view = viewMatrix * vec4(p, 1.0);
            view.xy += position.xy * size;
            // Thin out right in front of the camera: clearer view and far less overdraw
            vAlpha = drift.w * pow(1.0 - t, 1.6) * smoothstep(0.0, 0.05, t) * smoothstep(1.5, 5.0, -view.z);
            gl_Position = projectionMatrix * view;
          }`,
        fragmentShader: `
          uniform vec3 tint; varying vec2 vUv; varying float vAlpha; varying float vSeed;
          void main() {
            float r = length(vUv);
            float lumps = sin(vUv.x * 5.0 + vSeed * 20.0) * sin(vUv.y * 4.0 + vSeed * 9.0) * 0.16;
            float a = vAlpha * smoothstep(1.0, 0.15, r + lumps);
            if (a < 0.004) discard;
            gl_FragColor = vec4(tint * (0.9 + lumps * 0.8), a);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
  }

  setColor(hex: string) {
    this.uniforms.tint.value.set(hex);
  }

  setTime(t: number) {
    this.mesh.visible = t - this.newest < LIFE;
    this.uniforms.time.value = t;
  }

  private newest = -100;

  puff(x: number, y: number, z: number, vx: number, vz: number, density: number, time: number) {
    this.newest = time;
    const i = this.next;
    this.next = (i + 1) % PUFFS;
    this.birth.setXYZW(i, x, y + 0.05, z, time);
    this.drift.setXYZW(i, vx + Math.random() - 0.5, 0.3, vz + Math.random() - 0.5, density);
    this.birth.addUpdateRange(i * 4, 4);
    this.drift.addUpdateRange(i * 4, 4);
    this.birth.needsUpdate = this.drift.needsUpdate = true;
  }
}

const MARKS = 2400;

/** Skid marks: one fixed buffer that overwrites its oldest marks. */
export class Skids {
  readonly mesh: THREE.Mesh;
  private readonly pos = new THREE.BufferAttribute(new Float32Array(MARKS * 12), 3);
  private readonly shade = new THREE.BufferAttribute(new Float32Array(MARKS * 4), 1);
  private readonly last = [0, 1].map(() => ({ on: false, x: 0, y: 0, z: 0, lx: 0, lz: 0, rx: 0, rz: 0, a: 0 }));
  private next = 0;

  constructor() {
    const g = new THREE.BufferGeometry();
    const index = new Uint16Array(MARKS * 6);
    for (let i = 0; i < MARKS; i++) index.set([0, 1, 2, 1, 3, 2].map((k) => i * 4 + k), i * 6);
    g.setIndex(new THREE.BufferAttribute(index, 1));
    g.setAttribute('position', this.pos);
    g.setAttribute('shade', this.shade);
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -5,
        polygonOffsetUnits: -20,
        vertexShader: `attribute float shade; varying float a; void main() { a = shade; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `varying float a; void main() { gl_FragColor = vec4(0.035, 0.03, 0.04, a); }`,
      }),
    );
    g.setDrawRange(0, 0);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  clear() {
    this.next = 0;
    this.mesh.geometry.setDrawRange(0, 0);
    for (const p of this.last) p.on = false;
  }

  mark(tire: number, x: number, y: number, z: number, strength: number) {
    const p = this.last[tire];
    if (strength <= 0) {
      p.on = false;
      return;
    }
    const dx = x - p.x;
    const dz = z - p.z;
    const d = Math.hypot(dx, dz);
    if (p.on && d < 0.3) return;
    const w = 0.12;
    const nx = d ? (dz / d) * w : w;
    const nz = d ? (-dx / d) * w : 0;
    if (p.on && d < 3) {
      const i = this.next;
      this.next = (i + 1) % MARKS;
      const range = this.mesh.geometry.drawRange;
      range.count = Math.max(range.count, this.next ? this.next * 6 : MARKS * 6);
      const v = i * 4;
      this.pos.setXYZ(v, p.lx, p.y, p.lz);
      this.pos.setXYZ(v + 1, p.rx, p.y, p.rz);
      this.pos.setXYZ(v + 2, x + nx, y, z + nz);
      this.pos.setXYZ(v + 3, x - nx, y, z - nz);
      this.shade.setX(v, p.a);
      this.shade.setX(v + 1, p.a);
      this.shade.setX(v + 2, strength);
      this.shade.setX(v + 3, strength);
      this.pos.addUpdateRange(v * 3, 12);
      this.shade.addUpdateRange(v, 4);
      this.pos.needsUpdate = this.shade.needsUpdate = true;
      p.a = strength;
    } else p.a = 0;
    p.on = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.lx = x + nx;
    p.lz = z + nz;
    p.rx = x - nx;
    p.rz = z - nz;
  }
}

const FLAKES = 2600;
const BOX = 44; // the flakes fill a box this big around the camera, m

/** Snowfall. The box follows the camera, flakes that leave on one side come back in on the other. */
export class Snow {
  readonly mesh: THREE.Points;
  private readonly uniforms = { time: { value: 0 }, eye: { value: new THREE.Vector3() }, size: { value: 1 } };

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from({ length: FLAKES * 3 }, () => Math.random() * BOX), 3));
    this.mesh = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: this.uniforms,
        vertexShader: `
          uniform float time; uniform vec3 eye; uniform float size; varying float a;
          void main() {
            vec3 p = position + vec3(sin(time * 0.7 + position.z) * 0.5 + time * 0.9, -time * (1.6 + fract(position.x * 7.0)), sin(time * 0.6 + position.x) * 0.5);
            p = eye + mod(p - eye, ${BOX.toFixed(1)}) - ${(BOX / 2).toFixed(1)};
            vec4 view = viewMatrix * vec4(p, 1.0);
            // Nothing right in front of the eye, that would be inside the car
            a = 0.8 * smoothstep(1.8, 4.0, -view.z) * smoothstep(${(BOX / 2).toFixed(1)}, 10.0, -view.z);
            gl_Position = projectionMatrix * view;
            gl_PointSize = size * (0.03 + 0.03 * fract(position.y * 3.0)) * projectionMatrix[1][1] / max(1.0, -view.z);
          }`,
        fragmentShader: `
          varying float a;
          void main() {
            gl_FragColor = vec4(1.0, 1.0, 1.0, a * smoothstep(0.5, 0.2, length(gl_PointCoord - 0.5)));
          }`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 11;
    this.mesh.onBeforeRender = (renderer) => (this.uniforms.size.value = renderer.domElement.height / 2);
  }

  update(eye: THREE.Vector3, time: number) {
    this.uniforms.eye.value.copy(eye);
    this.uniforms.time.value = time;
  }
}
