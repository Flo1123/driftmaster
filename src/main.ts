import * as THREE from 'three';
import { CarAudio } from './audio';
import { CarModel } from './carModel';
import { HANDLING, type Mode } from './cars';
import { collideWalls } from './collide';
import { Skids, Smoke } from './effects';
import { setupGarage } from './garage';
import { formatTime, LapTimer, PATH_RATE } from './lap';
import { CarState, IDLE, REDLINE, STEP, shiftGear, stepCar, type Ground, type Input } from './physics';
import { load, store } from './save';
import { Score } from './score';
import { SUNSET_RING, Track } from './track';
import { World } from './world';

const $ = (selector: string) => document.querySelector(selector) as HTMLElement;

const GARAGE_SPOT = 24; // track sample on the main straight, in front of the grandstands
const START_SPOT = 0; // a few metres before the line
const BLURB: Record<Mode, string> = {
  drift: 'Slide through the corners and link drifts to build your combo.',
  race: 'Slick tires and downforce. Brake late, hit the apex, beat your ghost.',
};

const save = load(SUNSET_RING.name);
const track = new Track(SUNSET_RING);
const renderer = new THREE.WebGLRenderer({ canvas: $('#view') as HTMLCanvasElement, antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
let pixelRatio = Math.min(devicePixelRatio, 1.75);

const world = new World(renderer, track);
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 1500);
const smoke = new Smoke();
const skids = new Skids();
const model = new CarModel();
world.scene.add(smoke.mesh, skids.mesh, model.root, model.ghost);

const car = new CarState();
const ground: Ground = { grip: 1, gx: 0, gz: 0, load: 1 };
const prev = { x: 0, z: 0, yaw: 0 };
let handling = HANDLING[save.mode];
let score = new Score(save.best);
let lap = new LapTimer(track.n);
let audio: CarAudio | undefined;
let driving = false;
let countdown = 0;
let view = 0;
let sample = 0; // nearest centre-line sample
let onRoad = true;
let clock = 0;
let shake = 0;

function applyPaint() {
  model.setPaint(save.paint);
  smoke.setColor(save.paint.smoke);
}

function placeCar(i: number) {
  car.reset(track.x[i], track.z[i], track.yaw[i]);
  sample = i;
  onRoad = true;
  prev.x = car.x;
  prev.z = car.z;
  prev.yaw = car.yaw;
  camYaw = car.yaw;
}

/** Puts the car on the start line with a fresh score and clock. */
function startSession() {
  score = new Score(save.best);
  lap = new LapTimer(track.n, save.laps[save.mode]);
  shownLaps = 0;
  shownMessage = 0;
  messageUntil = 0;
  goUntil = 0;
  ghostHint = START_SPOT;
  countdown = save.mode === 'race' ? 3 : 0;
  hud.count('');
  placeCar(START_SPOT);
  lap.place(START_SPOT);
}

function setDriving(on: boolean) {
  if (driving) updateHud(); // saves a record set in this very moment
  driving = on;
  canvas.classList.toggle('orbit', !on);
  $('#garage').hidden = on;
  $('#hud').hidden = !on;
  keys.clear();
  if (on) {
    audio ??= new CarAudio();
    startSession();
  } else placeCar(GARAGE_SPOT);
  audio?.setActive(on);
  resize();
}

// --- Settings
const modeButtons = document.querySelectorAll<HTMLButtonElement>('#modes button');
function setMode(mode: Mode) {
  save.mode = mode;
  handling = HANDLING[mode];
  modeButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('#blurb').textContent = BLURB[mode];
  $('#drive').textContent = mode === 'race' ? 'Race' : 'Drift';
  $('#total').hidden = $('#combo').hidden = mode === 'race';
  store(save);
}
modeButtons.forEach((b) => (b.onclick = () => setMode(b.dataset.mode as Mode)));

const gearboxOptions = document.querySelectorAll<HTMLInputElement>('#gearbox input');
function setManual(on: boolean) {
  save.manual = input.manual = on;
  gearboxOptions.forEach((o) => (o.checked = (o.value === 'manual') === on));
  store(save);
}
gearboxOptions.forEach((o) => (o.onchange = () => setManual(o.value === 'manual')));

// --- Input
const keys = new Set<string>();
const input: Input = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const held = (a: string, b: string) => (keys.has(a) || keys.has(b) ? 1 : 0);
addEventListener('keydown', (e) => {
  if (e.metaKey) keys.clear(); // macOS never reports the release of keys held together with Cmd
  if (!driving || e.metaKey || e.ctrlKey) return;
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  if (e.code === 'KeyR' && !countdown) {
    score.lose('Reset');
    placeCar(sample);
  } else if (e.code === 'KeyT') startSession();
  else if (e.code === 'KeyC') view = (view + 1) % 3;
  else if (e.code === 'KeyG') setManual(!save.manual);
  else if (save.manual && e.code === 'KeyE') shiftGear(car, handling, 1);
  else if (save.manual && e.code === 'KeyQ') shiftGear(car, handling, -1);
  else if (e.code === 'KeyM') audio?.toggleMute();
  else if (e.code === 'KeyF') $('#fps').hidden = !$('#fps').hidden;
  else if (e.code === 'Escape') setDriving(false);
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
document.addEventListener('visibilitychange', () => audio?.setActive(driving && !document.hidden));

// Garage: drag to look around the car, scroll to zoom
const orbit = { yaw: 0.72, pitch: 0.13, distance: 5.7, touched: false };
const canvas = renderer.domElement;
canvas.addEventListener('pointerdown', (e) => {
  if (driving) return;
  if (!orbit.touched) orbit.yaw += garageSwing();
  orbit.touched = true;
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (driving || !canvas.hasPointerCapture(e.pointerId)) return;
  orbit.yaw -= e.movementX * 0.007;
  orbit.pitch = THREE.MathUtils.clamp(orbit.pitch + e.movementY * 0.005, -0.05, 1.35);
});
canvas.addEventListener('wheel', (e) => {
  if (!driving) orbit.distance = THREE.MathUtils.clamp(orbit.distance * Math.exp(e.deltaY * 0.001), 3.6, 9);
}, { passive: true });
const garageSwing = () => Math.sin(clock * 0.22) * 0.55;

// --- Simulation
function step() {
  input.throttle = held('KeyW', 'ArrowUp');
  input.brake = held('KeyS', 'ArrowDown');
  input.steer = held('KeyA', 'ArrowLeft') - held('KeyD', 'ArrowRight');
  input.handbrake = keys.has('Space');
  if (countdown > 0) {
    // On the grid: the engine revs, the car waits
    countdown = Math.max(0, countdown - STEP);
    car.throttle += (input.throttle - car.throttle) * 0.06;
    car.rpm += (IDLE + car.throttle * 4600 - car.rpm) * 0.05;
    if (!countdown) goUntil = clock + 0.9;
    return;
  }
  prev.x = car.x;
  prev.z = car.z;
  prev.yaw = car.yaw;
  track.probe(car.x, car.z, sample);
  ground.gx = track.gx;
  ground.gz = track.gz;
  ground.load = track.load(car.speed);
  ground.grip = onRoad ? 1 : 0.68;
  stepCar(car, handling, input, ground);
  const impact = collideWalls(car, handling, track, sample);
  track.probe(car.x, car.z, sample);
  sample = track.index;
  onRoad = Math.abs(track.offset) < track.spec.halfWidth + 1;
  if (impact > 1) shake = Math.min(1, shake + impact * 0.08);

  if (save.mode === 'drift') {
    if (impact > 2.5) score.lose('Hit the wall');
    score.update(car, onRoad, STEP);
  } else if (Math.abs(track.offset) > track.spec.halfWidth + 2 && lap.progress > 0) lap.valid = false; // all wheels off
  lap.update((sample + track.along + track.n) % track.n, car.x, car.z, car.yaw, STEP);
}

let puffDebt = 0;
function emitEffects(dt: number) {
  const sin = Math.sin(car.yaw);
  const cos = Math.cos(car.yaw);
  const sliding = onRoad && !countdown ? Math.min(1, Math.max(0, (car.slide - 3.5) / 9)) : 0;
  puffDebt = sliding ? puffDebt + dt * (30 + 130 * sliding) : 0;
  const count = Math.min(3, Math.floor(puffDebt / 2)); // per tire
  puffDebt -= count * 2;
  const y = model.root.position.y;
  for (let i = 0; i < 2; i++) {
    const side = i ? 0.785 : -0.785;
    const dx = -sin * handling.b + cos * side;
    const dz = -cos * handling.b - sin * side;
    const x = car.x + dx;
    const z = car.z + dz;
    const height = y + track.gx * dx + track.gz * dz;
    skids.mark(i, x, height + 0.015, z, sliding * 0.62);
    for (let k = 0; k < count; k++) {
      // Spread along the distance covered this frame so there are no gaps at speed
      const back = Math.random() * dt;
      smoke.puff(x - car.vx * back, height, z - car.vz * back, car.vx * 0.22 - sin * 1.5, car.vz * 0.22 - cos * 1.5, 0.16 + 0.36 * sliding, clock);
    }
  }
}

// --- Placing things on the road
const up = new THREE.Vector3(0, 1, 0);
const normal = new THREE.Vector3();
const turn = new THREE.Quaternion();
/** Stands an object on the surface from the last track.probe(). */
function stand(o: THREE.Object3D, x: number, z: number, yaw: number) {
  o.position.set(x, track.height, z);
  normal.set(-track.gx, 1, -track.gz).normalize();
  o.quaternion.setFromUnitVectors(up, normal).multiply(turn.setFromAxisAngle(up, yaw));
}

let ghostHint = 0;
function moveGhost() {
  const path = lap.best?.path;
  const at = lap.time * PATH_RATE;
  const i = Math.floor(at) * 3;
  const show = driving && save.mode === 'race' && !!path && lap.time > 0 && i + 5 < path.length;
  model.ghost.visible = show;
  if (!show) return;
  const f = at % 1;
  const mix = (k: number) => path[i + k] + (path[i + k + 3] - path[i + k]) * f;
  const x = mix(0);
  const z = mix(1);
  track.probe(x, z, i ? ghostHint : START_SPOT);
  ghostHint = track.index;
  stand(model.ghost, x, z, mix(2));
  // Fade out when it would block the view
  const d = Math.hypot(x - car.x, z - car.z);
  (model.ghost.material as THREE.MeshBasicMaterial).opacity = 0.34 * Math.min(1, Math.max(0, (d - 1.5) / 5));
}

// --- Camera
let camYaw = 0;
let camLean = 0;
const eye = new THREE.Vector3();
const target = new THREE.Vector3();
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
function moveCamera(yaw: number, dt: number) {
  const p = model.root.position;
  const slope = (dx: number, dz: number) => p.y + track.gx * dx + track.gz * dz;
  shake *= Math.exp(-5 * dt);
  let lean = 0;
  if (!driving) {
    const a = yaw + orbit.yaw + (orbit.touched ? 0 : garageSwing());
    const flat = Math.cos(orbit.pitch) * orbit.distance;
    eye.set(p.x + Math.sin(a) * flat, p.y + 0.6 + Math.sin(orbit.pitch) * orbit.distance, p.z + Math.cos(a) * flat);
    target.set(p.x, p.y + 0.6, p.z);
    camera.fov = 42;
  } else if (view === 2) {
    const [sin, cos] = [Math.sin(yaw), Math.cos(yaw)];
    eye.set(p.x + sin * 0.55, slope(sin * 0.55, cos * 0.55) + 1.2, p.z + cos * 0.55);
    target.set(p.x + sin * 12, slope(sin * 12, cos * 12) + 0.9, p.z + cos * 12);
    camera.fov = 72;
  } else {
    // Look mostly where the car is travelling, so the slide angle is visible and the exit stays in view
    const race = save.mode === 'race';
    const travel = car.speed > 4 && car.forward > 0 ? wrap(Math.atan2(car.vx, car.vz) - yaw) * 0.64 : 0;
    camYaw += wrap(yaw + travel - camYaw) * (1 - Math.exp((race ? -10 : -6.5) * dt));
    const back = (view ? 7.6 : 5.2) + car.speed * 0.022 + THREE.MathUtils.clamp(car.ax * 0.035, -0.4, 0.4);
    const [sin, cos] = [Math.sin(camYaw), Math.cos(camYaw)];
    eye.set(p.x - sin * back, slope(-sin * back, -cos * back) + (view ? 2.9 : 1.9), p.z - cos * back);
    target.set(p.x + sin * 3, slope(sin * 3, cos * 3) + 0.95, p.z + cos * 3);
    camera.fov = 60 + Math.min(20, car.speed * 0.36);
    lean = THREE.MathUtils.clamp(car.ay * (race ? 0.0016 : 0.003), -0.04, 0.04);
  }
  const rumble = driving && !countdown ? shake * 0.14 + (onRoad ? Math.min(0.012, car.slide * 0.0008) + (car.speed / 70) ** 3 * 0.01 : Math.min(0.05, car.speed * 0.003)) : 0;
  eye.x += Math.sin(clock * 71) * rumble;
  eye.y += Math.sin(clock * 83 + 1) * rumble;
  camera.position.copy(eye);
  camera.lookAt(target);
  camLean += (lean - camLean) * (1 - Math.exp(-5 * dt));
  camera.rotateZ(camLean);
  camera.updateProjectionMatrix();
}

// --- HUD: only touches the page when a value changes
const text = (selector: string) => {
  const el = $(selector);
  let last = '';
  return (value: string) => {
    if (value !== last) el.textContent = last = value;
  };
};
const hud = {
  total: text('#total b'), combo: text('#combo strong'), multi: text('#combo em'), angle: text('#combo span'), bestCombo: text('#total i'),
  message: text('#message'), speed: text('#speed'), gear: text('#gear'), fps: text('#fps'), count: text('#count'),
  time: text('#clock b'), delta: text('#clock em'), last: text('#last'), best: text('#best'),
};
const comboBox = $('#combo');
const linkBar = $('#link i');
const revBox = $('#revs');
const revBar = $('#revs i');
const messageBox = $('#message');
const timeBox = $('#clock b');
const deltaBox = $('#clock em');
let shownMessage = 0;
let shownLaps = 0;
let messageUntil = 0;
let goUntil = 0;
function say(message: string) {
  hud.message(message);
  messageUntil = clock + 2.2;
}
function updateHud() {
  if (save.mode === 'drift') {
    hud.total(score.total.toLocaleString('en-US'));
    hud.bestCombo(score.best.toLocaleString('en-US'));
    if (score.combo > 0) {
      hud.combo(Math.round(score.combo).toLocaleString('en-US'));
      hud.multi(`×${score.multiplier}`);
      hud.angle(`${Math.round(score.angle)}°`);
      linkBar.style.transform = `scaleX(${(score.link / 1.6).toFixed(2)})`;
    }
    comboBox.classList.toggle('on', score.combo > 0);
    if (score.messageId !== shownMessage) {
      shownMessage = score.messageId;
      say(score.message);
      if (score.best > save.best) {
        save.best = score.best;
        store(save);
      }
    }
  }

  if (lap.finished !== shownLaps) {
    shownLaps = lap.finished;
    if (lap.improved) {
      const round = (v: number) => Math.round(v * 1000) / 1000;
      const { time, splits, path } = lap.best!;
      save.laps[save.mode] = { time, splits: splits.map(round), path: path.map(round) };
      store(save);
    }
    say(`${lap.improved ? 'Best lap' : 'Lap'} ${formatTime(lap.last)}`);
  }
  hud.time(formatTime(lap.time));
  timeBox.className = lap.valid ? '' : 'invalid';
  const running = lap.best && lap.time > 0;
  hud.delta(!lap.valid ? 'Off track, lap void' : running ? `${lap.delta < 0 ? '−' : '+'}${Math.abs(lap.delta).toFixed(2)}` : '');
  deltaBox.className = !lap.valid || lap.delta > 0 ? 'slower' : '';
  hud.last(lap.last ? formatTime(lap.last) : '–');
  hud.best(lap.best ? formatTime(lap.best.time) : '–');

  hud.count(countdown ? String(Math.ceil(countdown)) : clock < goUntil ? 'GO' : '');
  messageBox.classList.toggle('on', clock < messageUntil);
  hud.speed(String(Math.round(car.speed * 3.6)));
  hud.gear(car.gear < 0 ? 'R' : `${save.manual ? 'M' : ''}${car.gear}`);
  revBar.style.transform = `scaleX(${Math.min(1, car.rpm / REDLINE).toFixed(2)})`;
  revBox.classList.toggle('red', car.rpm > REDLINE * 0.93);
}

// --- Frame loop
function resize() {
  const w = innerWidth;
  const h = innerHeight;
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // Keep the car in the free space beside the garage panel
  if (driving) camera.clearViewOffset();
  else camera.setViewOffset(w, h, -Math.min(170, w * 0.15), 0, w, h);
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

let lastTime = 0;
let leftover = 0;
let frames = 0;
let frameTime = 0;
let hudTimer = 0;
let slowSpells = 0;
function frame(now: number) {
  const real = (now - lastTime) / 1000;
  lastTime = now;
  const dt = Math.min(real, 0.05);
  clock += dt;

  if (driving) {
    leftover += dt;
    while (leftover >= STEP) {
      step();
      leftover -= STEP;
    }
  }
  moveGhost();
  const f = driving && !countdown ? leftover / STEP : 1;
  const x = prev.x + (car.x - prev.x) * f;
  const z = prev.z + (car.z - prev.z) * f;
  const yaw = prev.yaw + (car.yaw - prev.yaw) * f;
  track.probe(x, z, sample);
  stand(model.root, x, z, yaw);
  model.update(car, driving && input.brake > 0, save.mode === 'race', dt);
  if (driving) {
    emitEffects(dt);
    audio?.update(car, onRoad);
    hudTimer += dt;
    if (hudTimer > 0.05) {
      hudTimer = 0;
      updateHud();
    }
  }
  smoke.setTime(clock);
  moveCamera(yaw, dt);
  world.setTunnel(track.tunnel[sample] === 1, dt);
  world.follow(model.root.position, camera.position, clock);
  renderer.render(world.scene, camera);

  // Drop the resolution a little if this machine can't keep up
  if (real < 0.1) {
    frameTime += real;
    if (++frames === 90) {
      const average = frameTime / frames;
      hud.fps(`${Math.round(1 / average)} FPS, ${renderer.info.render.calls} draw calls, ${Math.round(renderer.info.render.triangles / 1000)}k triangles, ${pixelRatio.toFixed(2)}x`);
      // Only when it stays slow: a single hiccup or a 50 Hz screen is fine
      slowSpells = average > 1 / 47 ? slowSpells + 1 : 0;
      if (slowSpells > 1 && pixelRatio > 0.8) {
        slowSpells = 0;
        pixelRatio = Math.max(0.8, pixelRatio * 0.88);
        resize();
      }
      frames = frameTime = 0;
    }
  }
}

$('#drive').onclick = () => setDriving(true);
setupGarage(save, applyPaint);
canvas.classList.add('orbit');
setMode(save.mode);
setManual(save.manual);
applyPaint();
placeCar(GARAGE_SPOT);
resize();
renderer.setAnimationLoop(frame);

// For testing from the browser console
if (import.meta.env.DEV) Object.assign(window, { game: { scene: world.scene, car, keys, track, renderer, camera, score: () => score, lap: () => lap, sample: () => sample } });
