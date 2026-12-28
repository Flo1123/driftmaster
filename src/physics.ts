import type { Handling } from './cars';

export const STEP = 1 / 120;
export const G = 9.81;
export const IDLE = 950;
export const REDLINE = 7400;
const WHEEL_INERTIA = 2.6; // both rear wheels
const ENGINE_INERTIA = 0.16;

export interface Input {
  throttle: number;
  brake: number;
  steer: number; // +1 = left
  handbrake: boolean;
  manual?: boolean; // gears only change through shiftGear()
}

/** What the car stands on. */
export interface Ground {
  grip: number; // 1 = asphalt
  rough: boolean; // grass or deep snow, slows the car down
  icy: boolean;
  gx: number; // slope of the road surface along world x and z
  gz: number;
  load: number; // how hard the car is pressed down: below 1 over crests, above 1 in dips
}

/** World is x/z with yaw 0 facing +z. Body frame: x forward, y left, yaw rate positive = turning left. */
export class CarState {
  x = 0;
  z = 0;
  yaw = 0;
  vx = 0; // world velocity
  vz = 0;
  yawRate = 0;
  wheelSpeed = 0; // rear wheels, rad/s
  steer = 0;
  throttle = 0;
  gear = 1; // -1 = reverse
  shiftTimer = 0;
  rpm = IDLE;
  // Derived values, read by effects, audio, scoring and the camera.
  speed = 0;
  forward = 0;
  drift = 0; // body angle vs direction of travel, rad
  slide = 0; // speed of the rear tires across the road, m/s
  frontSlide = 0;
  ax = 0; // smoothed accelerations, drive weight transfer and body roll
  ay = 0;

  reset(x: number, z: number, yaw: number) {
    Object.assign(this, new CarState(), { x, z, yaw });
  }
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const approach = (v: number, target: number, step: number) => v + clamp(target - v, -step, step);

function engineTorque(rpm: number, peak: number) {
  if (rpm > REDLINE) return 0;
  const t = (rpm - 5000) / 5000;
  return peak * (1 - 0.75 * t * t);
}

const toRpm = (h: Handling, forward: number, gear: number) =>
  ((forward / h.wheelRadius) * h.gears[gear - 1] * h.finalDrive * 60) / (2 * Math.PI);

/** Manual shift, dir +1 or -1. Refuses a downshift that would over-rev the engine. */
export function shiftGear(s: CarState, h: Handling, dir: number) {
  const next = s.gear + dir;
  if (s.gear < 1 || next < 1 || next > h.gears.length || s.shiftTimer > 0) return;
  if (dir < 0 && toRpm(h, s.forward, next) > REDLINE) return;
  s.gear = next;
  s.shiftTimer = 0.1;
}

export function stepCar(s: CarState, h: Handling, input: Input, ground: Ground, dt = STEP) {
  const sin = Math.sin(s.yaw);
  const cos = Math.cos(s.yaw);
  const vx = s.vx * sin + s.vz * cos;
  const vy = s.vx * cos - s.vz * sin;
  const speed = Math.hypot(vx, vy);
  const R = h.wheelRadius;
  const B = h.tireStiffness;

  // --- Driver inputs. S brakes, then reverses once stopped.
  let gas = input.throttle;
  let brake = input.brake;
  if (s.gear > 0 && brake && !gas && vx < 0.8 && speed < 2) s.gear = -1;
  else if (s.gear < 0 && gas && vx > -0.8) s.gear = 1;
  if (s.gear < 0) [gas, brake] = [brake, gas];
  s.throttle = approach(s.throttle, gas, (gas > s.throttle ? 6 : 10) * dt);

  // --- Steering. Keys ask for an angle on top of the caster effect that turns the wheels into a slide.
  const frontVy = vy + h.a * s.yawRate;
  const slideDir = vx > 3 ? Math.atan2(frontVy, vx) * Math.min(1, (vx - 3) / 5) : 0;
  let range = h.steerFast + h.steerSlow / (1 + (speed / 14) ** 2);
  // The wheels already point into the slide, so a countersteer tap only needs a little extra
  if (!h.assists && input.steer * slideDir > 0) range *= 0.55;
  const steerTarget = clamp(input.steer * range + slideDir * h.selfSteer, -h.steerLock, h.steerLock);
  s.steer = approach(s.steer, steerTarget, h.steerSpeed * dt);

  // --- Weight on each axle
  const L = h.a + h.b;
  const weight = h.mass * G * ground.load + h.downforce * speed * speed;
  const shift = clamp((h.mass * s.ax * h.cgHeight) / L, -0.3 * weight, 0.3 * weight);
  const loadFront = (weight * h.b) / L - shift;
  const loadRear = (weight * h.a) / L + shift;

  // --- Front tires: roll freely, steer and brake
  const cs = Math.cos(s.steer);
  const sn = Math.sin(s.steer);
  const rollF = vx * cs + frontVy * sn;
  const sideF = frontVy * cs - vx * sn;
  const maxF = h.gripFront * ground.grip * loadFront;
  // ABS gives up some braking so the car still turns
  const brakeShare = brake * (h.assists ? 1 - 0.35 * Math.abs(input.steer) : 1);
  const brakeF = brakeShare * h.brakeFront * maxF * clamp(rollF, -1, 1);
  const latF =
    -Math.sign(sideF) *
    maxF *
    Math.sin(h.slideFront * Math.atan((B * Math.abs(sideF)) / Math.max(Math.abs(rollF), 4))) *
    Math.sqrt(1 - (brakeF / maxF) ** 2);
  const fxFront = -brakeF * cs - latF * sn;
  const fyFront = -brakeF * sn + latF * cs;

  // --- Gearbox and engine
  const ratio = (s.gear < 0 ? -h.gears[0] : h.gears[s.gear - 1]) * h.finalDrive;
  const wheelRpm = (s.wheelSpeed * ratio * 60) / (2 * Math.PI);
  s.rpm = Math.max(wheelRpm, IDLE + s.throttle * 2600);
  s.shiftTimer -= dt;
  if (!input.manual && s.gear > 0 && s.shiftTimer < -0.3) {
    const roadRpm = toRpm(h, vx, s.gear);
    const drifting = Math.abs(vy) > 0.1 * Math.abs(vx);
    // Wheelspin alone must not trigger a shift: the road speed has to be there too.
    // While drifting, hold the gear and let the engine sing instead of killing the slide.
    const needed = REDLINE * (drifting && s.gear > 1 ? 0.88 : 0.6);
    if (s.gear < h.gears.length && wheelRpm > REDLINE * 0.96 && roadRpm > needed) {
      s.gear++;
      s.shiftTimer = 0.1;
    } else if (s.gear > 1 && toRpm(h, Math.max(vx, s.wheelSpeed * R), s.gear - 1) < REDLINE * (s.gear > 2 ? h.downshift : 0.45)) {
      // Road speed counts too, or a locked handbrake would drop it into first
      s.gear--;
      s.shiftTimer = 0.1;
    }
  }
  const rearVy = vy - h.b * s.yawRate;
  const spin = s.wheelSpeed * R - vx;
  const slideRear = Math.hypot(spin, rearVy);
  const ref = Math.max(Math.abs(vx), Math.abs(s.wheelSpeed * R), 4);
  const traction = h.assists && spin > 0 ? clamp(1 - (slideRear / ref - 0.09) / 0.07, 0, 1) : 1;
  const clutch = s.shiftTimer > 0 || input.handbrake ? 0 : 1;
  const engineBrake = wheelRpm > IDLE ? 70 * (1 - s.throttle) : 0;
  const driveTorque = clutch * ratio * (s.throttle * traction * engineTorque(s.rpm, h.torque) - engineBrake);

  // --- Rear tires: wheelspin and sideways slide share one grip budget
  const maxR = h.gripRear * ground.grip * loadRear;
  // N per m/s of slide; at zero slide this tends to the tire's linear stiffness
  const stiffness =
    slideRear > 1e-4 ? (maxR * Math.sin(h.slideRear * Math.atan((B * slideRear) / ref))) / slideRear : (maxR * B * h.slideRear) / ref;
  const fxRear = stiffness * spin;
  const fyRear = -stiffness * rearVy;

  // Implicit wheel update: stable at low speed without extra substeps
  const inertia = WHEEL_INERTIA + clutch * ENGINE_INERTIA * ratio * ratio;
  s.wheelSpeed += (dt * (driveTorque - fxRear * R)) / (inertia + dt * stiffness * R * R);
  const brakeTorque = (input.handbrake ? 5200 : 0) + brakeShare * h.brakeRear * maxR * R;
  s.wheelSpeed = approach(s.wheelSpeed, 0, (brakeTorque * dt) / inertia);

  // --- Sum up
  const drag = h.drag * speed + 14 + (ground.rough ? 130 : 0);
  const axBody = (fxFront + fxRear - drag * vx) / h.mass;
  const ayBody = (fyFront + fyRear - drag * vy * 0.4) / h.mass;
  s.vx += (axBody * sin + ayBody * cos - G * ground.gx) * dt;
  s.vz += (axBody * cos - ayBody * sin - G * ground.gz) * dt;

  let damping = h.yawDamping;
  const angle = Math.atan2(vy, Math.max(vx, 0.1));
  const over = Math.abs(angle) - h.catchAngle;
  const inward = -Math.sign(angle); // the way the nose turns when the slide grows
  if (over > 0 && speed > 5 && input.steer * inward <= 0 && s.yawRate * inward > 0) damping += 7 * Math.min(over, 0.7);
  s.yawRate += ((h.a * fyFront - h.b * fyRear) / h.inertia - damping * s.yawRate) * dt;
  s.x += s.vx * dt;
  s.z += s.vz * dt;
  s.yaw += s.yawRate * dt;

  const k = 1 - Math.exp(-9 * dt);
  s.ax += (axBody - s.ax) * k;
  s.ay += (ayBody - s.ay) * k;
  s.speed = speed;
  s.forward = vx;
  s.drift = speed > 2 ? Math.atan2(vy, vx) : 0;
  s.slide = slideRear;
  s.frontSlide = Math.abs(sideF);
}
