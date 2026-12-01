// ===== Scrap Stackers 3D — rendering, camera, input, HUD =====
// Mouse:  left click = move crane / select tank (shift adds)   left drag = turn camera
//         right click = crane grab/drop, or command selected tanks (shift = queue)
//         shift + right drag = box select        wheel = zoom    middle drag = pan
// Keys:   WASD / arrows pan, Q/E turn, 1-4 select group, Shift/Ctrl+1-4 save group,
//         P patrol, H halt, Esc deselect, Space pause, Tab switch crane
// Touch:  Crane / Command buttons decide what a tap does
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { initPhysics, Game, stars, orderProblem } from './game.js?v=8';
import { PARTS, HEIGHT_LIMIT, W, D, PLAYERS, CAT_COLOR, CAT_NAME, BUILD_ORDER, WALL, RADAR_PAD } from './config.js?v=8';

export const BUILD = 8;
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
const local = { pid: 0, mode: 'crane', sel: new Set(), patrol: false, groups: [[], [], [], []], hover: null, inspect: null };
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
  if (isMine(hit.ent)) { shift ? toggleSel(hit.ent) : setSel([hit.ent]); setMode('cmd'); return; }
  if (!shift && local.mode === 'crane') setSel([]);
  game.cmd(local.pid, { t: 'craneMove', x: hit.point.x, z: hit.point.z }); // left-click never grabs
  game.fxSnap(new THREE.Vector3(hit.point.x, 0.05, hit.point.z));
}
function rightClick(cx, cy, shift) {
  const hit = pickScene(cx, cy); if (!hit) return;
  if (local.mode === 'cmd') { if (!commandTanks(hit, shift)) showMsg('🎯 Select tanks first: left-click a tank, or Shift+right-drag a box'); return; }
  craneAction(hit);
}
function touchTap(cx, cy) {
  const hit = pickScene(cx, cy); if (!hit) return;
  if (local.mode === 'crane') { if (hit.ent) local.inspect = hit.ent; craneAction(hit); return; }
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
  if (e.pointerType === 'mouse' && e.target === canvas) hover(e.clientX, e.clientY);
  else if (!e.target.closest?.('[data-part]')) { hideTip(); local.hover = null; }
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
  setSel(out); if (out.length) setMode('cmd'); showMsg(out.length ? `Selected ${out.length} tank${out.length > 1 ? 's' : ''}` : 'No tanks in the box');
}

// ---------- tags: what is it, and how strong? ----------
// Shown when hovering things in the world, parts in the HUD, and in the HUD's Inspect panel.
const weaponDps = p => p.dmg / p.cd * (p.splash ? 1.6 : 1);
const SCORE = { weapon: weaponDps, engine: p => p.power, radar: p => p.range + (p.hp || 0) / 15, treads: p => p.hp * p.speed, armor: p => p.hp };
const MAX = {};
for (const p of Object.values(PARTS)) MAX[p.cat] = Math.max(MAX[p.cat] || 0, SCORE[p.cat](p));
const statMax = (cat, f) => Math.max(...Object.values(PARTS).filter(p => p.cat === cat).map(f));
const powerStars = p => Math.max(1, Math.round(SCORE[p.cat](p) / MAX[p.cat] * 5));
const starRow = n => `<span class="pw">${'★'.repeat(n)}<i>${'★'.repeat(5 - n)}</i></span>`;
const sbar = (label, v, max, txt, col) => `<div class="sb"><span>${label}</span><div class="sbar"><i style="width:${Math.min(100, v / max * 100)}%;background:${col}"></i></div><em>${txt}</em></div>`;
function partTag(id, note = '') {
  const p = PARTS[id], col = CAT_COLOR[p.cat]; let bars = '', notes = [];
  if (p.cat === 'weapon') {
    bars = sbar('Damage', p.dmg, statMax('weapon', q => q.dmg), p.dmg, col) + sbar('Range', p.range, statMax('weapon', q => q.range), p.range, col)
      + sbar('Fire rate', 1 / p.cd, statMax('weapon', q => 1 / q.cd), (1 / p.cd).toFixed(1) + '/s', col) + sbar('⚡ Uses', p.power, 3, p.power, '#ffd34d');
    if (p.lob) notes.push('Lobs over walls'); if (p.splash) notes.push('Splash damage');
  } else if (p.cat === 'engine') bars = sbar('⚡ Power', p.power, statMax('engine', q => q.power), p.power, col);
  else if (p.cat === 'radar') bars = sbar('Range +', p.range, statMax('radar', q => q.range), '+' + p.range, col) + (p.hp ? sbar('Toughness', p.hp, 50, '+' + p.hp, col) : '');
  else if (p.cat === 'treads') { bars = sbar('Speed', p.speed, statMax('treads', q => q.speed), p.speed, col) + sbar('Toughness', p.hp, statMax('treads', q => q.hp), p.hp, col); if (p.mudResist) notes.push('Grips mud'); }
  else bars = sbar('Toughness', p.hp, statMax('armor', q => q.hp), '+' + p.hp, col);
  if (p.cat === 'radar') notes.push('Indestructible — returns to the radar pad');
  if (p.black) notes.push('Black-tank part');
  return `<div class="tag" style="border-color:${col}"><div class="th"><span class="ti">${p.icon}</span><b>${p.name}</b><span class="cat" style="background:${col}">${CAT_NAME[p.cat]}</span></div>
    <div class="pr">Power ${starRow(powerStars(p))}</div>${bars}${notes.length ? `<div class="nt">${notes.join(' · ')}</div>` : ''}${note}</div>`;
}
function tankTag(t) {
  const st = t.stats, dps = st.weapons.reduce((a, w) => a + weaponDps(w), 0) * (t.team === 'black' ? 0.55 : 1) * (1 + 0.15 * stars(t));
  const rng = st.weapons.length ? Math.max(...st.weapons.map(w => w.range)) + st.rangeBonus : 0, col = t.team === 'black' ? '#e05a47' : '#8fd47c';
  const rating = Math.max(1, Math.min(5, Math.round(dps / 4 + t.maxHp / 60)));
  return `<div class="tag" style="border-color:${col}"><div class="th"><span class="ti">${t.team === 'black' ? '☠️' : '🛡️'}</span><b>${t.team === myTeam() ? 'Your tank' : 'Black tank'}</b> ${'⭐'.repeat(stars(t))}</div>
    <div class="pr">Power ${starRow(rating)}</div>${sbar('Health', t.hp, t.maxHp, `${Math.ceil(t.hp)}/${Math.ceil(t.maxHp)}`, col)}${sbar('Damage/s', dps, 12, dps.toFixed(1), '#e8443a')}${sbar('Range', rng, 11, rng.toFixed(1), '#2fd0e0')}${sbar('Speed', st.speed, 2.2, st.speed, '#e0a83a')}
    <div class="nt">${[...t.parts].sort((a, b) => a.lp[1] - b.lp[1]).map(p => PARTS[p.id].icon).join(' → ')}</div></div>`;
}
function simpleTag(icon, name, lines, hp, max) {
  return `<div class="tag"><div class="th"><span class="ti">${icon}</span><b>${name}</b></div>${hp !== undefined ? sbar('Health', hp, max, `${Math.ceil(hp)}/${max}`, '#8fd47c') : ''}<div class="nt">${lines}</div></div>`;
}
function tagFor(e) {
  if (!e || e.dead) return '';
  if (e.type === 'part') { const c = game.cranes[local.pid], why = c.carry?.ent.type === 'part' && e !== c.carry.ent ? pileProblem(e, c.carry.ent.part) : null; return partTag(e.part, why ? `<div class="bad">🚫 ${why}</div>` : ''); }
  if (e.type === 'tank') return tankTag(e);
  if (e.type === 'wall') return simpleTag('🧱', 'Wall block', e.set ? 'Set solid · stops straight shots' : 'Loose · sets once the crane places it', e.hp, WALL.hp);
  if (e.type === 'crate') return simpleTag('📦', 'Crate', 'Drop in the factory hopper for 1 fuel');
  if (e.type === 'boulder') return simpleTag('🪨', 'Boulder', 'Factory fuel, or drop it on a black tank (35 damage)');
  if (e.type === 'receiver') return simpleTag('📡', 'Receiver', 'Beams in black tanks · destroy both to win', e.hp, e.maxHp);
  if (e.type === 'factory') return simpleTag('🏭', 'Factory', 'Drop junk in the hopper on top · protect it!', e.hp, e.maxHp);
  return '';
}
let hoverT = 0;
function hover(cx, cy) {
  const now = performance.now(); if (now - hoverT < 80 || !game) return; hoverT = now;
  const e = pickScene(cx, cy)?.ent; local.hover = e || null;
  const html = tagFor(e);
  if (!html || game.paused) { hideTip(); return; }
  showTip(html, cx, cy);
}
function showTip(html, cx, cy) {
  const tip = $('tip'); if (tip._h !== html) { tip.innerHTML = html; tip._h = html; } tip.style.display = 'block';
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = Math.max(4, Math.min(cx + 16, innerWidth - w - 6)) + 'px';
  tip.style.top = (cy + 18 + h > innerHeight ? cy - h - 12 : cy + 18) + 'px';
}
function hideTip() { $('tip').style.display = 'none'; }
// HUD parts (factory queue, selection, inspect) show the same tag on hover
document.addEventListener('pointerover', e => {
  const el = e.target.closest?.('[data-part]'); if (!el || e.pointerType !== 'mouse') return;
  const r = el.getBoundingClientRect(); showTip(partTag(el.dataset.part), r.left, r.bottom - 10);
});
document.addEventListener('pointerout', e => { if (e.target.closest?.('[data-part]')) hideTip(); });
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
  if (e.code === 'KeyC') setMode('crane');
  if (e.code === 'KeyT') setMode('cmd');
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
  setSel(list); setMode('cmd');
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
function setMode(m) { if (local.mode !== m && game) showMsg(m === 'cmd' ? '🎯 Command Tanks: right-click to move/attack with selected tanks' : '🦖 Crane: right-click to grab and drop'); local.mode = m; $('bCrane').classList.toggle('on', m === 'crane'); $('bCmd').classList.toggle('on', m === 'cmd'); document.body.dataset.mode = m; }
function setPatrol(on) { local.patrol = on; $('bPatrol').classList.toggle('on', on); if (on) showMsg('🔁 Patrol: right-click a point (Shift+right-click to add more stops)'); }
$('bCrane').onclick = () => setMode('crane');
$('bCmd').onclick = () => setMode('cmd');
$('bPatrol').onclick = () => setPatrol(!local.patrol);
$('bStop').onclick = () => selected().forEach(t => game.cmd(local.pid, { t: 'stop', tankId: t.id }));
function setPaused(p) { if (!game) return; game.paused = p; $('bPause').textContent = p ? '▶ Resume' : '⏸ Pause'; $('bPause').classList.toggle('paused', p); $('paused').style.display = p && started && $('overlay').style.display !== 'flex' ? 'flex' : 'none'; }
$('bPause').onclick = () => setPaused(!game.paused);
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
  label('pad', V3(RADAR_PAD.x, 0.7, RADAR_PAD.z), '📡 Radar pad', 'pad');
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
      : local.mode === 'cmd' ? (n ? `🎯 ${n} tank${n > 1 ? 's' : ''} selected · right-click: move / attack · Shift+right-click: queue${local.patrol ? ' · 🔁 PATROL ON' : ''}` : '🎯 Left-click a tank or Shift+right-drag a box to select · press C for the crane')
      : c.carry ? '🦖 Right-click where to drop it · left-click just moves the crane' : '🦖 Right-click to grab · left-click moves the crane or selects a tank';
  }
  if ((hudT -= dt) > 0) return; hudT = 0.15;
  const f = game.factory;
  $('fhp').textContent = `${Math.max(0, Math.ceil(f.hp))} / ${f.maxHp}`;
  $('fhpBar').style.width = Math.max(0, f.hp / f.maxHp * 100) + '%'; $('fhpBar').style.background = f.hp / f.maxHp < 0.35 ? '#e8705f' : '#8fd47c';
  $('fuel').textContent = f.fuel;
  $('progBar').style.width = (f.fuel > 0 ? f.prog * 100 : 0) + '%';
  $('qlabel').textContent = f.wallMode ? 'MAKING' : 'NEXT';
  const qh = f.wallMode ? '<span title="Wall block">🧱</span>' : f.queue.map(p => `<span data-part="${p}" style="border-bottom-color:${CAT_COLOR[PARTS[p].cat]}">${PARTS[p].icon}</span>`).join('');
  if ($('queue')._h !== qh) { $('queue').innerHTML = qh; $('queue')._h = qh; }
  $('bWall').classList.toggle('on', f.wallMode); $('bWall').textContent = f.wallMode ? '🧱 Walls' : '⚙️ Parts';
  $('recv').textContent = game.list('receiver').length;
  const wt = Math.max(0, Math.ceil(game.waveT));
  $('wave').textContent = `${Math.floor(wt / 60)}:${String(wt % 60).padStart(2, '0')}`;
  $('waveLabel').textContent = `WAVE ${game.waveN + 1} IN`; $('wavePanel').classList.toggle('soon', wt <= 10);
  $('infoHead').textContent = selected().length ? 'SELECTION' : (game.lastDropped && game.piles.some(p => p.members.includes(game.lastDropped)) ? 'PILE' : 'HOW TO BUILD');
  $('infoHead').parentElement.classList.toggle('idle', $('infoHead').textContent === 'HOW TO BUILD');
  document.querySelectorAll('.grp').forEach((b, n) => { const k = local.groups[n].filter(id => game.ents.get(id)).length; b.innerHTML = `${n + 1}<small>${k || ''}</small>`; b.classList.toggle('has', k > 0); });
  // Inspect panel: what you're pointing at, else what the crane carries, else the last thing tapped
  const c0 = game.cranes[local.pid], insp = [local.hover, c0.carry?.ent, local.inspect].find(e => e && !e.dead && game.ents.has(e.id));
  const ih = insp ? tagFor(insp) : '<div class="muted">Point at anything to see what it is and how strong it is.</div>';
  $('inspHead').textContent = insp === local.hover && insp ? 'INSPECT' : insp === c0.carry?.ent && insp ? 'CRANE CARRYING' : 'INSPECT';
  if ($('inspect')._h !== ih) { $('inspect').innerHTML = ih; $('inspect')._h = ih; }
  const sel = selected(); let html = '';
  if (sel.length === 1) {
    const s = sel[0], st = s.stats, q = s.queue.length;
    html = `<div><b>Tank</b> ${'⭐'.repeat(stars(s))} · ❤️ ${Math.ceil(s.hp)}/${Math.ceil(s.maxHp)} · ⚡ ${st.power}/${st.need} · ${s.order ? (s.order.type === 'patrol' ? '🔁 patrolling' : s.order.type) : 'idle'}${q ? ` (+${q} queued)` : ''} ${s.dirty ? '<span class="bad">· muddy</span>' : ''}</div>${partsRow([...s.parts].sort((a, b) => a.lp[1] - b.lp[1]).map(p => p.id))}`;
  } else if (sel.length > 1) {
    html = `<div><b>${sel.length} tanks</b> · ❤️ ${Math.ceil(sel.reduce((a, t) => a + t.hp, 0))} total</div><div class="parts">${sel.map(t => `<span>${[...t.parts].sort((a, b) => a.lp[1] - b.lp[1]).map(p => PARTS[p.id].icon).join('')} ${'⭐'.repeat(stars(t))} ${Math.ceil(t.hp)}❤️</span>`).join('')}</div>`;
  } else {
    const ld = game.lastDropped, pile = ld && game.piles.find(p => p.members.includes(ld));
    if (pile) { const a = pile.a; html = `<div><b>Pile</b> · ${pile.members.length}/${HEIGHT_LIMIT} · ⚡ ${a.power}/${a.need} ${a.valid ? '<span class="good">✓ welding…</span>' : `<span class="bad">✗ ${a.reason}</span>`}</div>${partsRow(pile.members.map(m => m.part))}`; }
    else html = `<div><b>Build order (bottom → top):</b></div><div class="parts">${[['treads', 'Treads'], ['engine', 'Engine ×1–2'], ['weapon', 'Weapons ×0–3'], ['radar', 'Radar (last)']].map(([c, t]) => `<span style="border-left:4px solid ${CAT_COLOR[c]}">${t}</span>`).join('→')}</div>`;
  }
  if ($('info')._h !== html) { $('info').innerHTML = html; $('info')._h = html; }
}
const partsRow = ids => `<div class="parts">${ids.map(id => `<span data-part="${id}" style="border-left:4px solid ${CAT_COLOR[PARTS[id].cat]}">${PARTS[id].icon} ${PARTS[id].name}</span>`).join('')}</div>`;

// ---------- overlay ----------
function overlay(kind) {
  const o = $('overlay'), c = $('card'); o.style.display = 'flex';
  if (game && started) { game.paused = true; $('paused').style.display = 'none'; }
  c.innerHTML = kind === 'intro' ? $('introTpl').innerHTML
    : kind === 'win' ? `<h1>Victory! 🏆</h1><p>Both receivers are rubble.</p><p class="muted">Waves survived: ${game.waveN}</p><button class="go" id="go">Play again</button>`
    : `<h1>Factory destroyed 💥</h1><p>The black tanks broke through. Try walling off the factory and building tanks early.</p><p class="muted">Waves survived: ${game.waveN}</p><button class="go" id="go">Try again</button>`;
  if (kind === 'intro' && started) $('go').textContent = 'Back to the game';
  if ($('ver')) $('ver').textContent = BUILD;
  $('go').onclick = () => { o.style.display = 'none'; if (kind !== 'intro') location.reload(); else { started = true; setPaused(false); } };
}

// ---------- boot ----------
// The play area has a fixed size between the fixed-height HUD bars, so only a window resize changes the camera
function resize() {
  const r = canvas.getBoundingClientRect();
  renderer.setSize(r.width, r.height, false); camera.aspect = r.width / r.height; camera.updateProjectionMatrix();
}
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
