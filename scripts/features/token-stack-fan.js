/**
 * Feature: Stacked Tokens Fan Out (system-agnostic)
 * -------------------------------------------------
 * Foundry VTT v14+ · any system
 *
 * Tokens that lie (almost) on top of each other fan out for one person only, so every token of the
 * stack can be clicked, and fold back ("fan in") with the same animation afterwards. Two triggers:
 *
 *  - rest (default): the mouse rests on the stack for a delay; the token under the mouse never
 *    moves — waiting and then clicking always selects the token that was under the mouse. The fan
 *    folds back when the pointer has left the stack's area for a short grace period; coming back
 *    while it folds opens it again at once.
 *  - approach: like the magnification of the macOS Dock — the closer the pointer comes to a stack,
 *    the further it is fanned out (fully once the pointer is over it). The token drawn on top stays.
 *
 * Every other token moves a configurable share of its own size away (default 30 %). The animation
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
 * A stack = every token that this user can see and interact with and whose centre is closer than
 * STACK_RATIO × the smaller token's shorter side to a stack member (transitive; document positions
 * only). A fan snaps back at once (no animation) when a drag starts, a member moves/changes/animates/
 * is deleted, the Token HUD opens for a member, the tool or layer changes, the scene changes or a
 * setting changes.
 *
 * Verified against the Foundry 14.370 client source: see CLAUDE.md "Stacked tokens fan out".
 * World-scoped (the GM switches it on for everyone), off by default; no socket, no writes.
 */

import { MODULE_ID } from "../constants.js";

const KEY_ENABLED  = "stackFanEnabled";
const KEY_TRIGGER  = "stackFanTrigger";
const KEY_DELAY    = "stackFanDelay";
const KEY_RANGE    = "stackFanRange";
const KEY_DISTANCE = "stackFanDistance";
const KEY_DURATION = "stackFanDuration";
const KEY_COUNT    = "stackFanCount";

/** Two tokens are "stacked" when their centres are closer than this share of the smaller token's shorter side. */
const STACK_RATIO = 0.5;
/** Fan direction of the first other token: up-right (canvas y grows downwards). */
const START_ANGLE = -Math.PI / 4;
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

/** Time source and timers — replaceable by the tests. */
const clock = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: id => clearTimeout(id)
};

/* -------------------------------------------- */
/*  Pure geometry                               */
/* -------------------------------------------- */

const round9 = v => Math.round(v * 1e9) / 1e9;
const byOrder = (a, b) => ((a.sort ?? 0) - (b.sort ?? 0)) || String(a.id).localeCompare(String(b.id));

/** A direction on the unit "square ring": diagonals become (±1, ±1), axes (±1, 0) / (0, ±1). */
function squareDirection(angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const max = Math.max(Math.abs(cos), Math.abs(sin));
  return { x: round9(cos / max), y: round9(sin / max) };
}

/** Smallest Chebyshev distance between any two of the directions scaled by r (in token sizes). */
function minSpacing(directions, r) {
  let min = Infinity;
  for (let i = 0; i < directions.length; i++) {
    for (let j = i + 1; j < directions.length; j++) {
      const d = Math.max(Math.abs(directions[i].x - directions[j].x), Math.abs(directions[i].y - directions[j].y)) * r;
      min = Math.min(min, d);
    }
  }
  return min;
}

/**
 * Display offsets of a fully fanned stack.
 * @param {{id: string, width: number, height: number, sort?: number}[]} members  sizes in px
 * @param {string} anchorId    the token that stays — its offset is always exactly 0
 * @param {number} percent     distance between neighbours, in percent of each token's own size
 * @returns {Map<string, {dx: number, dy: number}>}  px
 */
function fanOffsets(members, anchorId, percent) {
  const share = Math.max(0, Number(percent) || 0) / 100;
  const offsets = new Map();
  for (const m of members) if (m.id === anchorId) offsets.set(m.id, { dx: 0, dy: 0 });
  const others = members.filter(m => m.id !== anchorId).sort(byOrder);
  if (!others.length) return offsets;
  const directions = others.map((_, i) => squareDirection(START_ANGLE + ((2 * Math.PI * i) / others.length)));
  // Every token is ≥ share away from the anchor; grow the ring until neighbours are too.
  let r = share;
  for (let k = 0; (k < 40) && share && (minSpacing(directions, r) < share - 1e-9); k++) r *= 1.1;
  others.forEach((m, i) => offsets.set(m.id, {
    dx: round9(directions[i].x * r * m.width),
    dy: round9(directions[i].y * r * m.height)
  }));
  return offsets;
}

/**
 * The stack around a token: every candidate connected to it by "centres closer than STACK_RATIO ×
 * the smaller token's shorter side" (transitive).
 * @param {{id: string, cx: number, cy: number, width: number, height: number}[]} candidates
 * @param {string} startId
 * @returns {string[]} ids in candidate order (including startId), empty if startId isn't a candidate
 */
function stackIds(candidates, startId) {
  const start = candidates.find(c => c.id === startId);
  if (!start) return [];
  const close = (a, b) => {
    const limit = STACK_RATIO * Math.min(a.width, a.height, b.width, b.height);
    return Math.hypot(a.cx - b.cx, a.cy - b.cy) < limit;
  };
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

/** The token drawn on top: highest elevation, then highest sort (id as the tie-break). */
function topmost(members) {
  return [...members].sort((a, b) => ((b.elevation ?? 0) - (a.elevation ?? 0)) || ((b.sort ?? 0) - (a.sort ?? 0))
    || String(a.id).localeCompare(String(b.id)))[0];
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

/** Distance from a point to a rect (0 inside). */
function rectDistance(point, r) {
  const dx = Math.max(r.x - point.x, 0, point.x - (r.x + r.w));
  const dy = Math.max(r.y - point.y, 0, point.y - (r.y + r.h));
  return Math.hypot(dx, dy);
}

const areaDistance = (point, rects) => rects.reduce((min, r) => Math.min(min, rectDistance(point, r)), Infinity);

/** Is the point inside one of the rects, each grown by AREA_MARGIN × its shorter side? */
function insideArea(point, rects) {
  return rects.some(r => {
    const m = AREA_MARGIN * Math.min(r.w, r.h);
    return (point.x >= r.x - m) && (point.x <= r.x + r.w + m) && (point.y >= r.y - m) && (point.y <= r.y + r.h + m);
  });
}

/** Approach trigger: how far a stack is fanned (0–1) for a pointer this far away (cosine falloff, like the Dock). */
function proximity(distance, range) {
  if (!(distance > 0)) return 1;
  if (!(range > 0) || (distance >= range)) return 0;
  return 0.5 * (1 + Math.cos(Math.PI * (distance / range)));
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

const describe = token => {
  const { x, y } = token.center;
  return { id: token.document.id, cx: x, cy: y, width: token.w, height: token.h,
    sort: token.document.sort ?? 0, elevation: token.document.elevation ?? 0 };
};

const candidates = () => (canvas.tokens?.placeables ?? []).filter(isEligible).map(describe);
const keyOf = ids => [...ids].sort().join(",");

/** Ids of the stack around a token (sorted, for comparison), from document positions. */
function currentStack(token) {
  if (!isEligible(token)) return [];
  return stackIds(candidates(), token.document.id).sort();
}

/** Approach trigger: the distance (px) at which a stack starts to open. */
const rangeOf = anchor => ((Math.max(0, Number(setting(KEY_RANGE)) || 0) / 100) * Math.min(anchor.width, anchor.height));

const dragging = () => !!canvas.tokens?._draggedToken;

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
    if (!armed || !enabled() || approachMode() || dragging() || anyOpen()) return;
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
  const members = ids.map(id => canvas.tokens.get(id)).filter(isEligible).map(describe);
  const anchor = members.find(m => m.id === anchorId);
  if (!anchor || (members.length < 2)) return null; // a stale scan: a token was deleted, hidden or moved meanwhile
  for (const other of [...fans.values()]) if (ids.some(id => other.members.has(id))) finish(other);
  const offsets = fanOffsets(members, anchorId, setting(KEY_DISTANCE));
  const fan = { key: keyOf(ids), anchorId, members: offsets, rects: stackArea(members, offsets), range: rangeOf(anchor),
    p: 0, goal, last: clock.now(), outSince: null, tool: ui.controls?.tool?.name };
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

/** Is the fan still valid? (layer, tool, drag, every member present, unanimated, undragged) */
function fanValid(fan) {
  if (!enabled() || !canvas.tokens?.active || dragging()) return false;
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
  if (!point || insideArea(point, fan.rects)) {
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
  if (!approachMode()) restGoal(fan, now);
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
    const offsets = fanOffsets(members, anchor.id, setting(KEY_DISTANCE));
    return { key: keyOf(ids), ids, anchor, rects: stackArea(members, offsets), range: rangeOf(anchor) };
  });
  if (showCount()) syncBadges();
  else clearBadges();
}

/** Approach trigger: the stack nearest to the pointer opens as far as the pointer is close; every other fan folds. */
function approachGoals() {
  const point = canvas.mousePosition;
  let best = null;
  if (point && !dragging() && canvas.tokens?.active) {
    for (const stack of scanned.stacks) {
      const fan = fans.get(stack.key);
      const range = fan?.range ?? stack.range;
      const d = areaDistance(point, fan?.rects ?? stack.rects);
      if ((d < range) && (!best || (d < best.d))) best = { stack, d, range };
    }
  }
  const goal = best ? proximity(best.d, best.range) : 0;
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
      // A drag started: the drop must not include our offset.
      if (token.previewType === "dragging") for (const fan of [...fans.values()]) finish(fan);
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

export const internals = {
  fanOffsets, stackIds, allStacks, topmost, stackArea, rectDistance, insideArea, proximity, approach, isEligible, clock,
  STACK_RATIO, GRACE_MS, SNAP,
  frame: onTick,
  get state() {
    const list = [...fans.values()].map(f => ({ anchorId: f.anchorId, ids: [...f.members.keys()].sort(), p: f.p, goal: f.goal }));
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
        config: true,
        type: String,
        choices: {
          rest: "DT.Settings.StackFanTrigger.Rest",
          approach: "DT.Settings.StackFanTrigger.Approach"
        },
        default: "rest",
        onChange: onSettingChange
      }
    },
    {
      key: KEY_DELAY,
      options: {
        name: "DT.Settings.StackFanDelay.Name",
        hint: "DT.Settings.StackFanDelay.Hint",
        scope: "world",
        config: true,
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
        config: true,
        type: Number,
        range: { min: 25, max: 300, step: 25 },
        default: 100,
        onChange: onSettingChange
      }
    },
    {
      key: KEY_DISTANCE,
      options: {
        name: "DT.Settings.StackFanDistance.Name",
        hint: "DT.Settings.StackFanDistance.Hint",
        scope: "world",
        config: true,
        type: Number,
        range: { min: 10, max: 100, step: 5 },
        default: 30,
        onChange: onSettingChange
      }
    },
    {
      key: KEY_DURATION,
      options: {
        name: "DT.Settings.StackFanDuration.Name",
        hint: "DT.Settings.StackFanDuration.Hint",
        scope: "world",
        config: true,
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
        config: true,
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
  }
};
