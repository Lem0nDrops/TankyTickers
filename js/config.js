// ===== Scrap Stackers 3D — game data =====
// Everything tunable lives here so new eras/parts/maps don't touch engine code.

export const W = 32, D = 24;          // map size in cells (1 cell = 1 world unit)
export const HEIGHT_LIMIT = 7;        // max parts in one tank (1 treads + 2 engines + 3 weapons + 1 radar)
export const CRUISE_Y = 5.2;          // crane flying height
export const ROPE = 1.2;              // crane rope length

// ---- Terrain: built from rectangles so it's easy to edit ----
// . grass  m mud (dirties tanks)  w water (washes)  q quicksand  R rock (blocks)
const FEATURES = [
  ['w', 4, 1, 2, 2], ['w', 3, 20, 2, 2], ['w', 22, 20, 3, 2], ['w', 14, 9, 2, 1],
  ['R', 15, 1, 3, 2], ['R', 27, 7, 2, 2], ['R', 9, 7, 2, 2], ['R', 18, 11, 3, 2], ['R', 24, 16, 2, 2], ['R', 12, 19, 2, 2],
  ['m', 23, 2, 4, 2], ['m', 10, 3, 5, 3], ['m', 8, 14, 5, 3], ['m', 21, 13, 3, 2],
  ['q', 20, 5, 3, 2], ['q', 15, 16, 3, 2],
];
export const MAP = (() => {
  const g = Array.from({ length: D }, () => Array(W).fill('.'));
  for (const [c, x, z, w, d] of FEATURES) for (let j = z; j < z + d; j++) for (let i = x; i < x + w; i++) g[j][i] = c;
  return g.map(r => r.join(''));
})();

export const FACTORY = { x: 3, z: 9, w: 3, d: 3, h: 1.4, hp: 500 };  // footprint in cells
export const RADAR_PAD = { x: 7, z: 4.6 };   // destroyed tanks' radars beam back here
export const REPAIR_PAD = { x: 8, z: 19.5, r: 1.5, rate: 4 }; // your tanks parked here heal (hp per second)
export const RECEIVERS = [{ x: 28.5, z: 3.5 }, { x: 28.5, z: 19.5 }];
export const RECEIVER_HP = 260;

// ---- Parts ----  size = [width(x), height(y), depth(z)]
export const PARTS = {
  logs:     { cat: 'treads', name: 'Log Rollers',     icon: '🪵', size: [1.5, 0.5, 1.2], color: 0x8a5a2b, speed: 2.2, hp: 30 },
  wheels:   { cat: 'treads', name: 'Stone Wheels',    icon: '⚙️', size: [1.4, 0.55, 1.2], color: 0x8d8a80, speed: 1.6, hp: 55, mudResist: true },
  bellows:  { cat: 'engine', name: 'Bellows',         icon: '💨', size: [1.3, 0.75, 1.1], color: 0xc9772b, power: 2 },
  raptor:   { cat: 'engine', name: 'Raptor Treadmill', icon: '🦕', size: [1.4, 0.85, 1.15], color: 0x6f9a3a, power: 4 },
  owl:      { cat: 'radar',  name: 'Lookout Owl',     icon: '🦉', size: [0.42, 0.36, 0.42], color: 0x2f9289, range: 1.5 },
  totem:    { cat: 'radar',  name: 'Watch Totem',     icon: '🗿', size: [0.42, 0.5, 0.42], color: 0x7a6a55, range: 0, hp: 15 },
  sling:    { cat: 'weapon', name: 'Rock Sling',      icon: '🪨', size: [0.9, 0.45, 0.8], color: 0xb8453a, power: 1, dmg: 5, range: 6, cd: 1.0 },
  spear:    { cat: 'weapon', name: 'Spear Thrower',   icon: '🔱', size: [0.9, 0.45, 0.8], color: 0xa8553a, power: 1, dmg: 9, range: 7, cd: 1.7 },
  boomer:   { cat: 'weapon', name: 'Boomerang Rack',  icon: '🪃', size: [0.9, 0.45, 0.8], color: 0xc0703a, power: 1, dmg: 6, range: 5.5, cd: 0.9 },
  firepot:  { cat: 'weapon', name: 'Fire Pot',        icon: '🔥', size: [0.9, 0.5, 0.8], color: 0xd0501a, power: 2, dmg: 3, range: 4, cd: 0.45, splash: 1.5 },
  catapult: { cat: 'weapon', name: 'Catapult',        icon: '☄️', size: [1.1, 0.55, 1.0], color: 0x9a6a3a, power: 3, dmg: 22, range: 9, cd: 3.5, splash: 1.2, lob: true },
  shell:    { cat: 'armor',  name: 'Turtle Shell',    icon: '🐢', size: [1.3, 0.35, 1.1], color: 0x5f7f4a, hp: 30 },
  // black-tank parts (dropped by enemies, never made by your factory)
  btreads:  { cat: 'treads', name: 'Black Tracks',    icon: '⛓️', size: [1.6, 0.55, 1.3], color: 0x222222, speed: 1.7, hp: 50, mudResist: true, black: true },
  bengine:  { cat: 'engine', name: 'Black Engine',    icon: '⚡', size: [1.45, 0.85, 1.2], color: 0x2a2a2a, power: 5, black: true },
  bradar:   { cat: 'radar',  name: 'Black Radar',     icon: '📡', size: [0.48, 0.36, 0.48], color: 0x303030, range: 1.5, black: true },
  bcannon:  { cat: 'weapon', name: 'Black Cannon',    icon: '💣', size: [1.0, 0.45, 0.9], color: 0x1c1c1c, power: 2, dmg: 12, range: 6.5, cd: 1.6, black: true },
  plate:    { cat: 'armor',  name: 'Iron Plate',      icon: '🛡️', size: [1.4, 0.3, 1.2], color: 0x555a60, hp: 50, black: true },
};
// Category colors: every part wears a band of its category color, and badges/tooltips use the same colors
export const CAT_COLOR = { treads: '#e0a83a', engine: '#ff7a1a', radar: '#2fd0e0', weapon: '#e8443a', armor: '#c3ccd4' };
export const CAT_NAME = { treads: 'Treads', engine: 'Engine', radar: 'Radar', weapon: 'Weapon', armor: 'Armor' };
// Build order (bottom to top). A part can't go on top of a higher-rank part.
// Treads → 1–2 Engines → up to 3 Weapons (armor shares those slots) → Radar on top finishes the tank
export const RANK = { treads: 0, engine: 1, weapon: 2, armor: 2, radar: 3 };
export const LIMITS = { engine: 2, weapon: 3 };
export const BUILD_ORDER = 'Treads → Engine (1–2) → Weapons (up to 3) → Radar';

// Buildable wall (your tweak): made by the factory in Wall mode, sets solid once it sits still
export const WALL = { size: [1.8, 1.4, 0.7], hp: 140, color: 0x9b9384 };

// ---- Eras ----  pool = how often each part shows up in the factory queue
export const ERAS = [
  { id: 'stone', name: 'Stone Age', crane: 'Pterodactyl',
    pool: { logs: 3, wheels: 1, bellows: 3, raptor: 1, owl: 3, totem: 1, sling: 3, spear: 2, boomer: 2, firepot: 1, catapult: 1, shell: 1 } },
  // { id: 'medieval', ... } — next eras plug in here
];

export const BALANCE = {
  enemyDmg: 0.55, enemyHp: 0.6,
  firstWave: 100, waveGap: 50,
  buildTime: 5, startFuel: 3,
  crateEvery: 18,
};

// Player slots. Co-op = same team; PvP = different teams (each needs its own factory — milestone 4)
export const PLAYERS = [
  { id: 0, name: 'Player 1', team: 'blue', color: 0xe8a33d },
  { id: 1, name: 'Player 2', team: 'blue', color: 0x6ac0e8 },
];
