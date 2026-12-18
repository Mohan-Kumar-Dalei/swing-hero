// Real human body for TOOFAN.
//
// The base mesh is Quaternius' CC0 "Superhero_Male_FullBody". It is about 12.5k
// triangles, with a humanoid rig and a sculpted normal map. The procedural hero
// in hero.js still does all the animating (gait curves, IK, flips). Every
// frame, its joint rotations are retargeted onto the skinned bones:
//
//   boneWorld = procJointWorld * C * boneBindWorld
//
// where C bends the T-pose bind limbs into the procedural rest pose (arms down).
// The suit is painted in the shader from the bind-pose position and normal:
// gloves, boots, chest plate, belt and amber seams. Nothing about it depends
// on the model's own textures, apart from the anatomy normal map.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HERO } from './config.js';
import { BONES, newPose, mixPose } from './clips.js';
import { Rig } from './rig.js';

const C = HERO.colors;
const FINGERS = ['index', 'middle', 'ring', 'pinky'];
const AX_Y = new THREE.Vector3(0, 1, 0);
const AX_Z = new THREE.Vector3(0, 0, 1);

export class SkinBody {
  constructor(hero) {
    this.hero = hero;
    this.ready = false;
    this.grip = { l: 0.3, r: 0.3 };
    this.shrug = { lF: 0, lU: 0, rF: 0, rU: 0 };
    this.toe = { l: 0, r: 0 };
  }

  async load(url) {
    const gltf = await new GLTFLoader().loadAsync(url);
    const hero = this.hero;
    const J = hero.j;
    const holder = (this.holder = new THREE.Group());
    holder.add(gltf.scene);
    holder.updateMatrixWorld(true);

    let body = null;
    gltf.scene.traverse((o) => {
      if (o.isSkinnedMesh && o.geometry.attributes.position.count > 3000) body = o;
      else if (o.isMesh) o.visible = false; // eyes / eyebrows sit under the mask
    });
    this.mesh = body;
    const bones = body.skeleton.bones;
    const byName = (this.bones = {});
    for (const b of bones) byName[b.name] = b;

    // --- bind pose, in holder space ---
    const bindQ = new Map(), bindP = new Map(), bindLocalQ = new Map();
    for (const b of bones) {
      bindQ.set(b, b.getWorldQuaternion(new THREE.Quaternion()));
      bindP.set(b, b.getWorldPosition(new THREE.Vector3()));
      bindLocalQ.set(b, b.quaternion.clone());
    }
    const P = (n) => bindP.get(byName[n]);
    this.rig = new Rig(byName);
    this.core = BONES.map((n) => byName[n]);
    this.coreSet = new Set(this.core);
    this.pelvis0 = byName.pelvis.position.clone();

    // which side is the character's left? (proc armL sits at +x)
    const flip = P('upperarm_l').x < 0;
    const side = (s) => (flip ? (s === 'l' ? 'r' : 'l') : s);

    // --- size + place the body so its feet land where the procedural feet are ---
    const restPos = (o) => {
      const v = new THREE.Vector3();
      for (let n = o; n && n !== hero.body; n = n.parent) v.add(n.position);
      return v;
    };
    const procHip = restPos(J.legL.hip).add(restPos(J.legR.hip)).multiplyScalar(0.5);
    const procSole = restPos(J.legL.an).y - 0.077;
    const procLeg = procHip.y - procSole;
    const modelHip = P('thigh_l').clone().add(P('thigh_r')).multiplyScalar(0.5);
    const s = (this.scale = procLeg / modelHip.y);
    holder.scale.setScalar(s);
    holder.position.set(procHip.x - modelHip.x * s, procHip.y - modelHip.y * s, procHip.z - modelHip.z * s);

    // --- retarget table ---
    const map = [
      ['pelvis', J.pelvis], ['spine_02', J.spine], ['neck_01', J.neck], ['Head', J.head],
      [`upperarm_${side('l')}`, J.armL.sh], [`lowerarm_${side('l')}`, J.armL.el], [`hand_${side('l')}`, J.armL.wr],
      [`upperarm_${side('r')}`, J.armR.sh], [`lowerarm_${side('r')}`, J.armR.el], [`hand_${side('r')}`, J.armR.wr],
      [`thigh_${side('l')}`, J.legL.hip], [`calf_${side('l')}`, J.legL.kn], [`foot_${side('l')}`, J.legL.an],
      [`thigh_${side('r')}`, J.legR.hip], [`calf_${side('r')}`, J.legR.kn], [`foot_${side('r')}`, J.legR.an],
    ];
    this.proc = new Map();
    for (const [n, j] of map) if (byName[n]) this.proc.set(byName[n], j);

    // C: bend the T-pose limb so it points the way the procedural limb rests
    const corr = new Map();
    const limb = [['upperarm', 'lowerarm'], ['lowerarm', 'hand'], ['thigh', 'calf'], ['calf', 'foot']];
    for (const sd of ['l', 'r']) {
      for (const [a, b] of limb) {
        const ba = byName[`${a}_${sd}`], bb = byName[`${b}_${sd}`];
        const pj = this.proc.get(ba), pc = this.proc.get(bb);
        const dm = bindP.get(bb).clone().sub(bindP.get(ba)).normalize();
        const dp = restPos(pc).sub(restPos(pj)).normalize();
        corr.set(ba, new THREE.Quaternion().setFromUnitVectors(dm, dp));
      }
      corr.set(byName[`hand_${sd}`], corr.get(byName[`lowerarm_${sd}`]));
      corr.set(byName[`foot_${sd}`], corr.get(byName[`calf_${sd}`]));
    }
    this.restQ = new Map();
    for (const b of this.proc.keys()) this.restQ.set(b, (corr.get(b) || new THREE.Quaternion()).clone().multiply(bindQ.get(b)));
    this.restQ.set(byName.spine_01, bindQ.get(byName.spine_01).clone());

    // finger curl axes (palm faces -Y in the T-pose)
    this.curl = [];
    for (const sd of ['l', 'r']) {
      for (const f of [...FINGERS, 'thumb']) {
        for (let k = 1; k <= 3; k++) {
          const b = byName[`${f}_0${k}_${sd}`], c = byName[`${f}_0${k + 1}_${sd}`] || byName[`${f}_0${k + 1}_leaf_${sd}`];
          if (!b || !c) continue;
          const dir = bindP.get(c).clone().sub(bindP.get(b)).normalize();
          const axisW = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, -1, 0)).normalize();
          if (f === 'thumb') axisW.crossVectors(dir, new THREE.Vector3(0, -1, 0)).normalize().lerp(new THREE.Vector3(0, 0, 0), 0).add(new THREE.Vector3(0, sd === 'l' ? 1 : -1, 0).multiplyScalar(0.0)).normalize();
          const axisL = axisW.applyQuaternion(bindQ.get(b).clone().invert());
          const amt = f === 'thumb' ? [0.25, 0.55, 0.45][k - 1] : [1.0, 1.25, 0.8][k - 1];
          this.curl.push({ b, axisL, amt, side: sd === side('l') ? 'l' : 'r' });
        }
      }
    }
    this.curlMap = new Map(this.curl.map((c) => [c.b, c]));
    this.clavL = byName[`clavicle_${side('l')}`];
    this.clavR = byName[`clavicle_${side('r')}`];
    this.ballL = byName[`ball_${side('l')}`];
    this.ballR = byName[`ball_${side('r')}`];
    this.handL = byName[`middle_01_${side('l')}`];
    this.handR = byName[`middle_01_${side('r')}`];

    // bones in parent-first order
    const depth = (b) => { let d = 0; for (let n = b; n.parent && n.parent.isBone; n = n.parent) d++; return d; };
    this.order = [...bones].sort((a, b) => depth(a) - depth(b));
    this.bindLocalQ = bindLocalQ;
    this.staticParentQ = new Map();
    for (const b of bones) if (!(b.parent && b.parent.isBone)) this.staticParentQ.set(b, b.parent.getWorldQuaternion(new THREE.Quaternion()));
    this.worldQ = new Map(bones.map((b) => [b, new THREE.Quaternion()]));

    // --- suit material ---
    const old = body.material;
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.05,
      normalMap: old.normalMap || null,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: old.roughnessMap || null,
    });
    const ankle = P('foot_l').y, wrist = Math.abs(P('hand_l').x), pelvisY = P('pelvis').y;
    const neckY = P('neck_01').y, chestY = P('spine_03').y;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uSuit = { value: new THREE.Color(C.suit) };
      sh.uniforms.uPanel = { value: new THREE.Color(C.panel) };
      sh.uniforms.uGlow = { value: new THREE.Color(C.glow).multiplyScalar(2.2) };
      sh.uniforms.uDims = { value: new THREE.Vector4(ankle, wrist, pelvisY, neckY) };
      sh.uniforms.uChest = { value: chestY };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vBindP;\nvarying vec3 vBindN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBindP = position;\nvBindN = normal;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec3 vBindP;
varying vec3 vBindN;
uniform vec3 uSuit, uPanel, uGlow;
uniform vec4 uDims;
uniform float uChest;
float band(float x, float c, float w) { return 1.0 - smoothstep(w * 0.5, w, abs(x - c)); }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
vec3 bp = vBindP; vec3 bn = normalize(vBindN);
float ax = abs(bp.x);
float ankle = uDims.x, wrist = uDims.y, pelvis = uDims.z, neck = uDims.w;
float isArm = step(0.24, ax) * step(neck - 0.3, bp.y);
float isLeg = step(bp.y, pelvis - 0.05);
float boot = isLeg * (1.0 - smoothstep(ankle + 0.24, ankle + 0.26, bp.y));
float glove = isArm * smoothstep(wrist - 0.01, wrist + 0.01, ax);
float gaunt = isArm * smoothstep(wrist - 0.16, wrist - 0.14, ax) * (1.0 - glove);
float chest = (1.0 - isArm) * step(0.0, bp.z) * smoothstep(0.2, 0.17, ax)
  * smoothstep(uChest - 0.12, uChest - 0.1, bp.y) * (1.0 - smoothstep(uChest + 0.12, uChest + 0.14, bp.y));
float headP = smoothstep(neck + 0.06, neck + 0.08, bp.y) * step(0.02, bp.z) * (1.0 - smoothstep(neck + 0.15, neck + 0.17, bp.y)); // jaw guard
float panel = max(max(boot, glove), max(max(gaunt, chest * 0.85), headP));
// amber lines: outer leg, top of the arm (outer once it hangs), torso sides, belt, cuffs
float seam = 0.0;
seam += isLeg * smoothstep(0.035, 0.02, abs(bn.z)) * step(0.6, bn.x * sign(bp.x)) * step(ankle + 0.26, bp.y);
seam += isArm * smoothstep(0.035, 0.02, abs(bn.z)) * step(0.6, bn.y) * step(ax, wrist - 0.16);
seam += (1.0 - isArm) * (1.0 - isLeg) * smoothstep(0.035, 0.02, abs(bn.z)) * step(0.6, abs(bn.x)) * step(pelvis + 0.1, bp.y) * step(bp.y, uChest + 0.1);
seam += (1.0 - isArm) * band(bp.y, pelvis + 0.07, 0.012) * step(bp.y, pelvis + 0.2);
seam += isLeg * band(bp.y, ankle + 0.25, 0.01);
seam += isArm * band(ax, wrist - 0.15, 0.01);
seam = clamp(seam, 0.0, 1.0);
vec3 base = mix(uSuit, uPanel, panel);
diffuseColor.rgb = mix(base, vec3(0.05), seam);
vGlowAmt = seam;`)
        .replace('void main() {', 'float vGlowAmt = 0.0;\nvoid main() {')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uGlow * vGlowAmt;')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.32, panel);');
    };
    mat.customProgramCacheKey = () => 'toofan-suit-1';
    body.material = mat;
    body.castShadow = true;
    body.receiveShadow = false;
    body.frustumCulled = false;
    this.mat = mat;

    // --- accessories that make it TOOFAN: goggles, emblem, spool ---
    const pos = body.geometry.attributes.position;
    const surfZ = (x, y, r, back = false) => {
      let best = back ? Infinity : -Infinity;
      for (let i = 0; i < pos.count; i++) {
        const dx = pos.getX(i) - x, dy = pos.getY(i) - y;
        if (dx * dx + dy * dy > r * r) continue;
        const z = pos.getZ(i);
        best = back ? Math.min(best, z) : Math.max(best, z);
      }
      return best;
    };
    const glowM = hero.mats.glow, visorM = hero.mats.visor, panelM = new THREE.MeshStandardMaterial({ color: C.panel, roughness: 0.3, metalness: 0.4 });
    const attach = (bone, obj, p, q = new THREE.Quaternion()) => {
      const m = new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1));
      const bw = new THREE.Matrix4().compose(bindP.get(bone), bindQ.get(bone), new THREE.Vector3(1, 1, 1));
      m.premultiply(bw.invert());
      m.decompose(obj.position, obj.quaternion, obj.scale);
      bone.add(obj);
      obj.traverse((o) => { if (o.isMesh) o.castShadow = false; });
    };
    // goggles: angled lenses across the eyes
    const eyes = gltf.scene.getObjectByName('Eyes') || null;
    let eyeY = 1.705;
    if (eyes && eyes.geometry) { eyes.geometry.computeBoundingBox(); eyeY = (eyes.geometry.boundingBox.min.y + eyes.geometry.boundingBox.max.y) / 2; }
    for (const sx of [1, -1]) {
      const x = 0.034 * sx;
      const z = surfZ(x, eyeY, 0.012) - 0.004;
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.024, 18, 10), visorM);
      lens.scale.set(1.35, 0.62, 0.38);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.0035, 5, 20), panelM);
      rim.scale.set(1.38, 0.68, 1);
      const g = new THREE.Group(); g.add(lens, rim);
      attach(byName.Head, g, new THREE.Vector3(x, eyeY, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.32 * sx, -0.25 * sx)));
    }
    // chest emblem: the storm bolt
    const bolt = new THREE.Shape();
    bolt.moveTo(0.015, 0.06); bolt.lineTo(-0.04, -0.005); bolt.lineTo(-0.002, -0.005); bolt.lineTo(-0.018, -0.065);
    bolt.lineTo(0.042, 0.01); bolt.lineTo(0.004, 0.01); bolt.lineTo(0.03, 0.06); bolt.closePath();
    const emblem = new THREE.Mesh(new THREE.ShapeGeometry(bolt), glowM);
    emblem.scale.setScalar(0.9);
    attach(byName.spine_03, emblem, new THREE.Vector3(0, chestY, surfZ(0, chestY, 0.02) + 0.004));
    // back spool
    const spool = new THREE.Group();
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.14, 16), panelM); cyl.rotation.z = Math.PI / 2;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.051, 0.007, 6, 20), glowM); ring.rotation.y = Math.PI / 2;
    spool.add(cyl, ring);
    attach(byName.spine_03, spool, new THREE.Vector3(0, chestY + 0.02, surfZ(0, chestY + 0.02, 0.03, true) - 0.04));
    // head fin
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.022, 0.15), glowM);
    let top = 0; for (let i = 0; i < pos.count; i++) top = Math.max(top, pos.getY(i));
    attach(byName.Head, fin, new THREE.Vector3(0, top - 0.004, -0.01));

    // hide the procedural mannequin, keep its joints (they drive everything)
    for (const k of ['pelvis']) J[k].traverse((o) => { if (o.isMesh) o.visible = false; });
    this._addShoes(body, bindP, bindQ, byName, side, attach, glowM);

    hero.body.add(holder);
    this.pose = newPose();
    this.clipPose = newPose();
    this.overlay = null;   // { name, t, w }: a baked clip blended over the procedural pose
    this.clips = null;     // ClipBank, set by main.js once moves.bin has loaded
    this.ready = true;
    this.update();
    return this;
  }

  // Every frame: procedural joints -> pose, a baked clip on top when one is
  // playing, then onto the skinned bones.
  update() {
    if (!this.ready) return;
    const pose = this.fromJoints(this.pose), o = this.core.length * 4;
    // the holder already rides on hero.body, so the hips carry no extra offset
    pose[o] = pose[o + 1] = pose[o + 2] = 0;
    // baked clips on top, in order (a later one crossfades over an earlier one)
    const list = !this.overlay ? null : Array.isArray(this.overlay) ? this.overlay : [this.overlay];
    if (list && this.clips) {
      for (const ov of list) {
        if (!ov || ov.w <= 0.001 || !this.clips.has(ov.name)) continue;
        const c = this.clips.sample(ov.name, ov.t, this.clipPose);
        // keep the clip's hip height (unless it is airborne), drop its travel: the physics moves the hero
        const v = (this._cv || (this._cv = new THREE.Vector3())).set(c[o], c[o + 1], c[o + 2]).applyQuaternion(this.rig.rootQ);
        v.x = 0; v.z = 0;
        if (ov.air) v.y = 0;
        v.applyQuaternion(this.rig.rootQi);
        c[o] = v.x; c[o + 1] = v.y; c[o + 2] = v.z;
        mixPose(pose, c, ov.w, ov.mask);
      }
    }
    this.apply(pose);
  }

  // Trainers: a sole and an upper lofted around each bare foot, split at the
  // ball so the toe box bends with the toes, plus an amber storm stripe.
  _addShoes(body, bindP, bindQ, byName, side, attach, glowM) {
    const pos = body.geometry.attributes.position;
    const upperM = new THREE.MeshStandardMaterial({ color: C.shoe, roughness: 0.45, metalness: 0.15 });
    const soleM = new THREE.MeshStandardMaterial({ color: C.sole, roughness: 0.85, metalness: 0 });
    const ankleY = bindP.get(byName.foot_l).y;
    for (const sd of ['l', 'r']) {
      const foot = byName[`foot_${sd}`], ball = byName[`ball_${sd}`];
      const fx = bindP.get(foot).x, ballZ = bindP.get(ball).z;
      // the bare foot: every vertex below the top of the ankle on this side
      const pts = [];
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i);
        if (y < ankleY + 0.07 && Math.abs(x - fx) < 0.13 && Math.sign(x) === Math.sign(fx)) pts.push([x, y, pos.getZ(i)]);
      }
      if (pts.length < 20) continue;
      let z0 = Infinity, z1 = -Infinity, y0 = Infinity;
      for (const p of pts) { z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); y0 = Math.min(y0, p[1]); }
      // cross-sections from heel to toe: width and height of the foot in each slab
      const N = 16, M = 0.008, secs = [];
      for (let k = 0; k <= N; k++) {
        const z = z0 + ((z1 - z0) * k) / N, h = (z1 - z0) / N;
        let xa = Infinity, xb = -Infinity, yt = -Infinity;
        for (const p of pts) if (Math.abs(p[2] - z) <= h) { xa = Math.min(xa, p[0]); xb = Math.max(xb, p[0]); yt = Math.max(yt, p[1]); }
        if (xa === Infinity) continue;
        secs.push({ z, xa, xb, yt });
      }
      for (let it = 0; it < 2; it++) { // smooth the outline
        for (let k = 1; k < secs.length - 1; k++) for (const f of ['xa', 'xb', 'yt']) secs[k][f] = (secs[k - 1][f] + 2 * secs[k][f] + secs[k + 1][f]) / 4;
      }
      // round the heel and the toe: extra rings that shrink past the ends
      const first = secs[0], last = secs[secs.length - 1];
      const shrink = (s, dz, k) => {
        const cx = (s.xa + s.xb) / 2, hw = ((s.xb - s.xa) / 2) * k;
        return { z: s.z + dz, xa: cx - hw, xb: cx + hw, yt: y0 + (s.yt - y0) * (0.35 + 0.65 * k) };
      };
      secs.unshift(shrink(first, -0.012, 0.75), shrink(first, -0.02, 0.35));
      secs.reverse();
      secs.unshift(shrink(last, 0.014, 0.75), shrink(last, 0.022, 0.3));
      secs.reverse();

      const ring = (s, bottom, top, grow) => {
        const out = [], cx = (s.xa + s.xb) / 2, hw = (s.xb - s.xa) / 2 + grow;
        const yc = (bottom + top) / 2, hh = (top - bottom) / 2;
        for (let j = 0; j < 20; j++) {
          const a = (j / 20) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
          const e = sn < 0 ? 0.25 : 0.8; // flat underneath, rounded on top
          out.push(new THREE.Vector3(cx + hw * Math.sign(c) * Math.abs(c) ** e, yc + hh * Math.sign(sn) * Math.abs(sn) ** e, s.z));
        }
        return out;
      };
      const loft = (rings) => {
        const g = new THREE.BufferGeometry(), P = [], I = [], R = rings[0].length;
        for (const r of rings) for (const p of r) P.push(p.x, p.y, p.z);
        for (let k = 0; k < rings.length - 1; k++) for (let j = 0; j < R; j++) {
          const a = k * R + j, b = k * R + ((j + 1) % R), c = a + R, d = b + R;
          I.push(a, c, b, b, c, d);
        }
        for (const [k, flip] of [[0, true], [rings.length - 1, false]]) { // end caps
          const ctr = new THREE.Vector3(); for (const p of rings[k]) ctr.add(p); ctr.divideScalar(R);
          const ci = P.length / 3; P.push(ctr.x, ctr.y, ctr.z);
          for (let j = 0; j < R; j++) { const a = k * R + j, b = k * R + ((j + 1) % R); I.push(...(flip ? [ci, b, a] : [ci, a, b])); }
        }
        g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
        g.setIndex(I);
        g.computeVertexNormals();
        return g;
      };
      const soleTop = y0 + 0.014, soleBot = y0 - 0.012;
      const rear = secs.filter((s) => s.z <= ballZ + 0.02), front = secs.filter((s) => s.z >= ballZ - 0.02);
      const ankleTop = ankleY + 0.075;
      const build = (part, bone) => {
        if (part.length < 2) return;
        const g = new THREE.Group();
        g.add(new THREE.Mesh(loft(part.map((s) => ring(s, y0 - 0.004, Math.min(ankleTop, s.yt + M), M))), upperM));
        g.add(new THREE.Mesh(loft(part.map((s) => ring(s, soleBot, soleTop, M + 0.004))), soleM));
        attach(bone, g, new THREE.Vector3(), new THREE.Quaternion());
        return g;
      };
      build(rear, foot);
      build(front, ball);
      // the stripe: a bolt of amber along the outside of the shoe
      const out = Math.sign(fx); // the outer side is away from the body's centre
      const edge = (s) => (out > 0 ? s.xb : s.xa) + out * (M + 0.002);
      const mid = rear.slice(2);
      if (mid.length > 3) {
        const a = mid[0], b = mid[Math.floor(mid.length * 0.45)], c = mid[mid.length - 1];
        const hA = Math.min(ankleTop, a.yt + M) - 0.012, lo = y0 + 0.028;
        const path = new THREE.CatmullRomCurve3([
          new THREE.Vector3(edge(a), hA, a.z), new THREE.Vector3(edge(b), lo + 0.022, b.z),
          new THREE.Vector3(edge(b), lo + 0.006, b.z + 0.012), new THREE.Vector3(edge(c), lo, c.z),
        ], false, 'catmullrom', 0.2);
        const stripe = new THREE.Mesh(new THREE.TubeGeometry(path, 24, 0.0035, 5, false), glowM);
        attach(foot, stripe, new THREE.Vector3(), new THREE.Quaternion());
      }
    }
  }

  // Turn the procedural joints (hero.js) into a pose of the skinned skeleton.
  fromJoints(out) {
    const hero = this.hero;
    hero.body.updateWorldMatrix(true, true);
    const inv = (this._inv || (this._inv = new THREE.Quaternion())).copy(hero.body.getWorldQuaternion(this._tq || (this._tq = new THREE.Quaternion()))).invert();
    const pq = this._pq || (this._pq = new THREE.Quaternion());
    const tmp = this._tmp || (this._tmp = new THREE.Quaternion());
    const procQ = (j, o) => j.getWorldQuaternion(o).premultiply(inv);
    const curlQ = this._cq || (this._cq = new THREE.Quaternion());
    for (const b of this.order) {
      if (!this.coreSet.has(b) && b.parent && b.parent.isBone) continue;
      const parentQ = b.parent && b.parent.isBone ? this.worldQ.get(b.parent) : this.staticParentQ.get(b);
      const w = this.worldQ.get(b);
      const j = this.proc.get(b);
      if (j) {
        procQ(j, pq);
        w.copy(pq).multiply(this.restQ.get(b));
      } else if (b.name === 'spine_01') {
        procQ(hero.j.pelvis, pq);
        procQ(hero.j.spine, tmp);
        pq.slerp(tmp, 0.5);
        w.copy(pq).multiply(this.restQ.get(b));
      } else {
        w.copy(parentQ).multiply(this.bindLocalQ.get(b));
        if (b === this.clavL || b === this.clavR) {
          // body space: +x is the hero's left, +z forward, +y up
          const sL = b === this.clavL ? 1 : -1;
          const f = sL > 0 ? this.shrug.lF : this.shrug.rF, u = sL > 0 ? this.shrug.lU : this.shrug.rU;
          w.premultiply(curlQ.setFromAxisAngle(AX_Y, -f * sL));
          w.premultiply(curlQ.setFromAxisAngle(AX_Z, u * sL));
        } else if (b === this.ballL || b === this.ballR) {
          // toes bend up about the foot's own side axis
          const an = b === this.ballL ? hero.j.legL.an : hero.j.legR.an;
          procQ(an, tmp);
          const ax = (this._ax || (this._ax = new THREE.Vector3())).set(1, 0, 0).applyQuaternion(tmp);
          w.premultiply(curlQ.setFromAxisAngle(ax, -(b === this.ballL ? this.toe.l : this.toe.r)));
        }
      }
      const i = this.core.indexOf(b);
      if (i >= 0) curlQ.copy(parentQ).invert().multiply(w).toArray(out, i * 4);
    }
    // the joints bob the whole body; the skeleton carries that in its hips
    const o = this.core.length * 4, v = (this._v || (this._v = new THREE.Vector3())).copy(hero.body.position).divideScalar(this.scale).applyQuaternion(this.rig.rootQi);
    out[o] = v.x; out[o + 1] = v.y; out[o + 2] = v.z;
    return out;
  }

  // Show a pose, plus the hands' grip and the toes.
  apply(p) {
    const n = this.core.length, q = this._aq || (this._aq = new THREE.Quaternion());
    for (let i = 0; i < n; i++) this.core[i].quaternion.fromArray(p, i * 4);
    this.core[0].position.set(this.pelvis0.x + p[n * 4], this.pelvis0.y + p[n * 4 + 1], this.pelvis0.z + p[n * 4 + 2]);
    for (const c of this.curl) c.b.quaternion.copy(this.bindLocalQ.get(c.b)).multiply(q.setFromAxisAngle(c.axisL, c.amt * this.grip[c.side]));
  }

  handWorld(sideSign, out) {
    return (sideSign > 0 ? this.handL : this.handR).getWorldPosition(out);
  }

  neckAnchor(out) {
    return this.bones.neck_01.localToWorld(out.set(0, 0, 0));
  }
}
