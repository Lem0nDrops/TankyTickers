// ===== Scrap Stackers 3D — rendering, camera, input, HUD =====
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { initPhysics, Game, stars } from './game.js';
import { PARTS, HEIGHT_LIMIT, W, D, PLAYERS } from './config.js';

const $ = id => document.getElementById(id);
const canvas = $('cv');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fd3e8); scene.fog = new THREE.Fog(0x9fd3e8, 45, 90);
scene.add(new THREE.HemisphereLight(0xdff0ff, 0x4a5a2a, 1.3));
const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
sun.position.set(W / 2 - 12, 25, D / 2 - 14); sun.target.position.set(W / 2, 0, D / 2);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 20, bottom: -20, near: 1, far: 70 }); sun.shadow.bias = -0.0006;
scene.add(sun, sun.target);

const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 200);
camera.position.set(W / 2 - 6, 24, D + 12);
const controls = new OrbitControls(camera, canvas);
controls.target.set(W / 2 - 2, 0, D / 2); controls.enableDamping = true;
controls.maxPolarAngle = 1.2; controls.minDistance = 8; controls.maxDistance = 55;
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };

let game = null;
const local = { pid: 0, mode: 'crane', selected: null };

// ---------- messages ----------
let msgT = 0;
function showMsg(t) { $('hint').textContent = t; msgT = 3.5; }

// ---------- input: tap = act, drag = rotate camera ----------
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let down = null;
canvas.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', e => {
  if (!down) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), dt = performance.now() - down.t; down = null;
  if (moved < 9 && dt < 600) tap(e.clientX, e.clientY);
});
function pickScene(cx, cy) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  for (const h of ray.intersectObjects(scene.children, true)) {
    if (h.object.userData.entId) return { ent: game.ents.get(h.object.userData.entId), point: h.point };
    if (h.object.userData.ground) return { ent: null, point: h.point };
  }
  return null;
}
const PICKABLE = ['part', 'crate', 'boulder', 'wall', 'tank'];
function tap(cx, cy) {
  if (!game || game.over || !started) return;
  const hit = pickScene(cx, cy); if (!hit) return;
  const { point } = hit; let ent = hit.ent;
  if (ent && ['ground', 'rock'].includes(ent.type)) ent = null;
  if (local.mode === 'crane') {
    const crane = game.cranes[local.pid];
    if (crane.carry) { game.cmd(local.pid, { t: 'crane', x: point.x, z: point.z }); return; }
    if (!ent || !PICKABLE.includes(ent.type)) { // forgiving: grab the closest thing near the tap
      let bd = 0.9; ent = null;
      for (const e of game.ents.values()) if (PICKABLE.includes(e.type) && e.team !== 'black') { const p = game.pos(e), d = Math.hypot(p.x - point.x, p.z - point.z); if (d < bd) { bd = d; ent = e; } }
    }
    if (ent && ent.type === 'part') game.lastDropped = ent;
    game.cmd(local.pid, { t: 'crane', entId: ent?.id });
  } else {
    if (ent?.type === 'tank' && ent.team === PLAYERS[local.pid].team) { select(ent); return; }
    const sel = local.selected;
    if (!sel || sel.dead) { showMsg('Tap one of your tanks first'); return; }
    if (ent && ent.team && ent.team !== sel.team && ['tank', 'receiver'].includes(ent.type)) { game.cmd(local.pid, { t: 'attack', tankId: sel.id, targetId: ent.id }); marker(game.aimPoint(ent), 0xff4040); }
    else { game.cmd(local.pid, { t: 'move', tankId: sel.id, x: point.x, z: point.z }); marker(point, 0xffffff); }
  }
}
function select(tk) { if (local.selected && !local.selected.dead) local.selected.ring.visible = false; local.selected = tk; if (tk) tk.ring.visible = true; }
function marker(p, color) { if (game) game.fxPuff(new THREE.Vector3(p.x, 0.15, p.z), color); }

function setMode(m) { local.mode = m; $('bCrane').classList.toggle('on', m === 'crane'); $('bCmd').classList.toggle('on', m === 'cmd'); if (m === 'crane') select(null); }
$('bCrane').onclick = () => setMode('crane');
$('bCmd').onclick = () => setMode('cmd');
$('bPause').onclick = () => { if (!game) return; game.paused = !game.paused; $('bPause').textContent = game.paused ? '▶' : '⏸'; };
$('bWall').onclick = () => { if (!game) return; game.cmd(local.pid, { t: 'wallMode', on: !game.factory.wallMode }); };
$('bPlayer').onclick = () => { local.pid = (local.pid + 1) % PLAYERS.length; $('bPlayer').textContent = `🦖 ${PLAYERS[local.pid].name}`; $('bPlayer').style.borderColor = '#' + PLAYERS[local.pid].color.toString(16).padStart(6, '0'); };
addEventListener('keydown', e => { if (e.key === '1') setMode('crane'); if (e.key === '2') setMode('cmd'); if (e.key === ' ') $('bPause').click(); if (e.key === 'Tab') { e.preventDefault(); $('bPlayer').click(); } });

// ---------- floating labels (hp bars, stars, ? on bad piles) ----------
const labels = new Map(), proj = new THREE.Vector3();
function label(key, worldPos, html, cls) {
  let el = labels.get(key);
  if (!el) { el = document.createElement('div'); el.className = 'lbl ' + (cls || ''); $('labels').appendChild(el); labels.set(key, el); }
  proj.copy(worldPos).project(camera);
  const r = canvas.getBoundingClientRect();
  if (proj.z > 1) { el.style.display = 'none'; } else { el.style.display = ''; el.style.transform = `translate(${(proj.x + 1) / 2 * r.width}px,${(1 - proj.y) / 2 * r.height}px) translate(-50%,-100%)`; }
  if (el._h !== html) { el.innerHTML = html; el._h = html; }
  el._seen = true;
}
const bar = (f, col) => `<div class="hp"><i style="width:${Math.max(0, f) * 100}%;background:${col}"></i></div>`;
function updateLabels() {
  for (const el of labels.values()) el._seen = false;
  for (const e of game.ents.values()) {
    if (e.type === 'tank') label(e.id, new THREE.Vector3(e.x, e.topY + 0.5, e.z), (stars(e) ? `<div class="st">${'★'.repeat(stars(e))}</div>` : '') + bar(e.hp / e.maxHp, e.team === 'black' ? '#e05a47' : '#7cc46a'));
    else if (e.type === 'receiver') label(e.id, new THREE.Vector3(...Object.values(e.body.translation())).setY(3.9), bar(e.hp / e.maxHp, '#e05a47'));
    else if (e.type === 'factory') label(e.id, new THREE.Vector3(e.cx, 3.2, e.cz), bar(e.hp / e.maxHp, '#7cc46a') + (e.fuel > 0 ? bar(e.prog, '#e8a33d') : ''));
    else if (e.type === 'wall' && e.hp < e.maxHp) { const t = e.body.translation(); label(e.id, new THREE.Vector3(t.x, t.y + 0.8, t.z), bar(e.hp / e.maxHp, '#c9b58a')); }
  }
  game.piles.forEach(p => { if (p.members.length > 1 && !p.a.valid) label('pile' + p.members[0].id, new THREE.Vector3(p.x, p.top + 0.4, p.z), '?', 'q'); });
  for (const [k, el] of labels) if (!el._seen) { el.remove(); labels.delete(k); }
}

// ---------- HUD ----------
let hudT = 0;
function hud(dt) {
  if (msgT > 0 && (msgT -= dt) <= 0) $('hint').textContent = '';
  if (!$('hint').textContent) {
    const c = game.cranes[local.pid];
    $('hint').textContent = local.mode === 'crane' ? (c.carry ? 'Tap where to drop it — on a pile to stack, on the factory hopper to feed it' : '🦖 Tap a part, crate, boulder or wall to grab it · drag to turn the camera')
      : '🎯 Tap your tank, then tap the ground to move or an enemy to attack';
  }
  if ((hudT -= dt) > 0) return; hudT = 0.15;
  const f = game.factory;
  $('fhp').textContent = Math.max(0, Math.ceil(f.hp));
  $('fuel').textContent = f.fuel;
  $('queue').innerHTML = f.wallMode ? 'Making: <span>🧱</span>' : 'Next:' + f.queue.map(p => `<span title="${PARTS[p].name}">${PARTS[p].icon}</span>`).join('');
  $('bWall').classList.toggle('on', f.wallMode); $('bWall').textContent = f.wallMode ? '🧱 Walls' : '⚙️ Parts';
  $('recv').textContent = game.list('receiver').length;
  $('wave').textContent = `Wave ${game.waveN + 1} in ${Math.ceil(game.waveT)}s`;
  let s = local.selected && !local.selected.dead ? local.selected : null, html = '';
  if (s) {
    const st = s.stats;
    html = `<div><b>Tank</b> ${'⭐'.repeat(stars(s))} · HP ${Math.ceil(s.hp)}/${Math.ceil(s.maxHp)} · ⚡ ${st.power}/${st.need} ${s.dirty ? '<span class="bad">· muddy</span>' : ''}</div><div class="parts">${s.parts.map(p => `<span>${PARTS[p.id].icon} ${PARTS[p.id].name}</span>`).join('')}</div>`;
  } else {
    const ld = game.lastDropped, pile = ld && game.piles.find(p => p.members.includes(ld));
    if (pile) { const a = pile.a; html = `<div><b>Pile</b> · ${pile.members.length}/${HEIGHT_LIMIT} tall · ⚡ ${a.power}/${a.need} ${a.valid ? '<span class="good">✓ welding…</span>' : `<span class="bad">✗ ${a.reason}</span>`}</div><div class="parts">${pile.members.map(m => `<span>${PARTS[m.part].icon} ${PARTS[m.part].name}</span>`).join('')}</div>`; }
    else html = `<span class="muted">Tank = <b>treads</b> on the bottom + a <b>radar</b> + enough <b>engine</b> ⚡ for its weapons. Max ${HEIGHT_LIMIT} parts. Stack carefully — parts can topple!</span>`;
  }
  if ($('info')._h !== html) { $('info').innerHTML = html; $('info')._h = html; }
}

// ---------- overlay ----------
let started = false;
function overlay(kind) {
  const o = $('overlay'), c = $('card'); o.style.display = 'flex';
  c.innerHTML = kind === 'intro' ? $('introTpl').innerHTML
    : kind === 'win' ? `<h1>Victory! 🏆</h1><p>Both receivers are rubble.</p><p class="muted">Waves survived: ${game.waveN}</p><button class="go" id="go">Play again</button>`
    : `<h1>Factory destroyed 💥</h1><p>The black tanks broke through. Try walling off the factory and building tanks early.</p><p class="muted">Waves survived: ${game.waveN}</p><button class="go" id="go">Try again</button>`;
  $('go').onclick = () => { o.style.display = 'none'; if (kind !== 'intro') location.reload(); else started = true; };
}

// ---------- boot ----------
function resize() { const r = canvas.getBoundingClientRect(); renderer.setSize(r.width, r.height, false); camera.aspect = r.width / r.height; camera.updateProjectionMatrix(); }
addEventListener('resize', resize);
let last = performance.now(), ended = false;
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (started) game.update(dt);
  game.render(dt);
  controls.target.x = Math.max(0, Math.min(W, controls.target.x)); controls.target.z = Math.max(0, Math.min(D, controls.target.z)); controls.target.y = 0;
  controls.update(); renderer.render(scene, camera);
  updateLabels(); hud(dt);
  if (local.selected?.dead) select(null);
  if (game.over && !ended) { ended = true; setTimeout(() => overlay(game.over), 1200); }
  requestAnimationFrame(loop);
}
(async () => {
  try {
    await initPhysics();
    game = new Game(scene); game.onMsg = showMsg;
    window.__game = game; window.__local = local;
    resize();
    if (camera.aspect < 1) { controls.target.set(9, 0, 12); camera.position.set(9, 30, 32); } // portrait phones: start framed on your base
    $('loading').remove(); overlay('intro'); requestAnimationFrame(loop);
  } catch (err) { $('loading').textContent = 'Could not start: ' + err.message; console.error(err); }
})();
