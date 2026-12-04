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
 * extra obstacle overlap + a penalty when less than half of the member stays visible next to the members
 * already placed that may be drawn above it (several neighbours can hide a token although each keeps the
 * spacing; such a ray also offers candidates a spacing or more further out). Spacing is a hard constraint by
 * construction, so no penalty term is needed for it.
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
/** Penalty per missing share of the visible area below BURIED_SHARE (0.25 missing ≈ 2.5 token sizes of movement). */
const W_HIDDEN = 10;
/** Extra candidates per ray while the member would be mostly hidden: up to this many spacings further out. */
const HIDDEN_STEPS = 3;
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
/**
 * Priority / drawing order: drawn on top first — higher elevation, then higher sort, then the current draw
 * order on the canvas (`order`, higher = on top; Foundry breaks sort ties by hover/control state and by the
 * last sort order), then id.
 */
const byOrder = (a, b) => (b.elevation - a.elevation) || (b.sort - a.sort) || (b.order - a.order) || cmpStr(a.id, b.id);
/**
 * Is x drawn above y for sure? Only elevation and sort decide that: with both equal, Foundry draws the token
 * that was hovered or controlled last on top (PrimaryCanvasGroup._compareObjects: elevation, sortLayer, sort,
 * zIndex, last sorted index) — that changes while the user works, so a tie counts as "either may be on top".
 */
const surelyAbove = (x, y) => (x.elevation > y.elevation) || ((x.elevation === y.elevation) && (x.sort > y.sort));

/**
 * The region (around one member's centre) the other member's centre must stay out of:
 *  - normally a disc of radius share × the smaller shorter side ({r});
 *  - when the bigger token may be drawn ABOVE the smaller one (the smaller one is not surely above it), or the
 *    bigger one is mostly hidden under smaller ones drawn above it (`buried`), an axis-aligned box ({r, hx, hy}):
 *    the smaller token must stick out of the bigger one's RECTANGLE by share × its size in x or y. A disc would
 *    leave it hidden in the corners of a square Large/Huge token, whose hit area is that rectangle (found on the
 *    table 2026-12-04 with a 3×3 creature); for a buried big token the box moves the small ones off its middle.
 *    The box contains the disc (hx, hy ≥ r).
 */
function need(a, b, k) {
  const r = k * Math.min(a.s, b.s);
  const [big, small] = a.w * a.h >= b.w * b.h ? [a, b] : [b, a];
  if (!((big.w > small.w) || (big.h > small.h))) return { r };
  if (surelyAbove(small, big) && !big.buried) return { r };
  return { r, hx: Math.max(r, ((big.w - small.w) / 2) + (k * small.s)), hy: Math.max(r, ((big.h - small.h) / 2) + (k * small.s)) };
}
/** Is the offset (ex, ey) between two centres inside the forbidden region n (minus a tolerance)? */
const insideNeed = (n, ex, ey, tol = 0) => (n.hx
  ? ((Math.abs(ex) < n.hx - tol) && (Math.abs(ey) < n.hy - tol))
  : (((n.r - tol) > 0) && ((ex * ex) + (ey * ey) < (n.r - tol) ** 2)));
/** How far the forbidden region reaches from the centre (for plans and reach estimates). */
const extent = n => (n.hx ? Math.max(n.hx, n.hy) : n.r);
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
    if (insideNeed(needs[j], px - placed[j].x, py - placed[j].y, TOL)) return false;
  }
  return true;
}

/** Far end of the part of the ray r·u (r ≥ 0) inside the box |x − qx| < hx, |y − qy| < hy. */
function boxExit(ux, uy, q, hx, hy) {
  let hi = Infinity;
  for (const [u, c, h] of [[ux, q.x, hx], [uy, q.y, hy]]) {
    if (Math.abs(u) < 1e-12) continue; // parallel: the slab holds for every r (we are inside it)
    hi = Math.min(hi, Math.max((c - h) / u, (c + h) / u));
  }
  return hi;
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
      const q = placed[j];
      if (!insideNeed(n, r * ux - q.x, r * uy - q.y, TOL)) continue;
      let far;
      if (n.hx) far = boxExit(ux, uy, q, n.hx, n.hy);
      else {
        const b = ux * q.x + uy * q.y;
        far = b + Math.sqrt(Math.max(0, b * b - (q.x * q.x + q.y * q.y) + n.r * n.r));
      }
      if (!Number.isFinite(far)) continue;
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
function planDirections(k, occupied, start = START_ANGLE) {
  if (k <= 0) return [];
  if (!occupied.length) {
    return Array.from({ length: k }, (_, i) => ({ angle: start + (TWO_PI * i) / k, spacing: k > 1 ? TWO_PI / k : null }));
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
      const cw = wrap(g.mid - start);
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
  return targets.sort((a, b) => wrap(a.angle - start) - wrap(b.angle - start));
}

/** How many members of spacing d fit on a ring of radius R (chord ≥ d), at least 1. */
function ringCapacity(R, d) {
  if (!(d > 0) || (R <= d / 2)) return 1;
  return Math.max(1, Math.floor((Math.PI / Math.asin(d / (2 * R))) + 1e-9));
}

/** Share of its own area a token must show (not covered by tokens that may be drawn above it) to count as visible. */
export const BURIED_SHARE = 0.5;

/**
 * Ids of the tokens that are mostly hidden under others: less than BURIED_SHARE of their rectangle is free of
 * tokens that may be drawn above them (higher elevation, or the same elevation and a sort at least as high —
 * see surelyAbove). Catches a Large creature under several Medium ones drawn above it, which no pair alone
 * hides. Descriptors: {id, cx, cy, width, height, sort?, elevation?}.
 * @returns {Set<string>}
 */
/** Area of the rect (x0, y0)–(x1, y1) covered by the union of the given rects (already clipped to it). */
function coveredArea(x0, y0, x1, y1, cover) {
  if (!cover.length) return 0;
  const xs = [...new Set([x0, x1, ...cover.flatMap(c => [c.x0, c.x1])])].sort((a, b) => a - b);
  const ys = [...new Set([y0, y1, ...cover.flatMap(c => [c.y0, c.y1])])].sort((a, b) => a - b);
  let covered = 0;
  for (let i = 0; i < xs.length - 1; i++) {
    const mx = (xs[i] + xs[i + 1]) / 2;
    for (let j = 0; j < ys.length - 1; j++) {
      const my = (ys[j] + ys[j + 1]) / 2;
      if (cover.some(c => (mx > c.x0) && (mx < c.x1) && (my > c.y0) && (my < c.y1))) covered += (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]);
    }
  }
  return covered;
}

/** Clip rect o to the rect (x0, y0)–(x1, y1); push the overlap (if any) to cover. */
function pushClip(cover, x0, y0, x1, y1, ox0, oy0, ox1, oy1) {
  const a = Math.max(x0, ox0), b = Math.min(x1, ox1), c = Math.max(y0, oy0), d = Math.min(y1, oy1);
  if ((b > a) && (d > c)) cover.push({ x0: a, x1: b, y0: c, y1: d });
}

export function buriedIds(list) {
  const rs = (Array.isArray(list) ? list : []).filter(Boolean).map(t => {
    const w = Math.max(0, num(t.width)), h = Math.max(0, num(t.height));
    const x0 = num(t.cx) - (w / 2), y0 = num(t.cy) - (h / 2);
    return { id: String(t.id), sort: num(t.sort), elevation: num(t.elevation), x0, y0, x1: x0 + w, y1: y0 + h };
  });
  const out = new Set();
  for (const t of rs) {
    const area = (t.x1 - t.x0) * (t.y1 - t.y0);
    if (!(area > 0)) continue;
    const cover = [];
    for (const o of rs) {
      if ((o !== t) && !surelyAbove(t, o)) pushClip(cover, t.x0, t.y0, t.x1, t.y1, o.x0, o.y0, o.x1, o.y1);
    }
    if (area - coveredArea(t.x0, t.y0, t.x1, t.y1, cover) < (BURIED_SHARE * area) - 1e-6) out.add(t.id);
  }
  return out;
}

const prepPair = t => {
  const w = Math.max(0, num(t.width)), h = Math.max(0, num(t.height));
  return { id: String(t.id), sort: num(t.sort), elevation: num(t.elevation), order: num(t.order), buried: !!t.buried,
    w, h, s: Math.min(w, h) };
};

/**
 * Do two tokens given as raw descriptors ({id, cx, cy, width, height, sort?, elevation?, buried?}) keep the
 * spacing the layout keeps? With share = the stack ratio this decides what counts as a stack: a smaller token
 * mostly hidden under a bigger one (Medium creatures in the squares of a Large or Huge one that is, or may be,
 * drawn above them — or that is buried under them, see buriedIds) is part of it, and after fanning (share ≥ that
 * ratio) no two members count as stacked any more.
 */
export function separated(a, b, share) {
  return !insideNeed(need(prepPair(a), prepPair(b), Math.max(0, num(share))), num(a.cx) - num(b.cx), num(a.cy) - num(b.cy));
}

/**
 * @param {object} input
 * @param {{id: string, cx: number, cy: number, width: number, height: number, sort?: number, elevation?: number,
 *   order?: number, buried?: boolean}[]} input.members  order = current draw order (higher = on top), only a
 *   tie-break; buried = see buriedIds (computed among the members when not given)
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
    ms.push({ id: String(raw.id), sort: num(raw.sort), elevation: num(raw.elevation), order: num(raw.order),
      buried: raw.buried, cx: num(raw.cx), cy: num(raw.cy), w, h,
      s: Math.min(w, h), unit: Math.max(Math.min(w, h), 1), area: Math.max(w * h, 1), hd: Math.hypot(w, h) / 2 });
  }
  // Buried members: as given by the caller (computed over every token on the canvas), else among the members.
  if (ms.some(m => typeof m.buried !== "boolean")) {
    const own = buriedIds(members);
    for (const m of ms) if (typeof m.buried !== "boolean") m.buried = own.has(m.id);
  }
  ms.sort(byOrder);
  const out = new Map();
  for (const m of ms) out.set(m.id, { dx: 0, dy: 0 });
  const anchor = ms.find(m => m.id === String(anchorId));
  const k = Math.max(0, num(share));
  if (!anchor || !(k > 0) || ms.length < 2) return out;
  // Members next to a bigger token that is (or may be) drawn above them, or under which they are buried — the
  // visibility rule applies only to them. Stacks of equal tokens keep the compact rings (1.14.2: the user wants
  // them close; their spacing setting allows half a token of overlap).
  for (const m of ms) m.boxed = ms.some(o => (o !== m) && !!need(m, o, k).hx);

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
  /**
   * Visibility: share of a token's rect (centre px, py) not covered by the given others that may be drawn above it.
   * `others` are placed entries ({x, y, m}); `skip` is left out.
   */
  const exposedShare = (m, px, py, others, skip = null) => {
    const x0 = px - (m.w / 2), y0 = py - (m.h / 2), x1 = x0 + m.w, y1 = y0 + m.h;
    const cover = [];
    for (const q of others) {
      if ((q === skip) || (q.m === m) || surelyAbove(m, q.m)) continue;
      pushClip(cover, x0, y0, x1, y1, q.x - (q.m.w / 2), q.y - (q.m.h / 2), q.x + (q.m.w / 2), q.y + (q.m.h / 2));
    }
    return cover.length ? 1 - (coveredArea(x0, y0, x1, y1, cover) / Math.max(m.w * m.h, 1)) : 1;
  };
  const deficit = share => Math.max(0, BURIED_SHARE - share);
  const overlaps = (a, ax, ay, b, bx, by) => (Math.abs(ax - bx) < (a.w + b.w) / 2) && (Math.abs(ay - by) < (a.h + b.h) / 2);
  /**
   * How much a candidate hides: m's own missing visible share at (px, py) plus what it takes away from the placed
   * members it overlaps and may be drawn above (several neighbours can hide a token although each keeps the spacing).
   * Only for members with a bigger neighbour (`boxed`).
   * `before` caches the placed members' current deficits for this member.
   */
  const hiddenOf = (m, px, py, before) => {
    if (!m.boxed) return 0;
    let sum = deficit(exposedShare(m, px, py, placed));
    const cand = { x: px, y: py, m };
    for (const q of placed) {
      if (!q.m.boxed || surelyAbove(q.m, m) || !overlaps(m, px, py, q.m, q.x, q.y)) continue;
      if (!before.has(q)) before.set(q, deficit(exposedShare(q.m, q.x, q.y, placed)));
      sum += Math.max(0, deficit(exposedShare(q.m, q.x, q.y, [...placed, cand])) - before.get(q));
    }
    return sum;
  };
  /**
   * Candidates on the ray u from radius rLow: the smallest feasible radius and — while the member would be mostly
   * hidden there — up to HIDDEN_STEPS more, each at least a spacing further out.
   */
  const rayCandidates = (m, ux, uy, rLow, needs, before) => {
    const list = [];
    let r = minRadius(ux, uy, rLow, placed, needs);
    for (let i = 0; i <= HIDDEN_STEPS; i++) {
      const hidden = hiddenOf(m, r * ux, r * uy, before);
      list.push({ r, hidden });
      if (hidden <= 1e-9) break;
      r = minRadius(ux, uy, r + Math.max(k * m.s, 1), placed, needs);
    }
    return list;
  };
  const commit = (m, ox, oy) => {
    out.set(m.id, { dx: ox || 0, dy: oy || 0 });
    placed.push({ x: m.dx + ox, y: m.dy + oy, s: m.s, m });
  };

  // 1. Members with a direction: own ray first, deviations cost W_ANGLE per radian; never toward the anchor.
  for (const m of [...clusterOrder(strong), ...weak]) {
    const needs = needsOf(m);
    const before = new Map();
    const stays = feasibleAt(m.dx, m.dy, placed, needs);
    const hiddenHere = stays ? hiddenOf(m, m.dx, m.dy, before) : 0;
    if (stays && (hiddenHere <= 1e-9)) { commit(m, 0, 0); continue; }
    const ux0 = m.dx / m.dist, uy0 = m.dy / m.dist;
    let best = stays ? { ox: 0, oy: 0, cost: W_HIDDEN * hiddenHere } : null;
    for (const delta of DIR_DELTAS) {
      const c = Math.cos(delta), sn = Math.sin(delta);
      const ux = ux0 * c - uy0 * sn, uy = ux0 * sn + uy0 * c;
      // dot(offset, d) ≥ 0  ⟺  r·cos δ ≥ |d|
      for (const { r, hidden } of rayCandidates(m, ux, uy, m.dist / c + R_MARGIN, needs, before)) {
        const px = r * ux, py = r * uy, ox = px - m.dx, oy = py - m.dy;
        if (ox * m.dx + oy * m.dy < 0) continue;
        const cost = (W_MOVE * Math.hypot(ox, oy)) / m.unit + W_ANGLE * Math.abs(delta) + W_OBSTACLE * extraOverlap(m, px, py)
          + W_HIDDEN * hidden;
        if (!best || cost < best.cost - COST_EPS) best = { ox, oy, cost };
      }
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
  for (const f of free) reach = Math.max(reach, extent(need(f, anchor, k)) + f.hd);
  for (const o of obs) if (o.dist > TOL && o.dist < reach + o.hd) occupied.push(Math.atan2(o.y, o.x));
  // Concentric rings around the anchor instead of one ever-growing ring (40 stacked tokens made a ring of
  // radius ~3 token sizes that the pointer couldn't reach — table 2026-12-04): ring 1 at the distance the anchor
  // needs, then one spacing further per ring, each holding as many as fit; top-drawn members innermost (free is
  // sorted that way). Inside a ring the directions go into the gaps between placed members and obstacles.
  let spacing0 = 0, ring1 = 0;
  for (const f of free) { spacing0 = Math.max(spacing0, k * f.s); ring1 = Math.max(ring1, extent(need(f, anchor, k))); }
  const ringRadius = j => ring1 + ((j - 1) * spacing0);
  const targets = [];
  for (let j = 1, left = free.length; left > 0; j++) {
    const cap = ringCapacity(ringRadius(j), spacing0);
    const n = Math.min(cap, left);
    const stagger = j > 1 ? Math.PI / cap : 0; // rings rotated half a step against each other
    for (const t of planDirections(n, occupied, START_ANGLE + stagger)) targets.push({ ...t, ring: j });
    left -= n;
  }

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

  for (const [m, target] of assigned) {
    const needs = needsOf(m);
    const before = new Map();
    const rLow = ringRadius(target.ring);
    let best = null;
    if (feasibleAt(m.dx, m.dy, placed, needs)) {
      best = { ox: 0, oy: 0, cost: (m.dist > TOL ? W_ANGLE_FREE * angleDiff(Math.atan2(m.dy, m.dx), target.angle) : 0)
        + W_HIDDEN * hiddenOf(m, m.dx, m.dy, before) };
    }
    for (const delta of FREE_DELTAS) {
      const a = target.angle + delta;
      const ux = Math.cos(a), uy = Math.sin(a);
      for (const { r, hidden } of rayCandidates(m, ux, uy, rLow, needs, before)) {
        const px = r * ux, py = r * uy, ox = px - m.dx, oy = py - m.dy;
        const cost = (W_MOVE * Math.hypot(ox, oy)) / m.unit + W_ANGLE_FREE * Math.abs(delta) + W_OBSTACLE * extraOverlap(m, px, py)
          + W_HIDDEN * hidden;
        if (!best || cost < best.cost - COST_EPS) best = { ox, oy, cost };
      }
    }
    commit(m, best.ox, best.oy);
  }
  return out;
}
