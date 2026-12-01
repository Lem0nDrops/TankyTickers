// ===== Scrap Stackers 3D — simulation =====
// All player actions come in through game.cmd(playerId, command). That's the seam
// where online co-op/PvP plugs in later: the host runs this sim and other players
// just send commands and receive snapshots.
import RAPIER from 'rapier';
import * as THREE from 'three';
import { W, D, MAP, PARTS, HEIGHT_LIMIT, CRUISE_Y, ROPE, FACTORY, RECEIVERS, RECEIVER_HP, WALL, ERAS, BALANCE, PLAYERS, RANK, CAT_NAME, BUILD_ORDER, LIMITS, RADAR_PAD, REPAIR_PAD } from './config.js?v=9';
import * as M from './models.js?v=9';
import { makeNav } from './nav.js?v=9';

export async function initPhysics() { await RAPIER.init(); }

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const tmpQ = new THREE.Quaternion(), tmpV = new THREE.Vector3();
const yawQuat = yaw => new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), yaw);
const wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const rand = (a, b) => a + Math.random() * (b - a);
const hdist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const STEP = 1 / 60;

export function analyze(ids) {
  const ps = ids.map(id => PARTS[id]), by = c => ps.filter(p => p.cat === c);
  const treads = by('treads'), eng = by('engine'), rad = by('radar'), wep = by('weapon'), arm = by('armor');
  const power = eng.reduce((s, p) => s + p.power, 0), need = wep.reduce((s, p) => s + p.power, 0);
  let reason = null;
  if (!ps.length) reason = 'Empty';
  else if (ps[0].cat !== 'treads') reason = 'Treads must go on the bottom';
  else if (treads.length > 1) reason = 'Only one set of treads allowed';
  else if (ps.some((p, i) => i > 0 && RANK[p.cat] < RANK[ps[i - 1].cat])) reason = 'Parts are out of order (' + BUILD_ORDER + ')';
  else if (!eng.length) reason = 'Needs an engine on the treads';
  else if (eng.length > LIMITS.engine) reason = `Max ${LIMITS.engine} engines`;
  else if (wep.length + arm.length > LIMITS.weapon) reason = `Max ${LIMITS.weapon} weapons/armor`;
  else if (need > power) reason = `Needs more engine power (${power}/${need})`;
  else if (!rad.length) reason = 'Add a radar on top to finish it';
  else if (rad.length > 1 || ps[ps.length - 1].cat !== 'radar') reason = 'The radar goes on top, last';
  const maxHp = (treads[0]?.hp || 10) + arm.reduce((s, p) => s + p.hp, 0) + rad.reduce((s, p) => s + (p.hp || 0), 0) + 10 * ps.length;
  return { valid: !reason, reason, power, need, maxHp, speed: treads[0]?.speed || 0, mudResist: !!treads[0]?.mudResist,
    rangeBonus: Math.max(0, ...rad.map(r => r.range)), weapons: wep };
}
// Why `add` can't go on top of the stack `ids` (bottom→top), or null if it can
export function orderProblem(ids, add) {
  const P = PARTS[add];
  if (!ids.length) return null;
  const ps = ids.map(i => PARTS[i]), top = ps[ps.length - 1], n = cats => ps.filter(p => cats.includes(p.cat)).length;
  if (ps[0].cat !== 'treads') return 'Only treads can start a stack — drop it on open ground';
  if (P.cat === 'treads') return 'Treads only go on the ground';
  if (top.cat === 'radar') return 'That tank is finished — the radar goes on last';
  if (RANK[P.cat] < RANK[top.cat]) return `${CAT_NAME[P.cat]} can't go above ${CAT_NAME[top.cat].toLowerCase()} — order is ${BUILD_ORDER}`;
  if (P.cat === 'engine' && n(['engine']) >= LIMITS.engine) return `Only ${LIMITS.engine} engines per tank`;
  if (P.cat !== 'engine' && !n(['engine'])) return 'Put an engine on the treads first';
  if ((P.cat === 'weapon' || P.cat === 'armor') && n(['weapon', 'armor']) >= LIMITS.weapon) return `Only ${LIMITS.weapon} weapons/armor per tank — add the radar to finish`;
  if (P.cat === 'weapon') { const a = analyze(ids); if (a.need + P.power > a.power) return `Not enough engine ⚡ for the ${P.name} (${a.power}/${a.need + P.power})`; }
  return null;
}
export const stars = e => e.xp >= 6 ? 3 : e.xp >= 3 ? 2 : e.xp >= 1 ? 1 : 0;

export class Game {
  constructor(scene, { mode = 'coop' } = {}) {
    this.scene = scene; this.mode = mode;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); this.world.timestep = STEP;
    this.ents = new Map(); this.byBody = new Map(); this.nextId = 1;
    this.nav = makeNav(W, D);
    this.t = 0; this.acc = 0; this.over = null; this.paused = false;
    this.projs = []; this.fx = [];
    this.onMsg = () => {};
    this.era = ERAS[0];
    this.scanT = 0; this.pileT = new Map(); this.piles = [];
    this.waveT = BALANCE.firstWave; this.waveN = 0; this.crateT = BALANCE.crateEvery;
    this.lastDropped = null;
    this.buildMap(); this.buildFactory(); this.buildPad(); this.buildReceivers(); this.buildCranes(); this.starterKit();
    this.rebuildNav();
  }
  msg(t) { this.onMsg(t); }

  // ---------- entity plumbing ----------
  add(ent) {
    ent.id = this.nextId++; this.ents.set(ent.id, ent);
    if (ent.body) { ent.body.userData = { id: ent.id }; this.byBody.set(ent.body.handle, ent); }
    if (ent.mesh) { ent.mesh.traverse(o => o.userData.entId = ent.id); this.scene.add(ent.mesh); }
    return ent;
  }
  remove(ent) {
    if (ent.dead) return; ent.dead = true;
    if (ent.above) { ent.above.below = null; ent.above.joint = null; ent.above = null; }
    if (ent.below) { ent.below.above = null; ent.below = null; ent.joint = null; }
    if (ent.body) { this.byBody.delete(ent.body.handle); this.world.removeRigidBody(ent.body); }
    if (ent.mesh) this.scene.remove(ent.mesh);
    this.ents.delete(ent.id);
  }
  entOfCollider(c) { const b = c.parent(); return b ? this.byBody.get(b.handle) : null; }
  // ----- locked stacks: each snapped part is held to the one below by a fixed joint -----
  link(below, e) {
    const j = this.world.createImpulseJoint(RAPIER.JointData.fixed({ x: 0, y: below.hh, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: -e.hh, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }), below.body, e.body, true);
    j.setContactsEnabled(false); e.below = below; e.joint = j; below.above = e;
  }
  unlink(e) { if (!e.below) return; if (e.joint) this.world.removeImpulseJoint(e.joint, true); e.below.above = null; e.below = null; e.joint = null; }
  chainTop(e) { while (e.above && !e.above.dead) e = e.above; return e; }
  chainBase(e) { while (e.below && !e.below.dead) e = e.below; return e; }
  chain(base) { const out = [base]; let e = base; while (e.above && !e.above.dead) { e = e.above; out.push(e); } return out; }
  list(type) { const out = []; for (const e of this.ents.values()) if (e.type === type) out.push(e); return out; }
  pos(e) { if (e.type === 'tank') return V(e.x, e.y0, e.z); const t = e.body.translation(); return V(t.x, t.y, t.z); }
  cellAt(x, z) { const i = Math.floor(x), j = Math.floor(z); return (i < 0 || j < 0 || i >= W || j >= D) ? 'R' : MAP[j][i]; }

  dynBody(x, y, z, { lin = 0.3, ang = 0.8 } = {}) {
    return this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z).setLinearDamping(lin).setAngularDamping(ang).setCcdEnabled(true));
  }
  cuboid(body, w, h, d, { density = 1, friction = 1, ox = 0, oy = 0, oz = 0, q = null } = {}) {
    let cd = RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setDensity(density).setFriction(friction).setRestitution(0).setTranslation(ox, oy, oz);
    if (q) cd = cd.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    return this.world.createCollider(cd, body);
  }

  // ---------- world ----------
  buildMap() {
    const ground = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.cuboid(ground, W + 20, 1, D + 20, { oy: -0.5, ox: W / 2, oz: D / 2 });
    for (const [x, z, w, d] of [[W / 2, -0.5, W, 1], [W / 2, D + 0.5, W, 1], [-0.5, D / 2, 1, D], [W + 0.5, D / 2, 1, D]])
      this.cuboid(ground, w, 8, d, { ox: x, oy: 4, oz: z });
    const gm = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ map: M.groundTexture(), roughness: 1 }));
    gm.rotation.x = -Math.PI / 2; gm.position.set(W / 2, 0, D / 2); gm.receiveShadow = true; gm.userData.ground = true; this.scene.add(gm);
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(W, 1.2, D), M.mat(0x4a3520)); skirt.position.set(W / 2, -0.61, D / 2); this.scene.add(skirt);
    this.add({ type: 'ground', body: ground, mesh: null });
    for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) if (MAP[j][i] === 'R') {
      const b = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(i + 0.5, 0.6, j + 0.5));
      this.cuboid(b, 1, 1.2, 1);
      const m = M.rockMesh(i * 7 + j); m.position.set(i + 0.5, 0, j + 0.5);
      this.add({ type: 'rock', body: b, mesh: m });
    }
  }
  buildFactory() {
    const f = FACTORY, cx = f.x + f.w / 2, cz = f.z + f.d / 2;
    const b = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(cx, f.h / 2, cz));
    this.cuboid(b, f.w, f.h, f.d);
    const m = M.factoryMesh(); m.position.set(cx, 0, cz);
    this.factory = this.add({ type: 'factory', team: 'blue', body: b, mesh: m, hp: f.hp, maxHp: f.hp, cx, cz,
      fuel: BALANCE.startFuel, prog: 0, wallMode: false, queue: Array.from({ length: 4 }, () => this.randPart()) });
  }
  buildPad() {
    const m = M.radarPadMesh(); m.position.set(RADAR_PAD.x, 0, RADAR_PAD.z); this.scene.add(m); this.padMesh = m;
    const rp = M.repairPadMesh(REPAIR_PAD.r); rp.position.set(REPAIR_PAD.x, 0, REPAIR_PAD.z); this.scene.add(rp);
  }
  // Radars can't be destroyed: they beam back to the radar pad to be reused
  isRadar(e) { return e?.type === 'part' && PARTS[e.part].cat === 'radar'; }
  returnRadar(id, from) {
    const offs = [[0, 0], [0.75, 0], [-0.75, 0], [0, 0.75], [0, -0.75], [0.75, 0.75], [-0.75, 0.75], [0.75, -0.75], [-0.75, -0.75]];
    let spot = offs.map(([dx, dz]) => ({ x: RADAR_PAD.x + dx, z: RADAR_PAD.z + dz })).find(p => ![...this.ents.values()].some(e => e.type === 'part' && hdist(this.pos(e), p) < 0.4)) || { x: RADAR_PAD.x + rand(-1, 1), z: RADAR_PAD.z + rand(-1, 1) };
    if (from) this.fxPuff(from, 0x2fd0e0);
    this.fxPuff(V(spot.x, 0.3, spot.z), 0x2fd0e0);
    return this.spawnPart(id, spot.x, 0.6, spot.z);
  }
  buildReceivers() {
    for (const r of RECEIVERS) {
      const b = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(r.x, 1.7, r.z));
      this.cuboid(b, 1, 3.4, 1);
      const m = M.receiverMesh(); m.position.set(r.x, 0, r.z);
      this.add({ type: 'receiver', team: 'black', body: b, mesh: m, hp: RECEIVER_HP, maxHp: RECEIVER_HP });
    }
  }
  buildCranes() {
    this.cranes = PLAYERS.map((p, k) => {
      const x = 8 + k * 2, z = 6;
      const anchor = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, CRUISE_Y, z));
      const magnet = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, CRUISE_Y - ROPE, z).setLinearDamping(1.2).setAdditionalMass(0.6).lockRotations());
      this.world.createCollider(RAPIER.ColliderDesc.cuboid(0.27, 0.1, 0.27).setSensor(true), magnet);
      this.world.createImpulseJoint(RAPIER.JointData.rope(ROPE, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }), anchor, magnet, true);
      const bird = M.pterodactyl(p.color), mag = M.magnetMesh(p.color);
      const rope = new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(), V()]), new THREE.LineBasicMaterial({ color: 0x2b1a10 }));
      this.scene.add(bird, mag, rope);
      return { pid: p.id, team: p.team, anchor, magnet, bird, mag, rope, ax: x, ay: CRUISE_Y, az: z, vx: 0, vz: 0, phase: 'idle', target: null, carry: null, timer: 0, heading: 0 };
    });
  }
  starterKit() {
    [['logs', 10, 13], ['bellows', 8, 14.4], ['owl', 7.2, 16.2], ['sling', 12.8, 14.6]].forEach(([id, x, z]) => this.spawnPart(id, x, PARTS[id].size[1] / 2 + 0.02, z));
    [[12.5, 10.5], [6.5, 17.5], [13.5, 6.5]].forEach(([x, z]) => this.spawnCrate(x, 0.45, z));
    [[11.5, 12.5], [16.5, 8.5], [20.5, 9.5], [14.5, 13.5], [23.5, 10.5], [13.5, 17.5]].forEach(([x, z]) => this.spawnBoulder(x, 0.5, z));
    this.spawnWall(9.5, 0.75, 16.5).placed = true; // one free wall block to try out
  }
  randPart() { const e = Object.entries(this.era.pool); let r = Math.random() * e.reduce((s, [, w]) => s + w, 0); for (const [k, w] of e) if ((r -= w) < 0) return k; return e[0][0]; }

  spawnPart(id, x, y, z, q = null) {
    const p = PARTS[id], [w, h, d] = p.size, b = this.dynBody(x, y, z);
    if (q) b.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.cuboid(b, w, h, d, { density: p.cat === 'treads' ? 3 : 1.2, friction: 1.1 });
    const mesh = M.partMesh(id);
    return this.add({ type: 'part', part: id, body: b, mesh, spin: mesh.userData.spin, restT: 0, sinkT: 0, hh: h / 2 });
  }
  spawnWall(x, y, z, q = null) {
    const [w, h, d] = WALL.size, b = this.dynBody(x, y, z);
    if (q) b.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.cuboid(b, w, h, d, { density: 2.5, friction: 1.2 });
    const m = M.wallMesh(); m.children[0].material = m.children[0].material.clone();
    return this.add({ type: 'wall', team: 'blue', set: false, body: b, mesh: m, hp: WALL.hp, maxHp: WALL.hp, restT: 0, sinkT: 0, hh: h / 2 });
  }
  spawnCrate(x, y, z) { const b = this.dynBody(x, y, z); this.cuboid(b, 0.8, 0.8, 0.8, { density: 0.6 }); return this.add({ type: 'crate', body: b, mesh: M.crateMesh(), sinkT: 0, hh: 0.4 }); }
  // Boulders don't roll or get pushed: they sit still until the crane moves them
  spawnBoulder(x, y, z) {
    const b = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, 0.42, z).setRotation({ x: 0, y: Math.sin(x * 3), z: 0, w: Math.cos(x * 3) }));
    this.world.createCollider(RAPIER.ColliderDesc.ball(0.45).setDensity(2.5).setFriction(1.2), b);
    return this.add({ type: 'boulder', body: b, mesh: M.boulderMesh(), sinkT: 0, hh: 0.45 });
  }
  // A load on the crane passes through everything, so picking it up never shoves other things around
  ghost(e, on) { for (let i = 0; i < e.body.numColliders(); i++) e.body.collider(i).setCollisionGroups(on ? 0x00010000 : 0xFFFFFFFF); }

  // ---------- nav ----------
  rebuildNav() {
    const g = this.nav.blocked; g.fill(0);
    for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) if (MAP[j][i] === 'R') g[j * W + i] = 1;
    const f = FACTORY; for (let j = f.z; j < f.z + f.d; j++) for (let i = f.x; i < f.x + f.w; i++) g[j * W + i] = 1;
    for (const r of this.list('receiver')) { const t = r.body.translation(); g[Math.floor(t.z) * W + Math.floor(t.x)] = 1; }
    for (const b of this.list('boulder')) if (!b.held) { const t = b.body.translation(); if (t.y < 1) g[Math.floor(t.z) * W + Math.floor(t.x)] = 1; }
    for (const w of this.list('wall')) if (w.set) {
      const t = w.body.translation(), r = w.body.rotation(); tmpQ.set(r.x, r.y, r.z, r.w);
      const ax = V(1, 0, 0).applyQuaternion(tmpQ), az = V(0, 0, 1).applyQuaternion(tmpQ);
      const [hw, , hd] = WALL.size.map(s => s / 2);
      for (let j = Math.floor(t.z - 2); j <= t.z + 2; j++) for (let i = Math.floor(t.x - 2); i <= t.x + 2; i++) {
        if (i < 0 || j < 0 || i >= W || j >= D) continue;
        const dx = i + 0.5 - t.x, dz = j + 0.5 - t.z;
        if (Math.abs(dx * ax.x + dz * ax.z) < hw + 0.35 && Math.abs(dx * az.x + dz * az.z) < hd + 0.35) g[j * W + i] = 1;
      }
    }
    for (const t of this.list('tank')) t.repath = 0;
  }

  // ---------- commands (the network seam) ----------
  cmd(pid, c) {
    if (this.over) return;
    const crane = this.cranes[pid], team = PLAYERS[pid].team;
    if (c.t === 'craneMove') { if (crane.phase === 'lower') return; crane.target = { mode: 'hover', x: c.x, z: c.z }; crane.phase = 'fly'; return; }
    if (c.t === 'crane') {
      if (crane.carry) {
        const st = this.stackTarget(crane.carry.ent, c.x, c.z, crane);
        if (st.why) { this.msg('🚫 ' + st.why); return; }
        crane.target = st.snap ? { mode: 'drop', x: st.snap.x, z: st.snap.z, snap: true } : { mode: 'drop', x: c.x, z: c.z }; crane.phase = 'fly'; return;
      }
      let e = c.entId ? this.ents.get(c.entId) : null;
      if (!e) { this.msg('Right-click a part, crate, boulder or wall to grab it'); return; }
      if (e.type === 'part') e = this.chainTop(e); // locked stacks come apart from the top
      if (!['part', 'crate', 'boulder', 'wall', 'tank'].includes(e.type) || (e.team && e.team !== team)) { this.msg("The crane can't lift that"); return; }
      if (this.cranes.some(o => o !== crane && (o.target?.ent === e || o.carry?.ent === e))) { this.msg('The other crane has that one'); return; }
      crane.target = { mode: 'pick', ent: e }; crane.phase = 'fly';
    } else if (['move', 'attack', 'patrol', 'stop'].includes(c.t)) {
      const tk = this.ents.get(c.tankId); if (!tk || tk.type !== 'tank' || tk.team !== team) return;
      if (c.t === 'stop') { tk.queue = []; this.startOrder(tk, null); return; }
      let o;
      if (c.t === 'move') o = { type: 'move', x: c.x, z: c.z };
      else if (c.t === 'attack') { const tg = this.ents.get(c.targetId); if (!tg || !tg.team || tg.team === team) return; o = { type: 'attack', target: tg }; }
      else {
        const last = tk.queue.length ? tk.queue[tk.queue.length - 1] : tk.order;
        if (c.queue && last?.type === 'patrol') { last.pts.push({ x: c.x, z: c.z }); return; }
        const from = c.queue && last?.type === 'move' ? { x: last.x, z: last.z } : { x: tk.x, z: tk.z };
        o = { type: 'patrol', pts: [from, { x: c.x, z: c.z }], i: 1 };
      }
      if (c.queue && (tk.order || tk.queue.length)) tk.queue.push(o); else { tk.queue = []; this.startOrder(tk, o); }
    } else if (c.t === 'wallMode') { this.factory.wallMode = !!c.on; this.msg(c.on ? '🧱 Factory now makes wall blocks' : '⚙️ Factory now makes tank parts'); }
  }
  startOrder(tk, o) {
    tk.order = o; tk.path = []; tk.repath = 0; tk.stuckT = 0;
    if (o?.type === 'move') tk.path = this.nav.findPath(tk.x, tk.z, o.x, o.z);
    if (o?.type === 'patrol') { const p = o.pts[o.i]; tk.path = this.nav.findPath(tk.x, tk.z, p.x, p.z); }
  }
  nextOrder(tk) { this.startOrder(tk, tk.queue.shift() || null); }

  // ---------- main loop ----------
  update(dt) {
    if (this.paused || this.over) return;
    this.acc += Math.min(dt, 0.1);
    while (this.acc >= STEP) { this.acc -= STEP; this.fixed(STEP); }
  }
  fixed(dt) {
    this.t += dt;
    for (const c of this.cranes) this.updateCrane(c, dt);
    this.world.step();
    for (const t of this.list('tank')) if (!t.dead) this.updateTank(t, dt);
    this.updateProjectiles(dt);
    this.scanT -= dt; if (this.scanT <= 0) { this.scanT = 0.1; this.scan(0.1); }
    this.updateFactory(dt); this.updateSpawns(dt);
  }

  // ---------- crane ----------
  updateCrane(c, dt) {
    const T = c.target;
    if (T?.mode === 'pick' && T.ent.dead) { c.target = null; c.phase = 'raise'; }
    let gx = c.ax, gz = c.az, gy = c.ay;
    if (c.phase === 'fly' && c.target) {
      const p = T.mode === 'pick' ? this.pos(T.ent) : T; gx = p.x; gz = p.z; gy = CRUISE_Y;
      if (c.carry && c.ay < CRUISE_Y - 1.2) { gx = c.ax; gz = c.az; }          // lift the load clear first
      else if (Math.hypot(gx - c.ax, gz - c.az) < 0.08 && Math.hypot(c.vx, c.vz) < 0.8) {
        if (T.mode === 'hover') { c.target = null; c.phase = 'idle'; }
        else {
          const st = T.mode === 'drop' ? this.stackTarget(c.carry.ent, T.x, T.z, c) : {};
          if (st.why) { this.msg('🚫 ' + st.why); c.target = null; c.phase = 'idle'; }
          else { c.phase = 'lower'; c.timer = 0; if (T.mode === 'pick' && T.ent.type === 'tank') T.ent = this.unweld(T.ent); }
        }
      }
    } else if (c.phase === 'lower' && c.target) {
      c.timer += dt; let goal;
      if (T.mode === 'pick') { const e = T.ent, p = this.pos(e); gx = p.x; gz = p.z; goal = p.y + e.hh + 0.12 + ROPE; }
      else goal = this.surfaceY(c.ax, c.az, c) + 0.06 + 2 * c.carry.ent.hh + 0.1 + ROPE;
      gy = Math.max(goal, 0.6 + ROPE);
      if (Math.abs(c.ay - gy) < 0.05 && (T.snap || this.swing(c) < 0.3 || c.timer > 1.2)) {
        const st = T.snap ? this.stackTarget(c.carry.ent, T.x, T.z, c) : null;
        if (st?.why) { this.msg('🚫 ' + st.why); c.target = null; c.phase = 'raise'; return; }
        if (T.mode === 'pick') this.attach(c, T.ent); else if (st?.snap) this.snapDrop(c, st.snap.top); else this.release(c);
        c.target = null; c.phase = 'raise';
      }
    } else if (c.phase === 'raise') { gy = CRUISE_Y; if (c.ay >= CRUISE_Y - 0.05) c.phase = 'idle'; }
    // move the bird: quick acceleration, eases into its stop
    const dy = gy - c.ay; c.ay += Math.sign(dy) * Math.min(Math.abs(dy), 12 * dt);
    const dx = gx - c.ax, dz = gz - c.az, dd = Math.hypot(dx, dz), ACC = 32;
    const vmax = c.phase === 'lower' ? 6 : 16, want = Math.min(vmax, Math.sqrt(2 * ACC * 0.85 * dd));
    const tvx = dd > 1e-4 ? dx / dd * want : 0, tvz = dd > 1e-4 ? dz / dd * want : 0;
    const dvx = tvx - c.vx, dvz = tvz - c.vz, dv = Math.hypot(dvx, dvz), lim = ACC * dt;
    if (dv > lim) { c.vx += dvx / dv * lim; c.vz += dvz / dv * lim; } else { c.vx = tvx; c.vz = tvz; }
    if (dd < 0.03 && want < 0.4) { c.ax = gx; c.az = gz; c.vx = c.vz = 0; } else { c.ax += c.vx * dt; c.az += c.vz * dt; }
    if (dd > 0.2) c.heading = Math.atan2(dx, dz);
    c.anchor.setNextKinematicTranslation({ x: c.ax, y: c.ay, z: c.az });
    // the magnet follows the bird with just a little sway (stiffer when placing a load)
    const m = c.magnet.translation(), v = c.magnet.linvel(), k = (c.magnet.mass() + (c.carry ? c.carry.ent.body.mass() : 0)) * dt;
    const stiff = c.phase === 'lower' ? 40 : 14, damp = c.phase === 'lower' ? 12 : 6;
    c.magnet.applyImpulse({ x: (-(m.x - c.ax) * stiff - (v.x - c.vx) * damp) * k, y: 0, z: (-(m.z - c.az) * stiff - (v.z - c.vz) * damp) * k }, true);
  }
  // What's under (x,z)? Refuses out-of-order stacking and finds the stack to snap onto.
  // Returns { why } (refused), { snap: { top, x, z } } (snap onto that part) or {} (plain drop)
  stackTarget(e, x, z, c) {
    if (e.type !== 'part') return {};
    const skip = new Set([c.magnet.handle, e.body.handle]);
    const hit = this.world.castRay(new RAPIER.Ray({ x, y: CRUISE_Y + 2, z }, { x: 0, y: -1, z: 0 }), 20, true, undefined, undefined, undefined, undefined,
      col => !col.isSensor() && !skip.has(col.parent()?.handle));
    const below = hit && this.entOfCollider(hit.collider);
    if (!below || !['part', 'tank'].includes(below.type)) return {};
    if (below.type === 'tank') {
      if (below.team !== PLAYERS[c.pid].team) return { why: "Can't stack on enemy tanks" };
      return { why: orderProblem([...below.parts].sort((a, b) => a.lp[1] - b.lp[1]).map(p => p.id), e.part) || 'That tank is finished' };
    }
    const base = this.chainBase(below), mem = this.chain(base), top = mem[mem.length - 1];
    if (PARTS[base.part].cat !== 'treads' && base.body.translation().y - base.hh > 0.3) return { why: 'Something loose is sitting on that stack — grab it off first' };
    const why = orderProblem(mem.map(m => m.part), e.part); if (why) return { why };
    const tp = top.body.translation();
    return { snap: { top, x: tp.x, z: tp.z } };
  }
  snapDrop(c, top) {
    const e = c.carry.ent; this.release(c);
    const tp = top.body.translation(), tr = top.body.rotation(), q = new THREE.Quaternion(tr.x, tr.y, tr.z, tr.w);
    const pos = V(0, top.hh + e.hh, 0).applyQuaternion(q).add(V(tp.x, tp.y, tp.z));
    e.body.setTranslation({ x: pos.x, y: pos.y, z: pos.z }, true); e.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    e.body.setLinvel(top.body.linvel(), true); e.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.link(top, e);
    this.fxSnap(V(pos.x, pos.y - e.hh, pos.z));
    const mem = this.chain(this.chainBase(e)), a = analyze(mem.map(m => m.part));
    this.msg(a.valid ? '' : `🔩 ${PARTS[e.part].name} locked on · ${a.reason}`);
    this.scanT = 0;
  }
  fxSnap(p) { const m = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.75, 24), new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, side: THREE.DoubleSide })); m.rotation.x = -Math.PI / 2; m.position.copy(p); this.scene.add(m); this.fx.push({ m, t: 0, life: 0.45, size: 1.2 }); }
  stackCheck(e, x, z, c) { return this.stackTarget(e, x, z, c).why || null; }
  swing(c) { const m = c.magnet.translation(), v = c.magnet.linvel(); return Math.hypot(m.x - c.ax, m.z - c.az) + 0.3 * Math.hypot(v.x, v.y, v.z); }
  surfaceY(x, z, c) {
    const skip = new Set([c.magnet.handle, c.carry?.ent.body.handle]);
    const hit = this.world.castRay(new RAPIER.Ray({ x, y: CRUISE_Y + 2, z }, { x: 0, y: -1, z: 0 }), 20, true, undefined, undefined, undefined, undefined,
      col => !col.isSensor() && !skip.has(col.parent()?.handle));
    return hit ? CRUISE_Y + 2 - hit.timeOfImpact : 0;
  }
  attach(c, e) {
    if (e.type === 'part') { if (e.above) e = this.chainTop(e); this.unlink(e); }
    if (e.type === 'wall' && e.set) { e.set = false; e.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true); this.rebuildNav(); }
    if (e.type === 'boulder') { e.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true); }
    this.ghost(e, true);
    // hold the load upright (keeping its current facing) so it lands flat on a stack
    const r = e.body.rotation(); tmpQ.set(r.x, r.y, r.z, r.w); const fwd = V(0, 0, 1).applyQuaternion(tmpQ);
    const yq = Math.abs(fwd.y) > 0.9 ? new THREE.Quaternion() : yawQuat(Math.atan2(fwd.x, fwd.z));
    const j = this.world.createImpulseJoint(RAPIER.JointData.fixed({ x: 0, y: -0.1, z: 0 }, { x: yq.x, y: yq.y, z: yq.z, w: yq.w }, { x: 0, y: e.hh, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }), c.magnet, e.body, true);
    j.setContactsEnabled(false);
    e.body.setAngularDamping(4); e.body.setLinearDamping(1.2); e.held = true; e.restT = 0;
    c.carry = { ent: e, joint: j };
    if (e.type === 'boulder') this.rebuildNav();
  }
  release(c) {
    const e = c.carry.ent; this.world.removeImpulseJoint(c.carry.joint, true);
    e.body.setAngularDamping(e.type === 'boulder' ? 1.5 : 0.8); e.body.setLinearDamping(e.type === 'boulder' ? 0.2 : 0.3); e.held = false; e.restT = 0;
    e.placed = true; this.lastDropped = e; c.carry = null;
    this.ghost(e, false);
    if (e.type === 'boulder') this.placeBoulder(e);
  }
  placeBoulder(b) {
    let t = b.body.translation(), x = t.x, z = t.z, y = 0.42;
    const F = FACTORY;
    if (x > F.x && x < F.x + F.w && z > F.z && z < F.z + F.d) y = F.h + 0.42; // into the hopper
    else for (const tk of this.list('tank')) {
      const d = Math.hypot(tk.x - x, tk.z - z);
      if (d < 1.3) {
        if (tk.team === 'black') { this.damage(tk, 35, null); this.fxBoom(V(x, 1, z), 0.8); this.msg('🪨 Boulder bonk! 35 damage'); }
        const k = d > 0.01 ? 1.35 / d : 0; x = tk.x + (x - tk.x) * k + (k ? 0 : 1.35); z = tk.z + (z - tk.z) * k; // roll it beside the tank
      }
    }
    b.body.setLinvel({ x: 0, y: 0, z: 0 }, true); b.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    b.body.setBodyType(RAPIER.RigidBodyType.Fixed, true); b.body.setTranslation({ x, y, z }, true);
    this.rebuildNav();
  }

  // ---------- piles -> tanks ----------
  scan(dt) {
    const info = new Map();
    for (const e of this.ents.values()) {
      if (e.type !== 'part' && e.type !== 'wall') continue;
      const t = e.body.translation(), r = e.body.rotation(), lv = e.body.linvel(), av = e.body.angvel();
      tmpQ.set(r.x, r.y, r.z, r.w); const up = tmpV.set(0, 1, 0).applyQuaternion(tmpQ).y;
      const rest = Math.hypot(lv.x, lv.y, lv.z) < 0.25 && Math.hypot(av.x, av.y, av.z) < 0.6 && !e.held;
      info.set(e, { x: t.x, y: t.y, z: t.z, upright: up > 0.85, rest, bottom: t.y - e.hh, top: t.y + e.hh });
      // walls set solid after sitting still for a second
      if (e.type === 'wall' && !e.set && e.placed) { e.restT = rest ? e.restT + dt : 0; if (e.restT >= 1) { e.set = true; e.body.setBodyType(RAPIER.RigidBodyType.Fixed, true); this.rebuildNav(); this.fxPuff(V(t.x, t.y - e.hh, t.z), 0x9b9384); } }
    }
    // quicksand swallows loose stuff
    for (const e of [...this.ents.values()]) {
      if (!['part', 'crate', 'boulder', 'wall'].includes(e.type) || e.held || e.set) continue;
      const t = e.body.translation();
      if (this.cellAt(t.x, t.z) === 'q' && t.y < 1) { e.sinkT += dt; if (e.sinkT > 3.5) { this.fxPuff(V(t.x, 0.1, t.z), 0xd6b466); this.remove(e); if (this.isRadar(e)) { this.returnRadar(e.part); this.msg('📡 The quicksand spat the radar back to the radar pad'); } else this.msg('🏜️ Glug… the quicksand swallowed something.'); } }
      else e.sinkT = 0;
    }
    // piles are locked chains, starting from parts with nothing under them
    const piles = [];
    for (const e of info.keys()) {
      if (e.type !== 'part' || e.below) continue;
      const mem = this.chain(e), ib = info.get(e);
      piles.push({ members: mem, a: analyze(mem.map(m => m.part)), upright: ib.upright, x: ib.x, z: ib.z, top: info.get(mem[mem.length - 1]).top });
    }
    this.piles = piles;
    for (const p of piles) if (p.a.valid && p.upright && !p.members.some(m => m.held || this.cranes.some(c => c.target?.ent === m))) this.weld(p.members);
  }
  weld(members) {
    const base = members[0], bt = base.body.translation(), br = base.body.rotation();
    tmpQ.set(br.x, br.y, br.z, br.w); const fwd = V(0, 0, 1).applyQuaternion(tmpQ), yaw = Math.atan2(fwd.x, fwd.z);
    const tankPos = V(bt.x, base.hh, bt.z), inv = yawQuat(yaw).invert();
    const parts = members.map(m => {
      const t = m.body.translation(), r = m.body.rotation();
      const lp = V(t.x, t.y, t.z).sub(tankPos).applyQuaternion(inv), lq = inv.clone().multiply(new THREE.Quaternion(r.x, r.y, r.z, r.w));
      return { id: m.part, lp: [lp.x, lp.y, lp.z], lq: [lq.x, lq.y, lq.z, lq.w] };
    });
    members.forEach(m => this.remove(m));
    const tk = this.createTank('blue', parts, bt.x, bt.z, yaw);
    this.msg('🎉 Tank online! Switch to 🎯 Command to drive it.');
    this.fxPuff(V(bt.x, 0.2, bt.z), 0xffe7a8);
    return tk;
  }
  addPartToTank(tk, p) {
    const [w, h, d] = PARTS[p.id].size, lq = new THREE.Quaternion(...p.lq);
    this.cuboid(tk.body, w, h, d, { ox: p.lp[0], oy: p.lp[1], oz: p.lp[2], q: lq });
    const pm = M.partMesh(p.id, tk.team === 'black'); pm.position.set(...p.lp); pm.quaternion.copy(lq);
    pm.traverse(o => o.userData.entId = tk.id); tk.mesh.add(pm); if (pm.userData.spin) tk.spinners.push(pm.userData.spin);
    tk.topY = Math.max(tk.topY, p.lp[1] + h / 2); p.muzzleY = p.lp[1];
  }
  stackLocal(ids) {
    let y = -PARTS[ids[0]].size[1] / 2;
    return ids.map(id => { const h = PARTS[id].size[1]; const c = y + h / 2; y += h; return { id, lp: [0, c, 0], lq: [0, 0, 0, 1] }; });
  }
  createTank(team, parts, x, z, yaw, hpMul = 1) {
    const y0 = PARTS[parts[0].id].size[1] / 2, q = yawQuat(yaw);
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y0, z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }));
    const mesh = new THREE.Group();
    const a = analyze(parts.map(p => p.id));
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.15, 32), new THREE.MeshBasicMaterial({ color: 0xffe066, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = -y0 + 0.03; ring.visible = false; mesh.add(ring);
    const tk = this.add({ type: 'tank', team, parts: [], body, mesh, ring, x, z, y0, yaw, topY: 0, stats: a, hp: a.maxHp * hpMul, maxHp: a.maxHp * hpMul,
      xp: 0, dirty: false, path: [], order: null, queue: [], spinners: [], think: 0, repath: 0, hh: y0, stuckT: 0 });
    for (const p of parts) { tk.parts.push(p); this.addPartToTank(tk, p); }
    const wIdx = tk.parts.filter(p => PARTS[p.id].cat === 'weapon');
    tk.cd = wIdx.map(() => rand(0, 0.6)); tk.muzzles = wIdx.map(p => p.muzzleY);
    return tk;
  }
  unweld(tk) {
    const q = yawQuat(tk.yaw), base = V(tk.x, tk.y0, tk.z); let top = null, topY = -1;
    if (tk.xp > 0) this.msg('🔧 Took the tank apart — its experience is gone!');
    let prev = null;
    this.remove(tk);
    for (const p of [...tk.parts].sort((a, b) => a.lp[1] - b.lp[1])) {
      const wp = V(...p.lp).applyQuaternion(q).add(base), wq = q.clone().multiply(new THREE.Quaternion(...p.lq));
      const e = this.spawnPart(p.id, wp.x, wp.y, wp.z, wq);
      if (prev) this.link(prev, e);
      if (wp.y > topY) { topY = wp.y; top = e; }
      prev = e;
    }
    return top;
  }

  // ---------- tanks ----------
  hostiles(team) {
    const out = [];
    for (const e of this.ents.values()) {
      if (e.dead || !e.team || e.team === team) continue;
      if (e.type === 'tank' || e.type === 'receiver' || e.type === 'factory') out.push(e);
    }
    return out;
  }
  aimPoint(e) {
    if (e.type === 'tank') return V(e.x, e.y0 + (e.topY - e.y0) * 0.5, e.z);
    const t = e.body.translation(); return V(t.x, e.type === 'receiver' ? 1.0 : e.type === 'factory' ? 0.55 : t.y, t.z);
  }
  rangeTo(a, e) { const p = this.aimPoint(e); return Math.max(0, Math.hypot(p.x - a.x, p.z - a.z) - (e.type === 'factory' ? 1.5 : e.type === 'receiver' ? 0.5 : 0)); }
  updateTank(tk, dt) {
    const st = tk.stats, cell = this.cellAt(tk.x, tk.z);
    if (cell === 'm' && !tk.dirty) { tk.dirty = true; if (tk.team === 'blue') this.msg('🟤 Muddy tank! It stays slow until it drives through water.'); }
    if (cell === 'w' && tk.dirty) { tk.dirty = false; if (tk.team === 'blue') this.msg('💦 Squeaky clean!'); }
    let sp = st.speed; if (tk.dirty) sp *= st.mudResist ? 0.8 : 0.5; if (cell === 'm') sp *= 0.75;
    if (cell === 'q') { sp *= 0.35; this.damage(tk, 4 * dt, null); if (tk.dead) return; }
    if (tk.team === 'blue' && tk.hp < tk.maxHp && Math.hypot(tk.x - REPAIR_PAD.x, tk.z - REPAIR_PAD.z) < REPAIR_PAD.r) { // repair pad
      tk.hp = Math.min(tk.maxHp, tk.hp + REPAIR_PAD.rate * dt); tk.fixT = (tk.fixT || 0) - dt;
      if (tk.fixT <= 0) { tk.fixT = 0.8; this.fxPuff(V(tk.x + rand(-0.4, 0.4), tk.y0 + tk.topY * 0.7, tk.z + rand(-0.4, 0.4)), 0x7cf07c); }
    }
    if (tk.team === 'black') this.enemyThink(tk, dt);
    const o = tk.order;
    if (o?.type === 'move') { if (!this.drive(tk, sp, dt)) this.nextOrder(tk); }
    else if (o?.type === 'patrol') {
      if (!this.drive(tk, sp, dt)) {
        if (tk.queue.length) this.nextOrder(tk);
        else { o.i = (o.i + 1) % o.pts.length; const p = o.pts[o.i]; tk.path = this.nav.findPath(tk.x, tk.z, p.x, p.z); }
      }
    }
    else if (o?.type === 'attack') {
      const tg = o.target;
      if (tg.dead) this.nextOrder(tk);
      else {
        const r = st.weapons.length ? Math.min(...st.weapons.map(w => w.range)) + st.rangeBonus : 1.5;
        if (this.rangeTo(tk, tg) > r - 0.4) {
          tk.repath -= dt;
          if (tk.repath <= 0 || !tk.path.length) { const p = this.aimPoint(tg); tk.path = this.nav.findPath(tk.x, tk.z, p.x, p.z); tk.repath = 1; }
          if (!this.drive(tk, sp, dt)) tk.stuckT += dt; else tk.stuckT = 0;
        } else { tk.path = []; tk.stuckT = 0; }
      }
    }
    // keep tanks from overlapping
    for (const o2 of this.list('tank')) if (o2 !== tk) { const d = Math.hypot(tk.x - o2.x, tk.z - o2.z); if (d > 0.01 && d < 1.3) { tk.x += (tk.x - o2.x) / d * 0.6 * dt; tk.z += (tk.z - o2.z) / d * 0.6 * dt; } }
    const q = yawQuat(tk.yaw);
    tk.body.setNextKinematicTranslation({ x: tk.x, y: tk.y0, z: tk.z }); tk.body.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    // weapons fire on their own
    st.weapons.forEach((w, k) => {
      tk.cd[k] -= dt; if (tk.cd[k] > 0) return;
      const r = w.range + st.rangeBonus;
      let tg = (o?.type === 'attack' && !o.target.dead && this.rangeTo(tk, o.target) <= r) ? o.target : null;
      if (!tg) { let bd = Infinity; for (const h of this.hostiles(tk.team)) { const d = this.rangeTo(tk, h) + (h.type === 'tank' ? 0 : 1); if (d <= r + 1 && d < bd && this.rangeTo(tk, h) <= r) { bd = d; tg = h; } } }
      if (tg) { if (this.fire(tk, w, k, tg)) tk.cd[k] = w.cd; else tk.cd[k] = 0.3; }
    });
  }
  drive(tk, sp, dt) {
    if (!tk.path.length) return false;
    const wp = tk.path[0], dx = wp.x - tk.x, dz = wp.z - tk.z, d = Math.hypot(dx, dz);
    const want = Math.atan2(dx, dz), diff = wrap(want - tk.yaw);
    tk.yaw = wrap(tk.yaw + Math.max(-3 * dt, Math.min(3 * dt, diff)));
    if (Math.abs(diff) < 0.7) { const step = sp * dt; if (d <= step) { tk.x = wp.x; tk.z = wp.z; tk.path.shift(); } else { tk.x += dx / d * step; tk.z += dz / d * step; } }
    return true;
  }
  enemyThink(tk, dt) {
    tk.think -= dt; if (tk.think > 0) return; tk.think = 1;
    let best = null, bd = 9 + tk.stats.rangeBonus;
    for (const t of this.list('tank')) if (t.team !== tk.team) { const d = Math.hypot(t.x - tk.x, t.z - tk.z); if (d < bd) { bd = d; best = t; } }
    if (!best && tk.stuckT > 2) { // boxed in by walls: chew through the nearest one
      let wd = 12; for (const w of this.list('wall')) if (w.set) { const d = hdist(this.pos(w), tk); if (d < wd) { wd = d; best = w; } }
    }
    if (!best) best = this.factory;
    if (tk.order?.target !== best) { tk.order = { type: 'attack', target: best }; tk.repath = 0; }
  }
  fire(tk, w, k, tg) {
    const mul = (tk.team === 'black' ? BALANCE.enemyDmg : 1) * (1 + 0.15 * stars(tk));
    const q = yawQuat(tk.yaw), from = V(0, tk.muzzles[k], 0.4).applyQuaternion(q).add(V(tk.x, tk.y0, tk.z)), to = this.aimPoint(tg);
    let hitEnt = tg, hitPt = to;
    if (!w.lob) { // straight shots are blocked by whatever is in the way — that's what walls are for
      const dir = to.clone().sub(from), len = dir.length(); dir.normalize();
      const hit = this.world.castRay(new RAPIER.Ray(from, dir), len + 0.5, true, undefined, undefined, undefined, tk.body, col => !col.isSensor());
      if (hit) {
        const he = this.entOfCollider(hit.collider);
        if (he && he.team === tk.team && he !== tg) return false;   // don't shoot through friends
        hitEnt = he; hitPt = from.clone().addScaledVector(dir, hit.timeOfImpact);
      }
    }
    const speed = w.lob ? 9 : 16, dist = from.distanceTo(hitPt);
    const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(w.lob ? 0.2 : 0.09, 0), M.mat(w.black ? 0x111111 : w.cat === 'weapon' && w.splash ? 0xff7a1a : 0xcfc6b0, { emissive: w.splash ? 0x662200 : 0 }));
    this.scene.add(mesh);
    this.projs.push({ mesh, from, to: hitPt, t: 0, dur: dist / speed, lob: !!w.lob, ent: hitEnt, dmg: w.dmg * mul, splash: w.splash || 0, src: tk, team: tk.team });
    return true;
  }
  updateProjectiles(dt) {
    for (const p of this.projs) {
      p.t += dt; const k = Math.min(1, p.t / p.dur);
      p.mesh.position.lerpVectors(p.from, p.to, k); if (p.lob) p.mesh.position.y += Math.sin(k * Math.PI) * Math.min(4, p.dur * 3);
      if (k < 1) continue;
      p.done = true; this.scene.remove(p.mesh);
      this.fxBoom(p.to, p.splash ? p.splash : 0.35);
      if (p.splash) { for (const e of [...this.ents.values()]) if ((['tank', 'receiver', 'factory'].includes(e.type) && e.team !== p.team) || (e.type === 'wall' && e.team !== p.team)) if (this.aimPoint(e).distanceTo(p.to) < p.splash + 0.6) this.damage(e, p.dmg, p.src); }
      else if (p.ent && !p.ent.dead) {
        if (['tank', 'receiver', 'factory'].includes(p.ent.type) || (p.ent.type === 'wall' && p.ent.team !== p.team) || (p.ent.type === 'wall' && p.team === 'black')) this.damage(p.ent, p.dmg, p.src);
        else if (p.ent.body && p.ent.body.isDynamic()) p.ent.body.applyImpulse(p.to.clone().sub(p.from).normalize().multiplyScalar(0.6), true);
      }
    }
    this.projs = this.projs.filter(p => !p.done);
  }
  damage(e, amt, src) {
    if (e.dead || e.hp === undefined) return;
    e.hp -= amt; e.hitT = 0.15;
    if (e.type === 'wall') e.mesh.children[0].material.color.setScalar(0.45 + 0.55 * Math.max(0, e.hp / e.maxHp));
    if (e.hp <= 0) this.kill(e, src);
  }
  kill(e, src) {
    const p = this.aimPoint(e);
    if (e.type === 'tank') {
      this.fxBoom(p, 1.6);
      const n = e.team === 'black' ? 2 : 1, chance = e.team === 'black' ? 0.65 : 0.5;
      if (e.team === 'blue') e.parts.filter(pt => PARTS[pt.id].cat === 'radar').forEach(pt => this.returnRadar(pt.id, p));
      [...e.parts].filter(pt => e.team === 'black' || PARTS[pt.id].cat !== 'radar').sort(() => Math.random() - 0.5).slice(0, n).forEach(pt => { if (Math.random() < chance) { const s = this.spawnPart(pt.id, e.x + rand(-0.4, 0.4), 1.2, e.z + rand(-0.4, 0.4)); s.body.applyImpulse({ x: rand(-1, 1), y: 2, z: rand(-1, 1) }, true); } });
      this.remove(e);
      if (e.team === 'black' && src?.type === 'tank' && !src.dead && src.team === 'blue') this.giveXp(src, 1);
      if (e.team === 'blue') this.msg('💥 A tank was destroyed — its radar beamed back to the 📡 radar pad');
    } else if (e.type === 'receiver') {
      this.fxBoom(p, 3); this.remove(e); this.rebuildNav();
      if (src?.type === 'tank' && !src.dead) this.giveXp(src, 3);
      const left = this.list('receiver').length;
      this.msg(left ? `📡 Receiver destroyed! ${left} to go.` : '📡 All receivers destroyed!');
      if (!left) this.over = 'win';
    } else if (e.type === 'factory') { this.fxBoom(p, 4); this.over = 'lose'; }
    else if (e.type === 'wall') { this.fxPuff(p, 0x9b9384); this.remove(e); this.rebuildNav(); this.msg('🧱 A wall crumbled!'); }
  }
  giveXp(tk, n) { const b = stars(tk); tk.xp += n; if (stars(tk) > b) this.msg(`⭐ A tank reached ${'⭐'.repeat(stars(tk))} veteran rank!`); }

  // ---------- factory & spawns ----------
  updateFactory(dt) {
    const f = this.factory, F = FACTORY;
    for (const e of [...this.ents.values()]) { // anything resting in the hopper becomes fuel
      if (!['part', 'crate', 'boulder', 'wall'].includes(e.type) || e.held || e.set) continue;
      const t = e.body.translation();
      if (t.x > F.x && t.x < F.x + F.w && t.z > F.z && t.z < F.z + F.d && t.y > F.h - 0.2) {
        if (this.isRadar(e)) { this.remove(e); this.returnRadar(e.part, V(t.x, F.h + 0.4, t.z)); this.msg("📡 Radars can't be recycled — sent to the radar pad"); continue; }
        f.fuel++; this.fxPuff(V(t.x, F.h + 0.4, t.z), 0xffe7a8);
        this.msg(`📦 Fed a ${e.type === 'part' ? PARTS[e.part].name : e.type} into the factory (+1 fuel)`);
        this.remove(e);
      }
    }
    if (f.fuel <= 0) { f.prog = 0; return; }
    f.prog += dt / BALANCE.buildTime;
    if (f.prog >= 1) {
      f.prog = 0; f.fuel--;
      const x = F.x + F.w + 0.8, z = F.z + 1.9;
      if (f.wallMode) { const w = this.spawnWall(x + 0.4, 0.8, z); w.body.applyImpulse({ x: 3, y: 0, z: 0 }, true); }
      else { const id = f.queue.shift(); f.queue.push(this.randPart()); const s = this.spawnPart(id, x, 0.8, z); s.body.applyImpulse({ x: 1.2 * s.body.mass(), y: 0, z: 0 }, true); }
    }
  }
  updateSpawns(dt) {
    this.waveT -= dt;
    if (this.waveT <= 0) {
      this.waveN++; this.waveT = BALANCE.waveGap;
      const live = this.list('receiver'), n = Math.min(4, 1 + Math.floor((this.waveN - 1) / 2));
      for (let k = 0; k < n && live.length; k++) {
        const r = live[k % live.length].body.translation();
        const ids = ['btreads', 'bengine', 'bcannon', 'bradar']; if (this.waveN >= 3 && k % 2 === 0) ids.splice(2, 0, 'plate');
        const tk = this.createTank('black', this.stackLocal(ids), r.x - 1.6, r.z + (k > 1 ? 1.4 : 0), -Math.PI / 2, BALANCE.enemyHp);
        this.fxPuff(V(tk.x, 0.5, tk.z), 0xff3030);
      }
      this.msg(`⚠️ Wave ${this.waveN}: ${n} black tank${n > 1 ? 's' : ''} beamed in!`);
    }
    this.crateT -= dt;
    if (this.crateT <= 0) {
      this.crateT = BALANCE.crateEvery;
      if (this.list('crate').length < 5) for (let tries = 0; tries < 20; tries++) {
        const x = Math.floor(rand(7, 26)) + 0.5, z = Math.floor(rand(1, D - 1)) + 0.5;
        if (this.cellAt(x, z) === '.' && !this.nav.blocked[Math.floor(z) * W + Math.floor(x)]) { this.spawnCrate(x, 9, z); break; }
      }
    }
  }

  // ---------- effects ----------
  fxBoom(p, size) { const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true })); m.position.copy(p); this.scene.add(m); this.fx.push({ m, t: 0, life: 0.45, size }); }
  fxPuff(p, color) { const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7 })); m.position.copy(p); this.scene.add(m); this.fx.push({ m, t: 0, life: 0.7, size: 0.9 }); }

  // ---------- sync three.js with physics ----------
  render(dt) {
    for (const e of this.ents.values()) {
      if (!e.mesh) continue;
      if (e.type === 'tank') {
        e.mesh.position.set(e.x, e.y0, e.z); e.mesh.quaternion.copy(yawQuat(e.yaw));
      } else if (e.body && !e.body.isFixed()) {
        const t = e.body.translation(), r = e.body.rotation();
        e.mesh.position.set(t.x, t.y - (e.sinkT || 0) * 0.15, t.z); e.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      } else if (e.type === 'wall' || e.type === 'boulder') { const t = e.body.translation(), r = e.body.rotation(); e.mesh.position.set(t.x, t.y, t.z); e.mesh.quaternion.set(r.x, r.y, r.z, r.w); }
      if (e.spin && e.type === 'part') e.spin.obj.rotation.y += e.spin.speed * dt * 0.3;
      if (e.spinners) for (const sp of e.spinners) sp.obj.rotation.y += sp.speed * dt;
      if (e.type === 'receiver') { const k = 0.5 + 0.5 * Math.sin(this.t * 4); e.mesh.userData.light.intensity = 3 + k * 6; e.mesh.userData.eye.scale.setScalar(0.9 + k * 0.3); }
      if (e.hitT > 0) e.hitT -= dt;
    }
    for (const c of this.cranes) {
      c.bird.position.set(c.ax, c.ay + 0.35, c.az);
      c.bird.rotation.y += wrap(c.heading - c.bird.rotation.y) * Math.min(1, dt * 6);
      const flap = Math.sin(this.t * (c.phase === 'idle' ? 5 : 11)) * 0.45;
      c.bird.userData.wings[0].rotation.z = flap; c.bird.userData.wings[1].rotation.z = -flap;
      const m = c.magnet.translation(), mr = c.magnet.rotation();
      c.mag.position.set(m.x, m.y, m.z); c.mag.quaternion.set(mr.x, mr.y, mr.z, mr.w);
      const pos = c.rope.geometry.attributes.position; pos.setXYZ(0, c.ax, c.ay, c.az); pos.setXYZ(1, m.x, m.y + 0.1, m.z); pos.needsUpdate = true;
    }
    for (const f of this.fx) { f.t += dt; const k = f.t / f.life; f.m.scale.setScalar(f.size * (0.3 + k)); f.m.material.opacity = 1 - k; if (k >= 1) { this.scene.remove(f.m); f.done = true; } }
    this.fx = this.fx.filter(f => !f.done);
  }
}
