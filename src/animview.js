import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ClipBank, BONES, newPose } from './clips.js';
import { HERO } from './config.js';

// Moves browser (anim.html): every captured move on the hero's body, with
// play/pause, scrubbing, speed and an orbit camera. Dev helper: __sheet(...)
// still saves contact sheets of clips.

const $ = (id) => document.getElementById(id);
const main = document.querySelector('main');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
main.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x14111d);
scene.fog = new THREE.Fog(0x14111d, 9, 22);
scene.add(new THREE.HemisphereLight(0xbfd8ff, 0x2a2233, 1.6));
const sun = new THREE.DirectionalLight(0xffe2c0, 2.6);
sun.position.set(3, 6, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.5, far: 20 });
scene.add(sun, sun.target);
const rim = new THREE.DirectionalLight(0x6fe7ff, 1.4); rim.position.set(-4, 3, -4); scene.add(rim);
const floor = new THREE.Mesh(new THREE.CircleGeometry(12, 64), new THREE.MeshStandardMaterial({ color: 0x1d1928, roughness: 0.9 }));
floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
const grid = new THREE.GridHelper(24, 48, 0x3a3150, 0x262033); grid.position.y = 0.002; scene.add(grid);

const cam = new THREE.PerspectiveCamera(38, 1, 0.05, 60);
cam.position.set(3.4, 1.7, 3.6);
const controls = new OrbitControls(cam, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 0.95, 0);
controls.minDistance = 1.2; controls.maxDistance = 12;

// the hero's body in a plain suit colour, so the motion reads clearly
const g = await new GLTFLoader().loadAsync('./models/toofan/toofan_body.gltf');
scene.add(g.scene);
const bones = {};
g.scene.traverse((o) => {
  if (o.isBone) bones[o.name] = o;
  if (o.isMesh) {
    o.frustumCulled = false; o.castShadow = true;
    if (o.geometry.attributes.position.count < 3000) o.visible = false; // eyes / brows
    else o.material = new THREE.MeshStandardMaterial({ color: HERO.colors.suit, roughness: 0.5, metalness: 0.08, normalMap: o.material.normalMap, normalScale: new THREE.Vector2(1.1, 1.1) });
  }
});
const bindP = bones.pelvis.position.clone();
const pose = newPose();
const hipsW = new THREE.Vector3();

// ---------------------------------------------------------------- data
const USED = new Set(['slide_in', 'slide_out', 'backflip', 'sideflip_g_l', 'sideflip_g_r', 'cartwheel_g_l', 'cartwheel_g_r',
  'butterfly_l', 'butterfly_r', 'roll', 'land', 'land_hard', 'idle', 'idle_fold']);
const GROUPS = [
  ['Tricks', /flip|cartwheel|butterfly|twist/], ['Swing', /^swing/], ['Run & walk', /^(walk|run|dash|sprint|stop|ninja)/],
  ['Leaps', /^(leap|hurdle)/], ['Landing & roll', /^(land|roll)/], ['Slide', /^slide/], ['Standing', /^(idle|hang)/],
  ['Library 1', /^u1_/], ['Library 2', /^u2_/], ['Motion capture', /^c_/], ['Rope & bars', /^(rope|bar)/],
];
const pretty = (n) => n.replace(/^u[12]_|^c_/, '').replace(/_g_/, ' (ground) ').replace(/_g$/, ' (ground)').replace(/_/g, ' ').replace(/\b([lr])$/, (m) => (m === 'l' ? '· left' : '· right')).trim();

let bank = null, cur = null, t = 0, playing = true;
const banks = {};
async function loadSet(name) {
  bank = banks[name] || (banks[name] = await new ClipBank().load('./anim/' + name));
  window.__bank = bank;
  buildList();
  const first = Object.keys(bank.clips).find((n) => USED.has(n)) || Object.keys(bank.clips)[0];
  pick(first);
}

function buildList() {
  const q = $('filter').value.trim().toLowerCase();
  const list = $('list');
  list.textContent = '';
  const names = Object.keys(bank.clips).filter((n) => !q || n.toLowerCase().includes(q) || pretty(n).toLowerCase().includes(q));
  const seen = new Set();
  for (const [title, re] of [...GROUPS, ['Other', /./]]) {
    const items = names.filter((n) => !seen.has(n) && re.test(n));
    if (!items.length) continue;
    items.forEach((n) => seen.add(n));
    const h = document.createElement('div'); h.className = 'grp'; h.textContent = title; list.append(h);
    for (const n of items) {
      const d = document.createElement('div');
      d.className = 'clip' + (n === cur ? ' on' : '');
      d.dataset.name = n;
      const tag = USED.has(n) && $('set').value === 'moves' ? ' <small>· in game</small>' : '';
      d.innerHTML = `<span>${pretty(n)}${tag}</span><small>${bank.clips[n].dur.toFixed(1)}s</small>`;
      d.onclick = () => pick(n);
      list.append(d);
    }
  }
}

function pick(n) {
  cur = n; t = 0; playing = true;
  $('play').textContent = 'Pause';
  $('name').textContent = pretty(n);
  for (const el of document.querySelectorAll('.clip')) el.classList.toggle('on', el.dataset.name === n);
  document.querySelector('.clip.on')?.scrollIntoView({ block: 'nearest' });
}

export function show(name, time, travel = false) {
  bank.sample(name, time, pose);
  BONES.forEach((b, i) => bones[b].quaternion.fromArray(pose, i * 4));
  hipsW.set(pose[88], pose[89], pose[90]);
  if (!travel) { // keep the height, drop the travel so the hero stays on the spot
    const q = bones.pelvis.parent.getWorldQuaternion(new THREE.Quaternion());
    hipsW.applyQuaternion(q); hipsW.x = 0; hipsW.z = 0; hipsW.applyQuaternion(q.invert());
  }
  bones.pelvis.position.copy(bindP).add(hipsW);
}

// ---------------------------------------------------------------- UI
$('set').onchange = () => loadSet($('set').value);
$('filter').oninput = () => buildList();
$('play').onclick = () => { playing = !playing; $('play').textContent = playing ? 'Pause' : 'Play'; };
$('seek').oninput = () => { if (cur) { t = +$('seek').value * bank.clips[cur].dur; playing = false; $('play').textContent = 'Play'; } };
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' && e.target.type === 'search') return;
  if (e.code === 'Space') { e.preventDefault(); $('play').click(); }
  if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
    e.preventDefault();
    const els = [...document.querySelectorAll('.clip')];
    const i = els.findIndex((el) => el.dataset.name === cur);
    const nx = els[Math.min(els.length - 1, Math.max(0, i + (e.code === 'ArrowDown' ? 1 : -1)))];
    if (nx) pick(nx.dataset.name);
  }
});

function resize() {
  const w = main.clientWidth, h = main.clientHeight;
  renderer.setSize(w, h, false);
  renderer.domElement.style.width = w + 'px'; renderer.domElement.style.height = h + 'px';
  cam.aspect = w / h; cam.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const clock = new THREE.Clock();
const pw = new THREE.Vector3();
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (bank && cur) {
    const c = bank.clips[cur];
    if (playing) {
      t += dt * +$('speed').value;
      if (t > c.dur) t = $('loop').checked ? t % Math.max(c.dur, 1e-3) : c.dur;
    }
    show(cur, t, $('travel').checked);
    $('seek').value = c.dur ? t / c.dur : 0;
    $('time').textContent = `${t.toFixed(2)} / ${c.dur.toFixed(2)}`;
    // the camera follows the hips gently
    g.scene.updateMatrixWorld(true);
    bones.pelvis.getWorldPosition(pw);
    pw.y = Math.max(0.6, Math.min(1.4, pw.y));
    controls.target.lerp(pw, 1 - Math.exp(-4 * dt));
    sun.target.position.copy(pw); sun.position.copy(pw).add(new THREE.Vector3(3, 6, 4));
  }
  controls.update();
  renderer.render(scene, cam);
  requestAnimationFrame(frame);
}
await loadSet(new URLSearchParams(location.search).get('set') || 'moves');
frame();

// ---------------------------------------------------------------- dev: contact sheets
// rows: [clip, from, to]; every row gets `cols` evenly spaced frames
if (import.meta.env.DEV) {
  window.__sheet = async (file, rows, { cols = 8, view = 'side', dist = 4.6, y = 0.95, W = 200, H = 220 } = {}) => {
    const sheet = document.createElement('canvas');
    sheet.width = W * cols; sheet.height = H * rows.length;
    const c2 = sheet.getContext('2d');
    c2.font = '13px sans-serif';
    const keepPos = cam.position.clone(), keepQ = cam.quaternion.clone();
    renderer.setSize(W, H, false); cam.aspect = W / H; cam.updateProjectionMatrix();
    for (const [j, r] of rows.entries()) {
      const [name, a = 0, b = bank.clips[name].dur, v = view] = Array.isArray(r) ? r : [r];
      for (let i = 0; i < cols; i++) {
        const tt = a + ((b - a) * i) / (cols - 1);
        show(name, tt, true);
        g.scene.updateMatrixWorld(true);
        const p = bones.pelvis.getWorldPosition(new THREE.Vector3());
        const d = { side: [1, 0.12, 0], left: [-1, 0.12, 0], front: [0, 0.12, 1], back: [0, 0.25, -1], q: [0.75, 0.2, 0.65] }[v];
        cam.position.set(p.x + d[0] * dist, y + d[1] * dist, p.z + d[2] * dist); cam.lookAt(p.x, y, p.z);
        renderer.render(scene, cam);
        c2.drawImage(renderer.domElement, 0, 0, W, H, i * W, j * H, W, H);
        c2.fillStyle = '#fff'; c2.fillText((i ? '' : name + ' ') + tt.toFixed(2), i * W + 5, j * H + 15);
      }
    }
    cam.position.copy(keepPos); cam.quaternion.copy(keepQ); resize();
    const res = await fetch('/__shot?name=' + file, { method: 'POST', body: sheet.toDataURL('image/jpeg', 0.8) });
    return res.text();
  };
}
window.__ready = true;
