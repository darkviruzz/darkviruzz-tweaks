/**
 * Fan layout for "Stacked Tokens Fan Out" — greedy candidate search with a cost function.
 *
 * Chosen on 2026-12-04 from three competing designs (greedy candidate search, polar sector allocation,
 * 2-D constraint relaxation) on a bench of the user's screenshot situations + 200 random stacks: all three
 * kept every hard rule; this one kept the members' directions best (mean deviation 0.8°) with the most
 * stable results. Adapted afterwards: draw order includes elevation, and the spacing is size-aware (a
 * smaller token under a bigger one must stick out from under it — see `need()`).
 *
 * Members are placed one by one: anchor first, then members with a strong direction (sub-stacks of
 * (almost) coincident tokens nearest-first, inside a sub-stack top-drawn first), then members with a
 * weak direction (very close to the anchor), then members exactly on the anchor. Each member tries a fixed
 * set of rays from the anchor's centre — its own direction ± a few angles, or (no direction) its
 * planned free direction ± a full circle — and on every ray takes the SMALLEST radius that keeps the
 * required spacing to everything already placed (exact: union of the forbidden intervals the placed
 * members cut out of the ray). The candidates are compared by a cost: movement + angular deviation +
 * extra obstacle overlap. Spacing is a hard constraint by construction, so no penalty term is needed.
 *
 * Pure, no dependencies, no globals. Canvas y grows downward.
 */

const DEG = Math.PI / 180;
const TWO_PI = 2 * Math.PI;

/** Direction of the first free member when nothing is around: up-right. */
const START_ANGLE = -Math.PI / 4;
/** A member farther than this share of its shorter side from the anchor's centre has a direction … */
const DIRECTION_EPS = 0.02;
/** … a strong one beyond this share (weak ones yield to strong ones: they are placed later). */
const STRONG_SHARE = 0.075;
/**
 * Strong members closer to each other than this share of the smaller shorter side form a sub-stack
 * (single linkage). Sub-stacks are placed nearest-first, but INSIDE a sub-stack the order is the
 * drawing order (top first), so nudging one of two (almost) coincident tokens by a few px doesn't
 * swap which of them goes in front.
 */
const CLUSTER_SHARE = 0.1;
/** Angular deviations tried for a member with a direction, degrees (each also negated). */
const DIR_STEPS = [2.5, 5, 7.5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80];
/** Angular grid around the planned direction of a member without a direction, degrees. */
const FREE_STEP = 7.5;
/** Cost weights: movement per token size, deviation per radian, extra obstacle overlap per token area. */
const W_MOVE = 1;
const W_ANGLE = 3;
const W_ANGLE_FREE = 0.3;
const W_OBSTACLE = 4;
/** Radius added behind a forbidden interval / the half-plane limit, px (keeps float noise on the safe side). */
const R_MARGIN = 1e-6;
/** Spacing tolerance of the feasibility test, px. */
const TOL = 1e-6;
/** A candidate must be cheaper by more than this to replace the current best (ties keep the earlier one). */
const COST_EPS = 1e-9;

function deltaList(steps, withHalfTurn) {
  const list = [0];
  for (const s of steps) list.push(s * DEG, -s * DEG);
  if (withHalfTurn) list.push(Math.PI);
  return list;
}
const DIR_DELTAS = deltaList(DIR_STEPS, false);
const FREE_DELTAS = deltaList(Array.from({ length: Math.round(180 / FREE_STEP) - 1 }, (_, i) => (i + 1) * FREE_STEP), true);

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const cmpStr = (a, b) => (a < b ? -1 : (a > b ? 1 : 0));
/** Priority / drawing order: drawn on top first (higher elevation, then higher sort), then id. */
const byOrder = (a, b) => (b.elevation - a.elevation) || (b.sort - a.sort) || cmpStr(a.id, b.id);

/**
 * Required centre distance of two stack members: share × the smaller shorter side — plus, when the bigger
 * token is drawn above the smaller one, half the size difference, so the smaller one sticks out from under
 * it by that share instead of staying hidden inside it (a Medium token under a Large anchor).
 */
function need(a, b, k) {
  const base = k * Math.min(a.s, b.s);
  if (a.s === b.s) return base;
  const [big, small] = a.s > b.s ? [a, b] : [b, a];
  return byOrder(big, small) < 0 ? base + ((big.s - small.s) / 2) : base;
}
const byDistance = (a, b) => (a.dist - b.dist) || byOrder(a, b);

/**
 * Strong members in placing order: sub-stacks (single linkage) nearest-first by their nearest
 * member, members of one sub-stack in drawing order.
 */
function clusterOrder(list) {
  const parent = list.map((_, i) => i);
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (Math.hypot(a.dx - b.dx, a.dy - b.dy) <= CLUSTER_SHARE * Math.min(a.s, b.s)) parent[find(i)] = find(j);
    }
  }
  const groups = new Map();
  list.forEach((m, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(m); });
  const clusters = [...groups.values()].map(g => {
    g.sort(byOrder);
    let near = g[0];
    for (const m of g) if (byDistance(m, near) < 0) near = m;
    return { members: g, near };
  });
  clusters.sort((a, b) => byDistance(a.near, b.near));
  return clusters.flatMap(c => c.members);
}
const wrap = a => { const w = a % TWO_PI; return w < 0 ? w + TWO_PI : w; };
const angleDiff = (a, b) => { const d = wrap(a - b); return d > Math.PI ? TWO_PI - d : d; };

/** Sum of the overlap areas of member m (centre px, py relative to the anchor) with all obstacles. */
function overlapSum(m, px, py, obs) {
  const x0 = px - m.w / 2, x1 = px + m.w / 2, y0 = py - m.h / 2, y1 = py + m.h / 2;
  let sum = 0;
  for (const o of obs) {
    const w = Math.min(x1, o.x1) - Math.max(x0, o.x0);
    if (w <= 0) continue;
    const h = Math.min(y1, o.y1) - Math.max(y0, o.y0);
    if (h > 0) sum += w * h;
  }
  return sum;
}

/** Does a centre at (px, py) keep the spacing needs[j] to every placed[j]? */
function feasibleAt(px, py, placed, needs) {
  for (let j = 0; j < placed.length; j++) {
    const lim = needs[j] - TOL;
    if (lim <= 0) continue;
    const ex = px - placed[j].x, ey = py - placed[j].y;
    if (ex * ex + ey * ey < lim * lim) return false;
  }
  return true;
}

/**
 * Smallest r ≥ rLow such that the point r·u keeps the spacing to every placed member: each placed
 * member forbids an open interval of the ray (a disc of radius need around it); jump behind every
 * interval that contains r until none does. At most one jump per placed member and pass.
 */
function minRadius(ux, uy, rLow, placed, needs) {
  let r = Math.max(0, rLow);
  for (let pass = 0; pass < 4 * placed.length + 4; pass++) {
    let moved = false;
    for (let j = 0; j < placed.length; j++) {
      const n = needs[j];
      if (n <= TOL) continue;
      const q = placed[j];
      const ex = r * ux - q.x, ey = r * uy - q.y;
      const lim = n - TOL;
      if (ex * ex + ey * ey >= lim * lim) continue;
      const b = ux * q.x + uy * q.y;
      const far = b + Math.sqrt(Math.max(0, b * b - (q.x * q.x + q.y * q.y) + n * n));
      r = Math.max(r, far) + R_MARGIN;
      moved = true;
    }
    if (!moved) break;
  }
  return r;
}

/**
 * Directions for k members without a direction: the gaps between the occupied directions get
 * members by the largest-quotient rule (gap size / (members + 1)); ties go to the gap farthest from
 * the gaps already used, then the one first reached clockwise from up-right. Inside a gap the members
 * are spaced evenly. Nothing occupied → evenly around the circle starting up-right.
 * @returns {{angle: number, spacing: number|null}[]} sorted clockwise from up-right; spacing = angle
 *          to the neighbouring free member of the same gap (null if alone)
 */
function planDirections(k, occupied) {
  if (k <= 0) return [];
  if (!occupied.length) {
    return Array.from({ length: k }, (_, i) => ({ angle: START_ANGLE + (TWO_PI * i) / k, spacing: k > 1 ? TWO_PI / k : null }));
  }
  const angles = occupied.map(wrap).sort((a, b) => a - b);
  const gaps = angles.map((start, i) => ({
    start,
    size: (i + 1 < angles.length ? angles[i + 1] : angles[0] + TWO_PI) - start,
    count: 0
  }));
  for (const g of gaps) g.mid = g.start + g.size / 2;
  for (let step = 0; step < k; step++) {
    let best = null, bestQ = -1, bestSpread = -1, bestCw = Infinity;
    for (const g of gaps) {
      const q = g.size / (g.count + 1);
      let spread = 4; // > π: nothing used yet
      for (const h of gaps) if (h.count) spread = Math.min(spread, angleDiff(g.mid, h.mid));
      const cw = wrap(g.mid - START_ANGLE);
      const better = (q > bestQ + 1e-9)
        || ((q > bestQ - 1e-9) && ((spread > bestSpread + 1e-9) || ((spread > bestSpread - 1e-9) && cw < bestCw)));
      if (better) { best = g; bestQ = q; bestSpread = spread; bestCw = cw; }
    }
    best.count++;
  }
  const targets = [];
  for (const g of gaps) {
    for (let j = 1; j <= g.count; j++) {
      targets.push({ angle: g.start + (g.size * j) / (g.count + 1), spacing: g.count > 1 ? g.size / (g.count + 1) : null });
    }
  }
  return targets.sort((a, b) => wrap(a.angle - START_ANGLE) - wrap(b.angle - START_ANGLE));
}

/**
 * Required centre distance of two tokens given as raw descriptors ({id, width, height, sort?, elevation?}):
 * the same rule the layout keeps. With share = the stack ratio it decides what counts as a stack, so a
 * smaller token mostly hidden under a bigger one (Medium creatures in the squares of a Large one) is part of
 * the stack, and after fanning (share ≥ that ratio) no two members count as stacked any more.
 */
export function spacing(a, b, share) {
  const prep = t => ({ id: String(t.id), sort: num(t.sort), elevation: num(t.elevation),
    s: Math.max(0, Math.min(num(t.width), num(t.height))) });
  return need(prep(a), prep(b), Math.max(0, num(share)));
}

/**
 * @param {object} input
 * @param {{id: string, cx: number, cy: number, width: number, height: number, sort?: number, elevation?: number}[]} input.members
 * @param {string} input.anchorId
 * @param {{id: string, cx: number, cy: number, width: number, height: number}[]} [input.obstacles]
 * @param {number} input.share
 * @returns {Map<string, {dx: number, dy: number}>}
 */
export function fanLayout({ members = [], anchorId, obstacles = [], share } = {}) {
  const ms = [];
  for (const raw of Array.isArray(members) ? members : []) {
    if (!raw) continue;
    const w = Math.max(0, num(raw.width)), h = Math.max(0, num(raw.height));
    ms.push({ id: String(raw.id), sort: num(raw.sort), elevation: num(raw.elevation), cx: num(raw.cx), cy: num(raw.cy), w, h,
      s: Math.min(w, h), unit: Math.max(Math.min(w, h), 1), area: Math.max(w * h, 1), hd: Math.hypot(w, h) / 2 });
  }
  ms.sort(byOrder);
  const out = new Map();
  for (const m of ms) out.set(m.id, { dx: 0, dy: 0 });
  const anchor = ms.find(m => m.id === String(anchorId));
  const k = Math.max(0, num(share));
  if (!anchor || !(k > 0) || ms.length < 2) return out;

  // Everything relative to the anchor's centre.
  const obs = [];
  for (const raw of Array.isArray(obstacles) ? obstacles : []) {
    if (!raw) continue;
    const w = Math.max(0, num(raw.width)), h = Math.max(0, num(raw.height));
    const x = num(raw.cx) - anchor.cx, y = num(raw.cy) - anchor.cy;
    obs.push({ id: String(raw.id ?? ""), x, y, w, h, x0: x - w / 2, x1: x + w / 2, y0: y - h / 2, y1: y + h / 2,
      hd: Math.hypot(w, h) / 2, dist: Math.hypot(x, y) });
  }
  obs.sort((a, b) => cmpStr(a.id, b.id) || (a.x - b.x) || (a.y - b.y) || (a.w - b.w) || (a.h - b.h));

  const strong = [], weak = [], free = [];
  for (const m of ms) {
    if (m === anchor) continue;
    m.dx = m.cx - anchor.cx;
    m.dy = m.cy - anchor.cy;
    m.dist = Math.hypot(m.dx, m.dy);
    m.base = overlapSum(m, m.dx, m.dy, obs);
    if (m.dist > STRONG_SHARE * m.s) strong.push(m);
    else if (m.dist > DIRECTION_EPS * m.s) weak.push(m);
    else free.push(m);
  }
  weak.sort(byDistance);
  free.sort(byOrder);

  const placed = [{ x: 0, y: 0, s: anchor.s, m: anchor }];
  const needsOf = m => placed.map(q => need(m, q.m, k));
  const extraOverlap = (m, px, py) => Math.max(0, overlapSum(m, px, py, obs) - m.base) / m.area;
  const commit = (m, ox, oy) => {
    out.set(m.id, { dx: ox || 0, dy: oy || 0 });
    placed.push({ x: m.dx + ox, y: m.dy + oy, s: m.s, m });
  };

  // 1. Members with a direction: own ray first, deviations cost W_ANGLE per radian; never toward the anchor.
  for (const m of [...clusterOrder(strong), ...weak]) {
    const needs = needsOf(m);
    if (feasibleAt(m.dx, m.dy, placed, needs)) { commit(m, 0, 0); continue; }
    const ux0 = m.dx / m.dist, uy0 = m.dy / m.dist;
    let best = null;
    for (const delta of DIR_DELTAS) {
      const c = Math.cos(delta), sn = Math.sin(delta);
      const ux = ux0 * c - uy0 * sn, uy = ux0 * sn + uy0 * c;
      // dot(offset, d) ≥ 0  ⟺  r·cos δ ≥ |d|
      const r = minRadius(ux, uy, m.dist / c + R_MARGIN, placed, needs);
      const px = r * ux, py = r * uy, ox = px - m.dx, oy = py - m.dy;
      if (ox * m.dx + oy * m.dy < 0) continue;
      const cost = (W_MOVE * Math.hypot(ox, oy)) / m.unit + W_ANGLE * Math.abs(delta) + W_OBSTACLE * extraOverlap(m, px, py);
      if (!best || cost < best.cost - COST_EPS) best = { ox, oy, cost };
    }
    commit(m, best.ox, best.oy);
  }

  if (!free.length) return out;

  // 2. Members (almost) exactly on the anchor: plan free directions between the placed members and
  //    the nearby obstacles, then search around the planned direction.
  const occupied = [];
  for (let j = 1; j < placed.length; j++) {
    const q = placed[j];
    if (Math.hypot(q.x, q.y) > TOL) occupied.push(Math.atan2(q.y, q.x));
  }
  let reach = 0;
  for (const f of free) reach = Math.max(reach, need(f, anchor, k) + f.hd);
  for (const o of obs) if (o.dist > TOL && o.dist < reach + o.hd) occupied.push(Math.atan2(o.y, o.x));
  const targets = planDirections(free.length, occupied);

  // Assignment: members with a (tiny) direction take the nearest target, the others the rest in order.
  const remaining = targets.slice();
  const assigned = [];
  const withDir = free.filter(f => f.dist > TOL), withoutDir = free.filter(f => f.dist <= TOL);
  for (const f of withDir) {
    const own = Math.atan2(f.dy, f.dx);
    let bi = 0;
    for (let i = 1; i < remaining.length; i++) {
      if (angleDiff(remaining[i].angle, own) < angleDiff(remaining[bi].angle, own) - 1e-12) bi = i;
    }
    assigned.push([f, remaining.splice(bi, 1)[0]]);
  }
  for (const f of withoutDir) assigned.push([f, remaining.shift()]);

  // Ring radius: free members sharing a gap start far enough out to keep their spacing, capped at the
  // radius of an even ring of all free members.
  const ringCap = 1 / (2 * Math.sin(Math.PI / Math.max(free.length, 6)));
  for (const [m, target] of assigned) {
    const needs = needsOf(m);
    const ring = target.spacing ? Math.min(1 / (2 * Math.sin(Math.min(target.spacing, Math.PI) / 2)), ringCap) : 0;
    const rLow = ring * k * m.s;
    let best = null;
    if (feasibleAt(m.dx, m.dy, placed, needs)) {
      best = { ox: 0, oy: 0, cost: m.dist > TOL ? W_ANGLE_FREE * angleDiff(Math.atan2(m.dy, m.dx), target.angle) : 0 };
    }
    for (const delta of FREE_DELTAS) {
      const a = target.angle + delta;
      const ux = Math.cos(a), uy = Math.sin(a);
      const r = minRadius(ux, uy, rLow, placed, needs);
      const px = r * ux, py = r * uy, ox = px - m.dx, oy = py - m.dy;
      const cost = (W_MOVE * Math.hypot(ox, oy)) / m.unit + W_ANGLE_FREE * Math.abs(delta) + W_OBSTACLE * extraOverlap(m, px, py);
      if (!best || cost < best.cost - COST_EPS) best = { ox, oy, cost };
    }
    commit(m, best.ox, best.oy);
  }
  return out;
}
