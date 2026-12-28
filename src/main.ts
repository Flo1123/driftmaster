import * as THREE from 'three';
import { CarAudio } from './audio';
import { CarModel } from './carModel';
import { HANDLING, type Mode } from './cars';
import { collideCars, collideWalls } from './collide';
import { Skids, Smoke, Snow } from './effects';
import { setupGarage } from './garage';
import { actionFor, type Action } from './keys';
import { formatTime, LapTimer, PATH_RATE } from './lap';
import { gridSlot, Opponent, OPPONENTS, Plan, type Racer } from './opponents';
import { CarState, IDLE, REDLINE, STEP, shiftGear, stepCar, type Input } from './physics';
import { load, store } from './save';
import { Score } from './score';
import { setupSettings } from './settings';
import { Track, TRACKS } from './track';
import { QUALITY, World } from './world';

const $ = (selector: string) => document.querySelector(selector) as HTMLElement;

const GARAGE_SPOT = 24; // track sample on the main straight, in front of the grandstands
const START_SPOT = 0; // a few metres before the line
const BLURB: Record<Mode, string> = {
  drift: 'Slide through the corners and link drifts to build your combo.',
  race: 'Slick tires and downforce. Brake late, hit the apex, beat your ghost.',
};

/** Paint of the opponents, from the front of the grid to the back. */
const RIVALS = [
  { name: 'Red', color: '#c4161c', color2: '#f2eee6' },
  { name: 'Blue', color: '#2f55b8', color2: '#f2b01e' },
  { name: 'Green', color: '#1f7a4c', color2: '#f2eee6' },
];

const save = load(TRACKS.map((t) => t.name));
const track = new Track(TRACKS.find((t) => t.name === save.track)!);
const records = save.records[save.track];
const renderer = new THREE.WebGLRenderer({ canvas: $('#view') as HTMLCanvasElement, antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
let sharpness = 1; // lowered automatically if the machine can't keep up

const world = new World(renderer, track);
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 1500);
const smoke = new Smoke();
const skids = new Skids();
const snow = track.spec.winter ? new Snow() : undefined;
if (snow) world.scene.add(snow.mesh);
const model = new CarModel();
world.scene.add(smoke.mesh, skids.mesh, model.root, model.ghost);

const car = new CarState();
const prev = { x: 0, z: 0, yaw: 0 };
let handling = HANDLING[save.mode];
let score = new Score(records.best);
let lap = new LapTimer(track.n);
let audio: CarAudio | undefined;
let driving = false;
let paused = false;
let redraw = false; // draw one frame while paused
let countdown = 0;
let grassy = 0; // eases in and out when leaving the road
let sample = 0; // nearest centre-line sample
let onRoad = true;
let onIce = false;
let clock = 0;
let shake = 0;

function applyPaint() {
  model.setPaint(save.paint);
  smoke.setColor(save.paint.smoke);
}

function placeCar(i: number, offset = 0) {
  car.reset(track.x[i] + Math.cos(track.yaw[i]) * offset, track.z[i] - Math.sin(track.yaw[i]) * offset, track.yaw[i]);
  sample = i;
  onRoad = true;
  onIce = false;
  prev.x = car.x;
  prev.z = car.z;
  prev.yaw = car.yaw;
  camYaw = car.yaw;
}

/** Puts the car on the start line with a fresh score and clock. */
function startSession() {
  score = new Score(records.best);
  lap = new LapTimer(track.n, records.laps[save.mode]);
  shownLaps = 0;
  shownMessage = 0;
  messageUntil = 0;
  goUntil = 0;
  leftover = 0;
  ghostHint = START_SPOT;
  countdown = save.mode === 'race' ? 3 : 0;
  hud.count('');
  skids.clear();
  raceTime = 0;
  setOpponents();
  const start = opponents.length ? gridSlot(track, OPPONENTS) : { sample: START_SPOT, offset: 0 };
  placeCar(start.sample, start.offset);
  lap.place(start.sample);
  me.offset = start.offset;
  me.distance = lap.progress;
}

// --- Opponents
const opponentModels: CarModel[] = [];
let opponents: Opponent[] = [];
let raceTime = 0;
const me: Racer = { car, offset: 0, distance: 0 };

/** Puts the opponents on the grid, or takes them away. */
function setOpponents() {
  opponents = [];
  if (driving && save.mode === 'race' && save.opponents !== 'off') {
    const plan = new Plan(track, save.opponents);
    opponents = RIVALS.map((_, i) => new Opponent(track, plan, i));
    if (!opponentModels.length)
      for (const { color, color2 } of RIVALS) {
        const m = new CarModel();
        m.setPaint({ color, color2, finish: 'gloss', livery: 'stripes', smoke: '' });
        m.setInside(false);
        world.scene.add(m.root);
        opponentModels.push(m);
      }
  }
  opponentModels.forEach((m) => (m.root.visible = opponents.length > 0));
}

const place = () => 1 + opponents.filter((o) => o.finish || o.distance >= me.distance).length;

function moveOpponents(f: number, dt: number) {
  opponents.forEach((o, i) => {
    const x = o.prev.x + (o.car.x - o.prev.x) * f;
    const z = o.prev.z + (o.car.z - o.prev.z) * f;
    track.probe(x, z, o.sample);
    stand(opponentModels[i].root, x, z, o.prev.yaw + (o.car.yaw - o.prev.yaw) * f);
    opponentModels[i].update(o.car, o.input.brake > 0, true, dt);
  });
}

const resultBox = $('#result') as HTMLDialogElement;
function finishRace() {
  const mine = place();
  const rows = opponents.map((o, i) => ({
    name: RIVALS[i].name,
    order: o.finish || 1e6 - o.distance,
    result: o.finish ? formatTime(o.finish) : `${Math.round(((me.distance - o.distance) * track.length) / track.n)} m behind`,
    you: false,
  }));
  rows.push({ name: 'You', order: raceTime, result: formatTime(raceTime), you: true });
  rows.sort((a, b) => a.order - b.order);
  $('#result h2').textContent = mine === 1 ? 'You won' : `You finished ${mine}${mine === 2 ? 'nd' : mine === 3 ? 'rd' : 'th'}`;
  $('#result ol').replaceChildren(
    ...rows.map(({ name, result, you }, i) => {
      const row = document.createElement('li');
      row.classList.toggle('you', you);
      row.append(...[String(i + 1), name, result].map((t) => Object.assign(document.createElement('span'), { textContent: t })));
      return row;
    }),
  );
  updateHud(); // saves a lap record set on the last lap
  paused = true;
  keys.clear();
  audio?.setActive(false);
  resultBox.showModal();
}
// Closing the result in any way starts the next race, unless the button already left for the garage
resultBox.addEventListener('close', () => {
  if (!paused) return;
  paused = false;
  audio?.setActive(true);
  restart();
});
$('#again').onclick = () => resultBox.close();
$('#leave').onclick = () => {
  setDriving(false);
  resultBox.close();
};

function restart() {
  updateHud(); // saves a record set in this very moment
  startSession();
}

function setDriving(on: boolean) {
  if (driving) updateHud(); // saves a record set in this very moment
  driving = on;
  paused = false;
  canvas.classList.toggle('orbit', !on);
  $('#garage').hidden = on;
  $('#hud').hidden = !on;
  keys.clear();
  if (on) {
    audio ??= new CarAudio();
    startSession();
  } else {
    setOpponents();
    placeCar(GARAGE_SPOT);
  }
  audio?.setActive(on);
  resize();
}

// --- Pause menu
const pauseMenu = $('#pause') as HTMLDialogElement;
function pause() {
  if (!driving || paused) return;
  paused = true;
  keys.clear();
  audio?.setActive(false);
  pauseMenu.showModal();
}
// Closing the menu in any way resumes, unless a button already did something else
pauseMenu.addEventListener('close', () => {
  if (!paused) return;
  paused = false;
  audio?.setActive(true);
});
$('#resume').onclick = () => pauseMenu.close();
$('#restart').onclick = () => {
  restart();
  pauseMenu.close();
};
$('#exit').onclick = () => {
  setDriving(false);
  pauseMenu.close();
};

// --- Settings
const modeButtons = document.querySelectorAll<HTMLButtonElement>('#modes button');
function setMode(mode: Mode) {
  save.mode = mode;
  handling = HANDLING[mode];
  modeButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('#blurb').textContent = BLURB[mode];
  $('#drive').textContent = mode === 'race' ? 'Race' : 'Drift';
  $('#total').hidden = $('#combo').hidden = mode === 'race';
  $('#opponents').hidden = mode !== 'race';
  showRaceOptions();
  store(save);
}
modeButtons.forEach((b) => (b.onclick = () => setMode(b.dataset.mode as Mode)));

function showRaceOptions() {
  const versus = save.mode === 'race' && save.opponents !== 'off';
  $('#laps').hidden = $('#place').hidden = !versus;
}
document.querySelectorAll<HTMLInputElement>('#opponents input').forEach((o) => {
  o.checked = o.value === save.opponents;
  o.onchange = () => {
    save.opponents = o.value as typeof save.opponents;
    store(save);
    showRaceOptions();
  };
});
document.querySelectorAll<HTMLInputElement>('#laps input').forEach((o) => {
  o.checked = Number(o.value) === save.raceLaps;
  o.onchange = () => {
    save.raceLaps = Number(o.value);
    store(save);
  };
});
$('#tracks .row').innerHTML = TRACKS.map((t) => `<label><input type="radio" name="track" value="${t.name}" /><span class="chip">${t.title}</span></label>`).join('');
$('#tracks p').textContent = track.spec.blurb;
document.querySelectorAll<HTMLInputElement>('#tracks input').forEach((o) => {
  o.checked = o.value === save.track;
  o.onchange = () => {
    save.track = o.value;
    store(save);
    location.reload(); // the whole world is built for one track
  };
});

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
const held = (action: Action) => (keys.has(save.keys[action][0]) || keys.has(save.keys[action][1]) ? 1 : 0);
const COMMANDS: Partial<Record<Action, () => void>> = {
  reset: () => {
    if (countdown) return;
    score.lose('Reset');
    placeCar(sample);
  },
  restart,
  camera: () => {
    save.view = (save.view + 1) % 4;
    camYaw = car.yaw; // the chase camera didn't follow while another view was on
    store(save);
  },
  gearbox: () => setManual(!save.manual),
  shiftUp: () => save.manual && shiftGear(car, handling, 1),
  shiftDown: () => save.manual && shiftGear(car, handling, -1),
  mute: () => audio?.toggleMute(),
  fps: () => ($('#fps').hidden = !$('#fps').hidden),
};
addEventListener('keydown', (e) => {
  if (e.metaKey) keys.clear(); // macOS never reports the release of keys held together with Cmd
  if (!driving || paused || e.metaKey || e.ctrlKey) return;
  if (e.code === 'Escape') {
    e.preventDefault(); // or the same key press would close the menu again
    pause();
    return;
  }
  const action = actionFor(save.keys, e.code);
  if (!action) return;
  e.preventDefault();
  keys.add(e.code); // also on repeat, so a key still held after a pause works again
  if (e.repeat) return;
  COMMANDS[action]?.();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
document.addEventListener('visibilitychange', () => document.hidden && pause());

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
  input.throttle = held('throttle');
  input.brake = held('brake');
  input.steer = held('left') - held('right');
  input.handbrake = held('handbrake') === 1;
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
  stepCar(car, handling, input, track.ground(car.speed));
  let impact = 0;
  if (opponents.length) {
    raceTime += STEP;
    const everyone = [me, ...opponents];
    opponents.forEach((o) => {
      o.step(everyone);
      if (!o.finish && o.distance >= track.n * save.raceLaps) o.finish = raceTime;
    });
    everyone.forEach((a, i) =>
      everyone.slice(i + 1).forEach((b) => {
        // Not when one is on a bridge above the other
        const apart = Math.abs(a.distance - b.distance) % track.n;
        if (Math.min(apart, track.n - apart) > 10) return;
        const hit = collideCars(a.car, b.car, handling);
        if (a === me) impact = Math.max(impact, hit);
      }),
    );
  }
  impact = Math.max(impact, collideWalls(car, handling, track, sample));
  track.probe(car.x, car.z, sample);
  sample = track.index;
  const { rough, icy } = track.ground(car.speed);
  onRoad = !rough;
  onIce = icy;
  if (impact > 1) shake = Math.min(1, shake + impact * 0.08);

  if (save.mode === 'drift') {
    if (impact > 2.5) score.lose('Hit the wall');
    score.update(car, onRoad, STEP);
  } else if (Math.abs(track.offset) > track.spec.halfWidth + 2 && lap.progress > 0) lap.valid = false; // all wheels off
  lap.update((sample + track.along + track.n) % track.n, car.x, car.z, car.yaw, STEP);
  me.offset = track.offset;
  me.distance = lap.finished * track.n + lap.progress;
  if (opponents.length && lap.finished >= save.raceLaps) finishRace();
}

let puffDebt = 0;
function emitEffects(dt: number) {
  const sin = Math.sin(car.yaw);
  const cos = Math.cos(car.yaw);
  const sliding = onRoad && !onIce && !countdown ? Math.min(1, Math.max(0, (car.slide - 3.5) / 9)) : 0;
  puffDebt = sliding ? puffDebt + dt * (30 + 130 * sliding) : 0;
  const count = Math.min(3, Math.floor(puffDebt / 2)); // per tire
  puffDebt -= count * 2;
  // Wheelspin while driving straight, like at the start, only smokes
  const burnout = car.wheelSpeed * handling.wheelRadius > car.forward && Math.abs(car.drift) < 0.12;
  const y = model.root.position.y;
  for (let i = 0; i < 2; i++) {
    const side = i ? 0.785 : -0.785;
    const dx = -sin * handling.b + cos * side;
    const dz = -cos * handling.b - sin * side;
    const x = car.x + dx;
    const z = car.z + dz;
    const height = y + track.gx * dx + track.gz * dz;
    skids.mark(i, x, height + 0.015, z, burnout ? 0 : sliding * 0.62);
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
  const show = driving && save.mode === 'race' && !opponents.length && !!path && lap.time > 0 && i + 5 < path.length;
  model.ghost.visible = show;
  if (!show) return;
  const f = at % 1;
  const mix = (k: number) => path[i + k] + (path[i + k + 3] - path[i + k]) * f;
  const x = mix(0);
  const z = mix(1);
  track.probe(x, z, i ? ghostHint : START_SPOT);
  ghostHint = track.index;
  stand(model.ghost, x, z, path[i + 2] + wrap(path[i + 5] - path[i + 2]) * f);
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
  const view = save.view;
  const inside = driving && view === 3;
  model.setInside(inside);
  camera.near = inside ? 0.06 : 0.3;
  camera.up.copy(up);
  if (!driving) {
    const a = yaw + orbit.yaw + (orbit.touched ? 0 : garageSwing());
    const flat = Math.cos(orbit.pitch) * orbit.distance;
    eye.set(p.x + Math.sin(a) * flat, p.y + 0.6 + Math.sin(orbit.pitch) * orbit.distance, p.z + Math.cos(a) * flat);
    target.set(p.x, p.y + 0.6, p.z);
    camera.fov = 42;
  } else if (inside) {
    // The head stays with the car body and turns a little towards where the car is going
    model.body.updateWorldMatrix(true, false);
    const look = car.speed > 4 && car.forward > 0 ? THREE.MathUtils.clamp(car.drift * 0.45, -0.4, 0.4) : 0;
    model.fromEyes(eye.set(0, 0, 0));
    model.fromEyes(target.set(Math.sin(look) * 10, -0.7, Math.cos(look) * 10));
    camera.up.set(0, 1, 0).transformDirection(model.body.matrixWorld);
    camera.fov = 66 + Math.min(8, car.speed * 0.14);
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
  const calm = inside ? 0.25 : 1;
  const rumble = driving && !countdown ? (shake * 0.07 + Math.min(0.006, car.slide * 0.0004) + (car.speed / 70) ** 3 * 0.006) * calm : 0;
  eye.x += Math.sin(clock * 71) * rumble;
  eye.y += Math.sin(clock * 83 + 1) * rumble;
  // On grass the camera only sways slowly, like soft suspension on uneven ground
  grassy += ((onRoad || !driving ? 0 : Math.min(1, car.speed / 20)) - grassy) * (1 - Math.exp(-4 * dt));
  const sway = (Math.sin(clock * 7.3) + 0.6 * Math.sin(clock * 11.9 + 2)) * 0.009 * grassy * calm;
  eye.y += sway;
  target.y += sway;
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
  place: text('#place b'), lap: text('#place span'),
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
      if (score.best > records.best) {
        records.best = score.best;
        store(save);
      }
    }
  }

  if (lap.finished !== shownLaps) {
    shownLaps = lap.finished;
    if (lap.improved) {
      const round = (v: number) => Math.round(v * 1000) / 1000;
      const { time, splits, path } = lap.best!;
      records.laps[save.mode] = { time, splits: splits.map(round), path: path.map(round) };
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

  if (opponents.length) {
    hud.place(`${place()} / ${opponents.length + 1}`);
    hud.lap(`Lap ${Math.min(lap.finished + 1, save.raceLaps)} of ${save.raceLaps}`);
  }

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
  const pixelRatio = Math.min(devicePixelRatio, QUALITY[save.quality].pixels) * sharpness;
  renderer.setPixelRatio(pixelRatio);
  redraw = true;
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
  if (paused && !redraw) return; // the last picture stays on screen, the GPU can rest
  redraw = false;
  const dt = paused ? 0 : Math.min(real, 0.05);
  clock += dt;

  if (driving && !paused) {
    leftover += dt;
    while (leftover >= STEP && !paused) {
      step();
      leftover -= STEP;
    }
  }
  moveGhost();
  const f = driving && !countdown ? leftover / STEP : 1;
  moveOpponents(f, dt);
  const x = prev.x + (car.x - prev.x) * f;
  const z = prev.z + (car.z - prev.z) * f;
  const yaw = prev.yaw + (car.yaw - prev.yaw) * f;
  track.probe(x, z, sample);
  stand(model.root, x, z, yaw);
  model.update(car, driving && input.brake > 0, save.mode === 'race', dt);
  if (driving && !paused) {
    emitEffects(dt);
    audio?.update(car, onRoad && !onIce);
    hudTimer += dt;
    if (hudTimer > 0.05) {
      hudTimer = 0;
      updateHud();
    }
  }
  smoke.setTime(clock);
  if (snow) snow.mesh.visible = !track.tunnel[sample];
  moveCamera(yaw, dt);
  world.setTunnel(track.tunnel[sample] === 1, dt);
  snow?.update(camera.position, clock);
  world.follow(model.root.position, camera.position, clock);
  renderer.render(world.scene, camera);

  // Drop the resolution a little if this machine can't keep up
  if (real < 0.1 && !paused) {
    frameTime += real;
    if (++frames === 90) {
      const average = frameTime / frames;
      hud.fps(`${Math.round(1 / average)} FPS, ${renderer.info.render.calls} draw calls, ${Math.round(renderer.info.render.triangles / 1000)}k triangles, ${renderer.getPixelRatio().toFixed(2)}x`);
      // Only when it stays slow: a single hiccup or a 50 Hz screen is fine
      slowSpells = average > 1 / 47 ? slowSpells + 1 : 0;
      if (slowSpells > 1 && sharpness > 0.55) {
        slowSpells = 0;
        sharpness *= 0.88;
        resize();
        renderer.render(world.scene, camera); // resizing cleared the picture
      }
      frames = frameTime = 0;
    }
  }
}

$('#drive').onclick = () => setDriving(true);
setupGarage(save, applyPaint);
canvas.classList.add('orbit');
function applyQuality() {
  sharpness = 1;
  world.setQuality(save.quality);
  resize();
}
const openSettings = setupSettings(save, applyQuality);
document.querySelectorAll<HTMLElement>('.settings').forEach((b) => (b.onclick = openSettings));
applyQuality();
setMode(save.mode);
setManual(save.manual);
applyPaint();
placeCar(GARAGE_SPOT);
resize();
renderer.setAnimationLoop(frame);

// For testing from the browser console
if (import.meta.env.DEV) Object.assign(window, { game: { scene: world.scene, car, keys, track, renderer, camera, score: () => score, lap: () => lap, sample: () => sample, opponents: () => opponents, skids, step } });
