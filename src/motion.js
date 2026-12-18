import * as THREE from 'three';
import { IX } from './clips.js';

// Hero animation. Everything is procedural, on three ideas:
//
//  1. Planted feet. While a foot is down it is solved with two-bone IK to a
//     point that moves back at exactly the speed the hero moves forward, so
//     feet never skate. Stride length grows with speed and the share of the
//     cycle spent on the ground shrinks to match, as it does for real runners.
//  2. Key poses. Swings, air time and tricks blend between authored poses
//     along the real arc (falling in, bottom, rising, letting go).
//  3. Springs. In the air every joint is a damped spring chasing its pose, so
//     limbs lag, overshoot and settle instead of moving like a machine.
//
// Joint signs: hip.x < 0 thigh forward, knee.x > 0 bends, shoulder.x < 0 arm
// forward, elbow.x < 0 bends, spine.x > 0 leans forward, ankle.x > 0 toes down.

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const THIGH = 0.44, SHIN = 0.43, SOLE = 0.077, BALL = 0.12;
const HIP_Y = 0.08;           // hip joints above the model origin
export const STAND = 0.89;    // model origin above the surface when standing
const UPPER = 0.3, FORE = 0.33;

const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (a, b, r, dt) => a + (b - a) * (1 - Math.exp(-r * dt));

// ---------------------------------------------------------------- key poses
// Written for the side that holds the web (w) and the free side (f):
// s* spine, n* neck, H hip, Z outwards, K knee, A ankle, S shoulder, E elbow.
// sy / sz turn and bend the chest toward the web side.
const P = (o) => ({ sx: 0, sy: 0, sz: 0, nx: 0, ny: 0, wH: 0, wZ: 0.04, wK: 0.1, wA: 0.5, fH: 0, fZ: 0.04, fK: 0.1, fA: 0.5, wS: -2.9, wSz: 0.1, wE: -0.1, fS: 0, fSz: 0.4, fE: -0.4, ...o });
const SWING = [
  // 0: classic one-hand swing, legs trail then kick through
  [
    [-1.0, P({ sx: -0.30, sy: 0.30, sz: 0.12, nx: -0.30, wH: 0.42, wK: 0.55, fH: 0.62, fK: 1.05, fS: 0.55, fSz: 0.75, fE: -0.45, wE: -0.12 })],
    [-0.5, P({ sx: -0.20, sy: 0.22, sz: 0.10, nx: -0.28, wH: 0.22, wK: 0.30, fH: 0.42, fK: 0.70, fS: 0.60, fSz: 0.55, fE: -0.30, wE: -0.04 })],
    [0.0, P({ sx: 0.10, sy: 0.10, sz: 0.04, nx: -0.18, wH: -0.35, wK: 0.22, fH: -0.05, fK: 0.50, fS: 0.15, fSz: 0.60, fE: -0.35, wE: -0.03 })],
    [0.5, P({ sx: 0.28, sy: -0.12, sz: 0.06, nx: -0.12, wH: -1.20, wK: 0.40, fH: -0.70, fK: 1.15, fS: -0.75, fSz: 0.75, fE: -0.55, wE: -0.45 })],
    [1.0, P({ sx: 0.22, sy: -0.30, sz: 0.02, nx: -0.25, wH: -1.50, wK: 1.75, fH: -0.45, fK: 1.35, fS: -1.80, fSz: 0.50, fE: -0.50, wE: -1.10 })],
  ],
  // 1: scissor, one leg folded behind and the other stretched ahead
  [
    [-1.0, P({ sx: -0.25, sy: 0.45, sz: 0.18, nx: -0.25, ny: -0.2, wH: 0.55, wK: 1.30, fH: 0.15, fK: 0.25, fS: 0.35, fSz: 1.15, fE: -0.25 })],
    [-0.4, P({ sx: -0.15, sy: 0.40, sz: 0.16, nx: -0.22, ny: -0.2, wH: 0.50, wK: 1.45, fH: -0.10, fK: 0.15, fS: 0.30, fSz: 1.05, fE: -0.20, wE: -0.04 })],
    [0.1, P({ sx: 0.02, sy: 0.30, sz: 0.12, nx: -0.15, ny: -0.1, wH: 0.25, wK: 1.50, fH: -0.75, fK: 0.12, fS: 0.10, fSz: 0.90, fE: -0.25, wE: -0.03 })],
    [0.6, P({ sx: 0.20, sy: 0.05, sz: 0.06, nx: -0.15, wH: -0.50, wK: 1.60, fH: -1.35, fK: 0.25, fS: -0.50, fSz: 0.95, fE: -0.30, wE: -0.50 })],
    [1.0, P({ sx: 0.25, sy: -0.25, nx: -0.25, wH: -1.30, wK: 1.80, fH: -1.10, fK: 0.80, fS: -1.60, fSz: 0.60, fE: -0.45, wE: -1.00 })],
  ],
  // 2: both hands on the line, legs together in a long pike
  [
    [-1.0, P({ sx: -0.38, nx: -0.30, wH: 0.55, wK: 0.80, fH: 0.48, fK: 0.75, fE: -0.15 })],
    [-0.5, P({ sx: -0.28, nx: -0.30, wH: 0.38, wK: 0.40, fH: 0.32, fK: 0.35, fE: -0.06, wE: -0.05 })],
    [0.0, P({ sx: 0.05, nx: -0.15, wH: -0.40, wK: 0.12, fH: -0.34, fK: 0.16, fE: -0.05, wE: -0.04 })],
    [0.5, P({ sx: 0.35, nx: -0.10, wH: -1.45, wK: 0.18, fH: -1.35, fK: 0.28, fE: -0.60, wE: -0.55 })],
    [1.0, P({ sx: 0.45, nx: -0.20, wH: -1.95, wK: 2.00, fH: -1.85, fK: 1.95, fE: -1.20, wE: -1.15 })],
  ],
];
function samplePose(keys, t, out) {
  let i = 0;
  while (i < keys.length - 2 && t > keys[i + 1][0]) i++;
  const p0 = keys[Math.max(0, i - 1)][1], p1 = keys[i][1], p2 = keys[i + 1][1], p3 = keys[Math.min(keys.length - 1, i + 2)][1];
  const k = clamp((t - keys[i][0]) / (keys[i + 1][0] - keys[i][0]), 0, 1), k2 = k * k, k3 = k2 * k;
  for (const c in p1) {
    out[c] = 0.5 * (2 * p1[c] + (p2[c] - p0[c]) * k + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * k2 + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * k3);
  }
  return out;
}

// Rising out of a swing or a jump: which silhouette to hold.
const LEAP = [
  P({ sx: 0.12, sy: -0.2, nx: -0.15, wH: -1.45, wK: 1.55, fH: 0.35, fK: 0.75, wS: -1.0, wSz: 0.75, wE: -0.6, fS: 0.45, fSz: 0.85, fE: -0.5 }),   // knee drive
  P({ sx: -0.32, nx: -0.15, wH: 0.45, wK: 1.35, fH: 0.30, fK: 1.15, wS: 0.35, wSz: 1.25, wE: -0.35, fS: 0.30, fSz: 1.30, fE: -0.30 }),          // open chest
  P({ sx: 0.10, sy: 0.35, sz: 0.15, nx: -0.1, wH: -1.10, wZ: 0.35, wK: 0.35, fH: 0.50, fZ: 0.15, fK: 1.30, wS: -0.4, wSz: 1.35, wE: -0.2, fS: -0.7, fSz: 0.9, fE: -0.7 }), // hurdler
];

// Tricks: pose + spin axis. Turns are whole so the hero always exits upright.
// `clip` (+ _l/_r when it has a mirror) is a captured move from moves.bin played
// over [a, b] seconds of it; without the baked set the pose + spin is used.
export const TRICKS = [
  { name: 'BUTTERFLY KICK', clip: 'butterfly_', a: 0.3, b: 1.32, axis: 'x', turns: 1, time: 0.95, pose: P({ sx: 0.6, nx: 0.35, wH: -2.1, wK: 2.3, fH: -2.0, fK: 2.25, wS: -1.1, wSz: 0.25, wE: -1.5, fS: -1.1, fSz: 0.25, fE: -1.5 }) },
  { name: 'AERIAL CARTWHEEL', clip: 'cartwheel_g_', a: 0.28, b: 1.05, axis: 'y', turns: 2, time: 0.78, pose: P({ sx: -0.1, wH: 0.05, wK: 0.08, fH: 0.15, fK: 0.25, wA: 0.9, fA: 0.9, wS: -0.5, wSz: 0.15, wE: -1.9, fS: -0.5, fSz: 0.15, fE: -1.9 }) },
  { name: 'BACKFLIP', clip: 'backflip', a: 0.1, b: 0.56, axis: 'x', turns: -1, time: 0.62, pose: P({ sx: -0.42, nx: -0.45, wH: 0.35, wK: 0.2, fH: 0.28, fK: 0.35, wA: 0.9, fA: 0.9, wS: -0.2, wSz: 1.45, wE: -0.1, fS: -0.2, fSz: 1.45, fE: -0.1 }) },
  { name: 'SIDE FLIP', clip: 'sideflip_g_', a: 0.27, b: 0.86, axis: 'z', turns: 1, time: 0.68, pose: P({ sx: 0.35, wH: -1.0, wZ: 0.75, wK: 0.5, fH: -1.2, fZ: 0.6, fK: 1.2, wS: -0.9, wSz: 1.0, wE: -0.5, fS: -0.9, fSz: 0.5, fE: -1.2 }) },
  { name: 'DOUBLE TUCK', axis: 'x', turns: 2, time: 0.95, pose: P({ sx: 0.75, nx: 0.4, wH: -2.3, wK: 2.45, fH: -2.25, fK: 2.4, wS: -1.25, wSz: 0.2, wE: -1.6, fS: -1.25, fSz: 0.2, fE: -1.6 }) },
];
export const trickSpin = (t) => { const e = t * t * t * (t * (6 * t - 15) + 10); return e * 0.75 + t * 0.25; };

// ---------------------------------------------------------------- running
// Airborne half of the stride: hip (forward +), knee, foot pitch in degrees.
const RECOVER = {
  run: [[0.18, -10, 72, -50], [0.4, 22, 104, -30], [0.62, 52, 86, -8], [0.82, 48, 40, 6]],
  sprint: [[0.16, -14, 92, -60], [0.36, 26, 128, -40], [0.58, 72, 106, -12], [0.8, 62, 46, 4]],
};
const _leg = { hip: 0, kn: 0, an: 0, toe: 0 };

// Ankle at `z` ahead of and `y` above the hip joint -> hip and knee angles.
function legIK(y, z, out) {
  const d = clamp(Math.hypot(y, z), 0.12, THIGH + SHIN - 0.003);
  out.kn = Math.PI - Math.acos(clamp((THIGH * THIGH + SHIN * SHIN - d * d) / (2 * THIGH * SHIN), -1, 1));
  out.hip = -(Math.atan2(z, -y) + Math.acos(clamp((THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d), -1, 1)));
  return out;
}

// Plant a foot: ball of the foot `a` ahead of the body on the surface, heel
// raised by `heel`. The surface lies `D` below the origin, pitched by `slope`.
function plant(a, heel, D, slope, bodyY, out, lift = 0) {
  const c = Math.cos(heel), s = Math.sin(heel);
  const aa = a + SOLE * s - BALL * c, h = SOLE * c + BALL * s + lift;
  const cs = Math.cos(slope), sn = Math.sin(slope);
  legIK(aa * sn + (h - D) * cs - HIP_Y - bodyY, aa * cs - (h - D) * sn, out);
  out.an = clamp(-(out.hip + out.kn) + heel - slope, -0.75, 1.2);
  out.toe = Math.max(0, heel - 0.12);
  return out;
}

function runLeg(u, r, out) {
  u = ((u % 1) + 1) % 1;
  if (u < r.duty) {
    const s = u / r.duty;
    return plant(lerp(r.front, r.back, s), lerp(-0.04, r.heel, smooth(0.25, 1, s)), r.D, r.slope, r.bodyY, out);
  }
  const t = (u - r.duty) / (1 - r.duty);
  // end points come from the planted foot, so leaving and meeting the ground is seamless
  const a = runLeg._a || (runLeg._a = {}), b = runLeg._b || (runLeg._b = {});
  plant(r.back, r.heel, r.D, r.slope, r.bodyY, a);
  plant(r.front, -0.04, r.D, r.slope, r.bodyY, b);
  const keys = runLeg._k || (runLeg._k = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [1, 0, 0, 0]]);
  keys[0][1] = -a.hip; keys[0][2] = a.kn; keys[0][3] = -r.heel;
  keys[5][1] = -b.hip; keys[5][2] = b.kn; keys[5][3] = 0.04;
  for (let i = 0; i < 4; i++) {
    const p = RECOVER.run[i], q = RECOVER.sprint[i];
    keys[i + 1][0] = lerp(p[0], q[0], r.sprint);
    keys[i + 1][1] = lerp(p[1], q[1], r.sprint) * DEG * r.amp + r.slope;
    for (let c = 2; c < 4; c++) keys[i + 1][c] = lerp(p[c], q[c], r.sprint) * DEG;
  }
  let i = 0;
  while (i < 4 && t > keys[i + 1][0]) i++;
  const k1 = keys[i], k2 = keys[i + 1], k0 = keys[Math.max(0, i - 1)], k3 = keys[Math.min(5, i + 2)];
  const h = k2[0] - k1[0], x = (t - k1[0]) / h, x2 = x * x, x3 = x2 * x;
  const v = (c) => {
    const m1 = i === 0 ? (k2[c] - k1[c]) : ((k2[c] - k0[c]) / (k2[0] - k0[0])) * h;
    const m2 = i === 4 ? (k2[c] - k1[c]) : ((k3[c] - k1[c]) / (k3[0] - k1[0])) * h;
    return (2 * x3 - 3 * x2 + 1) * k1[c] + (x3 - 2 * x2 + x) * m1 + (-2 * x3 + 3 * x2) * k2[c] + (x3 - x2) * m2;
  };
  out.hip = -v(1); out.kn = Math.max(0.02, v(2));
  out.an = clamp(-(out.hip + out.kn) - v(3) - r.slope, -0.5, 1.1);
  out.toe = Math.max(0, r.heel - 0.12) * Math.max(0, 1 - t * 5);
  return out;
}

// ---------------------------------------------------------------- arms
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const _v = new THREE.Vector3(), _m = new THREE.Matrix4();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler();
const AX = new THREE.Vector3(1, 0, 0);

// Shoulder rotation that puts the hand on the line from shoulder to target,
// with the elbow bent by `el` and hinged so the arm never twists.
function aimShoulder(arm, side, target, el, out) {
  const parent = arm.sh.parent;
  parent.updateWorldMatrix(true, false);
  const dir = _v.copy(target);
  parent.worldToLocal(dir).sub(arm.sh.position).normalize();
  _y.copy(dir).negate();
  _x.set(1, side * 0.5, 0).addScaledVector(_y, -(_y.x + side * 0.5 * _y.y)).normalize();
  _z.crossVectors(_x, _y);
  out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
  const bend = Math.atan2(-FORE * Math.sin(el), UPPER + FORE * Math.cos(el));
  return out.multiply(_q2.setFromAxisAngle(AX, bend));
}

// ---------------------------------------------------------------- driver
// bone weights that leave the arms to the procedural pose (a hand on a line or firing)
const ARMS_OFF = (() => {
  const m = new Float32Array(Object.keys(IX).length).fill(1);
  for (const b of ['clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l', 'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r']) m[IX[b]] = 0;
  return m;
})();

const KEYS = ['pelvisX', 'pelvisY', 'pelvisZ', 'spineX', 'spineY', 'spineZ', 'neckX', 'neckY', 'neckZ',
  'lSh', 'lShY', 'lShZ', 'lEl', 'lWr', 'rSh', 'rShY', 'rShZ', 'rEl', 'rWr',
  'lHip', 'lHipZ', 'lKn', 'lAn', 'rHip', 'rHipZ', 'rKn', 'rAn', 'bodyX', 'bodyY', 'lToe', 'rToe'];

export class Motion {
  constructor(hero) {
    this.hero = hero;
    this.g = {};
    this.ch = {};
    for (const k of KEYS) { this.g[k] = 0; this.ch[k] = { x: 0, v: 0 }; }
    this.phase = 0;
    this.name = '';
    this.since = 0;
    this.crouch = { x: 0, v: 0 };
    this.ikL = 0; this.ikR = 0;
    this.elL = -0.1; this.elR = -0.1;
    this.pose = {};
    this.swingVar = 0;
    this.leapVar = 0;
    this.amp = 1;
    this.lastStep = 0;
    this.clock = 0;
    this._shL = new THREE.Quaternion();
    this._shR = new THREE.Quaternion();
    this._grip = new THREE.Vector3();
  }

  // a landing pushes the body down into the legs; the spring brings it back up
  impact(v) { this.crouch.v += clamp(v * 0.35, 0, 9); this.landV = v; this.landAt = this.clock; }

  // is a captured move driving the whole body (rotation included) right now?
  _bakedMove(p) {
    const sk = this.hero.skin;
    if (!sk || !sk.ready || !sk.clips) return false;
    if (p.name === 'trick') return !!TRICKS[p.variant % TRICKS.length].clip;
    return p.name === 'roll';
  }

  _chase(k, target, dt, mode) {
    const s = this.ch[k];
    if (mode.f) {
      const w = TAU * mode.f, n = Math.max(1, Math.ceil(dt * 120)), h = dt / n;
      for (let i = 0; i < n; i++) { s.v += (w * w * (target - s.x) - 2 * mode.z * w * s.v) * h; s.x += s.v * h; }
    } else {
      const x = damp(s.x, target, mode.r, dt);
      s.v = clamp((x - s.x) / Math.max(dt, 1e-3), -25, 25);
      s.x = x;
    }
    return s.x;
  }

  // write a web-side/free-side pose onto left/right joints
  _usePose(p, side, k = 1) {
    const g = this.g, w = side > 0 ? 'l' : 'r', f = side > 0 ? 'r' : 'l', ws = side, fs = -side;
    const put = (n, v) => { g[n] = k >= 1 ? v : lerp(g[n], v, k); };
    put('spineX', p.sx); put('spineY', p.sy * side); put('spineZ', -p.sz * side);
    put('neckX', p.nx); put('neckY', p.ny * side);
    put(w + 'Hip', p.wH); put(w + 'HipZ', p.wZ * ws); put(w + 'Kn', p.wK); put(w + 'An', p.wA);
    put(f + 'Hip', p.fH); put(f + 'HipZ', p.fZ * fs); put(f + 'Kn', p.fK); put(f + 'An', p.fA);
    put(w + 'Sh', p.wS); put(w + 'ShZ', p.wSz * ws); put(w + 'El', p.wE);
    put(f + 'Sh', p.fS); put(f + 'ShZ', p.fSz * fs); put(f + 'El', p.fE);
  }

  _run(dt, p, wall) {
    const g = this.g, v = p.speed;
    const sprint = smooth(9, 17, v), run = smooth(1.5, 5, v);
    const stride = 1.15 + v * 0.27;
    const front = lerp(0.2, lerp(0.33, 0.37, sprint), run), back = lerp(-0.26, lerp(-0.36, -0.46, sprint), run);
    const prev = this.phase;
    this.phase = (this.phase + (v * dt) / stride) % 1;
    if (this.phase < prev) this.amp = 0.94 + Math.random() * 0.12; // no two strides alike
    const u = this.phase;
    const r = this._r || (this._r = {});
    r.duty = clamp((front - back) / stride, 0.1, 0.6);
    r.front = front; r.back = back; r.heel = lerp(0.6, lerp(0.8, 0.95, sprint), run);
    r.sprint = sprint; r.amp = this.amp * lerp(0.6, 1, run);
    r.D = p.planeD || STAND; r.slope = p.slope || 0;
    // the hips sink while a foot carries the weight and float between steps
    const step = (u * 2) % 1, down = Math.min(0.95, r.duty * 2);
    const fly = (1 - down) * (stride / 2) / Math.max(v, 1);
    const H = lerp(0.92, lerp(0.865, 0.835, sprint), run) - this.crouch.x * 0.3
      + (step < down ? -0.035 * Math.sin((Math.PI * step) / down) * run
        : 4 * ((step - down) / (1 - down)) * (1 - (step - down) / (1 - down)) * clamp(3.25 * fly * fly * 1.7, 0, 0.11));
    r.bodyY = g.bodyY = H - r.D - HIP_Y;
    runLeg(u, r, _leg); g.rHip = _leg.hip; g.rKn = _leg.kn; g.rAn = _leg.an; g.rToe = _leg.toe;
    runLeg(u + 0.5, r, _leg); g.lHip = _leg.hip; g.lKn = _leg.kn; g.lAn = _leg.an; g.lToe = _leg.toe;
    g.lHipZ = 0.03 - 0.045 * run; g.rHipZ = -g.lHipZ;
    if (Math.floor(u * 2) !== this.lastStep) { this.lastStep = Math.floor(u * 2); p.step = true; }

    // the right thigh leads at about 0.73 of its cycle; hips and shoulders wind against each other
    const lead = Math.cos(TAU * (u - 0.73));
    const arm = Math.cos(TAU * (u - 0.71));
    g.pelvisY = 0.16 * lead * run;
    g.pelvisZ = 0.05 * Math.sin(TAU * (u - 0.02));
    const twist = -(0.2 + 0.14 * sprint) * lead * run;
    g.spineY = twist - g.pelvisY;
    g.spineZ = -0.05 * Math.sin(TAU * (u - 0.02));
    const lean = 0.06 + 0.16 * run + 0.24 * sprint + 0.03 * Math.cos(TAU * u * 2);
    g.spineX = lean;
    g.neckX = -(lean * 0.75 + (p.slope || 0) * 0.8);
    g.neckY = -(g.spineY + g.pelvisY) * 0.85;
    const range = 0.35 + 0.45 * run + 0.4 * sprint;
    const swingArm = (a) => -range * (a > 0 ? a * 0.95 : a * 1.15) + 0.1;
    const elbow = (a) => -(0.5 + 0.95 * run + 0.5 * run * Math.max(0, a) - 0.35 * sprint * Math.max(0, -a));
    g.lSh = swingArm(arm); g.rSh = swingArm(-arm);
    g.lEl = elbow(arm); g.rEl = elbow(-arm);
    g.lShZ = 0.16 + 0.05 * run; g.rShZ = -g.lShZ;
    g.lShY = -0.3 * Math.max(0, arm) * run; g.rShY = 0.3 * Math.max(0, -arm) * run; // hands drive toward the midline
    if (wall) {
      const ws = p.wallSide || 0; // +1: the wall's uphill side is on the hero's left
      if (ws) {
        // side run: the downhill arm swings wide for balance, the uphill arm reaches along
        const hi = ws > 0 ? 'r' : 'l', lo = ws > 0 ? 'l' : 'r', hs = hi === 'l' ? 1 : -1;
        g[lo + 'ShZ'] = -hs * 0.75; g[lo + 'Sh'] = g[lo + 'Sh'] * 0.6; g[lo + 'El'] = -0.7;
        g[hi + 'ShZ'] = hs * 0.95; g[hi + 'Sh'] = g[hi + 'Sh'] * 0.6; g[hi + 'El'] = -0.55;
        g.spineZ += ws * 0.12; g.neckZ = ws * 0.22;
      } else {
        // straight up: hands pull at the wall like a sprint climb
        g.lSh = -1.55 - 0.75 * arm; g.rSh = -1.55 + 0.75 * arm;
        g.lEl = -0.75 + 0.35 * arm; g.rEl = -0.75 - 0.35 * arm;
        g.lShZ = 0.35; g.rShZ = -0.35; g.lShY = g.rShY = 0;
      }
    }
    this.sprint = sprint;
  }

  // both feet planted, hips at height H
  _stand(H, lA, rA, p, lHeel = 0, rHeel = 0) {
    const g = this.g, D = p.planeD || STAND, sl = p.slope || 0;
    g.bodyY = H - D - HIP_Y;
    plant(lA, lHeel, D, sl, g.bodyY, _leg); g.lHip = _leg.hip; g.lKn = _leg.kn; g.lAn = _leg.an; g.lToe = _leg.toe;
    plant(rA, rHeel, D, sl, g.bodyY, _leg); g.rHip = _leg.hip; g.rKn = _leg.kn; g.rAn = _leg.an; g.rToe = _leg.toe;
  }

  /**
   * p: { name, speed, vy, t, hand, slope, planeD, wallSide, swingPhase, charge,
   *      ikL/ikR: world target for that hand, variant, fall, dive, shoot }
   */
  update(dt, p) {
    const g = this.g, hero = this.hero, J = hero.j, side = p.hand;
    this.clock += dt;
    const c = this.clock;
    if (p.name !== this.name) {
      if (p.name === 'swing') this.swingVar = p.swingVar ?? 0;
      if (p.name === 'air') this.leapVar = p.leapVar ?? 0;
      this.name = p.name;
      this.since = 0;
    }
    this.since += dt;
    for (const k of KEYS) g[k] = 0;
    p.step = false;
    let mode = { r: 14 };
    let twoHands = false;
    let webEl = -0.1;

    { // crouch spring, shared by landings and charged jumps
      const s = this.crouch, want = p.charge || 0, n = Math.max(1, Math.ceil(dt * 120)), h = dt / n;
      for (let i = 0; i < n; i++) { s.v += (210 * (want - s.x) - 20 * s.v) * h; s.x = clamp(s.x + s.v * h, -0.1, 1.15); }
    }
    const cr = this.crouch.x;

    switch (p.name) {
      case 'idle': {
        const b = Math.sin(c * 1.7), sway = Math.sin(c * 0.6);
        this._stand(0.925 - 0.42 * cr, 0.16, -0.02 + 0.06 * cr, p, 0, 0.25 * cr);
        g.lHipZ = 0.1 + 0.2 * cr; g.rHipZ = -0.1 - 0.2 * cr;
        g.pelvisZ = 0.02 * sway; g.spineZ = -0.025 * sway;
        g.spineX = 0.05 + b * 0.014 + 0.75 * cr; g.neckX = -0.04 - 0.6 * cr; g.neckY = 0.14 * Math.sin(c * 0.37);
        g.lSh = 0.04 + 0.75 * cr; g.rSh = 0.08 + 0.75 * cr; g.lShZ = 0.17 + b * 0.012 + 0.25 * cr; g.rShZ = -0.17 - b * 0.012 - 0.25 * cr;
        g.lEl = -0.32; g.rEl = -0.36;
        mode = { r: 14 };
        break;
      }
      case 'run':
      case 'wall-run':
        this._run(dt, p, p.name === 'wall-run');
        // ease into the cycle, then follow it exactly so planted feet stay planted
        mode = { r: lerp(16, 90, smooth(0.02, 0.2, this.since)) };
        break;
      case 'skid': {
        this._stand(0.68, 0.62, 0.22, p, -0.15, 0.25);
        g.lHipZ = 0.12; g.rHipZ = -0.2;
        g.pelvisY = -0.35; g.spineY = 0.1; g.spineX = 0.4; g.neckX = -0.05; g.neckY = 0.25;
        g.lSh = -0.5; g.lShZ = 0.7; g.lEl = -0.6; g.rSh = 0.7; g.rShZ = -0.75; g.rEl = -0.4;
        mode = { r: 16 };
        break;
      }
      case 'air': {
        const fall = p.fall || 0, dive = p.dive || 0, wind = smooth(8, 40, p.speed);
        const f1 = Math.sin(c * 9.5), f2 = Math.sin(c * 7.3 + 1.1), f3 = Math.sin(c * 11.7 + 2.3);
        this._usePose(LEAP[this.leapVar % LEAP.length], side);
        // reach up for the next line as the rise runs out
        const reach = smooth(0.3, 0.75, p.reach || 0) * (1 - dive);
        if (reach > 0) {
          const w = side > 0 ? 'l' : 'r';
          g[w + 'Sh'] = lerp(g[w + 'Sh'], -2.5, reach); g[w + 'ShZ'] = lerp(g[w + 'ShZ'], 0.3 * side, reach); g[w + 'El'] = lerp(g[w + 'El'], -0.5, reach);
        }
        // falling: belly-down, arms and legs spread on the wind
        const k = fall * (1 - dive);
        if (k > 0) {
          const L = (n, v) => { g[n] = lerp(g[n], v, k); };
          L('spineX', -0.34); L('spineY', 0); L('spineZ', 0); L('neckX', -0.5);
          L('lHip', 0.28 + 0.06 * f1 * wind); L('lKn', 0.85 + 0.14 * f2 * wind); L('lHipZ', 0.26); L('lAn', 0.6);
          L('rHip', 0.34 + 0.06 * f3 * wind); L('rKn', 1.1 + 0.14 * f1 * wind); L('rHipZ', -0.26); L('rAn', 0.6);
          L('lSh', -0.75 + 0.08 * f3 * wind); L('lShZ', 1.3 + 0.07 * f1 * wind); L('lEl', -0.75 + 0.1 * f2 * wind);
          L('rSh', -0.75 + 0.08 * f2 * wind); L('rShZ', -1.3 - 0.07 * f3 * wind); L('rEl', -0.75 + 0.1 * f1 * wind);
        }
        if (dive > 0) {
          // head-first arrow: arms pinned back, toes pointed, trembling with speed
          const L = (n, v) => { g[n] = lerp(g[n], v, dive); };
          const q = 0.025 * wind;
          L('spineX', -0.08); L('spineY', 0); L('spineZ', 0.02 * f1); L('neckX', -0.55);
          L('lHip', 0.06 + q * f1); L('lKn', 0.08 + q * f2); L('lHipZ', 0.015); L('lAn', 1.0);
          L('rHip', 0.02 + q * f3); L('rKn', 0.28 + q * f1); L('rHipZ', -0.015); L('rAn', 1.0);
          L('lSh', 0.42 + q * f2); L('lShZ', 0.3); L('lEl', -0.12); L('rSh', 0.42 + q * f3); L('rShZ', -0.3); L('rEl', -0.12);
        }
        mode = { f: 2.1 + 1.3 * Math.max(k, dive), z: 0.72 };
        break;
      }
      case 'webzip': {
        // both lines out, then haul the body through between the arms
        const pull = smooth(0.1, 0.34, p.t);
        g.spineX = lerp(0.3, -0.25, pull); g.neckX = lerp(-0.3, -0.35, pull);
        g.lHip = lerp(-0.7, 0.4, pull); g.lKn = lerp(1.2, 0.35, pull); g.rHip = lerp(-0.4, 0.55, pull); g.rKn = lerp(1.0, 0.75, pull);
        g.lAn = g.rAn = 0.7; g.lHipZ = 0.05; g.rHipZ = -0.05;
        g.lSh = 0.75; g.rSh = 0.75; g.lShZ = 0.35; g.rShZ = -0.35; g.lEl = g.rEl = -0.35;
        webEl = lerp(-0.05, -1.5, pull);
        mode = { f: 4.2, z: 0.8 };
        break;
      }
      case 'swing': {
        const ph = clamp(p.swingPhase || 0, -1, 1);
        const pose = samplePose(SWING[this.swingVar % SWING.length], ph, this.pose);
        this._usePose(pose, side);
        twoHands = this.swingVar % SWING.length === 2 && this.since > 0.12 && ph < 0.85;
        webEl = pose.wE;
        // legs shiver in the wind at speed
        const q = 0.05 * smooth(18, 45, p.speed);
        g.lKn += q * Math.sin(c * 10.3); g.rKn += q * Math.sin(c * 8.7 + 2);
        g.lHip += q * 0.6 * Math.sin(c * 7.9 + 1); g.rHip += q * 0.6 * Math.sin(c * 9.1);
        mode = { f: lerp(3.2, 2.2, smooth(0, 0.3, this.since)), z: 0.68 };
        break;
      }
      case 'zip': {
        const go = smooth(0.05, 0.25, p.t);
        g.spineX = lerp(0.25, -0.12, go); g.neckX = -0.4;
        g.lHip = lerp(-0.9, 0.22, go); g.lKn = lerp(1.4, 0.25, go); g.rHip = lerp(-0.6, 0.35, go); g.rKn = lerp(1.2, 0.6, go);
        g.lAn = g.rAn = 0.85; g.lHipZ = 0.04; g.rHipZ = -0.04;
        // just before arriving: feet come through first
        const arr = 1 - smooth(4, 15, p.dist ?? 99);
        g.lHip = lerp(g.lHip, -1.5, arr); g.rHip = lerp(g.rHip, -1.25, arr); g.lKn = lerp(g.lKn, 1.6, arr); g.rKn = lerp(g.rKn, 1.3, arr); g.spineX = lerp(g.spineX, 0.35, arr);
        webEl = lerp(-0.05, -0.7, go);
        mode = { f: 3.4, z: 0.8 };
        break;
      }
      case 'perch': {
        // low crouch on the edge, one hand down, weight on the toes
        const b = Math.sin(c * 1.6);
        this._stand(0.4 + 0.008 * b + 0.12 * cr, 0.2, 0.1, p, 0.35, 0.5);
        g.lHipZ = 0.5; g.rHipZ = -0.55;
        g.spineX = 0.7 + 0.015 * b; g.neckX = -0.55; g.neckY = 0.18 * Math.sin(c * 0.5);
        g.lSh = -0.75; g.lShZ = 0.28; g.lEl = -0.75;
        g.rSh = -1.0; g.rShZ = 0.12; g.rEl = -0.12;
        mode = { f: 3.2, z: 0.75 };
        break;
      }
      case 'wall-cling': {
        g.lSh = -2.5; g.rSh = -1.9; g.lShZ = 0.45; g.rShZ = -0.6; g.lEl = -0.7; g.rEl = -1.0;
        g.lHip = -1.45; g.rHip = -0.75; g.lKn = 1.9; g.rKn = 1.45; g.lHipZ = 0.5; g.rHipZ = -0.4; g.lAn = 0.1; g.rAn = 0.2;
        g.spineX = 0.15 + 0.02 * Math.sin(c * 1.6); g.neckX = -0.35; g.neckY = 0.5 * Math.sin(c * 0.6);
        mode = { f: 3.2, z: 0.75 };
        break;
      }
      case 'roll': {
        this._usePose(TRICKS[0].pose, side);
        g.bodyY = -0.42 * Math.sin(Math.PI * clamp(p.t, 0.08, 0.92));
        mode = { r: 24 };
        break;
      }
      case 'trick': {
        const tr = TRICKS[p.variant % TRICKS.length];
        this._usePose(tr.pose, side);
        // open up before the end so the exit reads as controlled
        const open = smooth(0.72, 1, p.t);
        if (open > 0) this._usePose(LEAP[1], side, open * 0.8);
        mode = { f: 4.2, z: 0.85 };
        break;
      }
      case 'slide':
      case 'slide-out': {
        // the skinned body plays the baked slide clip on top (see _skin);
        // this is the pose under it, and all the mannequin gets
        const baked = hero.skin && hero.skin.ready && hero.skin.clips;
        const k = p.name === 'slide' ? smooth(0, 0.18, p.t) : 1 - smooth(0.1, 0.45, p.t);
        this._stand(0.925, 0.16, -0.02, p);
        if (!baked) {
          const L = (n, v) => { g[n] = lerp(g[n], v, k); };
          L('bodyY', -0.52); L('spineX', -0.55); L('neckX', 0.45);
          L('lHip', -1.35); L('lKn', 0.12); L('lAn', 0.3); L('rHip', -0.55); L('rKn', 1.7); L('rAn', 0.2);
          L('lSh', -0.9); L('lShZ', 0.55); L('lEl', -0.6); L('rSh', 0.55); L('rShZ', -0.65); L('rEl', -0.15);
        }
        mode = { r: 18 };
        break;
      }
      case 'heroland': {
        // one knee and one fist down, other arm thrown back
        this._stand(0.46, 0.3, -0.28, p, 0, 1.0);
        g.lHipZ = 0.22; g.rHipZ = -0.18;
        g.spineX = 0.72; g.spineY = 0.2; g.neckX = -0.5 + 0.35 * (1 - smooth(0.25, 0.5, p.t));
        g.rSh = -0.95; g.rShZ = -0.08; g.rEl = -0.08;
        g.lSh = 0.85; g.lShZ = 1.0; g.lEl = -0.2;
        mode = { r: 24 };
        break;
      }
    }

    // ---- joints ----
    const C = (k, m = mode) => this._chase(k, g[k], dt, m);
    J.pelvis.rotation.set(C('pelvisX'), C('pelvisY'), C('pelvisZ'));
    J.spine.rotation.set(C('spineX'), C('spineY'), C('spineZ'));
    J.neck.rotation.set(C('neckX'), C('neckY'), C('neckZ'));
    for (const [l, s] of [[J.legL, 'l'], [J.legR, 'r']]) {
      l.hip.rotation.set(C(s + 'Hip'), 0, C(s + 'HipZ'));
      l.kn.rotation.x = Math.max(0, C(s + 'Kn'));
      l.an.rotation.x = C(s + 'An');
    }
    hero.body.position.set(C('bodyX'), C('bodyY'), 0);

    // ---- spins ----
    const baked = this._bakedMove(p);
    if (baked) {
      const br = hero.body.rotation;
      br.set(0, 0, 0);
    } else if (p.name === 'roll') hero.body.rotation.set(p.t * TAU, 0, 0);
    else if (p.name === 'trick') {
      const tr = TRICKS[p.variant % TRICKS.length];
      const a = trickSpin(clamp(p.t, 0, 1)) * TAU * tr.turns * (tr.axis === 'x' ? 1 : side);
      hero.body.rotation.set(tr.axis === 'x' ? a : 0, tr.axis === 'y' ? a : 0, tr.axis === 'z' ? a : 0);
    } else {
      const near = (a) => { a %= TAU; return a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a; };
      const br = hero.body.rotation;
      br.set(damp(near(br.x), 0, 16, dt), damp(near(br.y), 0, 16, dt), damp(near(br.z), 0, 16, dt));
    }

    // ---- arms: pose, then blend onto a target when a hand is holding or firing a line ----
    let tL = p.ikL, tR = p.ikR, eL = webEl, eR = webEl;
    if (twoHands && p.handPos) {
      // the second hand takes the same line just below the first
      const t = side > 0 ? tL : tR;
      if (t) { this._grip.copy(t); if (side > 0) tR = this._grip; else tL = this._grip; }
    }
    if (p.shoot) {
      const e = -0.9 * smooth(0.35, 1, p.shoot.t);
      if (p.shoot.side > 0) { tL = p.shoot.target; eL = e; } else { tR = p.shoot.target; eR = e; }
    }
    const fast = p.shoot ? 34 : 22;
    this.ikL = damp(this.ikL, tL ? 1 : 0, tL ? fast : 9, dt);
    this.ikR = damp(this.ikR, tR ? 1 : 0, tR ? fast : 9, dt);
    this._arm(J.armL, 'l', 1, tL, this.ikL, eL, this._shL, dt, mode);
    this._arm(J.armR, 'r', -1, tR, this.ikR, eR, this._shR, dt, mode);

    this._skin(dt, p, !!tL, !!tR);
  }

  _arm(a, s, side, target, w, el, mem, dt, mode) {
    const C = (k) => this._chase(s + k, this.g[s + k], dt, mode);
    _q.setFromEuler(_e.set(C('Sh'), C('ShY'), C('ShZ')));
    const fkEl = C('El');
    const keep = side > 0 ? 'elL' : 'elR';
    if (target) {
      this[keep] = damp(this[keep], el, 18, dt);
      aimShoulder(a, side, target, this[keep], mem);
    }
    a.sh.quaternion.copy(w > 0.002 ? _q.slerp(mem, w) : _q);
    a.el.rotation.set(Math.min(0.05, lerp(fkEl, this[keep], w)), 0, 0);
    a.wr.rotation.x = damp(a.wr.rotation.x, target ? 0 : -0.12, 14, dt);
  }

  // the things only the skinned body has: shoulder blades, toes and fingers
  _skin(dt, p, holdL, holdR) {
    const sk = this.hero.skin;
    if (!sk || !sk.ready) return;
    const J = this.hero.j;
    const lift = (a) => { // how far the upper arm is raised above horizontal, 0..1
      _v.set(0, -1, 0).applyQuaternion(a.sh.quaternion);
      return { up: clamp(_v.y * 0.5 + 0.35, 0, 0.5), fw: clamp(_v.z * 0.2, -0.14, 0.22) };
    };
    const l = lift(J.armL), r = lift(J.armR);
    sk.shrug.lF = damp(sk.shrug.lF, l.fw, 20, dt); sk.shrug.rF = damp(sk.shrug.rF, r.fw, 20, dt);
    sk.shrug.lU = damp(sk.shrug.lU, l.up, 20, dt); sk.shrug.rU = damp(sk.shrug.rU, r.up, 20, dt);
    sk.toe.l = damp(sk.toe.l, this.g.lToe, 40, dt); sk.toe.r = damp(sk.toe.r, this.g.rToe, 40, dt);
    const running = p.name === 'run' || p.name === 'wall-run';
    const relax = running ? 0.7 - 0.6 * (this.sprint || 0) : p.name === 'air' ? 0.4 : p.name === 'perch' || p.name === 'heroland' ? 0.15 : 0.35;
    const fire = p.shoot ? p.shoot.side : 0;
    sk.grip.l = damp(sk.grip.l, fire > 0 ? 0.15 : holdL ? 1.05 : relax, 16, dt);
    sk.grip.r = damp(sk.grip.r, fire < 0 ? 0.15 : holdR ? 1.05 : relax, 16, dt);
    // baked clips over the procedural pose
    let ov = null;
    const side = p.hand > 0 ? 'l' : 'r';
    const fade = (t, d, i = 0.08, o = 0.25) => smooth(0, i, t) * (1 - smooth(d - o, d, t));
    const has = (n) => sk.clips && sk.clips.has(n);
    if (p.name === 'slide') ov = { name: 'slide_in', t: 0.22 + p.t, w: smooth(0, 0.12, p.t) };
    else if (p.name === 'slide-out') ov = { name: 'slide_out', t: p.t, w: 1 - smooth(0.3, 0.45, p.t) };
    else if (p.name === 'trick') {
      const tr = TRICKS[p.variant % TRICKS.length];
      if (tr.clip) {
        const name = tr.clip.endsWith('_') ? tr.clip + side : tr.clip;
        const t = clamp(p.t, 0, 1);
        ov = { name, t: tr.a + (tr.b - tr.a) * t, w: smooth(0, 0.07, t) * (1 - smooth(0.86, 1, t)), air: true };
      }
    } else if (p.name === 'roll') {
      ov = { name: 'roll', t: 0.06 + 0.6 * clamp(p.t, 0, 1), w: 1 - smooth(0.85, 1, p.t) };
    } else if (p.name === 'idle' && !p.charge) {
      // just landed: soak it up with a real landing; then breathe, and now and then fold the arms
      const since = this.clock - (this.landAt ?? -99), hard = (this.landV || 0) > 12;
      const land = hard ? 'land_hard' : 'land';
      const arms = holdL || holdR || p.shoot ? ARMS_OFF : null;
      const list = [];
      const idleW = smooth(0.15, 0.6, this.since);
      if (has('idle')) list.push({ name: 'idle', t: this.clock, w: idleW, mask: arms });
      // fold the arms after standing a while, let go again later (repeats every 16 s)
      const cyc = (this.since - 6) % 16;
      if (this.since > 6 && has('idle_fold') && !arms) list.push({ name: 'idle_fold', t: this.clock, w: smooth(0, 0.8, cyc) * (1 - smooth(9, 9.8, cyc)) });
      // only straight off a landing (not after a roll or a hero landing)
      if ((this.landV || 0) > 7 && since < 1.25 && since - this.since < 0.15 && has(land)) {
        const d = sk.clips.clips[land].dur;
        list.push({ name: land, t: since, w: fade(since, Math.min(d, 1.25), 0.05, 0.4), mask: arms });
      }
      ov = list.length ? list : null;
    }
    sk.overlay = ov;
    sk.update();
  }
}
