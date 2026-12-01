// Low-poly models built from primitives. Swap any of these for a loaded .glb later
// (keep the same size so physics colliders still match).
import * as THREE from 'three';
import { PARTS, WALL, MAP, W, D, FACTORY, CAT_COLOR } from './config.js?v=9';

const matCache = new Map();
export function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.05, flatShading: true, ...opts }));
  return matCache.get(key);
}
const box = (w, h, d, m) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.castShadow = o.receiveShadow = true; return o; };
const cyl = (rt, rb, h, m, seg = 10) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m); o.castShadow = true; return o; };
const at = (o, x, y, z) => { o.position.set(x, y, z); return o; };
const ball = (r, m, d = 0) => { const o = new THREE.Mesh(new THREE.IcosahedronGeometry(r, d), m); o.castShadow = true; return o; };

// ---------- Tank parts ----------
export function partMesh(id, enemy = false) {
  const p = PARTS[id], [w, h, d] = p.size, g = new THREE.Group();
  const black = enemy || p.black;
  const base = mat(black ? 0x1f1f1f : p.color);
  const dark = mat(black ? 0x0d0d0d : 0x2b2016);
  const trim = mat(black ? 0x8a1a1a : 0xe8d9b0);
  if (p.cat === 'treads') {
    if (id === 'logs') {
      for (const z of [-0.35, 0.35]) { const l = cyl(h * 0.42, h * 0.42, w, base, 8); l.rotation.z = Math.PI / 2; l.position.set(0, -h * 0.08, z * d); g.add(l); }
      g.add(at(box(w * 0.9, h * 0.25, d * 0.95, mat(0x6b4421)), 0, h * 0.37, 0));
    } else {
      g.add(at(box(w, h * 0.6, d * 0.7, base), 0, h * 0.15, 0));
      for (const s of [-1, 1]) for (let k = 0; k < 3; k++) {
        const wh = cyl(h * 0.4, h * 0.4, d * 0.16, dark, 10); wh.rotation.x = Math.PI / 2;
        wh.position.set((-0.33 + k * 0.33) * w, -h * 0.1, s * d * 0.42); g.add(wh);
      }
    }
  } else if (p.cat === 'engine') {
    g.add(box(w, h, d, base));
    const pipe = cyl(0.08, 0.1, h * 0.8, dark); pipe.position.set(-w * 0.3, h * 0.7, -d * 0.25); g.add(pipe);
    g.add(at(box(w * 0.5, h * 0.12, d * 1.02, trim), 0, 0, 0));
    const fly = new THREE.Group(); fly.position.set(w * 0.52, 0, 0); fly.rotation.z = Math.PI / 2;
    const wheel = new THREE.Group(); fly.add(wheel);
    wheel.add(cyl(h * 0.38, h * 0.38, 0.08, mat(0x3a3a3a), 12));
    wheel.add(box(0.09, 0.1, h * 0.7, mat(0xe8d9b0))); g.add(fly);
    g.userData.spin = { obj: wheel, axis: 'y', speed: 9 };
  } else if (p.cat === 'radar') {
    g.add(at(box(w, h * 0.55, d, base), 0, -h * 0.22, 0));
    if (id === 'owl') {
      const head = ball(w * 0.38, mat(0x8a6a44), 1); head.position.y = h * 0.22; g.add(head);
      for (const s of [-1, 1]) { const e = ball(0.07, mat(0xffe066, { emissive: 0x554400 })); e.position.set(s * 0.1, h * 0.28, w * 0.32); g.add(e); }
      g.userData.look = head;
    } else {
      const mast = cyl(0.05, 0.05, h * 0.5, dark); mast.position.y = h * 0.2; g.add(mast);
      const spinner = new THREE.Group(); spinner.position.y = h * 0.42;
      const dish = new THREE.Mesh(new THREE.SphereGeometry(w * 0.5, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2.4), mat(black ? 0x444444 : 0xe8e2d0, { side: THREE.DoubleSide }));
      dish.rotation.x = -1.1; dish.castShadow = true; spinner.add(dish); g.add(spinner);
      g.userData.spin = { obj: spinner, axis: 'y', speed: 2.5 };
    }
  } else if (p.cat === 'weapon') {
    g.add(box(w, h, d, base));
    if (p.lob) { const arm = box(0.1, 0.1, d * 1.1, mat(0x6b4421)); arm.position.set(0, h * 0.6, 0); arm.rotation.x = -0.5; g.add(arm); const cup = ball(0.14, mat(0x777777)); cup.position.set(0, h * 0.95, -d * 0.45); g.add(cup); }
    else { const barrel = cyl(0.08, 0.1, d * 0.9, black ? mat(0x111111) : dark); barrel.rotation.x = Math.PI / 2; barrel.position.set(0, h * 0.15, d * 0.7); g.add(barrel); }
    g.add(at(box(w * 1.02, h * 0.15, d * 0.4, trim), 0, h * 0.3, -d * 0.2));
  } else if (p.cat === 'armor') {
    g.add(box(w, h, d, base));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const r = ball(0.06, trim); r.position.set(sx * w * 0.4, h * 0.5, sz * d * 0.4); g.add(r); }
  }
  // category color band around the top edge so you can tell parts apart at a glance
  const bandCol = black ? 0x9a1a1a : new THREE.Color(CAT_COLOR[p.cat]).getHex();
  const band = box(w * 1.05, Math.max(0.07, h * 0.16), d * 1.05, mat(bandCol, { emissive: bandCol, emissiveIntensity: 0.35 }));
  band.position.y = h / 2 - Math.max(0.07, h * 0.16) / 2 - 0.01; g.add(band);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

// ---------- Props ----------
let wallTex;
function brickTexture() {
  if (wallTex) return wallTex;
  const c = document.createElement('canvas'); c.width = 128; c.height = 64; const x = c.getContext('2d');
  x.fillStyle = '#9b9384'; x.fillRect(0, 0, 128, 64); x.strokeStyle = '#5e574b'; x.lineWidth = 3;
  for (let r = 0; r < 4; r++) { x.beginPath(); x.moveTo(0, r * 16); x.lineTo(128, r * 16); x.stroke(); for (let k = 0; k < 5; k++) { const bx = k * 32 + (r % 2) * 16; x.beginPath(); x.moveTo(bx, r * 16); x.lineTo(bx, r * 16 + 16); x.stroke(); } }
  wallTex = new THREE.CanvasTexture(c); wallTex.colorSpace = THREE.SRGBColorSpace; return wallTex;
}
export function wallMesh() {
  const [w, h, d] = WALL.size;
  const m = box(w, h, d, new THREE.MeshStandardMaterial({ map: brickTexture(), roughness: 0.95, flatShading: true }));
  const g = new THREE.Group(); g.add(m); return g;
}
export function crateMesh() {
  const g = new THREE.Group(); const s = 0.8;
  g.add(box(s, s, s, mat(0xb07a3c)));
  const slat = mat(0x6b4421);
  for (const a of [0, Math.PI / 2]) { const b = box(s * 1.02, 0.1, 0.1, slat); b.rotation.y = a; b.position.y = s * 0.3; g.add(b); const b2 = b.clone(); b2.position.y = -s * 0.3; g.add(b2); }
  return g;
}
export function boulderMesh() { const g = new THREE.Group(); const b = ball(0.5, mat(0x837d73), 1); b.scale.set(1, 0.85, 1); g.add(b); return g; }

export function factoryMesh() {
  const g = new THREE.Group(), { w, d, h } = FACTORY;
  const body = box(w, h, d, mat(0x8a5a35)); body.position.y = h / 2; g.add(body);
  const roofTrim = box(w + 0.1, 0.15, d + 0.1, mat(0x5b3a22)); roofTrim.position.y = h; g.add(roofTrim);
  const hopper = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 0.6, 0.7, 8, 1, true), mat(0xb38a4a, { side: THREE.DoubleSide }));
  hopper.position.y = h + 0.35; hopper.castShadow = true; g.add(hopper);
  const chim = cyl(0.25, 0.3, 1.6, mat(0x4a4038)); chim.position.set(w * 0.35, h + 0.8, -d * 0.35); g.add(chim);
  const belt = box(1.2, 0.15, 0.9, mat(0x333333)); belt.position.set(w / 2 + 0.6, 0.5, 0.5); belt.rotation.z = -0.25; g.add(belt);
  const door = box(0.05, 0.7, 0.8, mat(0x2b2016)); door.position.set(w / 2 + 0.01, 0.6, 0.5); g.add(door);
  return g;
}
export function radarPadMesh() {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.45, 0.08, 32), mat(0x2a3b40)); base.position.y = 0.04; base.receiveShadow = true; g.add(base);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.06, 6, 40), new THREE.MeshStandardMaterial({ color: 0x2fd0e0, emissive: 0x2fd0e0, emissiveIntensity: 0.9 }));
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.1; g.add(ring);
  for (let k = 0; k < 4; k++) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 6), mat(0x2fd0e0, { emissive: 0x115560 })); const a = k * Math.PI / 2 + Math.PI / 4; post.position.set(Math.cos(a) * 1.3, 0.25, Math.sin(a) * 1.3); g.add(post); }
  return g;
}
export function repairPadMesh(r) {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(r, r + 0.1, 0.08, 32), mat(0x2d3a2a)); base.position.y = 0.04; base.receiveShadow = true; g.add(base);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(r - 0.12, 0.06, 6, 40), new THREE.MeshStandardMaterial({ color: 0x7cf07c, emissive: 0x7cf07c, emissiveIntensity: 0.8 }));
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.1; g.add(ring);
  const crossMat = new THREE.MeshStandardMaterial({ color: 0x7cf07c, emissive: 0x3a8a3a });
  for (const [w, d] of [[1.1, 0.32], [0.32, 1.1]]) { const c = new THREE.Mesh(new THREE.BoxGeometry(w, 0.04, d), crossMat); c.position.y = 0.1; g.add(c); }
  return g;
}
export function receiverMesh() {
  const g = new THREE.Group();
  const ob = new THREE.Mesh(new THREE.ConeGeometry(0.75, 3.4, 4), mat(0x151515, { emissive: 0x220000 })); ob.position.y = 1.7; ob.rotation.y = Math.PI / 4; ob.castShadow = true; g.add(ob);
  const eye = ball(0.28, new THREE.MeshStandardMaterial({ color: 0xff3030, emissive: 0xff2020, emissiveIntensity: 1.5 }), 1); eye.position.y = 3.3; g.add(eye);
  const light = new THREE.PointLight(0xff3030, 6, 6); light.position.y = 3.3; g.add(light);
  g.userData.eye = eye; g.userData.light = light; return g;
}
export function rockMesh(seed) {
  const g = new THREE.Group(); const r = ball(0.62, mat(0x77736c), 0);
  r.scale.set(1, 1.1 + (seed % 3) * 0.15, 1); r.position.y = 0.6; r.rotation.y = seed; g.add(r); return g;
}

// ---------- Pterodactyl crane ----------
export function pterodactyl(color) {
  const g = new THREE.Group(), skin = mat(0x9a5f3a), belly = mat(0xb8744a), band = mat(color);
  const body = ball(0.35, belly, 1); body.scale.set(0.8, 0.7, 1.5); g.add(body);
  const neck = box(0.16, 0.16, 0.5, skin); neck.position.set(0, 0.15, 0.55); neck.rotation.x = -0.4; g.add(neck);
  const head = box(0.22, 0.22, 0.35, skin); head.position.set(0, 0.32, 0.8); g.add(head);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.6, 4), skin); beak.rotation.x = Math.PI / 2; beak.position.set(0, 0.3, 1.2); g.add(beak);
  const crest = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.6, 4), skin); crest.rotation.x = -Math.PI / 2.6; crest.position.set(0, 0.45, 0.45); g.add(crest);
  const collar = box(0.3, 0.08, 0.3, band); collar.position.set(0, 0.12, 0.35); g.add(collar);
  const wingGeo = new THREE.BufferGeometry();
  wingGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.35, 0, 0, -0.35, 1.9, 0.05, 0.1, 0, 0, -0.35, 1.9, 0.05, 0.1, 1.1, 0, -0.4], 3));
  wingGeo.computeVertexNormals();
  const wingMat = new THREE.MeshStandardMaterial({ color: 0x8a5232, side: THREE.DoubleSide, flatShading: true });
  const wings = [];
  for (const s of [-1, 1]) { const piv = new THREE.Group(); const wm = new THREE.Mesh(wingGeo, wingMat); wm.castShadow = true; wm.scale.x = s; piv.add(wm); piv.position.set(s * 0.15, 0.05, 0); g.add(piv); wings.push(piv); }
  g.userData.wings = wings;
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return g;
}
export function magnetMesh(color) {
  const g = new THREE.Group();
  g.add(box(0.55, 0.2, 0.55, mat(0x2c2c30, { metalness: 0.5 })));
  const ring = box(0.6, 0.06, 0.6, mat(color)); ring.position.y = 0.1; g.add(ring);
  return g;
}

// ---------- Ground ----------
export function groundTexture() {
  const S = 32, c = document.createElement('canvas'); c.width = W * S; c.height = D * S; const x = c.getContext('2d');
  const rnd = (i, j, k) => { const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s); };
  for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) {
    const t = MAP[j][i], px = i * S, py = j * S;
    x.fillStyle = (i + j) % 2 ? '#5e8c3e' : '#598639'; x.fillRect(px, py, S, S);
    if (t === '.' || t === 'R') { x.fillStyle = '#4f7a33'; for (let k = 0; k < 4; k++) x.fillRect(px + rnd(i, j, k) * S, py + rnd(j, i, k) * S, 2, 5); }
    if (t === 'm') { x.fillStyle = '#6e5130'; x.fillRect(px, py, S, S); x.fillStyle = '#57401f'; for (let k = 0; k < 6; k++) { x.beginPath(); x.arc(px + rnd(i, j, k) * S, py + rnd(j, i, k + 3) * S, 2.5, 0, 7); x.fill(); } }
    if (t === 'q') { x.fillStyle = '#d6b466'; x.fillRect(px, py, S, S); x.strokeStyle = '#b8954a'; x.lineWidth = 2; x.beginPath(); x.arc(px + S / 2, py + S / 2, S * 0.3, 0.3, 5); x.stroke(); x.beginPath(); x.arc(px + S / 2, py + S / 2, S * 0.12, 2, 6.5); x.stroke(); }
    if (t === 'w') { x.fillStyle = '#4aa0c4'; x.fillRect(px, py, S, S); x.strokeStyle = '#8fd0ea'; x.lineWidth = 2; for (let k = 0; k < 2; k++) { const yy = py + S * (0.3 + k * 0.4); x.beginPath(); x.moveTo(px + 4, yy); x.quadraticCurveTo(px + S * 0.35, yy - 4, px + S * 0.5, yy); x.quadraticCurveTo(px + S * 0.65, yy + 4, px + S - 4, yy); x.stroke(); } }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
