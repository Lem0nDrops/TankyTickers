# Scrap Stackers 3D

A browser remake-style tank stacking strategy game (inspired by 1999's *Tanktics*), built with
[three.js](https://threejs.org) for 3D and [Rapier](https://rapier.rs) for physics. No build step:
push to GitHub and turn on GitHub Pages.

## How to play (build 9)
- **Build order** (bottom → top): Treads → Engine (1–2) → Weapons/Armor (up to 3) → Radar. Parts dropped in order snap on, centered and lined up, and lock together. The radar finishes the tank.
- **Radars** can't be destroyed: a wrecked tank's radar beams back to the 📡 radar pad.
- **Mouse:** left-click moves the crane or selects a tank · right-click grabs/drops (Crane mode) or gives orders (Command Tanks mode) · Shift+right-click queues · drag a box (left or right button) to select tanks.
- **Pads:** 🔧 repair pad heals parked tanks · 📡 radar pad collects radars from wrecked tanks.
- **Boulders** stay put; only the crane moves them.
- **Keys:** F switches modes · WASD / arrows move the fixed-angle camera · Shift+1–4 save a group, 1–4 select it · P patrol · H halt · Space pause.

## Run locally
ES modules need a web server (opening the file directly won't work):
```
python3 -m http.server 8000
```
Then open http://localhost:8000

## Files
| File | What it does |
|---|---|
| `index.html` | Page, HUD, how-to card, import map (pins three 0.187.0 + Rapier 0.21.0 from jsDelivr) |
| `js/config.js` | **All game data**: map, parts, eras, walls, balance, player slots |
| `js/game.js` | Simulation: physics world, crane, stacking → tank welding, combat, walls, factory, waves |
| `js/models.js` | Low-poly models built from primitives (swap for .glb models later, same sizes) |
| `js/nav.js` | Grid pathfinding |
| `js/main.js` | Renderer, camera, touch/mouse input, floating labels, HUD |

## How multiplayer plugs in
Every player action goes through `game.cmd(playerId, command)`:
- `{t:'crane', entId}` / `{t:'crane', x, z}` — grab / drop
- `{t:'move', tankId, x, z}` / `{t:'attack', tankId, targetId}`
- `{t:'wallMode', on}`

For online play, one device (the host) runs the simulation; other players send these commands
and receive position snapshots. Player slots and teams live in `PLAYERS` in `config.js`
(co-op = same team, PvP = different teams).

## Roadmap
1. ✅ **Milestone 1** — physics crane, stacking and welding, tanks, combat, buildable walls, factory with Wall mode, enemy receivers, two local cranes
2. **Milestone 2** — sheep (factory boost, infection, boulder squash), experience switches and vaults, more Stone Age parts
3. **Milestone 3** — online co-op with Firebase (host-authoritative, 2 players share a base)
4. **Milestone 4** — PvP versus map (two factories, two cranes, destroy the other factory)
5. **Milestone 5** — campaign levels and the other three eras
