import * as THREE from 'three';
import { CITY } from './config.js';
import { Civilian } from './civilian.js';
import { ClipBank } from './clips.js';

// ROOFTOP RESCUE: someone is stranded on a high roof. Swing over, land next to
// them and grab them (G), then carry them piggyback to the green medic pad down
// on the street before the clock runs out.

const GRAB_R = 4;     // how close you must stand to grab them
const PAD_R = 8;      // drop zone radius
const PAD_H = 4;      // and how low you must be over it

function civilian() {
  const skin = new THREE.MeshStandardMaterial({ color: 0xc98d6b, roughness: 0.8 });
  const jacket = new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.6, emissive: 0x4a1a00 });
  const pants = new THREE.MeshStandardMaterial({ color: 0x2b3a55, roughness: 0.9 });
  const hair = new THREE.MeshStandardMaterial({ color: 0x2a1a12, roughness: 0.9 });
  const g = new THREE.Group();
  const box = (w, h, d, m, x, y, z, parent = g) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };
  // limbs hang from pivots so they can be posed; legs bend at the knee
  const limb = (x, y, len, w, m, parent = g) => {
    const p = new THREE.Group();
    p.position.set(x, y, 0);
    box(w, len, w, m, 0, -len / 2, 0, p);
    parent.add(p);
    return p;
  };
  box(0.38, 0.55, 0.22, jacket, 0, 1.2, 0);                 // torso
  box(0.36, 0.14, 0.22, pants, 0, 0.88, 0);                 // hips
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 14, 10), skin);
  head.position.set(0, 1.62, 0);
  g.add(head);
  box(0.25, 0.08, 0.25, hair, 0, 1.73, -0.01);
  const legL = limb(0.1, 0.86, 0.42, 0.15, pants);
  const legR = limb(-0.1, 0.86, 0.42, 0.15, pants);
  const shinL = limb(0, -0.42, 0.42, 0.13, pants, legL);
  const shinR = limb(0, -0.42, 0.42, 0.13, pants, legR);
  box(0.14, 0.1, 0.24, hair, 0, -0.45, 0.05, shinL);
  box(0.14, 0.1, 0.24, hair, 0, -0.45, 0.05, shinR);
  const armL = limb(0.25, 1.44, 0.6, 0.1, jacket);
  const armR = limb(-0.25, 1.44, 0.6, 0.1, jacket);
  g.userData = { legL, legR, shinL, shinR, armL, armR };
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

export class Rescue {
  constructor(scene, city, hud, sound, score, beaconPos) {
    this.scene = scene;
    this.city = city;
    this.hud = hud;
    this.sound = sound;
    this.score = score;
    this.beaconPos = beaconPos;
    this.active = null;
    this.best = null;
    try { this.best = +localStorage.getItem('toofan.rescueBest') || null; } catch { /* storage blocked */ }

    const green = new THREE.Color(0x4dff9a);
    const beamMat = new THREE.MeshBasicMaterial({ color: green, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 400, 20, 1, true), beamMat);
    beam.position.copy(beaconPos).setY(200);
    const pad = new THREE.Mesh(new THREE.TorusGeometry(6, 0.3, 8, 40), new THREE.MeshBasicMaterial({ color: green.clone().multiplyScalar(2) }));
    pad.rotation.x = Math.PI / 2;
    pad.position.copy(beaconPos).setY(0.4);
    scene.add(beam, pad);
    this.beacon = [beam, pad];

    // medic pad: where the rescued person is set down
    this.drop = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(PAD_R, 0.35, 8, 48), new THREE.MeshBasicMaterial({ color: green.clone().multiplyScalar(2.2) }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.4;
    const disc = new THREE.Mesh(new THREE.CircleGeometry(PAD_R, 40), new THREE.MeshBasicMaterial({ color: green, transparent: true, opacity: 0.18, depthWrite: false }));
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.3;
    const dropBeam = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 300, 16, 1, true), beamMat);
    dropBeam.position.y = 150;
    this.drop.add(ring, disc, dropBeam);
    this.drop.visible = false;
    scene.add(this.drop);

    // the person to rescue, with an orange beam over them so they can be found
    // the person: a real body once it has loaded (the block figure stands in until then)
    this.person = new Civilian(scene);
    this.box = civilian();
    this.person.group.add(this.box);
    this.civ = this.person.group;
    this.civ.visible = false;
    scene.add(this.civ);
    this.thanksT = 0;
    this.person.load('./models/toofan/toofan_body.gltf', new ClipBank().load('./anim/preview'))
      .then(() => this.box.removeFromParent())
      .catch((e) => console.warn('Rescue: real person failed to load, using the block figure', e));
    this.civBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.2, 1.2, 200, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xff8a2a, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    );
    this.civBeam.visible = false;
    scene.add(this.civBeam);
    this._v = new THREE.Vector3();
  }

  nearStart(player) {
    const dx = player.pos.x - this.beaconPos.x, dz = player.pos.z - this.beaconPos.z;
    return !this.active && dx * dx + dz * dz < 14 * 14;
  }

  // a roof that is high enough to need a swing, but not out of reach
  _pickRoof(from) {
    const ok = this.city.roofs.filter((b) => {
      if (b === this.city.towerTop || b.top < 30 || b.top > 120 || b.w < 8 || b.d < 8) return false;
      const d = Math.hypot(b.x - from.x, b.z - from.z);
      return d > 120 && d < 280 && Math.abs(b.x) < this.city.bound - 20 && Math.abs(b.z) < this.city.bound - 20;
    });
    return ok.length ? ok[Math.floor(Math.random() * ok.length)] : null;
  }

  // a street crossing a couple of blocks away from the roof, inside the city
  _pickDrop(roof) {
    const { pitch, half } = CITY;
    const lim = half - pitch;
    const snap = (v) => Math.round((v + half) / pitch) * pitch - half;
    const cands = [];
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
      const x = snap(roof.x) + i * pitch, z = snap(roof.z) + j * pitch;
      const d = Math.hypot(x - roof.x, z - roof.z);
      if (Math.abs(x) < lim && Math.abs(z) < lim && d > 110 && d < 230) cands.push(new THREE.Vector3(x, 0, z));
    }
    return cands.length ? cands[Math.floor(Math.random() * cands.length)] : this.beaconPos.clone();
  }

  start(player) {
    const roof = this._pickRoof(player.pos);
    if (!roof) { this.hud.popup('NO ONE NEEDS HELP RIGHT NOW', true); return; }
    // stand them near a corner of the roof, a little in from the edge
    const sx = Math.random() < 0.5 ? -1 : 1, sz = Math.random() < 0.5 ? -1 : 1;
    const at = new THREE.Vector3(roof.x + sx * Math.max(0, roof.w / 2 - 2.5), roof.top, roof.z + sz * Math.max(0, roof.d / 2 - 2.5));
    const drop = this._pickDrop(roof);
    const path = Math.hypot(at.x - player.pos.x, at.z - player.pos.z) + at.distanceTo(drop);
    this.active = { phase: 'reach', at, drop, time: Math.round(14 + path / 13), elapsed: 0 };
    this.thanksT = 0;
    this.person.drop();
    this.person.setMode('call');
    this.civ.position.copy(at);
    this.civ.rotation.set(0, Math.atan2(player.pos.x - at.x, player.pos.z - at.z), 0);
    this.scene.add(this.civ);
    this.civ.visible = true;
    this.civBeam.position.copy(at).setY(at.y + 100);
    this.civBeam.visible = true;
    this.drop.position.copy(drop);
    this.drop.visible = true;
    this.beacon.forEach((b) => (b.visible = false));
    this.sound.play('start');
    this.hud.popup('ROOFTOP RESCUE!', true);
  }

  _pose(name, t) {
    if (this.person.ready) return;
    const { legL, legR, shinL, shinR, armL, armR } = this.box.userData;
    if (name === 'wave') {
      legL.rotation.set(0, 0, 0); legR.rotation.set(0, 0, 0);
      shinL.rotation.set(0, 0, 0); shinR.rotation.set(0, 0, 0);
      armL.rotation.set(0, 0, Math.PI * 0.85 + Math.sin(t * 9) * 0.35);
      armR.rotation.set(0, 0, -Math.PI * 0.85 - Math.sin(t * 9 + 1) * 0.35);
    } else { // piggyback: thighs round the hero's waist, arms over the shoulders
      legL.rotation.set(-1.35, 0, 0.55); legR.rotation.set(-1.35, 0, -0.55);
      shinL.rotation.set(1.5, 0, 0); shinR.rotation.set(1.5, 0, 0);
      armL.rotation.set(-1.45, 0, -0.45); armR.rotation.set(-1.45, 0, 0.45);
    }
  }

  _grab(player) {
    const a = this.active;
    a.phase = 'carry';
    this.civBeam.visible = false;
    // ride on the hero's back: hero forward is +z in its own space
    if (this.person.ready) {
      this.civ.rotation.set(0, 0, 0);
      this.person.carry(player.hero);
    } else {
      player.hero.body.add(this.civ);
      this.civ.position.set(0, -0.72, -0.32);
      this.civ.rotation.set(0.12, 0, 0);
      this._pose('carry', 0);
    }
    this.score.add('GRABBED', 150);
    this.sound.play('ring');
    this.hud.popup('HOLD ON TIGHT!');
  }

  _end(win) {
    const a = this.active;
    this.active = null;
    this.person.drop();
    this.civBeam.visible = false;
    if (win && this.person.ready) {
      // set them down on the pad, facing the hero, for a thank-you wave
      this.scene.add(this.civ);
      this.civ.position.copy(a.drop).setY(0.3);
      this.civ.quaternion.identity();
      this.civ.rotation.set(0, Math.atan2(this._last.x - a.drop.x, this._last.z - a.drop.z) + Math.PI * 0.15, 0);
      this.person.setMode('thanks');
      this.thanksT = 3.5;
    } else {
      this.civ.removeFromParent();
      this.civ.visible = false;
    }
    this.drop.visible = false;
    this.beacon.forEach((b) => (b.visible = true));
    this.hud.mission(null);
    if (win) {
      const bonus = 1200 + Math.round(a.time * 50);
      this.score.bonus('RESCUE COMPLETE', bonus);
      this.sound.play('win');
      if (!this.best || a.elapsed < this.best) {
        this.best = a.elapsed;
        try { localStorage.setItem('toofan.rescueBest', String(this.best)); } catch { /* storage blocked */ }
        this.hud.popup(`NEW BEST ${a.elapsed.toFixed(1)}s`, true);
      }
    } else {
      this.hud.popup('OUT OF TIME', true);
      this.sound.play('fail');
    }
  }

  cancel() { if (this.active) this._end(false); }

  // returns true when it wants the G prompt for itself
  update(dt, player, inp, camera) {
    const a = this.active;
    (this._last || (this._last = new THREE.Vector3())).copy(player.pos);
    if (this.thanksT > 0) {
      this.thanksT -= dt;
      this.person.update(dt);
      if (this.thanksT <= 0 && !this.active) { this.civ.removeFromParent(); this.civ.visible = false; }
    }
    if (!a) return false;
    a.time -= dt;
    a.elapsed += dt;
    if (a.time <= 0) { this._end(false); return false; }
    const t = a.elapsed;
    let target, goal, prompt = null;
    if (a.phase === 'reach') {
      this._pose('wave', t);
      this.civ.rotation.y = Math.atan2(player.pos.x - a.at.x, player.pos.z - a.at.z);
      const d = this._v.copy(a.at).setY(a.at.y + 1).distanceTo(player.pos);
      this.person.setMode(d < 18 ? 'yes' : 'call');
      this.person.update(dt);
      if (d < GRAB_R) {
        prompt = 'Press G to grab them';
        if (inp.interactPressed) this._grab(player);
      }
      target = this._v.copy(a.at).setY(a.at.y + 2);
      goal = 'Reach the stranded person';
    } else {
      this.person.update(dt);
      const dx = player.pos.x - a.drop.x, dz = player.pos.z - a.drop.z;
      if (dx * dx + dz * dz < PAD_R * PAD_R && player.pos.y - a.drop.y < PAD_H) { this._end(true); return false; }
      target = this._v.copy(a.drop).setY(2);
      goal = 'Carry them to the green pad';
    }
    const d = target.distanceTo(player.pos);
    this.hud.mission('ROOFTOP RESCUE', a.time.toFixed(1), `${goal}${this.best ? `  ·  best ${this.best.toFixed(1)}s` : ''}`);
    this.hud.waypoint(target, camera, `${Math.round(d)} m`);
    this.hud.prompt(prompt);
    return !!prompt;
  }
}
