// All handling values live here. Change a number, save, and drive.

export interface Handling {
  mass: number; // kg
  inertia: number; // yaw inertia, higher = lazier rotation
  a: number; // centre of mass to front axle, m
  b: number; // centre of mass to rear axle, m
  cgHeight: number; // more = more weight transfer
  wheelRadius: number;
  gripFront: number;
  gripRear: number;
  tireStiffness: number; // higher = sharper response, grip peaks at a smaller slip angle
  slideFront: number; // 1.0 = grip barely fades when sliding, 1.6 = fades a lot
  slideRear: number;
  downforce: number; // N per (m/s)^2
  drag: number; // N per (m/s)^2
  torque: number; // peak engine torque, Nm
  gears: number[];
  finalDrive: number;
  downshift: number; // shift down when the lower gear would rev below this share of the redline
  brakeFront: number; // share of the available grip
  brakeRear: number;
  steerLock: number; // rad
  steerSpeed: number; // rad/s
  steerFast: number; // steering a key asks for at high speed, rad
  steerSlow: number; // extra steering at low speed, rad
  selfSteer: number; // 0..1, how much the front wheels follow the slide by themselves (the assist)
  yawDamping: number; // small stabiliser, 1/s
  catchAngle: number; // drift angle where the car starts helping against a spin, rad
  assists: boolean; // traction control and ABS
}

export type Mode = 'drift' | 'race';

export const HANDLING: Record<Mode, Handling> = {
  drift: {
    mass: 1330, inertia: 1850, a: 1.27, b: 1.28, cgHeight: 0.56, wheelRadius: 0.32,
    gripFront: 1.24, gripRear: 1.08, tireStiffness: 12, slideFront: 1.28, slideRear: 1.36, downforce: 0, drag: 0.42,
    torque: 620, gears: [3.3, 2.05, 1.45, 1.1, 0.88], finalDrive: 3.8, downshift: 0.62,
    brakeFront: 0.78, brakeRear: 0.35,
    steerLock: 1.0, steerSpeed: 6, steerFast: 0.24, steerSlow: 0.38, selfSteer: 0.72, yawDamping: 1.1,
    catchAngle: 0.8, assists: false,
  },
  race: {
    mass: 1220, inertia: 1750, a: 1.3, b: 1.25, cgHeight: 0.36, wheelRadius: 0.32,
    gripFront: 1.62, gripRear: 1.8, tireStiffness: 20, slideFront: 1.28, slideRear: 1.25, downforce: 2.6, drag: 0.8,
    torque: 640, gears: [3.1, 2.25, 1.75, 1.42, 1.18, 1.0], finalDrive: 3.7, downshift: 0.74,
    brakeFront: 0.94, brakeRear: 0.8,
    steerLock: 0.55, steerSpeed: 2.6, steerFast: 0.15, steerSlow: 0.3, selfSteer: 0.8, yawDamping: 2.4,
    catchAngle: 0.15, assists: true,
  },
};
