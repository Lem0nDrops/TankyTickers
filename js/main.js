// ===== Scrap Stackers 3D — rendering, camera, input, HUD =====
// Mouse:  left click = move crane / select tank (shift adds)   left drag = turn camera
//         right click = crane grab/drop, or command selected tanks (shift = queue)
//         shift + right drag = box select        wheel = zoom    middle drag = pan
// Keys:   WASD / arrows pan, Q/E turn, 1-4 select group, Shift/Ctrl+1-4 save group,
//         P patrol, H halt, Esc deselect, Space pause, Tab switch crane
// Touch:  Crane / Command buttons decide what a tap does
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { initPhysics, Game, stars, orderProblem } from './game.js';
import { PARTS, HEIGHT_LIMIT, W, D, PLAYERS, CAT_COLOR, CAT_NAME, BUILD_ORDER, WALL } from './config.js';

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
controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: null };
controls.keys = {}; // we handle the keyboard ourselves

let game = null, started = false;
const local = { pid: 0, mode: 'crane', sel: new Set(), patrol: false, groups: [[], [], [], []] };
const isTouchUI = matchMedia('(pointer: coarse)').matches;
document.body.classList.toggle('touch', isTouchUI);

// ---------- messages ----------
let msgT = 0;
function showMsg(t) { $('hint').textContent = t; msgT = 3.5; }

// ---------- picking ----------
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function pickScene(cx, cy) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  for (const h of ray.intersectObjects(scene.children, true)) {
    if (h.object.userData.entId) { const ent = game.ents.get(h.object.userData.entId); if (ent && !['ground'].includes(ent.type)) return { ent: ent.type === 'rock' ? null : ent, point: h.point }; }
    if (h.object.userData.ground) return { ent: null, point: h.point };
  }
  return null;
}
const PICKABLE = ['part', 'crate', 'boulder', 'wall', 'tank'];
const myTeam = () => PLAYERS[local.pid].team;
const isMine = e => e?.type === 'tank' && e.team === myTeam();
const isFoe = e => e && e.team && e.team !== myTeam() && ['tank', 'receiver'].includes(e.type);
function nearestPickable(point) {
  let bd = 0.9, best = null;
  for (const e of game.ents.values()) if (PICKABLE.includes(e.type) && (!e.team || e.team === myTeam())) { const p = game.pos(e), d = Math.hypot(p.x - point.x, p.z - point.z); if (d < bd) { bd = d; best = e; } }
  return best;
}

// ---------- selection ----------
function setSel(list, add = false) {
  if (!add) local.sel.clear();
  for (const t of list) if (isMine(t) && !t.dead) local.sel.add(t);
  syncRings();
}
function toggleSel(t) { if (local.sel.has(t)) local.sel.delete(t); else local.sel.add(t); syncRings(); }
function syncRings() { for (const t of game.list('tank')) t.ring.visible = local.sel.has(t); }
function selected() { for (const t of local.sel) if (t.dead) local.sel.delete(t); return [...local.sel]; }

// ---------- actions ----------
function craneAction(hit) {
  const c = game.cranes[local.pid];
  if (c.carry) { game.cmd(local.pid, { t: 'crane', x: hit.point.x, z: hit.point.z }); return; }
  let ent = hit.ent && PICKABLE.includes(hit.ent.type) && (!hit.ent.team || hit.ent.team === myTeam()) ? hit.ent : nearestPickable(hit.point);
  if (!ent) { game.cmd(local.pid, { t: 'craneMove', x: hit.point.x, z: hit.point.z }); return; }
  if (ent.type === 'part') game.lastDropped = ent;
  game.cmd(local.pid, { t: 'crane', entId: ent.id });
}
// spread a group's destinations so tanks don't pile onto one spot
function formation(n) {
  const out = [[0, 0]];
  for (let r = 1; out.length < n; r++) for (let i = -r; i <= r && out.length < n; i++) for (let j = -r; j <= r && out.length < n; j++) if (Math.max(Math.abs(i), Math.abs(j)) === r) out.push([i * 1.6, j * 1.6]);
  return out;
}
function commandTanks(hit, queue) {
  const tanks = selected(); if (!tanks.length) return false;
  if (isFoe(hit.ent)) { tanks.forEach(t => game.cmd(local.pid, { t: 'attack', tankId: t.id, targetId: hit.ent.id, queue })); marker(game.aimPoint(hit.ent), 0xff4040); }
  else {
    const off = formation(tanks.length), kind = local.patrol ? 'patrol' : 'move';
    tanks.forEach((t, i) => game.cmd(local.pid, { t: kind, tankId: t.id, x: Math.max(0.5, Math.min(W - 0.5, hit.point.x + off[i][0])), z: Math.max(0.5, Math.min(D - 0.5, hit.point.z + off[i][1])), queue }));
    marker(hit.point, local.patrol ? 0x6ac0e8 : 0xffffff);
    if (!queue) setPatrol(false);
  }
  return true;
}
function marker(p, color) { game.fxPuff(new THREE.Vector3(p.x, 0.15, p.z), color); }

function leftClick(cx, cy, shift) {
  const hit = pickScene(cx, cy); if (!hit) return;
  if (isMine(hit.ent)) { shift ? toggleSel(hit.ent) : setSel([hit.ent]); return; }
  if (!shift) setSel([]);
  game.cmd(local.pid, { t: 'craneMove', x: hit.point.x, z: hit.point.z });
}
function rightClick(cx, cy, shift) {
  const hit = pickScene(cx, cy); if (!hit) return;
  if (commandTanks(hit, shift)) return;
  craneAction(hit);
}
function touchTap(cx, cy) {
  const hit = pickScene(cx, cy); if (!hit) return;
  if (local.mode === 'crane') { craneAction(hit); return; }
  if (isMine(hit.ent)) { toggleSel(hit.ent); return; }
  if (!commandTanks(hit, false)) showMsg('Tap your tanks to select them, then tap where to go');
}

// ---------- pointer handling ----------
let down = null;
const boxEl = $('box');
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => {
  down = { x: e.clientX, y: e.clientY, t: performance.now(), btn: e.button, shift: e.shiftKey, touch: e.pointerType !== 'mouse', box: e.button === 2 && e.shiftKey };
});
addEventListener('pointermove', e => {
  if (down?.box) {
    const r = canvas.getBoundingClientRect(), x0 = Math.min(down.x, e.clientX) - r.left, y0 = Math.min(down.y, e.clientY) - r.top;
    Object.assign(boxEl.style, { display: Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8 ? 'block' : 'none', left: x0 + 'px', top: y0 + 'px', width: Math.abs(e.clientX - down.x) + 'px', height: Math.abs(e.clientY - down.y) + 'px' });
  }
  if (e.pointerType === 'mouse' && e.target === canvas) hover(e.clientX, e.clientY); else hideTip();
});
addEventListener('pointerup', e => {
  if (!down || !game || game.over || !started) { down = null; boxEl.style.display = 'none'; return; }
  const d = down; down = null; boxEl.style.display = 'none';
  const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y);
  if (d.touch) { if (moved < 10 && performance.now() - d.t < 600) touchTap(e.clientX, e.clientY); return; }
  if (d.btn === 0 && moved < 6) leftClick(e.clientX, e.clientY, e.shiftKey);
  else if (d.btn === 2 && d.box && moved > 8) boxSelect(d.x, d.y, e.clientX, e.clientY);
  else if (d.btn === 2 && moved < 8) rightClick(e.clientX, e.clientY, e.shiftKey);
});
function boxSelect(x1, y1, x2, y2) {
  const r = canvas.getBoundingClientRect(), v = new THREE.Vector3(), out = [];
  const [lx, hx, ly, hy] = [Math.min(x1, x2), Math.max(x1, x2), Math.min(y1, y2), Math.max(y1, y2)];
  for (const t of game.list('tank')) {
    if (!isMine(t)) continue;
    v.set(t.x, t.y0 + 0.3, t.z).project(camera);
    const sx = r.left + (v.x + 1) / 2 * r.width, sy = r.top + (1 - v.y) / 2 * r.height;
    if (sx >= lx && sx <= hx && sy >= ly && sy <= hy) out.push(t);
  }
  setSel(out); showMsg(out.length ? `Selected ${out.length} tank${out.length > 1 ? 's' : ''}` : 'No tanks in the box');
}

// ---------- hover tooltip ----------
let hoverT = 0;
function hover(cx, cy) {
  const now = performance.now(); if (now - hoverT < 80 || !game) return; hoverT = now;
  const hit = pickScene(cx, cy), e = hit?.ent, tip = $('tip');
  let html = '';
  if (e?.type === 'part') {
    const p = PARTS[e.part], col = CAT_COLOR[p.cat];
    const stat = p.cat === 'weapon' ? `💥 ${p.dmg} dmg · 🎯 range ${p.range} · ⚡ uses ${p.power}${p.lob ? ' · lobs over walls' : ''}${p.splash ? ' · splash' : ''}`
      : p.cat === 'engine' ? `⚡ gives ${p.power} power` : p.cat === 'radar' ? `🎯 +${p.range} range` : p.cat === 'treads' ? `🏃 speed ${p.speed} · ❤️ ${p.hp}${p.mudResist ? ' · grips mud' : ''}` : `❤️ +${p.hp} armor`;
    const c = game.cranes[local.pid], why = c.carry?.ent.type === 'part' && e !== c.carry.ent ? pileProblem(e, c.carry.ent.part) : null;
    html = `<b>${p.icon} ${p.name}</b> <span class="cat" style="background:${col}">${CAT_NAME[p.cat]}</span><div>${stat}</div>` + (why ? `<div class="bad">🚫 ${why}</div>` : '');
  } else if (e?.type === 'tank') {
    html = `<b>${e.team === myTeam() ? 'Your tank' : 'Black tank'}</b> ${'⭐'.repeat(stars(e))} · ❤️ ${Math.ceil(e.hp)}/${Math.ceil(e.maxHp)}<div>${[...e.parts].sort((a, b) => b.lp[1] - a.lp[1]).map(p => PARTS[p.id].icon).join(' ')}</div>`;
  } else if (e?.type === 'wall') html = `<b>🧱 Wall block</b> · ❤️ ${Math.ceil(e.hp)}/${WALL.hp}<div>${e.set ? 'Set solid' : 'Loose — sets when the crane places it'}</div>`;
  else if (e?.type === 'crate') html = '<b>📦 Crate</b><div>Drop in the factory hopper for fuel</div>';
  else if (e?.type === 'boulder') html = '<b>🪨 Boulder</b><div>Factory fuel, or drop it on a black tank</div>';
  else if (e?.type === 'receiver') html = `<b>📡 Receiver</b> · ❤️ ${Math.ceil(e.hp)}<div>Destroy both to win</div>`;
  else if (e?.type === 'factory') html = `<b>🏭 Factory</b> · ❤️ ${Math.ceil(e.hp)}<div>Drop junk in the hopper on top</div>`;
  if (!html) { hideTip(); return; }
  tip.innerHTML = html; tip.style.display = 'block';
  const r = $('wrap').getBoundingClientRect();
  tip.style.left = Math.min(cx - r.left + 14, r.width - 250) + 'px'; tip.style.top = (cy - r.top + 16) + 'px';
}
function hideTip() { $('tip').style.display = 'none'; }
function pileProblem(target, add) {
  const pile = game.piles.find(p => p.members.includes(target));
  return orderProblem(pile ? pile.members.map(m => m.part) : [target.part], add);
}

// ---------- keyboard ----------
const keys = new Set();
let lastGroupKey = { n: -1, t: 0 };
addEventListener('keydown', e => {
  if (!game) return;
  keys.add(e.code);
  const g = /^Digit([1-4])$/.exec(e.code);
  if (g) {
    const n = +g[1] - 1;
    if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) { e.preventDefault(); saveGroup(n); }
    else selectGroup(n, true);
    return;
  }
  if (e.code === 'Escape') setSel([]);
  if (e.code === 'Space') { e.preventDefault(); $('bPause').click(); }
  if (e.code === 'Tab') { e.preventDefault(); $('bPlayer').click(); }
  if (e.code === 'KeyP') setPatrol(!local.patrol);
  if (e.code === 'KeyH') $('bStop').click();
  if (e.code.startsWith('Arrow')) e.preventDefault();
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
function saveGroup(n) { local.groups[n] = selected().map(t => t.id); showMsg(`Group ${n + 1} saved (${local.groups[n].length} tank${local.groups[n].length === 1 ? '' : 's'})`); }
function selectGroup(n, fromKey) {
  const list = local.groups[n].map(id => game.ents.get(id)).filter(t => t && !t.dead);
  local.groups[n] = list.map(t => t.id);
  if (!list.length) { showMsg(`Group ${n + 1} is empty — select tanks and press Shift+${n + 1} to save it`); return; }
  setSel(list);
  const now = performance.now();
  if (lastGroupKey.n === n && now - lastGroupKey.t < 400) { // double-tap: jump the camera to the group
    const cx = list.reduce((s, t) => s + t.x, 0) / list.length, cz = list.reduce((s, t) => s + t.z, 0) / list.length;
    const off = camera.position.clone().sub(controls.target); controls.target.set(cx, 0, cz); camera.position.copy(controls.target).add(off);
  }
  lastGroupKey = { n, t: now };
}
function panCamera(dt) {
  const fwd = new THREE.Vector3(); camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
  const right = new THREE.Vector3(-fwd.z, 0, fwd.x), move = new THREE.Vector3();
  if (keys.has('KeyW') || keys.has('ArrowUp')) move.add(fwd);
  if (keys.has('KeyS') || keys.has('ArrowDown')) move.sub(fwd);
  if (keys.has('KeyD') || keys.has('ArrowRight')) move.add(right);
  if (keys.has('KeyA') || keys.has('ArrowLeft')) move.sub(right);
  if (move.lengthSq()) { move.normalize().multiplyScalar(dt * (6 + camera.position.distanceTo(controls.target) * 0.3)); controls.target.add(move); camera.position.add(move); }
  const turn = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
  if (turn) { const off = camera.position.clone().sub(controls.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), turn * dt * 1.6); camera.position.copy(controls.target).add(off); }
}

// ---------- buttons ----------
function setMode(m) { local.mode = m; $('bCrane').classList.toggle('on', m === 'crane'); $('bCmd').classList.toggle('on', m === 'cmd'); }
function setPatrol(on) { local.patrol = on; $('bPatrol').classList.toggle('on', on); if (on) showMsg('🔁 Patrol: right-click a point (Shift+right-click to add more stops)'); }
$('bCrane').onclick = () => setMode('crane');
$('bCmd').onclick = () => setMode('cmd');
$('bPatrol').onclick = () => setPatrol(!local.patrol);
$('bStop').onclick = () => selected().forEach(t => game.cmd(local.pid, { t: 'stop', tankId: t.id }));
$('bPause').onclick = () => { if (!game) return; game.paused = !game.paused; $('bPause').textContent = game.paused ? '▶' : '⏸'; };
$('bWall').onclick = () => { if (!game) return; game.cmd(local.pid, { t: 'wallMode', on: !game.factory.wallMode }); };
$('bPlayer').onclick = () => { local.pid = (local.pid + 1) % PLAYERS.length; $('bPlayer').textContent = `🦖 ${PLAYERS[local.pid].name}`; $('bPlayer').style.borderColor = '#' + PLAYERS[local.pid].color.toString(16).padStart(6, '0'); };
$('bHelp').onclick = () => overlay('intro');
document.querySelectorAll('.grp').forEach((b, n) => {
  let pressT = 0;
  b.addEventListener('pointerdown', () => { pressT = performance.now(); });
  b.addEventListener('click', e => { if (e.shiftKey || performance.now() - pressT > 500) saveGroup(n); else selectGroup(n); });
});

// ---------- floating labels ----------
const labels = new Map(), proj = new THREE.Vector3();
function label(key, worldPos, html, cls) {
  let el = labels.get(key);
  if (!el) { el = document.createElement('div'); el.className = 'lbl ' + (cls || ''); $('labels').appendChild(el); labels.set(key, el); }
  proj.copy(worldPos).project(camera);
  const r = canvas.getBoundingClientRect();
  if (proj.z > 1) el.style.display = 'none';
  else { el.style.display = ''; el.style.transform = `translate(${(proj.x + 1) / 2 * r.width}px,${(1 - proj.y) / 2 * r.height}px) translate(-50%,-100%)`; }
  if (el._h !== html) { el.innerHTML = html; el._h = html; }
  el._seen = true;
}
const bar = (f, col) => `<div class="hp"><i style="width:${Math.max(0, f) * 100}%;background:${col}"></i></div>`;
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
function updateLabels() {
  for (const el of labels.values()) el._seen = false;
  const zoomedOut = camera.position.distanceTo(controls.target) > 40;
  for (const e of game.ents.values()) {
    if (e.type === 'tank') label(e.id, V3(e.x, e.y0 + e.topY + 0.5, e.z), (stars(e) ? `<div class="st">${'★'.repeat(stars(e))}</div>` : '') + groupTag(e) + bar(e.hp / e.maxHp, e.team === 'black' ? '#e05a47' : '#7cc46a'));
    else if (e.type === 'receiver') { const t = e.body.translation(); label(e.id, V3(t.x, 3.9, t.z), bar(e.hp / e.maxHp, '#e05a47')); }
    else if (e.type === 'factory') label(e.id, V3(e.cx, 3.2, e.cz), bar(e.hp / e.maxHp, '#7cc46a') + (e.fuel > 0 ? bar(e.prog, '#e8a33d') : ''));
    else if (e.type === 'wall' && e.hp < e.maxHp) { const t = e.body.translation(); label(e.id, V3(t.x, t.y + 0.9, t.z), bar(e.hp / e.maxHp, '#c9b58a')); }
    else if (e.type === 'part' && !zoomedOut) { // icon badge on every loose part, ringed in its category color
      const t = e.body.translation(), p = PARTS[e.part];
      label(e.id, V3(t.x, t.y + e.hh + 0.25, t.z), `<span style="border-color:${CAT_COLOR[p.cat]}">${p.icon}</span>`, 'pb');
    }
  }
  game.piles.forEach(p => { if (p.members.length > 1 && !p.a.valid) label('pile' + p.members[0].id, V3(p.x + 0.7, p.top + 0.2, p.z), '?', 'q'); });
  for (const [k, el] of labels) if (!el._seen) { el.remove(); labels.delete(k); }
}
function groupTag(t) { const n = local.groups.findIndex(g => g.includes(t.id)); return n >= 0 ? `<div class="gt">${n + 1}</div>` : ''; }

// ---------- HUD ----------
let hudT = 0;
function hud(dt) {
  if (msgT > 0 && (msgT -= dt) <= 0) $('hint').textContent = '';
  if (!$('hint').textContent) {
    const c = game.cranes[local.pid], n = selected().length;
    $('hint').textContent = isTouchUI
      ? (local.mode === 'crane' ? (c.carry ? 'Tap where to drop it' : '🦖 Tap something to grab it') : '🎯 Tap tanks to select, then tap where to go')
      : n ? `${n} tank${n > 1 ? 's' : ''} selected · right-click to move/attack · Shift+right-click to queue${local.patrol ? ' · 🔁 PATROL' : ''}`
      : c.carry ? 'Right-click where to drop it · left-click just moves the crane' : 'Left-click: move crane / select tank · Right-click: grab · Shift+right-drag: box select';
  }
  if ((hudT -= dt) > 0) return; hudT = 0.15;
  const f = game.factory;
  $('fhp').textContent = Math.max(0, Math.ceil(f.hp));
  $('fuel').textContent = f.fuel;
  $('queue').innerHTML = f.wallMode ? 'Making: <span>🧱</span>' : 'Next:' + f.queue.map(p => `<span title="${PARTS[p].name}" style="border-bottom:3px solid ${CAT_COLOR[PARTS[p].cat]}">${PARTS[p].icon}</span>`).join('');
  $('bWall').classList.toggle('on', f.wallMode); $('bWall').textContent = f.wallMode ? '🧱 Walls' : '⚙️ Parts';
  $('recv').textContent = game.list('receiver').length;
  $('wave').textContent = `Wave ${game.waveN + 1} in ${Math.ceil(game.waveT)}s`;
  document.querySelectorAll('.grp').forEach((b, n) => { const k = local.groups[n].filter(id => game.ents.get(id)).length; b.innerHTML = `${n + 1}<small>${k || ''}</small>`; b.classList.toggle('has', k > 0); });
  const sel = selected(); let html = '';
  if (sel.length === 1) {
    const s = sel[0], st = s.stats, q = s.queue.length;
    html = `<div><b>Tank</b> ${'⭐'.repeat(stars(s))} · ❤️ ${Math.ceil(s.hp)}/${Math.ceil(s.maxHp)} · ⚡ ${st.power}/${st.need} · ${s.order ? (s.order.type === 'patrol' ? '🔁 patrolling' : s.order.type) : 'idle'}${q ? ` (+${q} queued)` : ''} ${s.dirty ? '<span class="bad">· muddy</span>' : ''}</div>${partsRow([...s.parts].sort((a, b) => a.lp[1] - b.lp[1]).map(p => p.id))}`;
  } else if (sel.length > 1) {
    html = `<div><b>${sel.length} tanks</b> · ❤️ ${Math.ceil(sel.reduce((a, t) => a + t.hp, 0))} total</div><div class="parts">${sel.map(t => `<span>${'⭐'.repeat(stars(t)) || '·'} ${Math.ceil(t.hp)}❤️</span>`).join('')}</div>`;
  } else {
    const ld = game.lastDropped, pile = ld && game.piles.find(p => p.members.includes(ld));
    if (pile) { const a = pile.a; html = `<div><b>Pile</b> · ${pile.members.length}/${HEIGHT_LIMIT} · ⚡ ${a.power}/${a.need} ${a.valid ? '<span class="good">✓ welding…</span>' : `<span class="bad">✗ ${a.reason}</span>`}</div>${partsRow(pile.members.map(m => m.part))}`; }
    else html = `<div><b>Build order (bottom → top):</b></div><div class="parts">${['treads', 'engine', 'radar', 'weapon'].map(c => `<span style="border-left:4px solid ${CAT_COLOR[c]}">${CAT_NAME[c]}${c === 'weapon' ? ' / Armor' : ''}</span>`).join('→')}</div>`;
  }
  if ($('info')._h !== html) { $('info').innerHTML = html; $('info')._h = html; }
}
const partsRow = ids => `<div class="parts">${ids.map(id => `<span style="border-left:4px solid ${CAT_COLOR[PARTS[id].cat]}">${PARTS[id].icon} ${PARTS[id].name}</span>`).join('')}</div>`;

// ---------- overlay ----------
function overlay(kind) {
  const o = $('overlay'), c = $('card'); o.style.display = 'flex';
  if (game && started) game.paused = true;
  c.innerHTML = kind === 'intro' ? $('introTpl').innerHTML
    : kind === 'win' ? `<h1>Victory! 🏆</h1><p>Both receivers are rubble.</p><p class="muted">Waves survived: ${game.waveN}</p><button class="go" id="go">Play again</button>`
    : `<h1>Factory destroyed 💥</h1><p>The black tanks broke through. Try walling off the factory and building tanks early.</p><p class="muted">Waves survived: ${game.waveN}</p><button class="go" id="go">Try again</button>`;
  if (kind === 'intro' && started) $('go').textContent = 'Back to the game';
  $('go').onclick = () => { o.style.display = 'none'; if (kind !== 'intro') location.reload(); else { started = true; game.paused = false; $('bPause').textContent = '⏸'; } };
}

// ---------- boot ----------
function resize() { const r = canvas.getBoundingClientRect(); renderer.setSize(r.width, r.height, false); camera.aspect = r.width / r.height; camera.updateProjectionMatrix(); }
addEventListener('resize', resize);
let last = performance.now(), ended = false;
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (started) { game.update(dt); panCamera(dt); }
  game.render(dt);
  controls.target.x = Math.max(0, Math.min(W, controls.target.x)); controls.target.z = Math.max(0, Math.min(D, controls.target.z)); controls.target.y = 0;
  controls.update(); renderer.render(scene, camera);
  updateLabels(); hud(dt);
  if (game.over && !ended) { ended = true; setTimeout(() => overlay(game.over), 1200); }
  requestAnimationFrame(loop);
}
(async () => {
  try {
    await initPhysics();
    game = new Game(scene); game.onMsg = showMsg;
    window.__game = game; window.__local = local; window.__ui = { leftClick, rightClick, boxSelect, selectGroup, saveGroup, camera, controls };
    resize();
    if (camera.aspect < 1) { controls.target.set(9, 0, 12); camera.position.set(9, 30, 32); } // portrait phones: start framed on your base
    $('loading').remove(); overlay('intro'); requestAnimationFrame(loop);
  } catch (err) { $('loading').textContent = 'Could not start: ' + err.message; console.error(err); }
})();
