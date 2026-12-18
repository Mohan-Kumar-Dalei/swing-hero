import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { BONES, IX, newPose, mixPose } from './clips.js';

// A real person for ROOFTOP RESCUE: the same CC0 body as the hero, dressed in
// street clothes by the shader (orange jacket, jeans, trainers, skin, hair),
// moved by captured clips from the library set:
//   call   - leaning on the edge, waving for help (u2_Idle_Rail_Call)
//   yes    - "over here!", one arm out to the hero (u2_Yes)
//   carry  - piggyback: legs from sitting, arms reaching forward from carrying
//   thanks - set down on the pad, a happy wave

const CLIPS = { call: 'u2_Idle_Rail_Call', yes: 'u2_Yes', sit: 'u1_Sitting_Idle_Loop', hold: 'u2_Walk_Carry_Loop' };
const UPPER = (() => {
  const m = new Float32Array(BONES.length).fill(0);
  for (const b of ['spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', 'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l', 'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r']) m[IX[b]] = 1;
  return m;
})();

export class Civilian {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.visible = false;
    this.ready = false;
    this.mode = 'call';
    this.t = 0;
    this.pose = newPose();
    this.pose2 = newPose();
    this.carrier = null;
    this._v = new THREE.Vector3(); this._w = new THREE.Vector3(); this._q = new THREE.Quaternion();
  }

  async load(bodyUrl, bankPromise) {
    const [g, bank] = await Promise.all([new GLTFLoader().loadAsync(bodyUrl), bankPromise]);
    this.bank = bank;
    const holder = new THREE.Group();
    holder.scale.setScalar(0.94); // a bit shorter than the hero
    holder.add(g.scene);
    this.group.add(holder);
    this.holder = holder;
    const bones = (this.bones = {});
    let body = null;
    g.scene.traverse((o) => {
      if (o.isBone) bones[o.name] = o;
      if (o.isSkinnedMesh && o.geometry.attributes.position.count > 3000) body = o;
      else if (o.isMesh) o.visible = false;
    });
    g.scene.updateMatrixWorld(true);
    const P = (n) => bones[n].getWorldPosition(new THREE.Vector3());
    this.bindP = bones.pelvis.position.clone();
    body.material = this._clothes(body.material, {
      ankle: P('foot_l').y, wrist: Math.abs(P('hand_l').x), pelvis: P('pelvis').y, neck: P('neck_01').y, head: P('Head').y,
    });
    body.castShadow = true;
    body.frustumCulled = false;
    this.ready = true;
    return this;
  }

  // street clothes painted from the bind pose: jacket, jeans, trainers, skin, hair
  _clothes(old, d) {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, normalMap: old.normalMap || null, normalScale: new THREE.Vector2(0.45, 0.45) });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uD = { value: new THREE.Vector4(d.ankle, d.wrist, d.pelvis, d.neck) };
      sh.uniforms.uHead = { value: d.head };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vBP;\nvarying vec3 vBN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBP = position;\nvBN = normal;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vBP;\nvarying vec3 vBN;\nuniform vec4 uD;\nuniform float uHead;\nfloat cloth = 0.0;')
        .replace('#include <color_fragment>', `#include <color_fragment>
vec3 p = vBP; float ax = abs(p.x);
float ankle = uD.x, wrist = uD.y, pelvis = uD.z, neck = uD.w;
float arm = step(0.22, ax) * step(neck - 0.32, p.y);
vec3 skin = vec3(0.62, 0.41, 0.3);
vec3 jacket = vec3(0.85, 0.22, 0.04);
vec3 jeans = vec3(0.07, 0.11, 0.21);
vec3 col = skin;
float torso = (1.0 - arm) * step(pelvis - 0.06, p.y) * step(p.y, neck + 0.02);
float sleeve = arm * step(ax, wrist - 0.05);
col = mix(col, jacket, max(torso, sleeve));
// zip and a darker collar / cuffs
col = mix(col, vec3(0.18), (1.0 - arm) * step(0.02, p.z) * (1.0 - smoothstep(0.004, 0.008, ax)) * torso);
col = mix(col, jacket * 0.55, arm * (1.0 - smoothstep(0.0, 0.025, abs(ax - (wrist - 0.06)))));
float legs = step(p.y, pelvis - 0.06);
col = mix(col, jeans, legs * step(ankle + 0.05, p.y));
// trainers: white sole, grey upper
col = mix(col, vec3(0.55), legs * (1.0 - step(ankle + 0.05, p.y)));
col = mix(col, vec3(0.9), legs * (1.0 - step(0.025, p.y)));
// hair: the top and back of the head
float scalp = step(uHead + 0.07, p.y) + step(uHead + 0.0, p.y) * step(p.z, -0.02);
col = mix(col, vec3(0.08, 0.05, 0.035), clamp(scalp, 0.0, 1.0));
diffuseColor.rgb = col;
cloth = max(max(torso, sleeve), legs);`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.55, 0.9, cloth);');
    };
    mat.customProgramCacheKey = () => 'civilian-1';
    return mat;
  }

  setMode(mode) { if (mode !== this.mode) { this.mode = mode; this.t = 0; } }

  // put the clip pose on the bones
  _apply(pose, dropHeight = false) {
    const B = this.bones;
    BONES.forEach((b, i) => B[b].quaternion.fromArray(pose, i * 4));
    const v = this._v.set(pose[88], pose[89], pose[90]);
    const q = B.pelvis.parent.getWorldQuaternion(this._q);
    v.applyQuaternion(q); v.x = 0; v.z = 0; if (dropHeight) v.y = 0; v.applyQuaternion(q.invert());
    B.pelvis.position.copy(this.bindP).add(v);
  }

  update(dt) {
    if (!this.ready || !this.group.visible) return;
    this.t += dt;
    const b = this.bank, t = this.t;
    if (this.mode === 'carry') {
      b.sample(CLIPS.sit, t, this.pose);
      b.sample(CLIPS.hold, 0.3, this.pose2); // arms forward, as if holding on round the hero's shoulders
      mixPose(this.pose, this.pose2, 1, UPPER);
      this._apply(this.pose, true);
      this._ride();
    } else if (this.mode === 'yes' || this.mode === 'thanks') {
      b.sample(CLIPS.yes, Math.min(t, b.clips[CLIPS.yes].dur * 0.75), this.pose);
      if (t > b.clips[CLIPS.yes].dur * 0.75) { b.sample(CLIPS.call, t, this.pose2); mixPose(this.pose, this.pose2, Math.min(1, (t - b.clips[CLIPS.yes].dur * 0.75) * 2)); }
      this._apply(this.pose);
    } else {
      b.sample(CLIPS.call, t, this.pose);
      this._apply(this.pose);
    }
  }

  // piggyback: hips just behind and above the hero's, facing the same way
  carry(hero) { this.carrier = hero; this.setMode('carry'); this.scene.add(this.group); }
  drop() { this.carrier = null; }

  _ride() {
    const hero = this.carrier;
    if (!hero) return;
    const g = this.group;
    hero.body.getWorldQuaternion(g.quaternion);
    g.position.set(0, 0, 0);
    g.updateMatrixWorld(true);
    const mine = this.bones.pelvis.getWorldPosition(this._v);
    const hp = (hero.skin && hero.skin.ready ? hero.skin.bones.spine_01 : hero.j.spine).getWorldPosition(this._w);
    const back = new THREE.Vector3(0, 0.1, -0.4).applyQuaternion(g.quaternion);
    g.position.copy(hp).add(back).sub(mine);
  }
}
