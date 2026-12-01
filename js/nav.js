// Grid pathfinding (8-direction BFS, no corner cutting).
// If the goal can't be reached it returns a path to the closest reachable cell,
// which is how enemies end up parked in front of your walls, shooting them.
export function makeNav(W, D) {
  const blocked = new Uint8Array(W * D);
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  function findPath(sx, sz, tx, tz) {
    const si = Math.max(0, Math.min(W - 1, Math.floor(sx))), sj = Math.max(0, Math.min(D - 1, Math.floor(sz)));
    const ti = Math.max(0, Math.min(W - 1, Math.floor(tx))), tj = Math.max(0, Math.min(D - 1, Math.floor(tz)));
    const start = sj * W + si, goal = tj * W + ti;
    const prev = new Int32Array(W * D).fill(-1), seen = new Uint8Array(W * D);
    seen[start] = 1;
    const q = [start]; let best = start, bestD = Infinity;
    for (let h = 0; h < q.length; h++) {
      const c = q[h], ci = c % W, cj = (c / W) | 0, d = Math.hypot(ci - ti, cj - tj);
      if (d < bestD) { bestD = d; best = c; }
      if (c === goal) break;
      for (const [di, dj] of DIRS) {
        const ni = ci + di, nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= W || nj >= D) continue;
        const n = nj * W + ni;
        if (seen[n] || blocked[n]) continue;
        if (di && dj && (blocked[cj * W + ni] || blocked[nj * W + ci])) continue;
        seen[n] = 1; prev[n] = c; q.push(n);
      }
    }
    const path = [];
    for (let c = best; c !== start && c !== -1; c = prev[c]) path.unshift({ x: c % W + 0.5, z: ((c / W) | 0) + 0.5 });
    if (best === goal && path.length) path[path.length - 1] = { x: tx, z: tz };
    return path;
  }
  return { blocked, findPath };
}
