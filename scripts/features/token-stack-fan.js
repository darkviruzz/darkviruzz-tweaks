/**
 * Feature: Stacked Tokens Fan Out (system-agnostic)
 * -------------------------------------------------
 * Foundry VTT v14+ · any system
 *
 * Tokens that lie (almost) on top of each other fan out for one person only, so every token of the
 * stack can be clicked, and fold back ("fan in") with the same animation afterwards. Two triggers:
 *
 *  - approach (default): like the magnification of the macOS Dock — the closer the pointer comes to a
 *    stack, the further it is fanned out (fully once the pointer is over it), shaped by an adjustable
 *    curve (higher = opens later). The token drawn on top stays.
 *  - rest: the mouse rests on the stack for a delay; the token under the mouse never moves — waiting
 *    and then clicking always selects the token that was under the mouse. The fan folds back when the
 *    pointer has left the stack's area for a short grace period; coming back while it folds opens it
 *    again at once.
 *
 * Only the on/off switch sits in the settings tab; everything else is edited in a small tuning window
 * (button under the switch) with Apply, so the GM can try values on the canvas without reopening the
 * settings. Settings the chosen trigger doesn't use are greyed out there.
 *
 * Every other token moves away from the token that stays in the direction in which it already lies (members
 * exactly on it go into free directions), until every two tokens of the stack are at least the configured
 * share of their size apart (default 50 %); nearby visible tokens outside the stack are avoided. The layout
 * is the pure function in `lib/stack-fan-layout.js`. The animation
 * (open and close) eases out over a configurable duration (exponential approach, so a fan can turn
 * around half-way without a jump). Optionally a small badge with the number of stacked tokens sits
 * on every stack and fades out while it is fanned.
 *
 * Display only, purely local: like *Live Token Drag* we move a token's container (`token.position`:
 * border, bars, name, effects, target pips, turn marker and — because the hit area lives in the
 * container's coordinates — the clickable area) and its mesh (`token.mesh.position`). Documents,
 * bounds, the quadtree, vision and light stay where the token really is; `Token#animate` is never
 * used (it would move vision too). Core resets both positions in `Token#_refreshPosition`, so the
 * offsets are re-applied in the `refreshToken` hook that core calls right after its render flags.
 *
 * A stack = every token that this user can see and interact with and that doesn't keep the layout's own
 * spacing rule at STACK_RATIO from a stack member (`separated()` in lib/stack-fan-layout.js: centres closer than
 * STACK_RATIO × the smaller token's shorter side; a smaller token under a bigger one that doesn't stick out of
 * its rectangle by that share — Medium creatures in the squares of a Large/Huge one) — transitive; document
 * positions only. While a fan is open its area is the convex hull of its tokens' real and fanned places, so the
 * pointer can cross the space between them. While the canvas or a token is dragged (select / target rectangle,
 * ruler, panning, token drags) every fan stays as it is. A fan snaps back at once (no animation) when one of its
 * members is dragged, moves/changes/animates/is deleted, the Token HUD opens for a member, the tool or layer
 * changes, the scene changes or a setting changes.
 *
 * Verified against the Foundry 14.370 client source: see CLAUDE.md "Stacked tokens fan out".
 * World-scoped (the GM switches it on for everyone), off by default; no socket, no writes.
 */

import { MODULE_ID } from "../constants.js";
import { buriedIds, fanLayout, separated } from "../lib/stack-fan-layout.js";

const KEY_ENABLED  = "stackFanEnabled";
const KEY_TRIGGER  = "stackFanTrigger";
const KEY_DELAY    = "stackFanDelay";
const KEY_RANGE    = "stackFanRange";
const KEY_CURVE    = "stackFanCurve";
const KEY_DISTANCE = "stackFanDistance";
const KEY_DURATION = "stackFanDuration";
const KEY_COUNT    = "stackFanCount";

/** Two tokens are "stacked" when their centres are closer than this share of the smaller token's shorter side. */
const STACK_RATIO = 0.5;
/** Rest trigger: the pointer may leave the stack's area this long before the fan folds back, ms. */
const GRACE_MS = 250;
/** Extra margin around the stack's area (share of each token's shorter side). */
const AREA_MARGIN = 0.1;
/** An animation snaps to its goal once less than this share of the way is left. */
const SNAP = 0.02;
/** While stacks are watched (approach trigger, count badges) they are re-detected at least this often, ms … */
const SCAN_MS = 200;
/** … and at most this often after a change, ms. */
const RESCAN_MIN_MS = 50;
/** Badge radius in px at a 100 px grid and UI scale 1. */
const BADGE_RADIUS = 11;
/** Document changes that end a fan. */
const LAYOUT_KEYS = ["x", "y", "elevation", "width", "height", "hidden", "shape"];

const setting = key => game.settings.get(MODULE_ID, key);
const enabled = () => !!setting(KEY_ENABLED);
const approachMode = () => setting(KEY_TRIGGER) === "approach";
const showCount = () => !!setting(KEY_COUNT);
const duration = () => Math.max(0, Number(setting(KEY_DURATION)) || 0);
const curve = () => Math.max(1, Number(setting(KEY_CURVE)) || 1);
/** Minimum spacing as a share of the token size; never below 0.5 (closer tokens would still count as a stack). */
const share = () => Math.min(100, Math.max(50, Number(setting(KEY_DISTANCE)) || 50)) / 100;

/** Time source and timers — replaceable by the tests. */
const clock = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: id => clearTimeout(id)
};

/* -------------------------------------------- */
/*  Pure geometry                               */
/* -------------------------------------------- */

/**
 * The stack around a token: every candidate connected to it by "centres closer than the layout's spacing
 * rule at STACK_RATIO" (STACK_RATIO × the smaller token's shorter side, + half the size difference when the
 * bigger one is drawn above — a smaller token mostly hidden under it), transitive.
 * @param {{id: string, cx: number, cy: number, width: number, height: number}[]} candidates
 * @param {string} startId
 * @returns {string[]} ids in candidate order (including startId), empty if startId isn't a candidate
 */
function stackIds(candidates, startId) {
  const start = candidates.find(c => c.id === startId);
  if (!start) return [];
  const close = (a, b) => !separated(a, b, STACK_RATIO);
  const found = new Set([start.id]);
  const queue = [start];
  while (queue.length) {
    const current = queue.shift();
    for (const c of candidates) {
      if (!found.has(c.id) && close(current, c)) {
        found.add(c.id);
        queue.push(c);
      }
    }
  }
  return candidates.filter(c => found.has(c.id)).map(c => c.id);
}

/** Every stack (≥ 2 tokens) among the candidates, each as ids in candidate order. */
function allStacks(candidates) {
  const seen = new Set();
  const stacks = [];
  for (const c of candidates) {
    if (seen.has(c.id)) continue;
    const ids = stackIds(candidates, c.id);
    for (const id of ids) seen.add(id);
    if (ids.length > 1) stacks.push(ids);
  }
  return stacks;
}

/** The token drawn on top: highest elevation, then highest sort, then the current draw order (id as the tie-break). */
function topmost(members) {
  return [...members].sort((a, b) => ((b.elevation ?? 0) - (a.elevation ?? 0)) || ((b.sort ?? 0) - (a.sort ?? 0))
    || ((b.order ?? 0) - (a.order ?? 0)) || String(a.id).localeCompare(String(b.id)))[0];
}

/** The stack's area: every member where it really is and where it is shown when fully fanned. */
function stackArea(members, offsets) {
  const rects = [];
  for (const m of members) {
    const x = m.cx - (m.width / 2);
    const y = m.cy - (m.height / 2);
    rects.push({ x, y, w: m.width, h: m.height });
    const o = offsets.get(m.id);
    if (o && (o.dx || o.dy)) rects.push({ x: x + o.dx, y: y + o.dy, w: m.width, h: m.height });
  }
  return rects;
}

/** The tokens' real places only. */
const realArea = members => stackArea(members, new Map());

/** Distance from a point to a rect (0 inside). */
function rectDistance(point, r) {
  const dx = Math.max(r.x - point.x, 0, point.x - (r.x + r.w));
  const dy = Math.max(r.y - point.y, 0, point.y - (r.y + r.h));
  return Math.hypot(dx, dy);
}

const areaDistance = (point, rects) => rects.reduce((min, r) => Math.min(min, rectDistance(point, r)), Infinity);

/** Convex hull (counter-clockwise in canvas coordinates, i.e. y down) of the rects' corners — monotone chain. */
function hullOf(rects) {
  const pts = [];
  for (const r of rects) pts.push([r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]);
  pts.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  const cross = (o, a, b) => ((a[0] - o[0]) * (b[1] - o[1])) - ((a[1] - o[1]) * (b[0] - o[0]));
  const half = list => {
    const out = [];
    for (const p of list) {
      while ((out.length >= 2) && (cross(out.at(-2), out.at(-1), p) <= 0)) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(pts), ...half([...pts].reverse())].map(([x, y]) => ({ x, y }));
}

/** Distance from a point to a convex polygon (0 inside). */
function hullDistance(point, hull) {
  if (!hull.length) return Infinity;
  if (hull.length === 1) return Math.hypot(point.x - hull[0].x, point.y - hull[0].y);
  let inside = hull.length >= 3;
  let min = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    if ((ex * (point.y - a.y)) - (ey * (point.x - a.x)) < 0) inside = false;
    const len2 = (ex * ex) + (ey * ey);
    const t = len2 ? Math.min(1, Math.max(0, (((point.x - a.x) * ex) + ((point.y - a.y) * ey)) / len2)) : 0;
    min = Math.min(min, Math.hypot(point.x - (a.x + (t * ex)), point.y - (a.y + (t * ey))));
  }
  return inside ? 0 : min;
}

/**
 * Approach trigger: how far a stack is fanned (0–1) for a pointer this far away. A cosine falloff over the range,
 * raised to the power `exponent`: 1 = opens evenly over the whole range, higher = stays closed longer and opens
 * late and quickly near the stack.
 */
function proximity(distance, range, exponent = 1) {
  if (!(distance > 0)) return 1;
  if (!(range > 0) || (distance >= range)) return 0;
  return (0.5 * (1 + Math.cos(Math.PI * (distance / range)))) ** Math.max(1, Number(exponent) || 1);
}

/**
 * One animation step towards a goal: exponential ease-out that covers 98 % of the way in `ms` and
 * snaps the rest. Continuous when the goal changes half-way (a fan that turns around doesn't jump).
 */
function approach(p, goal, dt, ms) {
  if (!(ms > 0)) return goal;
  const next = goal + ((p - goal) * Math.exp((-4 * Math.max(0, dt)) / ms));
  return Math.abs(next - goal) < SNAP ? goal : next;
}

/* -------------------------------------------- */
/*  Canvas glue                                 */
/* -------------------------------------------- */

/** Can this user see the token and interact with it (as for hovering)? */
function isEligible(token) {
  if (!token || token.destroyed || !token.mesh || !token.document) return false;
  if (token.isPreview || token.hasPreview) return false;
  if (!token.visible || (token.renderable === false)) return false;
  if (token.document.isSecret || !token.isInteractable) return false;
  return !token.animationContexts?.size;
}

/**
 * Current draw order of the token layer (index in `canvas.tokens.objects.children`, higher = on top). Core keeps
 * that container sorted by elevation, sort, zIndex (hover/control) and the last sort order — the same order as
 * the token meshes and the mouse hit test. Only used to break ties of elevation and sort.
 */
function drawOrder() {
  const children = canvas.tokens?.objects?.children;
  return new Map(Array.isArray(children) ? children.map((c, i) => [c, i]) : []);
}

const describe = (token, order) => {
  const { x, y } = token.center;
  return { id: token.document.id, cx: x, cy: y, width: token.w, height: token.h,
    sort: token.document.sort ?? 0, elevation: token.document.elevation ?? 0, order: order?.get(token) ?? 0 };
};

/** Every token that can be part of a stack, with `buried` (mostly hidden under tokens that may be drawn above it). */
const candidates = () => {
  const order = drawOrder();
  const list = (canvas.tokens?.placeables ?? []).filter(isEligible).map(t => describe(t, order));
  const buried = buriedIds(list);
  for (const c of list) c.buried = buried.has(c.id);
  return list;
};
const keyOf = ids => [...ids].sort().join(",");

/** Ids of the stack around a token (sorted, for comparison), from document positions. */
function currentStack(token) {
  if (!isEligible(token)) return [];
  return stackIds(candidates(), token.document.id).sort();
}

/** Approach trigger: the distance (px) at which a stack starts to open. */
const rangeOf = anchor => ((Math.max(0, Number(setting(KEY_RANGE)) || 0) / 100) * Math.min(anchor.width, anchor.height));

/**
 * Visible tokens outside the stack near it — the layout avoids covering them. Only tokens this user SEES:
 * avoiding a hidden token would give it away.
 */
function obstaclesAround(members) {
  const ids = new Set(members.map(m => m.id));
  const reach = 1.5 * Math.max(...members.map(m => Math.max(m.width, m.height)));
  const x0 = Math.min(...members.map(m => m.cx - (m.width / 2))) - reach;
  const x1 = Math.max(...members.map(m => m.cx + (m.width / 2))) + reach;
  const y0 = Math.min(...members.map(m => m.cy - (m.height / 2))) - reach;
  const y1 = Math.max(...members.map(m => m.cy + (m.height / 2))) + reach;
  const list = [];
  for (const token of canvas.tokens?.placeables ?? []) {
    if (!token?.document || token.destroyed || token.isPreview || ids.has(token.document.id)) continue;
    if (!token.visible || (token.renderable === false)) continue;
    const o = describe(token);
    if ((o.cx + (o.width / 2) < x0) || (o.cx - (o.width / 2) > x1) || (o.cy + (o.height / 2) < y0) || (o.cy - (o.height / 2) > y1)) continue;
    list.push(o);
  }
  return list;
}

/** Full display offsets of a stack around the token that stays. */
const layout = (members, anchorId) => fanLayout({ members, anchorId, obstacles: obstaclesAround(members), share: share() });

const dragging = () => !!canvas.tokens?._draggedToken;
/**
 * A drag of the canvas itself: select or target rectangle, ruler measurement, right-drag panning — the stage's
 * MouseInteractionManager is in its DRAG state (`isDragging`, 14.370 `client/canvas/board.mjs` #onDragLeftStart).
 */
const canvasDragging = () => !!canvas.mouseInteractionManager?.isDragging;
/**
 * While the canvas or a token is dragged, every fan stays as it is: no fan opens, none folds (an animation
 * already running finishes). Core's select / target rectangle tests the tokens where they are SHOWN
 * (`Token#_overlapsSelection` uses `token.position`), so what the user sees is what gets selected. Only a fan
 * whose own member is dragged ends (the drag preview starts at the token's real place).
 */
const frozen = () => dragging() || canvasDragging();

function emulateMove() {
  try {
    foundry.canvas?.interaction?.MouseInteractionManager?.emulateMoveEvent?.();
  } catch (err) {
    console.error(`${MODULE_ID} | Stacked Tokens Fan Out: emulateMoveEvent failed`, err);
  }
}

/** Show a token at its document position + offset (container and mesh only). */
function display(token, { dx, dy }) {
  const { x, y } = token.document;
  const center = token.center;
  token.position.set(x + dx, y + dy);
  token.mesh.position.set(center.x + dx, center.y + dy);
}

/* -------------------------------------------- */
/*  State                                       */
/* -------------------------------------------- */

/** Rest trigger, waiting for the delay: { key, ids: Set, timer } */
let pending = null;
/**
 * Fans by stack key (sorted ids). A fan exists while it is opening, open or closing:
 * { key, anchorId, members: Map<id, {dx, dy}> (full offsets), rects, range, p (0–1 shown), goal (0–1),
 *   last (time of the last step), outSince, tool }
 */
const fans = new Map();
let ticking = false;
/** Stacks found by the last scan: { at, stacks: [{key, ids, anchor, rects, range}] } */
const scanned = { at: -Infinity, stacks: [] };
let dirty = true;
/** Count badges: their container in canvas.controls, and one badge per stack key. */
let badgeLayer = null;
const badges = new Map();

const fanOf = id => {
  for (const fan of fans.values()) if (fan.members.has(id)) return fan;
  return null;
};
const anyOpen = () => [...fans.values()].some(fan => fan.goal > 0);
const shown = (fan, id) => {
  const to = fan.members.get(id);
  return { dx: to.dx * fan.p, dy: to.dy * fan.p };
};

function cancelPending() {
  if (pending) clock.clearTimeout(pending.timer);
  pending = null;
}

/** Rest trigger: start the delay for the stack under a hovered token (keeps a running delay for the same stack). */
function arm(token) {
  const ids = currentStack(token);
  if (ids.length < 2) return cancelPending();
  const key = ids.join(",");
  if (pending?.key === key) return;
  cancelPending();
  const delay = Math.max(0, Number(setting(KEY_DELAY)) || 0);
  pending = { key, ids: new Set(ids), timer: clock.setTimeout(onDelay, delay) };
}

function onDelay() {
  const armed = pending;
  pending = null;
  try {
    if (!armed || !enabled() || approachMode() || frozen() || anyOpen()) return;
    const hovered = canvas.tokens?.hover;
    if (!isEligible(hovered) || fanOf(hovered.document.id)) return;
    const ids = currentStack(hovered);
    if ((ids.length < 2) || (ids.join(",") !== armed.key)) return; // the stack changed meanwhile
    const fan = createFan(ids, hovered.document.id, 1);
    if (fan) stepFan(fan, clock.now());
  } catch (err) {
    console.error(`${MODULE_ID} | Stacked Tokens Fan Out: could not fan out`, err);
  }
}

/** A new fan (p = 0) around an anchor; fans that share a member are snapped back first. Null if the stack is gone. */
function createFan(ids, anchorId, goal) {
  // Descriptors of the whole canvas: `buried` depends on every token, `order` on the current draw order.
  const all = new Map(candidates().map(c => [c.id, c]));
  const members = ids.map(id => all.get(id)).filter(Boolean);
  const anchor = members.find(m => m.id === anchorId);
  if (!anchor || (members.length < 2)) return null; // a stale scan: a token was deleted, hidden or moved meanwhile
  for (const other of [...fans.values()]) if (ids.some(id => other.members.has(id))) finish(other);
  const offsets = layout(members, anchorId);
  const boxes = new Map(members.map(m => [m.id, { x: m.cx - (m.width / 2), y: m.cy - (m.height / 2), w: m.width, h: m.height }]));
  const rects = stackArea(members, offsets);
  const fan = { key: keyOf(ids), anchorId, members: offsets, hull: hullOf(rects), real: realArea(members), boxes,
    margin: AREA_MARGIN * Math.min(...members.map(m => Math.min(m.width, m.height))),
    locked: false, range: rangeOf(anchor), p: 0, goal, last: clock.now(), outSince: null, tool: ui.controls?.tool?.name };
  fans.set(fan.key, fan);
  ensureTicker();
  return fan;
}

/** Hand a fan's members back to core (redrawn at their real place) at once. */
function finish(fan) {
  if (fans.get(fan.key) !== fan) return;
  fans.delete(fan.key);
  for (const id of fan.members.keys()) {
    const token = canvas.tokens?.get(id);
    if (token && !token.destroyed) token.renderFlags?.set({ refreshPosition: true });
  }
  emulateMove();
  ensureTicker();
}

/** Is the fan still valid? (layer, tool, every member present, unanimated, undragged — `hasPreview`) */
function fanValid(fan) {
  if (!enabled() || !canvas.tokens?.active) return false;
  const tool = ui.controls?.tool;
  if (!tool?.interaction || (tool.name !== fan.tool)) return false;
  for (const id of fan.members.keys()) {
    const token = canvas.tokens.get(id);
    if (!token || token.destroyed || !token.mesh || token.hasPreview || token.animationContexts?.size) return false;
  }
  return true;
}

/** Rest trigger: open while the pointer is in the stack's area, fold back after the grace period. */
function restGoal(fan, now) {
  const point = canvas.mousePosition;
  if (!point || (hullDistance(point, fan.hull) <= fan.margin)) {
    fan.outSince = null;
    fan.goal = 1; // also turns a folding fan around
    return;
  }
  if (fan.goal === 0) return;
  if (fan.outSince === null) fan.outSince = now;
  else if (now - fan.outSince >= GRACE_MS) {
    fan.goal = 0;
    fan.outSince = null;
    // The pointer may already rest on another stack: its hover event was ignored while this fan was open.
    const hovered = canvas.tokens?.hover;
    if (hovered && !fanOf(hovered.document?.id)) arm(hovered);
  }
}

/** One frame of a fan: validity, goal (rest trigger), animation; removes it once folded back. */
function stepFan(fan, now) {
  if (!fanValid(fan)) return finish(fan);
  if (!approachMode() && !frozen()) restGoal(fan, now);
  const p = approach(fan.p, fan.goal, now - fan.last, duration());
  fan.last = now;
  if (p !== fan.p) {
    fan.p = p;
    for (const id of fan.members.keys()) display(canvas.tokens.get(id), shown(fan, id));
    emulateMove();
  }
  if ((fan.p === 0) && (fan.goal === 0)) finish(fan);
}

/* -------------------------------------------- */
/*  Watching stacks (approach trigger, badges)  */
/* -------------------------------------------- */

const watching = () => enabled() && !!canvas?.ready && (approachMode() || showCount());

function rescan(now) {
  dirty = false;
  scanned.at = now;
  const list = candidates();
  const byId = new Map(list.map(c => [c.id, c]));
  scanned.stacks = allStacks(list).map(ids => {
    const members = ids.map(id => byId.get(id));
    const anchor = topmost(members);
    return { key: keyOf(ids), ids, anchor, real: realArea(members), range: rangeOf(anchor) };
  });
  if (showCount()) syncBadges();
  else clearBadges();
}

/** Is the point over one of the fan's tokens where it is shown right now? */
function touchesShown(fan, point) {
  for (const [id, box] of fan.boxes) {
    const o = fan.members.get(id) ?? { dx: 0, dy: 0 };
    const x = box.x + (o.dx * fan.p);
    const y = box.y + (o.dy * fan.p);
    if ((point.x >= x) && (point.x <= x + box.w) && (point.y >= y) && (point.y <= y + box.h)) return true;
  }
  return false;
}

/**
 * Approach trigger: the stack nearest to the pointer opens as far as the pointer is close; every other fan folds.
 * The distance is measured from the tokens' REAL places, so the range starts where the user sees the stack. Once
 * the pointer touches one of the tokens as shown, the fan locks: from then on the distance is measured from the
 * fully fanned area (real + fanned places), so a token fanned out away from the stack doesn't slide back from
 * under the pointer. The lock is one-way until the fan has folded completely (then the fan is gone) — static
 * geometry in both modes, so nothing can oscillate.
 */
function approachGoals() {
  if (frozen()) return; // fans stay as they are while something is dragged
  const point = canvas.mousePosition;
  let best = null;
  if (point && canvas.tokens?.active) {
    for (const stack of scanned.stacks) {
      const fan = fans.get(stack.key);
      if (fan && !fan.locked && touchesShown(fan, point)) fan.locked = true;
      const range = fan?.range ?? stack.range;
      const d = fan?.locked ? hullDistance(point, fan.hull) : areaDistance(point, fan ? fan.real : stack.real);
      if ((d < range) && (!best || (d < best.d))) best = { stack, d, range };
    }
  }
  const goal = best ? proximity(best.d, best.range, curve()) : 0;
  for (const fan of fans.values()) fan.goal = (fan.key === best?.stack.key) ? goal : 0;
  if (best && (goal > 0) && !fans.has(best.stack.key)) createFan(best.stack.ids, best.stack.anchor.id, goal);
}

function watch(now) {
  if (dirty ? (now - scanned.at >= RESCAN_MIN_MS) : (now - scanned.at >= SCAN_MS)) rescan(now);
  if (approachMode()) approachGoals();
}

/* -------------------------------------------- */
/*  Count badges                                */
/* -------------------------------------------- */

function badgeContainer() {
  if (badgeLayer && !badgeLayer.destroyed) return badgeLayer;
  if (!canvas.controls) return null;
  badgeLayer = new PIXI.Container();
  badgeLayer.eventMode = "none";
  canvas.controls.addChild(badgeLayer);
  return badgeLayer;
}

function makeBadge(count) {
  const layer = badgeContainer();
  if (!layer) return null;
  const s = canvas.dimensions?.uiScale ?? 1;
  const radius = BADGE_RADIUS * s;
  const node = layer.addChild(new PIXI.Container());
  node.eventMode = "none";
  node.addChild(new PIXI.Graphics()).lineStyle(1.5 * s, 0xFFFFFF, 0.9).beginFill(0x000000, 0.7)
    .drawCircle(0, 0, radius).endFill();
  const Text = foundry.canvas?.containers?.PreciseText ?? PIXI.Text;
  const options = { fontSize: 16, fontWeight: "bold", fill: 0xFFFFFF, stroke: 0x000000, strokeThickness: 2, dropShadow: false };
  const style = Text.getTextStyle ? Text.getTextStyle(options) : options;
  const text = node.addChild(new Text(String(count), style));
  text.anchor?.set(0.5, 0.5);
  text.scale?.set(s, s);
  return { node, radius, ids: [] };
}

function removeBadge(key) {
  const badge = badges.get(key);
  badges.delete(key);
  if (badge && !badge.node.destroyed) badge.node.destroy({ children: true });
}

/** One badge per stack, on the top-right corner of the token drawn on top, at its real place. */
function syncBadges() {
  const keep = new Set();
  for (const stack of scanned.stacks) {
    let badge = badges.get(stack.key);
    if (!badge) {
      badge = makeBadge(stack.ids.length);
      if (!badge) continue;
      badges.set(stack.key, badge);
    }
    keep.add(stack.key);
    badge.ids = stack.ids;
    const { cx, cy, width, height } = stack.anchor;
    badge.node.position.set(cx + (width / 2) - (0.6 * badge.radius), cy - (height / 2) + (0.6 * badge.radius));
  }
  for (const key of [...badges.keys()]) if (!keep.has(key)) removeBadge(key);
}

/** A badge fades out as far as its stack is fanned. */
function fadeBadges() {
  for (const badge of badges.values()) {
    let p = 0;
    for (const fan of fans.values()) if (badge.ids.some(id => fan.members.has(id))) p = Math.max(p, fan.p);
    badge.node.alpha = 1 - p;
  }
}

function clearBadges({ destroyLayer = false } = {}) {
  for (const key of [...badges.keys()]) removeBadge(key);
  if (destroyLayer && badgeLayer && !badgeLayer.destroyed) badgeLayer.destroy({ children: true });
  if (destroyLayer) badgeLayer = null;
}

/* -------------------------------------------- */
/*  Ticker                                      */
/* -------------------------------------------- */

function onTick() {
  try {
    const now = clock.now();
    if (watching()) watch(now);
    for (const fan of [...fans.values()]) stepFan(fan, now);
    if (badges.size) fadeBadges();
  } catch (err) {
    console.error(`${MODULE_ID} | Stacked Tokens Fan Out: frame failed`, err);
    fans.clear();
    clearBadges({ destroyLayer: true });
    stopTicking();
  }
}

/** The ticker runs while a fan exists or stacks are watched. */
function ensureTicker() {
  const want = (fans.size > 0) || watching();
  if (want && !ticking && canvas?.app?.ticker) {
    // After core's render flags (OBJECTS), like Live Token Drag.
    canvas.app.ticker.add(onTick, undefined, (PIXI.UPDATE_PRIORITY.PRIMARY ?? PIXI.UPDATE_PRIORITY.NORMAL) + 1);
    ticking = true;
  } else if (!want && ticking) stopTicking();
}

function stopTicking() {
  if (ticking) canvas.app?.ticker?.remove(onTick);
  ticking = false;
}

/** Forget everything (scene change: restore = false; setting change: fans snap back). */
function reset({ restore = true } = {}) {
  cancelPending();
  if (restore) for (const fan of [...fans.values()]) finish(fan);
  fans.clear();
  clearBadges({ destroyLayer: !restore });
  scanned.stacks = [];
  scanned.at = -Infinity;
  dirty = true;
  stopTicking();
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

function onHoverToken(token, hovered) {
  try {
    if (!enabled() || approachMode()) return;
    // A fan watches the pointer itself; while one is open, hover events (moving hit areas) are ignored.
    if (fanOf(token.document?.id) || anyOpen()) return;
    if (hovered) return arm(token);
    // Hover moves between tokens as an out/in pair in either order: decide once both happened.
    queueMicrotask(() => {
      try {
        if (!pending) return;
        const now = canvas.tokens?.hover;
        if (!now || !pending.ids.has(now.document?.id)) cancelPending();
      } catch (err) {
        console.error(`${MODULE_ID} | Stacked Tokens Fan Out: hover-out failed`, err);
      }
    });
  } catch (err) {
    console.error(`${MODULE_ID} | Stacked Tokens Fan Out: hover failed`, err);
  }
}

function onRefreshToken(token, flags) {
  if (!fans.size) return;
  try {
    if (token.isPreview) {
      // A member's drag started: its fan ends, so the token is back at its real place, where the preview starts.
      // The other fans stay (frozen while the drag lasts).
      if (token.previewType === "dragging") {
        const fan = fanOf(token.document?.id);
        if (fan) finish(fan);
      }
      return;
    }
    const fan = fanOf(token.document?.id);
    if (fan && flags?.refreshPosition && (canvas.tokens?.get(token.document.id) === token)) display(token, shown(fan, token.document.id));
  } catch (err) {
    console.error(`${MODULE_ID} | Stacked Tokens Fan Out: refresh failed`, err);
  }
}

function onUpdateToken(document, changed) {
  dirty = true;
  const fan = fanOf(document.id);
  if (!fan) return;
  try {
    if (LAYOUT_KEYS.some(k => k in (changed ?? {}))) finish(fan);
  } catch (err) {
    console.error(`${MODULE_ID} | Stacked Tokens Fan Out: update failed`, err);
  }
}

function onDeleteToken(document) {
  dirty = true;
  const fan = fanOf(document.id);
  if (!fan) return;
  try { finish(fan); } catch (err) { console.error(`${MODULE_ID} | Stacked Tokens Fan Out: delete failed`, err); }
}

const markDirty = () => { dirty = true; };

/** The Token HUD sits at the token's real position — snap the fan back first. */
function onRenderTokenHUD(hud) {
  const fan = fanOf(hud?.object?.document?.id);
  if (!fan) return;
  try { finish(fan); } catch (err) { console.error(`${MODULE_ID} | Stacked Tokens Fan Out: HUD failed`, err); }
}

function onCanvasReady() {
  try {
    dirty = true;
    ensureTicker();
  } catch (err) { console.error(`${MODULE_ID} | Stacked Tokens Fan Out: canvas ready failed`, err); }
}

function onCanvasTearDown() {
  try { reset({ restore: false }); } catch (err) { console.error(`${MODULE_ID} | Stacked Tokens Fan Out: teardown failed`, err); }
}

function onSettingChange() {
  try {
    reset();
    ensureTicker();
  } catch (err) { console.error(`${MODULE_ID} | Stacked Tokens Fan Out: setting change failed`, err); }
}

/* -------------------------------------------- */
/*  Tuning window                               */
/* -------------------------------------------- */

/** Settings edited in the tuning window (not in the settings tab), in display order. */
const TUNE_KEYS = [KEY_TRIGGER, KEY_DELAY, KEY_RANGE, KEY_CURVE, KEY_DISTANCE, KEY_DURATION, KEY_COUNT];
/** Settings that only matter for one trigger: greyed out for the other. */
const ONLY_FOR = { [KEY_DELAY]: "rest", [KEY_RANGE]: "approach", [KEY_CURVE]: "approach" };

let TuningClass = null;

const settingConfig = key => game.settings.settings.get(`${MODULE_ID}.${key}`);

/** A form group for one of our settings, built like core's SettingsConfig builds it. */
function tuneGroup(key, value) {
  const config = settingConfig(key);
  const fields = foundry.data.fields;
  let field;
  let classes = [];
  if (config.type === Boolean) field = new fields.BooleanField({ initial: config.default });
  else if (config.type === Number) {
    field = new fields.NumberField({ required: true, initial: config.default, ...(config.range ?? {}) });
  } else {
    const choices = Object.fromEntries(Object.entries(config.choices ?? {}).map(([k, v]) => [k, game.i18n.localize(v)]));
    field = new fields.StringField({ required: true, initial: config.default, choices });
  }
  if (ONLY_FOR[key]) classes = ["dt-sf-only", `dt-sf-only-${ONLY_FOR[key]}`];
  const group = field.toFormGroup(
    { label: game.i18n.localize(config.name), hint: game.i18n.localize(config.hint), classes },
    { name: key, value }
  );
  group.dataset.key = key;
  return group;
}

/** Read the window's inputs. */
function readTuning(root) {
  const values = {};
  for (const key of TUNE_KEYS) {
    const input = root.querySelector(`[name="${key}"]`);
    if (!input) continue;
    const config = settingConfig(key);
    if (config.type === Boolean) values[key] = !!input.checked;
    else if (config.type === Number) values[key] = Number(input.value);
    else values[key] = String(input.value);
  }
  return values;
}

/** Fill the window's inputs (e.g. with the defaults). */
function fillTuning(root, values) {
  for (const [key, value] of Object.entries(values)) {
    const input = root.querySelector(`[name="${key}"]`);
    if (!input) continue;
    if (settingConfig(key).type === Boolean) input.checked = !!value;
    else input.value = value;
  }
  greyUnused(root);
}

/** Grey out (and disable) the settings the chosen trigger doesn't use. */
function greyUnused(root) {
  const trigger = root.querySelector(`[name="${KEY_TRIGGER}"]`)?.value;
  for (const group of root.querySelectorAll(".dt-sf-only")) {
    const unused = ONLY_FOR[group.dataset.key] !== trigger;
    group.classList.toggle("dt-sf-unused", unused);
    for (const input of group.querySelectorAll("input, select, range-picker")) input.disabled = unused;
  }
}

/** Save every changed value; each change re-applies the feature at once (onChange). */
async function saveTuning(root) {
  const values = readTuning(root);
  for (const [key, value] of Object.entries(values)) {
    if (setting(key) !== value) await game.settings.set(MODULE_ID, key, value);
  }
}

function tuningClass() {
  if (TuningClass) return TuningClass;
  const { ApplicationV2 } = foundry.applications.api;

  TuningClass = class StackFanTuning extends ApplicationV2 {
    static DEFAULT_OPTIONS = {
      id: "dt-stack-fan-tuning",
      classes: ["dt-stack-fan-tuning"],
      window: { icon: "fa-solid fa-layer-group" },
      position: { width: 520, height: "auto" },
      actions: {
        apply: StackFanTuning.#onApply,
        save: StackFanTuning.#onSave,
        defaults: StackFanTuning.#onDefaults
      }
    };

    get title() {
      return game.i18n.localize("DT.StackFan.Tuning.Title");
    }

    async _renderHTML() {
      const root = document.createElement("div");
      root.classList.add("dt-sf-tuning");
      const intro = document.createElement("p");
      intro.classList.add("hint");
      intro.textContent = game.i18n.localize("DT.StackFan.Tuning.Intro");
      root.append(intro);
      const body = document.createElement("div");
      body.classList.add("dt-sf-fields");
      for (const key of TUNE_KEYS) body.append(tuneGroup(key, setting(key)));
      root.append(body);
      const footer = document.createElement("footer");
      footer.classList.add("form-footer");
      for (const [action, icon, label] of [
        ["defaults", "fa-solid fa-arrow-rotate-left", "DT.StackFan.Tuning.Defaults"],
        ["apply", "fa-solid fa-check", "DT.StackFan.Tuning.Apply"],
        ["save", "fa-solid fa-floppy-disk", "DT.StackFan.Tuning.Save"]
      ]) {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.action = action;
        const i = document.createElement("i");
        i.className = icon;
        const span = document.createElement("span");
        span.textContent = game.i18n.localize(label);
        button.append(i, span);
        footer.append(button);
      }
      root.append(footer);
      root.querySelector(`[name="${KEY_TRIGGER}"]`)?.addEventListener("change", () => greyUnused(root));
      greyUnused(root);
      return root;
    }

    _replaceHTML(result, content) {
      content.replaceChildren(result);
    }

    static async #onApply() {
      await saveTuning(this.element);
      ui.notifications?.info(game.i18n.localize("DT.StackFan.Tuning.Applied"));
    }

    static async #onSave() {
      await saveTuning(this.element);
      await this.close();
    }

    static #onDefaults() {
      fillTuning(this.element, Object.fromEntries(TUNE_KEYS.map(key => [key, settingConfig(key).default])));
    }
  };
  return TuningClass;
}

/** Open the tuning window (GM only — the settings are world settings). */
function openTuning() {
  if (!game.user?.isGM) return null;
  const app = foundry.applications.instances?.get("dt-stack-fan-tuning") ?? new (tuningClass())();
  app.render({ force: true });
  return app;
}

/** A "Fine-tune…" button right below the feature's switch in the settings tab. */
function onRenderSettingsConfig(app, html) {
  try {
    const root = html instanceof HTMLElement ? html : html?.[0];
    const group = root?.querySelector(`[name="${MODULE_ID}.${KEY_ENABLED}"]`)?.closest(".form-group");
    if (!group || group.nextElementSibling?.classList.contains("dt-sf-open-tuning")) return;
    const row = document.createElement("div");
    row.classList.add("form-group", "dt-sf-open-tuning");
    const label = document.createElement("label");
    label.textContent = game.i18n.localize("DT.StackFan.Tuning.Label");
    const fieldsDiv = document.createElement("div");
    fieldsDiv.classList.add("form-fields");
    const button = document.createElement("button");
    button.type = "button"; // no data-action: the settings window would try to dispatch it
    const icon = document.createElement("i");
    icon.className = "fa-solid fa-sliders";
    const text = document.createElement("span");
    text.textContent = game.i18n.localize("DT.StackFan.Tuning.Open");
    button.append(icon, text);
    button.addEventListener("click", event => {
      event.preventDefault();
      openTuning();
    });
    fieldsDiv.append(button);
    const hint = document.createElement("p");
    hint.classList.add("hint");
    hint.textContent = game.i18n.localize("DT.StackFan.Tuning.OpenHint");
    row.append(label, fieldsDiv, hint);
    group.insertAdjacentElement("afterend", row);
  } catch (err) {
    console.error(`${MODULE_ID} | Stacked Tokens Fan Out: settings button failed`, err);
  }
}

export const internals = {
  layout, obstaclesAround, stackIds, allStacks, topmost, stackArea, rectDistance, hullOf, hullDistance, proximity, approach, isEligible, clock,
  openTuning, readTuning, fillTuning, greyUnused, TUNE_KEYS,
  STACK_RATIO, GRACE_MS, SNAP,
  frame: onTick,
  get state() {
    const list = [...fans.values()].map(f => ({ anchorId: f.anchorId, ids: [...f.members.keys()].sort(), p: f.p, goal: f.goal, locked: !!f.locked }));
    const first = list[0];
    return {
      pending: !!pending,
      fan: first ? { hoveredId: first.anchorId, ids: first.ids } : null,
      fans: list,
      badges: [...badges.values()].map(b => ({ ids: [...b.ids].sort(), alpha: b.node.alpha, node: b.node })),
      ticking
    };
  }
};

export default {
  id: "tokenStackFan",
  category: {
    label: "DT.Categories.TokenStackFan.Label",
    hint: "DT.Categories.TokenStackFan.Hint"
  },
  settings: [
    {
      key: KEY_ENABLED,
      options: {
        name: "DT.Settings.StackFanEnabled.Name",
        hint: "DT.Settings.StackFanEnabled.Hint",
        scope: "world",
        config: true,
        type: Boolean,
        default: false,
        onChange: onSettingChange
      }
    },
    {
      key: KEY_TRIGGER,
      options: {
        name: "DT.Settings.StackFanTrigger.Name",
        hint: "DT.Settings.StackFanTrigger.Hint",
        scope: "world",
        config: false, // edited in the tuning window
        type: String,
        choices: {
          rest: "DT.Settings.StackFanTrigger.Rest",
          approach: "DT.Settings.StackFanTrigger.Approach"
        },
        default: "approach",
        onChange: onSettingChange
      }
    },
    {
      key: KEY_DELAY,
      options: {
        name: "DT.Settings.StackFanDelay.Name",
        hint: "DT.Settings.StackFanDelay.Hint",
        scope: "world",
        config: false, // edited in the tuning window
        type: Number,
        range: { min: 200, max: 2000, step: 100 },
        default: 600,
        onChange: onSettingChange
      }
    },
    {
      key: KEY_RANGE,
      options: {
        name: "DT.Settings.StackFanRange.Name",
        hint: "DT.Settings.StackFanRange.Hint",
        scope: "world",
        config: false, // edited in the tuning window
        type: Number,
        range: { min: 25, max: 300, step: 25 },
        default: 100,
        onChange: onSettingChange
      }
    },
    {
      key: KEY_CURVE,
      options: {
        name: "DT.Settings.StackFanCurve.Name",
        hint: "DT.Settings.StackFanCurve.Hint",
        scope: "world",
        config: false, // edited in the tuning window
        type: Number,
        range: { min: 1, max: 6, step: 0.5 },
        default: 3,
        onChange: onSettingChange
      }
    },
    {
      key: KEY_DISTANCE,
      options: {
        name: "DT.Settings.StackFanDistance.Name",
        hint: "DT.Settings.StackFanDistance.Hint",
        scope: "world",
        config: false, // edited in the tuning window
        type: Number,
        range: { min: 50, max: 100, step: 5 },
        default: 50,
        onChange: onSettingChange
      }
    },
    {
      key: KEY_DURATION,
      options: {
        name: "DT.Settings.StackFanDuration.Name",
        hint: "DT.Settings.StackFanDuration.Hint",
        scope: "world",
        config: false, // edited in the tuning window
        type: Number,
        range: { min: 0, max: 1000, step: 25 },
        default: 150,
        onChange: onSettingChange
      }
    },
    {
      key: KEY_COUNT,
      options: {
        name: "DT.Settings.StackFanCount.Name",
        hint: "DT.Settings.StackFanCount.Hint",
        scope: "world",
        config: false, // edited in the tuning window
        type: Boolean,
        default: false,
        onChange: onSettingChange
      }
    }
  ],
  init() {
    Hooks.on("hoverToken", onHoverToken);
    Hooks.on("refreshToken", onRefreshToken);
    Hooks.on("createToken", markDirty);
    Hooks.on("updateToken", onUpdateToken);
    Hooks.on("deleteToken", onDeleteToken);
    Hooks.on("sightRefresh", markDirty);
    Hooks.on("renderTokenHUD", onRenderTokenHUD);
    Hooks.on("canvasReady", onCanvasReady);
    Hooks.on("canvasTearDown", onCanvasTearDown);
    Hooks.on("renderSettingsConfig", onRenderSettingsConfig);
  }
};
