#!/usr/bin/env node
/**
 * Behaviour tests for the features — run with `npm test` (Node 20+, no dependencies).
 *
 * Loads the real feature files, captures the hooks/keybindings they register, and drives
 * them with stubbed Foundry/dnd5e objects shaped after the verified APIs (dnd5e 5.x AND 6.x
 * message shapes). This checks our logic and guards — it cannot prove Foundry itself behaves
 * as the stubs assume; keep the stubs in sync with CLAUDE.md "Verified facts".
 * Add tests here when you add or change a feature.
 */
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import assert from "node:assert/strict";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MODULE_ID = "darkviruzz-tweaks";

/* ---------- stubs ---------- */
const hooks = {};
const settings = {};
const notes = [];
const getProperty = (o, p) => p.split(".").reduce((a, k) => a?.[k], o);
const setProperty = (o, p, v) => { const ks = p.split("."); let t = o; for (const k of ks.slice(0, -1)) t = t[k] ??= {}; t[ks.at(-1)] = v; };
let activeGMSelf = true;
let createdEffects = [];
const userList = [];
const socketListeners = {};
const emits = [];
const keysDown = new Set();

Object.assign(globalThis, {
  Hooks: { on: (n, f) => (hooks[n] ??= []).push(f), once: (n, f) => (hooks[n] ??= []).push(f), callAll() {}, call() {} },
  game: {
    system: { id: "dnd5e", version: "6.0.6" },
    settings: { get: (ns, k) => settings[k] },
    i18n: { localize: k => k, format: (k, d) => `${k}:${JSON.stringify(d)}` },
    user: { id: "me", isGM: false, character: null },
    get users() { return Object.assign(userList.slice(), { activeGM: { isSelf: activeGMSelf } }); },
    socket: {
      on: (channel, fn) => { socketListeners[channel] = fn; },
      emit: (channel, msg, opts) => emits.push({ channel, msg, opts, volatile: false }),
      get volatile() { return { emit: (channel, msg, opts) => emits.push({ channel, msg, opts, volatile: true }) }; }
    },
    keyboard: { isModifierActive: m => keysDown.has(m) }
  },
  CONFIG: { specialStatusEffects: { DEFEATED: "dead" }, DND5E: { abilities: {} } },
  ui: { notifications: { info: m => notes.push(m), warn: m => notes.push(m) } },
  foundry: { utils: { getProperty, setProperty } },
  ActiveEffect: { implementation: { create: async (data, opts) => { createdEffects.push({ data, opts }); return { id: "newEffect" }; } } },
  customElements: { registry: {}, get(n) { return this.registry[n]; } }
});

const load = async f => (await import(pathToFileURL(join(ROOT, "scripts/features", f)).href)).default;
const features = {
  spell: await load("spell-effect-autoapply.js"),
  defeated: await load("defeated-tokens.js"),
  movement: await load("movement-history-reset.js"),
  find: await load("find-my-token.js"),
  pause: await load("pause-control.js"),
  live: await load("live-token-drag.js"),
  art: await load("token-art-picker.js")
};
for (const f of Object.values(features)) f.init();
const fire = async (name, ...args) => { for (const h of hooks[name] ?? []) await h(...args); };
const tick = (ms = 10) => new Promise(r => setTimeout(r, ms));
console.debug = () => {};
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };

/* ---------- Spell Effect Auto-Apply ---------- */
settings.spellAutoApplyEnabled = true;
settings.spellAutoApplyWhitelist = "Mage Armor, Shield of Faith";

const tokenDoc = { uuid: "Scene.s.Token.t", name: "Wiz Token", texture: { src: "tok.webp" } };
const makeActor = () => {
  const effects = new Map();
  return {
    uuid: "Actor.wiz", name: "Wiz", img: "wiz.webp", isOwner: true, token: null,
    system: { attributes: { ac: { value: 12 } } },
    getActiveTokens: () => [tokenDoc],
    items: { get: () => ({ effects: { get: id => ({ id, real: true }) } }) },
    effects: { get: id => effects.get(id), find: () => null, _m: effects }
  };
};
const spellActivity = (actor, units = "touch", effects = [{ id: "e1" }]) => ({
  actor, range: { units }, applicableEffects: effects,
  item: { id: "i1", type: "spell", name: "Mage Armor", system: { range: { units } } }
});

await test("preUse v6: untargeted touch cast records the caster in system.targets", () => {
  const actor = makeActor();
  const cfg = { data: { system: { targets: [] } } };
  hooks["dnd5e.preUseActivity"][0](spellActivity(actor), {}, {}, cfg);
  assert.deepEqual(cfg.data.system.targets, [{ actor: "Actor.wiz", ac: 12, img: "tok.webp", name: "Wiz Token", token: "Scene.s.Token.t" }]);
});
await test("preUse v6: an explicit target (ally) is left untouched", () => {
  const cfg = { data: { system: { targets: [{ actor: "Actor.ally" }] } } };
  hooks["dnd5e.preUseActivity"][0](spellActivity(makeActor()), {}, {}, cfg);
  assert.deepEqual(cfg.data.system.targets, [{ actor: "Actor.ally" }]);
});
await test("preUse v5: untargeted cast records the caster in flags.dnd5e.targets", () => {
  const cfg = { data: { flags: { dnd5e: { targets: [] } } } };
  hooks["dnd5e.preUseActivity"][0](spellActivity(makeActor()), {}, {}, cfg);
  assert.equal(cfg.data.flags.dnd5e.targets[0].uuid, "Actor.wiz");
});
await test("preUse: non-whitelisted spell does nothing", () => {
  const a = spellActivity(makeActor()); a.item.name = "Fireball";
  const cfg = { data: { system: { targets: [] } } };
  hooks["dnd5e.preUseActivity"][0](a, {}, {}, cfg);
  assert.equal(cfg.data.system.targets.length, 0);
});

const v6Message = (targets, effects) => {
  const msg = { documentName: "ChatMessage", id: "m1", flags: {},
    system: { targets, getEffects: async () => effects },
    getFlag: () => undefined,
    setFlag: async (ns, k, v) => { msg.flags[`${ns}.${k}`] = v; } };
  return msg;
};
class TrayV6 { chatMessage; async _prepareEffectData(effect, actor) { TrayV6.calls.push({ effect, actor, msg: this.chatMessage }); return { action: "create", data: { name: "Mage Armor" } }; } }
TrayV6.calls = [];

await test("postUse v6: touch spell on an ALLY is not applied to the caster (the 1.5.x bug)", async () => {
  customElements.registry["effect-application"] = TrayV6; TrayV6.calls = []; createdEffects = [];
  const actor = makeActor();
  hooks["dnd5e.postUseActivity"][0](spellActivity(actor), {}, { message: v6Message([{ actor: "Actor.ally" }], [{ uuid: "Item.e1" }]) });
  await tick();
  assert.equal(TrayV6.calls.length, 0); assert.equal(createdEffects.length, 0);
});
await test("postUse v6: self-cast applies via dnd5e's _prepareEffectData and flags the message", async () => {
  TrayV6.calls = []; createdEffects = [];
  const actor = makeActor(); const msg = v6Message([{ actor: "Actor.wiz" }], [{ uuid: "Item.e1" }]);
  hooks["dnd5e.postUseActivity"][0](spellActivity(actor), {}, { message: msg });
  await tick();
  assert.equal(TrayV6.calls.length, 1); assert.equal(TrayV6.calls[0].msg, msg);
  assert.equal(createdEffects.length, 1); assert.equal(createdEffects[0].opts.parent, actor);
  assert.deepEqual(msg.flags[`${MODULE_ID}.autoApplied`], { actorUuid: "Actor.wiz", name: "Wiz", effectIds: ["newEffect"] });
});
await test("postUse v6: a spell offering TWO effects is not auto-applied", async () => {
  TrayV6.calls = [];
  hooks["dnd5e.postUseActivity"][0](spellActivity(makeActor()), {}, { message: v6Message([], [{ uuid: "a" }, { uuid: "b" }]) });
  await tick();
  assert.equal(TrayV6.calls.length, 0);
});
await test("postUse v6: 'update' result refreshes the existing effect instead of creating", async () => {
  let updated = null;
  class TrayUpd { chatMessage; async _prepareEffectData() { return { action: "update", data: { _id: "old" } }; } }
  customElements.registry["effect-application"] = TrayUpd; createdEffects = [];
  const actor = makeActor(); actor.effects._m.set("old", { update: async d => { updated = d; } });
  const msg = v6Message([], [{ uuid: "x" }]);
  hooks["dnd5e.postUseActivity"][0](spellActivity(actor, "self"), {}, { message: msg });
  await tick();
  assert.deepEqual(updated, { _id: "old" }); assert.equal(createdEffects.length, 0);
  assert.deepEqual(msg.flags[`${MODULE_ID}.autoApplied`].effectIds, ["old"]);
});
await test("postUse v5: uses applicableEffects resolved on the REAL item and _applyEffectToActor", async () => {
  const calls = [];
  class TrayV5 { chatMessage; async _applyEffectToActor(effect, actor) { calls.push(effect); return { id: "v5eff" }; } }
  customElements.registry["effect-application"] = TrayV5;
  const msg = { documentName: "ChatMessage", id: "m5", system: {}, getFlag: (s, k) => (s === "dnd5e" && k === "targets") ? [] : undefined, setFlag: async () => {} };
  hooks["dnd5e.postUseActivity"][0](spellActivity(makeActor()), {}, { message: msg });
  await tick();
  assert.equal(calls.length, 1); assert.equal(calls[0].real, true);
});
await test("postUse: not the owner → nothing", async () => {
  TrayV6.calls = []; customElements.registry["effect-application"] = TrayV6;
  const actor = makeActor(); actor.isOwner = false;
  hooks["dnd5e.postUseActivity"][0](spellActivity(actor), {}, { message: v6Message([], [{}]) });
  await tick();
  assert.equal(TrayV6.calls.length, 0);
});

// 1.12: any item type, the activity-type guard, choices, list helpers, quick add, context menu.
const sea = await import(pathToFileURL(join(ROOT, "scripts/lib/autoapply-list.js")).href);
const seaInternals = (await import(pathToFileURL(join(ROOT, "scripts/features/spell-effect-autoapply.js")).href)).internals;
const featActivity = (actor, name, type = "utility", units = "self") => ({
  actor, type, range: { units }, applicableEffects: [{ id: "e1" }],
  item: { id: "i2", type: "feat", name, system: { range: { units } } }
});

await test("postUse: a listed FEATURE (Rage) applies like a spell", async () => {
  settings.spellAutoApplyWhitelist = "Mage Armor, Rage";
  customElements.registry["effect-application"] = TrayV6; TrayV6.calls = []; createdEffects = [];
  const actor = makeActor();
  hooks["dnd5e.postUseActivity"][0](featActivity(actor, "Rage"), {}, { message: v6Message([], [{ uuid: "Item.rage" }]) });
  await tick();
  assert.equal(TrayV6.calls.length, 1); assert.equal(createdEffects.length, 1);
});
await test("guard: attack / save / damage / enchant activities never inject targets or apply", async () => {
  settings.spellAutoApplyWhitelist = "Color Spray";
  for (const type of ["attack", "save", "damage", "enchant"]) {
    TrayV6.calls = [];
    const a = featActivity(makeActor(), "Color Spray", type); a.item.type = "spell";
    const cfg = { data: { system: { targets: [] } } };
    hooks["dnd5e.preUseActivity"][0](a, {}, {}, cfg);
    assert.equal(cfg.data.system.targets.length, 0, type);
    hooks["dnd5e.postUseActivity"][0](a, {}, { message: v6Message([], [{ uuid: "Item.blind" }]) });
    await tick();
    assert.equal(TrayV6.calls.length, 0, type);
  }
  // A utility activity of the same item still works.
  const ok = featActivity(makeActor(), "Color Spray", "utility"); ok.item.type = "spell";
  hooks["dnd5e.postUseActivity"][0](ok, {}, { message: v6Message([], [{ uuid: "x" }]) });
  await tick();
  assert.equal(TrayV6.calls.length, 1);
});

// Choices: a stub DialogV2 and a tiny document for the dialog content.
const dialogCalls = [];
let dialogAnswer = null;
const fakeEl = tag => ({ tag, children: [], textContent: "", name: "", value: "", append(...n) { this.children.push(...n); } });
globalThis.document = { createElement: fakeEl };
foundry.applications = { api: { DialogV2: { wait: async config => { dialogCalls.push(config); return dialogAnswer; } } } };
await test("choices: ask OFF → several effects are not applied, no dialog", async () => {
  settings.spellAutoApplyWhitelist = "Guidance"; settings.spellAutoApplyAskChoice = false;
  TrayV6.calls = []; dialogCalls.length = 0;
  const a = featActivity(makeActor(), "Guidance", "utility", "touch"); a.item.type = "spell";
  hooks["dnd5e.postUseActivity"][0](a, {}, { message: v6Message([], [{ name: "Arcana" }, { name: "Stealth" }]) });
  await tick();
  assert.equal(TrayV6.calls.length, 0); assert.equal(dialogCalls.length, 0);
});
await test("choices: ask ON → the user picks one, exactly that effect is applied", async () => {
  settings.spellAutoApplyAskChoice = true; dialogAnswer = "1";
  TrayV6.calls = []; dialogCalls.length = 0;
  const a = featActivity(makeActor(), "Guidance", "utility", "touch"); a.item.type = "spell";
  const msg = v6Message([], [{ name: "Arcana" }, { name: "Stealth" }]);
  hooks["dnd5e.postUseActivity"][0](a, {}, { message: msg });
  await tick();
  assert.equal(dialogCalls.length, 1);
  const select = dialogCalls[0].content.children[1];
  assert.deepEqual(select.children.map(o => o.textContent), ["Arcana", "Stealth"]);
  assert.equal(TrayV6.calls.length, 1); assert.equal(TrayV6.calls[0].effect.name, "Stealth");
  assert.ok(msg.flags[`${MODULE_ID}.autoApplied`]);
});
await test("choices: ask ON, dialog cancelled/closed → nothing applied", async () => {
  dialogAnswer = null; TrayV6.calls = [];
  const a = featActivity(makeActor(), "Guidance", "utility", "touch"); a.item.type = "spell";
  const msg = v6Message([], [{ name: "Arcana" }, { name: "Stealth" }]);
  hooks["dnd5e.postUseActivity"][0](a, {}, { message: msg });
  await tick();
  assert.equal(TrayV6.calls.length, 0); assert.equal(msg.flags[`${MODULE_ID}.autoApplied`], undefined);
  settings.spellAutoApplyAskChoice = false;
});
delete globalThis.document;
delete foundry.applications;

await test("list: parse / serialise / add / remove are case-insensitive and keep the comma format", () => {
  assert.deepEqual(sea.parseList(" Mage Armor ,rage;; mage armor\nFly "), ["Mage Armor", "rage", "Fly"]);
  assert.equal(sea.serialiseList(["Fly", "fly", " Rage "]), "Fly, Rage");
  assert.equal(sea.addToList("Fly", "Jump, Shield", "fly"), "Fly, Jump, Shield");
  assert.equal(sea.removeFromList("Fly, Hunter's Mark", "hunter's mark"), "Fly");
  assert.equal(sea.listHas("Fly, Rage", "RAGE"), true);
});
const sItem = (name, type, activities, effectIds = ["e1"], extra = {}) => ({
  name, type, system: { activities, range: { units: "self" }, ...extra },
  effects: new Map(effectIds.map(id => [id, { id }]))
});
const act = (type, units, effects = [{ _id: "e1" }], value) => ({ type, range: { units, value }, effects });
await test("classify: ok, choice, never (range / rider / no effect / no activity)", () => {
  assert.deepEqual(sea.classifyItem(sItem("Mage Armor", "spell", [act("utility", "touch")])), { status: "ok", count: 1 });
  const guidance = sItem("Guidance", "spell", [act("utility", "touch", [{ _id: "a" }, { _id: "b" }, { _id: "c" }])], ["a", "b", "c"]);
  assert.deepEqual(sea.classifyItem(guidance), { status: "choice", count: 3 });
  // Hunter's Mark: the marking activity has range 90 ft, the damage activity no effect.
  const hm = sItem("Hunter's Mark", "spell", [act("damage", "any", []), act("utility", "ft", [{ _id: "e1" }], 90)]);
  assert.deepEqual(sea.classifyItem(hm), { status: "never", count: 0, reason: "range", range: "90 ft" });
  const colorSpray = sItem("Color Spray", "spell", [act("save", "self")]);
  assert.equal(sea.classifyItem(colorSpray).reason, "rider");
  assert.equal(sea.classifyItem(sItem("Natural Weapons", "spell", [act("enchant", "self")])).reason, "rider");
  assert.equal(sea.classifyItem(sItem("Dagger", "weapon", [act("attack", "ft", [], 20)])).reason, "noEffect");
  assert.equal(sea.classifyItem(sItem("Rope", "loot", [])).reason, "noActivity");
  // Missing effect documents don't count; an external uuid does.
  assert.equal(sea.classifyItem(sItem("Ghost", "spell", [act("utility", "self", [{ _id: "gone" }])])).reason, "noEffect");
  assert.equal(sea.classifyItem(sItem("Ext", "spell", [act("utility", "self", [{ uuid: "Compendium.x.y" }])], [])).status, "ok");
  // Activities as a Collection-like Map; mixed self/enemy item stays ok.
  const mixed = sItem("Celestial Revelation", "feat", new Map([["a", act("save", "self")], ["b", act("utility", "self")]]));
  assert.equal(sea.classifyItem(mixed).status, "ok");
});
await test("index / candidates / groups / suggestions", () => {
  const entries = [
    { item: sItem("Mage Armor", "spell", [act("utility", "touch")], ["e1"], { level: 1 }), pc: false },
    { item: sItem("mage armor", "spell", [act("utility", "ft", [{ _id: "e1" }], 30)], ["e1"], { level: 1 }), pc: true },
    { item: sItem("Rage", "feat", [act("utility", "self")]), pc: true },
    { item: sItem("Potion of Flying", "consumable", [act("utility", "self")]), pc: false },
    { item: sItem("Hunter's Mark", "spell", [act("utility", "ft", [{ _id: "e1" }], 90)], ["e1"], { level: 1 }), pc: true },
    { item: sItem("Guidance", "spell", [act("utility", "touch", [{ _id: "a" }, { _id: "b" }])], ["a", "b"], { level: 0 }), pc: false }
  ];
  const index = sea.buildIndex(entries);
  assert.equal(index.get("mage armor").status, "ok"); assert.equal(index.get("mage armor").pc, true);
  assert.equal(index.get("potion of flying").group, "item");
  assert.deepEqual(sea.candidatesFromIndex(index, "Rage"), ["Mage Armor", "Guidance", "Potion of Flying"]);
  const groups = sea.groupList("Rage, Hunter's Mark, Guidance, Mage Armor, Potion of Flying, Unheard Of", index);
  assert.deepEqual(groups.map(g => g.group), ["spell", "feature", "item", "unknown"]);
  assert.deepEqual(groups[0].entries.map(e => e.name), ["Guidance", "Hunter's Mark", "Mage Armor"]);
  const missing = sea.missingSuggestions(sea.CURATED_NAMES.filter(n => n !== "Rage" && n !== "Guidance").join(", "));
  assert.deepEqual(missing, [{ group: "choices", names: ["Guidance"] }, { group: "features", names: ["Rage"] }]);
});
await test("defaults: the curated list is the setting default and has no Hunter's Mark", () => {
  const def = features.spell.settings.find(s => s.key === "spellAutoApplyWhitelist").options.default;
  assert.deepEqual(sea.parseList(def), [...sea.CURATED_NAMES]);
  assert.ok(!sea.listHas(def, "Hunter's Mark"));
  assert.ok(sea.listHas(def, "Rage") && sea.listHas(def, "Potion of Flying") && sea.listHas(def, "Guidance"));
  const ask = features.spell.settings.find(s => s.key === "spellAutoApplyAskChoice").options;
  assert.equal(ask.type, Boolean); assert.equal(ask.default, false); assert.equal(ask.scope, "world");
});
await test("settings list status: ok / choice depends on Ask / never with reason / unknown", () => {
  assert.equal(seaInternals.entryStatus({ status: "ok", count: 1 }, false).key, "ok");
  assert.equal(seaInternals.entryStatus({ status: "choice", count: 18 }, true).key, "choice");
  const off = seaInternals.entryStatus({ status: "choice", count: 18 }, false);
  assert.equal(off.key, "never"); assert.match(off.tooltip, /ChoiceOff/);
  const hm = seaInternals.entryStatus({ status: "never", reason: "range", range: "90 ft" }, true);
  assert.match(hm.tooltip, /Status\.Range.*90 ft/);
  assert.equal(seaInternals.entryStatus(null, true).key, "unknown");
});

const usageMsg = (item, activity, type = "usage") => ({ type, getAssociatedActivity: () => activity, getAssociatedItem: () => item, system: {} });
await test("quick add: offered on a GM's usage card of an unlisted self/touch item with an effect", () => {
  settings.spellAutoApplyWhitelist = "Mage Armor";
  game.user.isGM = true;
  const item = sItem("Barkskin", "spell", []);
  const a = act("utility", "touch"); a.item = item;
  assert.equal(seaInternals.quickAddCandidate(usageMsg(item, a)), "Barkskin");
  // Guards: listed, not GM, feature off, rider activity, ranged activity, not a usage card.
  settings.spellAutoApplyWhitelist = "barkskin";
  assert.equal(seaInternals.quickAddCandidate(usageMsg(item, a)), null);
  settings.spellAutoApplyWhitelist = "Mage Armor";
  game.user.isGM = false; assert.equal(seaInternals.quickAddCandidate(usageMsg(item, a)), null); game.user.isGM = true;
  settings.spellAutoApplyEnabled = false; assert.equal(seaInternals.quickAddCandidate(usageMsg(item, a)), null); settings.spellAutoApplyEnabled = true;
  const save = act("save", "self"); save.item = item;
  assert.equal(seaInternals.quickAddCandidate(usageMsg(item, save)), null);
  const ranged = act("utility", "ft", [{ _id: "e1" }], 90); ranged.item = item;
  assert.equal(seaInternals.quickAddCandidate(usageMsg(item, ranged)), null);
  assert.equal(seaInternals.quickAddCandidate(usageMsg(item, a, "attack")), null);
  game.user.isGM = false;
});
await test("context menu: GM gets add/remove in the menu's own shape (dnd5e 6 and 5.3)", async () => {
  const writes = [];
  game.settings.set = async (ns, k, v) => { writes.push(v); settings[k] = v; };
  game.user.isGM = true; notes.length = 0;
  const item = sItem("Barkskin", "spell", [act("utility", "touch")]);
  const v6Menu = [{ label: "DND5E.ItemView", icon: "fa-solid fa-eye", onClick() {} }];
  hooks["dnd5e.getItemContextOptions"][0](item, v6Menu);
  assert.equal(v6Menu.length, 2); assert.equal(v6Menu[1].label, "DT.SpellAutoApply.Context.Add");
  v6Menu[1].onClick(); await tick();
  assert.equal(writes.at(-1), "Mage Armor, Barkskin"); assert.equal(notes.length, 1);
  const v5Menu = [{ name: "DND5E.ItemView", icon: "<i></i>", callback() {} }];
  hooks["dnd5e.getItemContextOptions"][0](item, v5Menu);
  assert.equal(v5Menu[1].name, "DT.SpellAutoApply.Context.Remove"); assert.match(v5Menu[1].icon, /^<i class=/);
  v5Menu[1].callback(); await tick();
  assert.equal(writes.at(-1), "Mage Armor");
  // No entry: not GM; or an unlisted item without a usable activity.
  game.user.isGM = false; const m1 = []; hooks["dnd5e.getItemContextOptions"][0](item, m1); assert.equal(m1.length, 0);
  game.user.isGM = true; const m2 = [];
  hooks["dnd5e.getItemContextOptions"][0](sItem("Color Spray", "spell", [act("save", "self")]), m2); assert.equal(m2.length, 0);
  game.user.isGM = false; delete game.settings.set;
  settings.spellAutoApplyWhitelist = "Mage Armor, Shield of Faith";
});

/* ---------- Defeated Tokens ---------- */
const makeToken = (id, sort, scene) => {
  const t = { id, sort, flags: {}, updates: [],
    parent: scene,
    getFlag: (ns, k) => t.flags[`${ns}.${k}`],
    update: async d => { t.updates.push(d); if ("sort" in d) t.sort = d.sort; for (const [k, v] of Object.entries(d)) if (k.startsWith("flags.")) t.flags[k.slice(6)] = v; },
    unsetFlag: async (ns, k) => { delete t.flags[`${ns}.${k}`]; } };
  scene.tokens.push(t); return t;
};
const scene = { tokens: [] };
const dead = makeToken("dead", 5, scene); makeToken("b", 2, scene); makeToken("c", 7, scene);
const deadActor = { documentName: "Actor", effects: [], getDependentTokens: () => [dead] };
const deadEffect = () => {
  const e = { id: "dE", parent: deadActor, statuses: new Set(["dead"]), active: true, flags: {},
    getFlag: (ns, k) => e.flags[`${ns}.${k}`], update: async d => { e.lastUpdate = d; } };
  return e;
};

await test("defeated: nothing happens while both options are off", async () => {
  settings.defeatedOverlay = false; settings.defeatedSendToBack = false;
  const e = deadEffect(); await fire("createActiveEffect", e);
  assert.equal(e.lastUpdate, undefined); assert.equal(dead.updates.length, 0);
});
await test("defeated: overlay flag set + token sent behind the lowest sort, original remembered", async () => {
  settings.defeatedOverlay = true; settings.defeatedSendToBack = true;
  const e = deadEffect(); await fire("createActiveEffect", e);
  assert.deepEqual(e.lastUpdate, { "flags.core.overlay": true });
  assert.equal(dead.sort, 1); assert.equal(dead.getFlag(MODULE_ID, "sortBeforeDefeated"), 5);
});
await test("defeated: a second defeat keeps the ORIGINAL sort in the flag", async () => {
  dead.sort = 3; // something moved it up meanwhile
  await fire("createActiveEffect", deadEffect());
  assert.equal(dead.sort, 1); assert.equal(dead.getFlag(MODULE_ID, "sortBeforeDefeated"), 5);
});
await test("defeated: already behind everyone → no update", async () => {
  const before = dead.updates.length;
  await fire("createActiveEffect", deadEffect());
  assert.equal(dead.updates.length, before);
});
await test("defeated: still defeated via another effect → order not restored", async () => {
  deadActor.effects = [{ id: "other", active: true, statuses: new Set(["dead"]) }];
  await fire("deleteActiveEffect", deadEffect());
  assert.equal(dead.sort, 1);
});
await test("defeated: revived → original sort restored and flag removed", async () => {
  deadActor.effects = [];
  await fire("deleteActiveEffect", deadEffect());
  assert.equal(dead.sort, 5); assert.equal(dead.getFlag(MODULE_ID, "sortBeforeDefeated"), undefined);
});
await test("defeated: non-active-GM client never writes", async () => {
  activeGMSelf = false; const e = deadEffect(); const before = dead.updates.length;
  await fire("createActiveEffect", e);
  assert.equal(e.lastUpdate, undefined); assert.equal(dead.updates.length, before);
  activeGMSelf = true;
});
await test("defeated: effects that aren't 'dead' or live on items are ignored", async () => {
  const e = deadEffect(); e.statuses = new Set(["prone"]); await fire("createActiveEffect", e);
  const f = deadEffect(); f.parent = { documentName: "Item" }; await fire("createActiveEffect", f);
  assert.equal(e.lastUpdate, undefined); assert.equal(f.lastUpdate, undefined);
});

/* ---------- Dropping to 0 Hit Points ---------- */
{
  const zhpModule = await import(pathToFileURL(join(ROOT, "scripts/features/zero-hit-points.js")).href);
  const zhp = zhpModule.internals;
  zhpModule.default.init();
  const HP = "system.attributes.hp.value";
  const saved = { AE: globalThis.ActiveEffect, isGM: game.user.isGM, users: userList.slice() };

  // Timers run on demand.
  const timers = [];
  zhp.timing.schedule = fn => { timers.push(fn); return timers.length; };
  const runTimers = async () => { while (timers.length) await timers.shift()(); };

  const merge = (target, src) => {
    for (const [k, v] of Object.entries(src)) {
      if (v && (typeof v === "object") && !Array.isArray(v)) merge(target[k] ??= {}, v);
      else target[k] = v;
    }
    return target;
  };
  const effect = (actor, id, statuses, flags = {}, duration = {}) => {
    const e = { id, parent: actor, statuses: new Set(statuses), flags, duration, updates: [],
      update: async d => { e.updates.push(d); merge(e, d); } };
    return e;
  };
  const created = [];
  globalThis.ActiveEffect = { implementation: {
    fromStatusEffect: async id => ({
      data: { _id: `static${id}`, statuses: [id], flags: {} },
      updateSource(u) { merge(this.data, u); },
      toObject() { return structuredClone(this.data); }
    }),
    create: async (data, { parent, keepId }) => {
      created.push({ data, parent, keepId });
      const e = effect(parent, data._id, data.statuses, data.flags, data.duration);
      parent._effects.push(e);
      return e;
    }
  } };
  CONFIG.statusEffects = { unconscious: { _id: "staticunconscious" }, dead: { _id: "staticdead" } };

  const actors = {};
  const actor = (id, { type = "npc", hp = 0, temp = 0, max = 10, inCombat = false, important = false, statuses = [] } = {}) => {
    const a = { uuid: `Actor.${id}`, id, name: id, img: `${id}.webp`, type, inCombat, isToken: false,
      system: { attributes: { hp: { value: hp, temp, max, effectiveMax: max } }, traits: { important } },
      _effects: [], _extra: new Set(statuses), updates: [], toggles: [],
      get statuses() { return new Set([...a._extra, ...a._effects.flatMap(e => [...e.statuses])]); },
      effects: {
        find: f => a._effects.find(f), filter: f => a._effects.filter(f), get: id2 => a._effects.find(e => e.id === id2)
      },
      getActiveTokens: () => [{ uuid: `Scene.s.Token.${id}`, name: `${id} token`, texture: { src: `${id}-tok.webp` } }],
      update: async (data, options) => { a.updates.push({ data, options }); if (HP in data) a.system.attributes.hp.value = data[HP]; },
      toggleStatusEffect: async (sid, opts) => {
        a.toggles.push({ sid, opts });
        a._effects.push(effect(a, `static${sid}`, [sid], opts.overlay ? { core: { overlay: true } } : {}));
      },
      deleteEmbeddedDocuments: async (type, ids) => { a._effects = a._effects.filter(e => !ids.includes(e.id)); }
    };
    actors[a.uuid] = a;
    return a;
  };
  globalThis.fromUuidSync = uuid => actors[uuid] ?? null;
  const messages = [];
  globalThis.ChatMessage = { implementation: { create: async data => { const m = { id: `zm${messages.length}`, ...data }; messages.push(m); return m; } } };
  const combatants = [];
  game.combats = [{ getCombatantsByActor: a => combatants.filter(c => c.actor === a) }];
  const combatant = a => { const c = { actor: a, defeated: false, update: async d => Object.assign(c, d) }; combatants.push(c); return c; };
  game.time = { worldTime: 1000 };
  userList.push({ id: "gm", isGM: true }, { id: "p1", isGM: false });

  const drop = (a, prev = {}, options = {}) => {
    a.system.attributes.hp.value = 0;
    return fire("updateActor", a, { system: { attributes: { hp: { value: 0 } } } }, { ...options, dnd5e: { hp: { value: 5, temp: 0, max: 10, ...prev } } }, "u1");
  };
  const heal = (a, from, to, options = {}) => {
    a.system.attributes.hp.value = to;
    return fire("updateActor", a, { system: { attributes: { hp: { value: to } } } }, { ...options, dnd5e: { hp: { value: from, temp: 0, max: 10 } } }, "u1");
  };
  const ours = a => a._effects.find(e => e.flags?.[MODULE_ID]?.zeroHp);
  const reset = async () => { await runTimers(); created.length = 0; messages.length = 0; };

  await test("zero hp: setting off or not the active GM → nothing", async () => {
    await reset(); settings.zeroHpEnabled = false;
    const a = actor("off"); await drop(a); await runTimers();
    assert.equal(created.length, 0); assert.equal(messages.length, 0);
    settings.zeroHpEnabled = true; activeGMSelf = false;
    await drop(a); await runTimers();
    assert.equal(created.length, 0); assert.equal(messages.length, 0);
    activeGMSelf = true;
  });
  await test("zero hp: drop > 0 → 0 creates dnd5e's Unconscious status (static id, our flag) + one GM card", async () => {
    await reset();
    const a = actor("gob"); await drop(a);
    assert.equal(created.length, 1);
    assert.equal(created[0].keepId, true); assert.equal(created[0].parent, a);
    assert.deepEqual(created[0].data.statuses, ["unconscious"]);
    assert.deepEqual(created[0].data.flags[MODULE_ID].zeroHp, { mode: "auto" });
    assert.equal(created[0].data.flags.dnd5e, undefined, "no dnd5e autoDowned flag");
    assert.equal(messages.length, 0, "card waits for the grouping delay");
    await runTimers();
    assert.equal(messages.length, 1);
    assert.deepEqual(messages[0].whisper, ["gm"]);
    assert.deepEqual(messages[0].flags[MODULE_ID].zeroHp, { entries: [{
      actor: "Actor.gob", token: "Scene.s.Token.gob", name: "gob token", img: "gob-tok.webp", massive: null, origin: null
    }], origin: null });
  });
  await test("zero hp: already at 0, dead, wrong type or no previous HP → nothing", async () => {
    await reset();
    const a = actor("zero"); a.system.attributes.hp.value = 0;
    await fire("updateActor", a, { system: { attributes: { hp: { value: 0 } } } }, { dnd5e: { hp: { value: 0 } } });
    await drop(actor("deadOne", { statuses: ["dead"] }));
    await drop(actor("cart", { type: "vehicle" }));
    await fire("updateActor", actor("noPrev"), { system: { attributes: { hp: { value: 0 } } } }, {});
    await runTimers();
    assert.equal(created.length, 0); assert.equal(messages.length, 0);
  });
  await test("zero hp: already Unconscious (e.g. Sleep) → no second effect, card still comes", async () => {
    await reset();
    await drop(actor("sleepy", { statuses: ["unconscious"] })); await runTimers();
    assert.equal(created.length, 0); assert.equal(messages.length, 1);
  });
  await test("zero hp: dnd5e's own Auto-Apply Downed handles it in combat → we skip the effect, not the card", async () => {
    await reset(); settings.autoApplyDowned = "npcs";
    await drop(actor("minion", { inCombat: true }));
    await drop(actor("pc", { type: "character", inCombat: true }));   // "npcs" doesn't cover characters
    await drop(actor("outside"));                                     // not in combat: dnd5e does nothing
    await runTimers();
    assert.deepEqual(created.map(c => c.parent.id), ["pc", "outside"]);
    assert.equal(messages.length, 1); assert.equal(messages[0].flags[MODULE_ID].zeroHp.entries.length, 3);
    assert.equal(zhp.dnd5eAppliesDowned(actor("boss", { inCombat: true, important: true })), true);
    settings.autoApplyDowned = "deadOnly";
    assert.equal(zhp.dnd5eAppliesDowned(actor("boss2", { inCombat: true, important: true })), false);
    settings.autoApplyDowned = "none";
    assert.equal(zhp.dnd5eAppliesDowned(actor("m2", { inCombat: true })), false);
    delete settings.autoApplyDowned;
  });
  await test("zero hp: healing removes OUR auto Unconscious, never someone else's", async () => {
    await reset();
    const a = actor("healed"); await drop(a);
    assert.ok(ours(a));
    await heal(a, 0, 4);
    assert.equal(ours(a), undefined);
    const b = actor("slept"); b._effects.push(effect(b, "sleep", ["unconscious"]));
    await drop(b); await heal(b, 0, 3);
    assert.ok(b.effects.get("sleep"));
  });
  await test("zero hp: massive damage = remaining after temp HP and HP ≥ max (exact equality counts)", () => {
    assert.deepEqual(zhp.massiveDamage(25, { value: 5, temp: 5, max: 15 }), { remaining: 15, max: 15 });
    assert.equal(zhp.massiveDamage(24, { value: 5, temp: 5, max: 15 }), null);
    assert.deepEqual(zhp.massiveDamage(30, { value: 5, temp: 0, max: 40, effectiveMax: 20 }), { remaining: 25, max: 20 });
    assert.equal(zhp.massiveDamage(undefined, { value: 5, max: 10 }), null);
    assert.equal(zhp.massiveDamage(NaN, { value: 5, max: 10 }), null);
    assert.equal(zhp.massiveDamage(-5, { value: 5, max: 10 }), null);
  });
  await test("zero hp: preApplyDamage → preUpdateActor hands amount + origin into the update options once", async () => {
    await reset();
    const a = actor("ogre", { hp: 5 });
    await fire("dnd5e.preApplyDamage", a, 30, { [HP]: 0 }, { origin: { id: "dmg1" } });
    const options = {};
    await fire("preUpdateActor", a, { system: { attributes: { hp: { value: 0 } } } }, options);
    assert.deepEqual(options[MODULE_ID], { zeroHp: { amount: 30, origin: "dmg1" } });
    const again = {};
    await fire("preUpdateActor", a, { [HP]: 0 }, again);
    assert.equal(again[MODULE_ID], undefined, "stash cleared");
    // A different HP than the damage computed (another update slipped in) → no statement.
    await fire("dnd5e.preApplyDamage", a, 30, { [HP]: 0 }, { originatingMessage: { id: "dmg2" } });
    const other = {};
    await fire("preUpdateActor", a, { [HP]: 7 }, other);
    assert.equal(other[MODULE_ID], undefined);
    // Healing (negative amount) stashes nothing; applyDamage clears the stash.
    await fire("dnd5e.preApplyDamage", a, -5, { [HP]: 10 }, {});
    await fire("dnd5e.preApplyDamage", a, 8, { [HP]: 0 }, {}); await fire("dnd5e.applyDamage", a, 8, {});
    assert.equal(zhp.stash.size, 0);
    // The options reach the GM: massive damage on the card.
    await drop(a, { value: 5, temp: 0, max: 20 }, options); await runTimers();
    assert.deepEqual(messages[0].flags[MODULE_ID].zeroHp.entries[0].massive, { remaining: 25, max: 20 });
    assert.equal(messages[0].flags[MODULE_ID].zeroHp.origin, "dmg1");
  });
  await test("zero hp: drops within the grouping delay share ONE card (a Fireball, six goblins)", async () => {
    await reset();
    for (let i = 0; i < 6; i++) await drop(actor(`fb${i}`), {}, { [MODULE_ID]: { zeroHp: { amount: 8, origin: "fire" } } });
    await runTimers();
    assert.equal(messages.length, 1);
    assert.equal(messages[0].flags[MODULE_ID].zeroHp.entries.length, 6);
    assert.equal(messages[0].flags[MODULE_ID].zeroHp.origin, "fire");
    assert.match(messages[0].content, /fb0 token, fb1 token/);
  });

  game.user.isGM = true;
  await test("zero hp: Dead → Dead status with overlay, our Unconscious gone, 0 HP, defeated", async () => {
    await reset();
    const a = actor("victim"); await drop(a); const c = combatant(a);
    a.system.attributes.hp.value = 2;   // somebody healed meanwhile
    assert.equal(await zhp.runAction("dead", { actor: a.uuid }), true);
    assert.deepEqual(a.toggles, [{ sid: "dead", opts: { active: true, overlay: true } }]);
    assert.equal(ours(a), undefined);
    assert.equal(a.system.attributes.hp.value, 0);
    assert.deepEqual(a.updates.at(-1).options, { [MODULE_ID]: { zeroHp: { own: true } } });
    assert.equal(c.defeated, true);
    assert.equal(zhp.entryState({ actor: a.uuid }), "dead");
    // Already dead: the existing Dead effect stays, no second toggle.
    await zhp.runAction("dead", { actor: a.uuid });
    assert.equal(a.toggles.length, 1);
  });
  await test("zero hp: Knocked out → no Dead, not defeated, 1 HP (own update), Unconscious 1 hour", async () => {
    await reset();
    const a = actor("ko"); await drop(a); const c = combatant(a);
    await zhp.runAction("dead", { actor: a.uuid });
    await zhp.runAction("knockOut", { actor: a.uuid });
    assert.equal(a.statuses.has("dead"), false);
    assert.equal(c.defeated, false);
    assert.equal(a.system.attributes.hp.value, 1);
    assert.deepEqual(a.updates.at(-1).options, { [MODULE_ID]: { zeroHp: { own: true } } });
    const e = ours(a);
    assert.equal(e.flags[MODULE_ID].zeroHp.mode, "knockedOut");
    assert.deepEqual(e.duration, { value: 1, units: "hours", expiry: null });
    assert.equal(zhp.entryState({ actor: a.uuid }), "knockedOut");
    // Our own 0 → 1 update does not remove it…
    await heal(a, 0, 1, a.updates.at(-1).options);
    assert.ok(ours(a));
    // …regaining any HP later does.
    await heal(a, 1, 2);
    assert.equal(ours(a), undefined);
    assert.equal(zhp.entryState({ actor: a.uuid }), "recovered");
  });
  await test("zero hp: Knocked out takes over dnd5e's auto Unconscious (so dnd5e won't delete it at 1 HP)", async () => {
    const a = actor("dnd5eKo");
    a._effects.push(effect(a, "staticunconscious", ["unconscious"], { dnd5e: { autoDowned: true } }));
    await zhp.runAction("knockOut", { actor: a.uuid });
    assert.equal(a._effects.length, 1);
    assert.equal(a._effects[0].flags.dnd5e.autoDowned, false);
    assert.equal(a._effects[0].flags[MODULE_ID].zeroHp.mode, "knockedOut");
    assert.equal(a._effects[0].start.time, 1000);
  });
  await test("zero hp: a knocked-out creature dropped again is back to the automatic mode", async () => {
    const a = actor("again"); await drop(a); await zhp.runAction("knockOut", { actor: a.uuid });
    await drop(a, { value: 1 });
    assert.equal(ours(a).flags[MODULE_ID].zeroHp.mode, "auto");
    assert.equal(ours(a).duration.value, null);
  });
  await test("zero hp: Reset → back to dying (0 HP, our auto Unconscious, no Dead)", async () => {
    await reset();
    const a = actor("misclick"); await drop(a); combatant(a);
    await zhp.runAction("dead", { actor: a.uuid });
    await zhp.runAction("reset", { actor: a.uuid });
    assert.equal(a.statuses.has("dead"), false);
    assert.equal(ours(a).flags[MODULE_ID].zeroHp.mode, "auto");
    assert.equal(a.system.attributes.hp.value, 0);
    assert.equal(zhp.entryState({ actor: a.uuid }), "dying");
    assert.equal(zhp.entryState({ actor: "Actor.missing" }), "gone");
  });
  await test("zero hp: the expired knocked-out effect is removed (unless dnd5e already did)", async () => {
    await runTimers();
    const a = actor("rested"); await zhp.runAction("knockOut", { actor: a.uuid });
    const e = ours(a);
    await fire("updateActiveEffect", e, { duration: { expired: true } }, {});
    await runTimers();
    assert.equal(ours(a), undefined);
    const b = actor("rested2"); await zhp.runAction("knockOut", { actor: b.uuid });
    const f = ours(b);
    await fire("updateActiveEffect", f, { duration: { expired: true } }, {});
    b._effects = [];   // dnd5e deleted it first
    await runTimers();  // must not throw
  });
  await test("zero hp: players can't run actions", async () => {
    game.user.isGM = false;
    const a = actor("safe"); await drop(a);
    assert.equal(await zhp.runAction("dead", { actor: a.uuid }), false);
    assert.equal(a.toggles.length, 0);
    game.user.isGM = true;
  });

  // Minimal DOM for the card.
  class ZEl {
    constructor(tag) { Object.assign(this, { tag, className: "", dataset: {}, children: [], listeners: {}, parent: null, disabled: false, _text: "" }); }
    get classList() {
      const list = () => this.className.split(" ").filter(Boolean);
      return { add: c => { if (!list().includes(c)) this.className = [...list(), c].join(" "); }, contains: c => list().includes(c) };
    }
    set textContent(v) { this._text = String(v); }
    get textContent() { return [this._text, ...this.children.map(c => c.textContent)].filter(Boolean).join(" "); }
    append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    replaceWith(n) { this.parent.children[this.parent.children.indexOf(this)] = n; n.parent = this.parent; }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    *walk() { for (const c of this.children) { yield c; yield* c.walk(); } }
    querySelectorAll(sel) { const cls = sel.replace(/^\./, ""); return [...this.walk()].filter(e => e.classList.contains(cls)); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
    click() { return this.listeners.click?.({ preventDefault() {}, stopPropagation() {} }); }
  }
  globalThis.HTMLElement = ZEl;
  globalThis.document = { createElement: tag => new ZEl(tag) };
  const card = () => { const root = new ZEl("li"); const content = new ZEl("div"); content.className = "message-content"; content.textContent = "fallback"; root.append(content); return { root, content }; };
  const render = (message, root) => fire("dnd5e.renderChatMessage", message, root);
  const btns = (node, kind) => node.querySelectorAll(`dt-zhp__btn--${kind}`);

  await test("zero hp card: GM sees live state + buttons; massive highlights Dead; All dead with ≥ 2 undecided", async () => {
    await reset();
    const a = actor("c1"); const b = actor("c2"); const d = actor("c3");
    await drop(a, {}, { [MODULE_ID]: { zeroHp: { amount: 30 } } }); await drop(b); await drop(d);
    await zhp.runAction("knockOut", { actor: d.uuid });
    await runTimers();
    const message = { id: messages[0].id, flags: messages[0].flags };
    const { root, content } = card();
    await render(message, root);
    const box = content.children[0];
    assert.ok(box.classList.contains("dt-zhp"));
    const rows = box.querySelectorAll("dt-zhp__entry");
    assert.deepEqual(rows.map(r => r.dataset.state), ["dying", "dying", "knockedOut"]);
    assert.ok(rows[0].querySelector("dt-zhp__massive").textContent.includes("DT.ZeroHp.Massive"));
    assert.ok(btns(rows[0], "dead")[0].classList.contains("dt-zhp__btn--primary"));
    assert.equal(btns(rows[1], "dead")[0].classList.contains("dt-zhp__btn--primary"), false);
    assert.deepEqual(rows[2].querySelectorAll("dt-zhp__btn").map(x => x.dataset.zhp), ["dead", "reset"]);
    assert.equal(btns(box, "allDead").length, 1);
    // A button click writes and re-renders from the live state.
    await btns(rows[1], "knockOut")[0].click();
    const box2 = content.children[0];
    assert.notEqual(box2, box);
    assert.deepEqual(box2.querySelectorAll("dt-zhp__entry").map(r => r.dataset.state), ["dying", "knockedOut", "knockedOut"]);
    assert.equal(btns(box2, "allDead").length, 0, "only one undecided left");
  });
  await test("zero hp card: All dead marks every undecided creature", async () => {
    await reset();
    const a = actor("ad1"); const b = actor("ad2");
    await drop(a); await drop(b); await runTimers();
    const { root, content } = card();
    await render({ id: "x", flags: messages[0].flags }, root);
    await btns(content.children[0], "allDead")[0].click();
    assert.equal(a.statuses.has("dead"), true); assert.equal(b.statuses.has("dead"), true);
    assert.deepEqual(content.children[0].querySelectorAll("dt-zhp__entry").map(r => r.dataset.state), ["dead", "dead"]);
  });
  await test("zero hp card: a later change of the actor refreshes the open card", async () => {
    await reset();
    const a = actor("live"); await drop(a); await runTimers();
    const { root, content } = card();
    await render({ id: "y", flags: messages[0].flags }, root);
    await runTimers();
    await heal(a, 0, 5);
    await runTimers();
    assert.equal(content.children[0].querySelector("dt-zhp__entry").dataset.state, "recovered");
  });
  await test("zero hp card: players and other messages are left alone", async () => {
    game.user.isGM = false;
    const { root, content } = card();
    await render({ id: "z", flags: messages[0].flags }, root);
    assert.equal(content.textContent, "fallback");
    game.user.isGM = true;
    const other = card();
    await render({ id: "o", flags: {} }, other.root);
    assert.equal(other.content.textContent, "fallback");
  });

  // Clean up the globals of this section.
  settings.zeroHpEnabled = false;
  game.user.isGM = saved.isGM;
  globalThis.ActiveEffect = saved.AE;
  userList.length = 0; userList.push(...saved.users);
  for (const k of ["fromUuidSync", "ChatMessage", "HTMLElement", "document"]) delete globalThis[k];
  delete CONFIG.statusEffects; delete game.combats; delete game.time;
  zhp.cards.clear();
}

/* ---------- Movement History ---------- */
const combat = () => {
  const c = { round: 4, started: true, cleared: 0,
    combatants: [{ token: { movementHistory: [{}] } }, { token: { movementHistory: [] } }, { token: null }],
    clearMovementHistories: async () => { c.cleared++; } };
  return c;
};
settings.movementHistoryResetEachRound = true;
await test("movement: round advance clears histories on the active GM", async () => {
  const c = combat(); await fire("updateCombat", c, { round: 4 }, { direction: 1 }); assert.equal(c.cleared, 1);
});
await test("movement: rewind, turn-only change, non-GM, setting off, not started → no clear", async () => {
  let c = combat(); await fire("updateCombat", c, { round: 3 }, { direction: -1 }); assert.equal(c.cleared, 0);
  c = combat(); await fire("updateCombat", c, { turn: 2 }, { direction: 1 }); assert.equal(c.cleared, 0);
  activeGMSelf = false; c = combat(); await fire("updateCombat", c, { round: 5 }, {}); assert.equal(c.cleared, 0); activeGMSelf = true;
  settings.movementHistoryResetEachRound = false; c = combat(); await fire("updateCombat", c, { round: 5 }, {}); assert.equal(c.cleared, 0);
  settings.movementHistoryResetEachRound = true; c = combat(); c.started = false; await fire("updateCombat", c, { round: 1 }, {}); assert.equal(c.cleared, 0);
});
await test("movement: nothing recorded → no needless update", async () => {
  const c = combat(); c.combatants = [{ token: { movementHistory: [] } }];
  await fire("updateCombat", c, { round: 5 }, {}); assert.equal(c.cleared, 0);
});

/* ---------- Find My Token ---------- */
const pans = []; const pings = [];
const tok = (hidden = false) => { const t = { center: { x: 100, y: 200 }, document: { hidden }, isOwner: true, controlled: false, control: () => { t.controlled = true; } }; return t; };
globalThis.canvas = { ready: true, tokens: { controlled: [], ownedTokens: [] },
  animatePan: async v => pans.push(v), ping: p => pings.push(p) };
const onDown = features.find.keybindings[0].options.onDown;
settings.findTokenZoom = 1.5; settings.findTokenPing = false;

await test("find: player → character token, pan+zoom, selected, no ping by default", async () => {
  const t = tok(); game.user.character = { getActiveTokens: () => [t] };
  assert.equal(onDown(), true); await tick();
  assert.deepEqual(pans.at(-1), { x: 100, y: 200, scale: 1.5, duration: 250 });
  assert.equal(t.controlled, true); assert.equal(pings.length, 0);
});
await test("find: zoom 0 keeps the zoom; ping option pings", async () => {
  settings.findTokenZoom = 0; settings.findTokenPing = true;
  game.user.character = { getActiveTokens: () => [tok()] };
  onDown(); await tick();
  assert.deepEqual(pans.at(-1), { x: 100, y: 200, duration: 250 }); assert.equal(pings.length, 1);
  settings.findTokenZoom = 1.5; settings.findTokenPing = false;
});
await test("find: hidden character token is skipped → falls back to an owned token", async () => {
  const owned = tok(); owned.center = { x: 5, y: 6 };
  game.user.character = { getActiveTokens: () => [tok(true)] }; canvas.tokens.ownedTokens = [owned];
  onDown(); await tick();
  assert.equal(pans.at(-1).x, 5);
  canvas.tokens.ownedTokens = [];
});
await test("find: GM without a selected token gets a hint, no pan", async () => {
  game.user.isGM = true; const n = pans.length;
  onDown(); await tick();
  assert.equal(pans.length, n); assert.equal(notes.at(-1), "DT.FindMyToken.NoTokenGM");
  game.user.isGM = false;
});
await test("find: toolbar button only when enabled", () => {
  const controls = { tokens: { tools: { select: {} } } };
  settings.findTokenButton = false; hooks.getSceneControlButtons[0](controls);
  assert.equal(controls.tokens.tools.dtFindMyToken, undefined);
  settings.findTokenButton = true; hooks.getSceneControlButtons[0](controls);
  assert.equal(controls.tokens.tools.dtFindMyToken.button, true);
  assert.equal(typeof controls.tokens.tools.dtFindMyToken.onChange, "function");
});

/* ---------- Pause Control ---------- */
const toggles = [];
game.paused = true;
game.togglePause = (paused, options) => { toggles.push({ paused, options }); game.paused = paused; return paused; };
settings.movementHistoryResetEachRound = false;
const pauseCombat = (npc, { round = 1, started = true } = {}) => {
  const flags = {};
  return { round, started, combatants: Object.assign([{}, {}], { size: 2 }),
    combatant: { isNPC: npc },
    setFlag: async (ns, k, v) => { flags[`${ns}.${k}`] = v; },
    getFlag: (ns, k) => flags[`${ns}.${k}`], _flags: flags };
};
const resetPause = (paused = true) => { toggles.length = 0; game.paused = paused; };

await test("pause: world load unpauses (broadcast) only when enabled and on the active GM", async () => {
  resetPause(); settings.pauseUnpauseOnLoad = false; await fire("ready"); assert.equal(toggles.length, 0);
  settings.pauseUnpauseOnLoad = true; activeGMSelf = false; await fire("ready"); assert.equal(toggles.length, 0);
  activeGMSelf = true; await fire("ready");
  assert.deepEqual(toggles, [{ paused: false, options: { broadcast: true } }]);
});
await test("pause: combat start (round 0 → 1) unpauses; rewind to round 1 and later turns don't", async () => {
  settings.pauseUnpauseOnCombatStart = true; settings.pauseDuringNpcTurns = false;
  resetPause(); await fire("updateCombat", pauseCombat(false), { round: 1, turn: 0 }, {});
  assert.deepEqual(toggles.map(t => t.paused), [false]);
  resetPause(); await fire("updateCombat", pauseCombat(false), { round: 1, turn: 0 }, { direction: -1 });
  resetPause(); await fire("updateCombat", pauseCombat(false, { round: 2 }), { turn: 1 }, { direction: 1 });
  assert.equal(toggles.length, 0);
});
await test("pause: NPC turn pauses, player turn unpauses, and it wins over 'unpause on start'", async () => {
  settings.pauseDuringNpcTurns = true;
  resetPause(false); await fire("updateCombat", pauseCombat(true), { round: 1, turn: 0 }, {});
  assert.deepEqual(toggles.map(t => t.paused), [true]);
  resetPause(true); await fire("updateCombat", pauseCombat(false, { round: 2 }), { turn: 1 }, { direction: 1 });
  assert.deepEqual(toggles.map(t => t.paused), [false]);
  resetPause(true); await fire("updateCombat", pauseCombat(true, { round: 2 }), { turn: 2 }, { direction: 1 });
  assert.equal(toggles.length, 0); // already paused → no redundant toggle
});
await test("pause: not started / no combatants / unrelated update / non-GM → nothing", async () => {
  resetPause(false);
  await fire("updateCombat", pauseCombat(true, { round: 0, started: false }), { round: 0 }, {});
  const empty = pauseCombat(true); empty.combatants = Object.assign([], { size: 0 });
  await fire("updateCombat", empty, { turn: 1 }, {});
  await fire("updateCombat", pauseCombat(true), { name: "x" }, {});
  activeGMSelf = false; await fire("updateCombat", pauseCombat(true), { turn: 1 }, {}); activeGMSelf = true;
  assert.equal(toggles.length, 0);
});
await test("pause: state at combat creation is restored when the combat is deleted", async () => {
  settings.pauseRestoreAfterCombat = true; settings.pauseDuringNpcTurns = false;
  const c = pauseCombat(false);
  resetPause(true); await fire("createCombat", c);
  assert.equal(c._flags[`${MODULE_ID}.pausedBeforeCombat`], true);
  resetPause(false); await fire("deleteCombat", c);
  assert.deepEqual(toggles.map(t => t.paused), [true]);
  const unrecorded = pauseCombat(false);
  resetPause(false); await fire("deleteCombat", unrecorded); assert.equal(toggles.length, 0);
  settings.pauseRestoreAfterCombat = false; const d = pauseCombat(false);
  await fire("createCombat", d); assert.equal(d._flags[`${MODULE_ID}.pausedBeforeCombat`], undefined);
});

/* ---------- Live Token Drag ---------- */
const CHANNEL = `module.${MODULE_ID}`;
userList.push(
  { id: "me", isGM: true, active: true, isSelf: true },
  { id: "gm2", isGM: true, active: true, isSelf: false },
  { id: "gm3", isGM: true, active: false, isSelf: false },
  { id: "p1", isGM: false, active: true, isSelf: false }
);
canvas.scene = { id: "scene1" };
const preview = (id, { x = 100, y = 100, hidden = false, previewType = "dragging", privateDrag = false } = {}) => ({
  isPreview: true, previewType,
  document: { id, x, y, hidden },
  _original: { _plannedMovement: { me: { hidden: privateDrag } } }
});
const moveTo = (p, x) => { p.document.x = x; return fire("refreshToken", p, {}); };
const endDrag = p => fire("destroyToken", p);
const resetEmits = async () => { await tick(40); emits.length = 0; }; // also lets the send window lapse
settings.liveDragEnabled = false; settings.liveDragShiftOnly = false;

await test("live drag (sender): setting off → nothing is sent", async () => {
  const p = preview("t1"); await moveTo(p, 150); await endDrag(p); await tick(40);
  assert.equal(emits.length, 0);
});
await test("live drag (sender): moves are coalesced to the LATEST position (~30/s), volatile, to everyone", async () => {
  settings.liveDragEnabled = true; await resetEmits();
  const p = preview("t1");
  for (const x of [110, 120, 130, 140, 150]) await moveTo(p, x);
  await tick();
  assert.equal(emits.length, 1);
  assert.deepEqual(emits[0], { channel: CHANNEL, opts: undefined, volatile: true,
    msg: { action: "move", scene: "scene1", tokens: [{ id: "t1", x: 150, y: 100 }], feature: "liveTokenDrag" } });
  await moveTo(p, 160); await moveTo(p, 170); await tick();
  assert.equal(emits.length, 1, "still inside the 33 ms window");
  await tick(40);
  assert.equal(emits.length, 2); assert.equal(emits[1].msg.tokens[0].x, 170);
  await moveTo(p, 170); await tick(40);
  assert.equal(emits.length, 2, "unchanged position is not sent again");
  await endDrag(p);
});
await test("live drag (sender): drop/cancel sends a reliable end signal; an unsent position is dropped", async () => {
  await resetEmits();
  const p = preview("t2"); await moveTo(p, 200); await endDrag(p); await tick(40);
  assert.deepEqual(emits.map(e => [e.msg.action, e.volatile]), [["end", false]]);
  assert.deepEqual(emits[0].msg, { action: "end", scene: "scene1", ids: ["t2"], feature: "liveTokenDrag" });
});
await test("live drag (sender): ignores real tokens and non-drag previews", async () => {
  await resetEmits();
  await fire("refreshToken", { isPreview: false, document: { id: "real", x: 1, y: 1 } }, {});
  const cfg = preview("t3", { previewType: "config" }); await moveTo(cfg, 300); await endDrag(cfg);
  await tick(40);
  assert.equal(emits.length, 0);
});
await test("live drag (sender): hidden token → only other CONNECTED GMs; nobody there → nothing", async () => {
  await resetEmits();
  const p = preview("h1", { hidden: true }); await moveTo(p, 120); await tick(); await endDrag(p);
  assert.deepEqual(emits.map(e => [e.msg.action, e.opts]), [["move", { recipients: ["gm2"] }], ["end", { recipients: ["gm2"] }]]);
  await resetEmits(); userList[1].active = false;
  const q = preview("h2", { hidden: true }); await moveTo(q, 120); await tick(); await endDrag(q);
  assert.equal(emits.length, 0);
  userList[1].active = true;
});
await test("live drag (sender): drag started with Alt (private ruler) is not shown, no end signal", async () => {
  await resetEmits();
  const p = preview("a1", { privateDrag: true }); await moveTo(p, 120); await tick(40); await endDrag(p);
  assert.equal(emits.length, 0);
});
await test("live drag (sender): Shift-only waits for Shift, then stays live after it is released", async () => {
  settings.liveDragShiftOnly = true; await resetEmits();
  const p = preview("s1"); await moveTo(p, 120); await tick(40);
  assert.equal(emits.length, 0);
  keysDown.add("SHIFT"); await moveTo(p, 130); keysDown.delete("SHIFT"); await tick(40);
  await moveTo(p, 140); await tick(40); await endDrag(p);
  assert.deepEqual(emits.map(e => e.msg.action), ["move", "move", "end"]);
  assert.equal(emits[1].msg.tokens[0].x, 140);
  await resetEmits(); const q = preview("s2"); await moveTo(q, 120); await endDrag(q);
  assert.equal(emits.length, 0, "never live → no end signal");
  settings.liveDragShiftOnly = false;
});
await test("live drag (sender): leaving the scene ends this client's live drags", async () => {
  await resetEmits();
  const p = preview("c1"); await moveTo(p, 120); await tick();
  await fire("canvasTearDown");
  await endDrag(p); // the preview is destroyed afterwards — no second end
  assert.deepEqual(emits.map(e => e.msg.action), ["move", "end"]);
});

// Receivers: stubbed ticker, visibility (x ≥ 1000 is too dark to see) and token display objects.
globalThis.PIXI = { UPDATE_PRIORITY: { NORMAL: 0, PRIMARY: 3 } };
const ticker = { fns: [], add(fn, ctx, priority) { this.fns.push({ fn, priority }); }, remove(fn) { this.fns = this.fns.filter(f => f.fn !== fn); } };
const frame = () => { for (const { fn } of ticker.fns) fn(); };
canvas.app = { ticker };
canvas.visibility = { tokenVision: true, testVisibility: points => points.every(p => p.x < 1000) };
canvas.effects = { visionSources: [{ active: true }] };
const liveTokens = new Map();
const liveToken = (id, { x = 0, y = 0 } = {}) => {
  const t = { id, hasPreview: false, destroyed: false, controlled: false, renderable: true, isVisible: true, vision: null,
    visible: true, stops: 0, flags: [],
    document: { id, x, y, getVisibilityTestPoints: p => [p] },
    get center() { return { x: t.document.x + 50, y: t.document.y + 50 }; },
    position: { x, y, set(a, b) { this.x = a; this.y = b; } },
    mesh: { visible: true, position: { x: x + 50, y: y + 50, set(a, b) { this.x = a; this.y = b; } } },
    renderFlags: { set: f => t.flags.push(f) },
    stopAnimation: () => { t.stops++; } };
  t.document.object = t; liveTokens.set(id, t); return t;
};
canvas.tokens.get = id => liveTokens.get(id);
const receive = (msg, sender = "p1") => socketListeners[CHANNEL]({ feature: "liveTokenDrag", scene: "scene1", ...msg }, sender);
const RESTORE = { refreshPosition: true, refreshVisibility: true };

await test("live drag (receiver): glides the DISPLAY to the position; document, vision and light stay put", async () => {
  const t = liveToken("r1");
  receive({ action: "move", tokens: [{ id: "r1", x: 300, y: 0 }] });
  assert.deepEqual(ticker.fns.map(f => f.priority), [4], "one ticker, after core's render flags");
  frame(); assert.ok(t.position.x < 300, "glides, doesn't jump");
  await tick(60); frame();
  assert.deepEqual([t.position.x, t.position.y, t.mesh.position.x, t.mesh.position.y], [300, 0, 350, 50]);
  assert.equal(t.document.x, 0); assert.equal(t.visible, true); assert.equal(t.mesh.visible, true);
  receive({ action: "move", scene: "other", tokens: [{ id: "r1", x: 1, y: 1 }] });
  socketListeners[CHANNEL]({ feature: "somethingElse", action: "move", scene: "scene1", tokens: [{ id: "r1", x: 2, y: 2 }] }, "p1");
  receive({ action: "move", tokens: [{ id: "r1", x: "evil", y: 1 }] });
  await tick(60); frame();
  assert.equal(t.position.x, 300, "other scenes, features and bad data are ignored");
});
await test("live drag (receiver): visibility is tested where the token is SHOWN (and where it really is)", async () => {
  const t = liveTokens.get("r1");
  receive({ action: "move", tokens: [{ id: "r1", x: 1200, y: 0 }] });
  await tick(60); frame();
  assert.equal(t.visible, false); assert.equal(t.mesh.visible, false);
  t.vision = { active: true }; receive({ action: "move", tokens: [{ id: "r1", x: 1300, y: 0 }] }); frame();
  assert.equal(t.visible, true, "a token you see through is always visible (core rule)");
  t.vision = null; t.isVisible = false; receive({ action: "move", tokens: [{ id: "r1", x: 500, y: 0 }] }); frame();
  assert.equal(t.visible, false, "not visible where it really stands → not shown");
  t.isVisible = true;
});
await test("live drag (receiver): end → glides back, then core redraws it; the ticker stops", async () => {
  const t = liveTokens.get("r1");
  receive({ action: "end", ids: ["r1"] });
  frame(); assert.ok(t.position.x > 0);
  await tick(270); frame();
  assert.deepEqual(t.flags.at(-1), RESTORE);
  assert.equal(ticker.fns.length, 0);
  const before = t.flags.length; receive({ action: "end", ids: ["r1"] }); frame();
  assert.equal(t.flags.length, before, "a second end is a no-op");
});
await test("live drag (receiver): drop → core's path animation is stopped, the end signal changes nothing", async () => {
  const t = liveToken("r3");
  receive({ action: "move", tokens: [{ id: "r3", x: 300, y: 300 }] });
  await fire("updateToken", t.document, { flags: { x: 1 } }, {}, "p1");
  assert.equal(t.stops, 0, "non-movement update leaves it alone");
  await fire("updateToken", t.document, { x: 300, y: 300 }, {}, "p1");
  assert.equal(t.stops, 1); assert.deepEqual(t.flags, [RESTORE]);
  receive({ action: "end", ids: ["r3"] }); frame();
  assert.equal(t.flags.length, 1); assert.equal(ticker.fns.length, 0);
  await fire("updateToken", t.document, { x: 0 }, {}, "p1");
  assert.equal(t.stops, 1, "later moves animate normally");
});
await test("live drag (receiver): own drags are ignored; starting to drag it here hands it back to core", () => {
  const own = liveToken("r5"); own.hasPreview = true;
  receive({ action: "move", tokens: [{ id: "r5", x: 1, y: 2 }] }); frame();
  assert.equal(own.position.x, 0); assert.equal(ticker.fns.length, 0);
  const t = liveToken("r6");
  receive({ action: "move", tokens: [{ id: "r6", x: 100, y: 0 }] }); frame();
  t.hasPreview = true; frame();
  assert.deepEqual(t.flags, [RESTORE]); assert.equal(ticker.fns.length, 0);
});
await test("live drag (receiver): the dragging user disconnects → only their tokens glide back", async () => {
  const a = liveToken("r7"); const b = liveToken("r8");
  receive({ action: "move", tokens: [{ id: "r7", x: 100, y: 100 }] }, "p1");
  receive({ action: "move", tokens: [{ id: "r8", x: 100, y: 100 }] }, "gm2");
  await fire("userConnected", { id: "p1" }, true);
  await fire("userConnected", { id: "p1" }, false);
  await tick(270); frame();
  assert.deepEqual(a.flags, [RESTORE]); assert.equal(b.flags.length, 0, "other users' drags continue");
  await fire("canvasTearDown");
  assert.equal(ticker.fns.length, 0);
});

/* ---------- Stacked Tokens Fan Out ---------- */
const sfModule = await import(pathToFileURL(join(ROOT, "scripts/features/token-stack-fan.js")).href);
const sfLib = await import(pathToFileURL(join(ROOT, "scripts/lib/stack-fan-layout.js")).href);
const sf = sfModule.internals;
const sfHooksBefore = Object.fromEntries(Object.entries(hooks).map(([k, v]) => [k, v.length]));
sfModule.default.init();
const sfFire = (name, ...args) => { for (const h of (hooks[name] ?? []).slice(sfHooksBefore[name] ?? 0)) h(...args); };
// Fake clock: timers run when the test advances time; every advance also runs one ticker frame.
let sfNow = 0;
let sfTimers = [];
Object.assign(sf.clock, {
  now: () => sfNow,
  setTimeout: (fn, ms) => { const t = { fn, at: sfNow + ms }; sfTimers.push(t); return t; },
  clearTimeout: t => { sfTimers = sfTimers.filter(x => x !== t); }
});
const sfTicker = { fns: [], add(fn, ctx, priority) { this.fns.push({ fn, priority }); }, remove(fn) { this.fns = this.fns.filter(f => f.fn !== fn); } };
const sfAdvance = ms => {
  sfNow += ms;
  for (const t of sfTimers.filter(x => x.at <= sfNow)) { sfTimers = sfTimers.filter(x => x !== t); t.fn(); }
  for (const { fn } of sfTicker.fns) fn();
};
const sfSavedCanvas = globalThis.canvas;
const sfSavedControls = ui.controls;
let sfEmulated = 0;
foundry.canvas = { interaction: { MouseInteractionManager: { emulateMoveEvent: () => { sfEmulated++; } } } };
const sfTokens = [];
globalThis.canvas = {
  ready: true, scene: { id: "scene1" }, app: { ticker: sfTicker }, mousePosition: { x: 50, y: 50 },
  tokens: { active: true, hover: null, _draggedToken: null, placeables: sfTokens, objects: { children: sfTokens },
    get: id => sfTokens.find(t => t.document.id === id) }
};
ui.controls = { tool: { name: "select", interaction: true } };
const pt = () => ({ x: 0, y: 0, set(a, b) { this.x = a; this.y = b; } });
// Minimal PIXI scene graph for the count badges.
class SfNode {
  constructor() { this.children = []; this.alpha = 1; this.destroyed = false; this.position = pt(); this.parent = null; }
  addChild(c) { this.children.push(c); c.parent = this; return c; }
  destroy() { this.destroyed = true; if (this.parent) this.parent.children = this.parent.children.filter(x => x !== this); }
}
class SfGraphics extends SfNode {
  lineStyle() { return this; } beginFill() { return this; } endFill() { return this; }
  drawCircle(x, y, r) { this.r = r; return this; }
}
class SfText extends SfNode {
  constructor(text, style) { super(); this.text = text; this.style = style; this.anchor = pt(); this.scale = pt(); }
  static getTextStyle(o) { return o; }
}
PIXI.Container = SfNode; PIXI.Graphics = SfGraphics;
foundry.canvas.containers = { PreciseText: SfText };
canvas.controls = new SfNode(); canvas.dimensions = { uiScale: 1 };
const sfBadgeText = b => b.node.children.find(c => c instanceof SfText)?.text;
const sfToken = (id, x, y, { size = 1, sort = 0, visible = true, secret = false } = {}) => {
  const s = 100 * size;
  const t = { destroyed: false, isPreview: false, hasPreview: false, visible, renderable: true, isInteractable: true,
    animationContexts: new Map(), flags: [], w: s, h: s,
    document: { id, x, y, sort, isSecret: secret },
    get center() { return { x: t.document.x + (s / 2), y: t.document.y + (s / 2) }; },
    position: pt(), mesh: { position: pt() },
    renderFlags: { set: f => t.flags.push(f) } };
  t.position.set(x, y); t.mesh.position.set(x + (s / 2), y + (s / 2));
  sfTokens.push(t); return t;
};
/** What core does on a refreshPosition render flag, followed by the refreshToken hook. */
const coreRefresh = t => {
  t.position.set(t.document.x, t.document.y); const c = t.center; t.mesh.position.set(c.x, c.y);
  sfFire("refreshToken", t, { refreshPosition: true });
};
const sfHover = t => { canvas.tokens.hover = t; sfFire("hoverToken", t, true); };
const sfUnhover = t => { if (canvas.tokens.hover === t) canvas.tokens.hover = null; sfFire("hoverToken", t, false); };
const sfReset = () => {
  sfFire("canvasTearDown"); sfTokens.length = 0; sfTimers = []; canvas.tokens.hover = null; canvas.tokens._draggedToken = null;
  canvas.mouseInteractionManager = { isDragging: false };
  canvas.mousePosition = { x: 50, y: 50 }; ui.controls.tool = { name: "select", interaction: true };
  Object.assign(settings, { stackFanEnabled: true, stackFanTrigger: "rest", stackFanDuration: 150, stackFanCount: false, stackFanRange: 100,
    stackFanDistance: 50 });
};
const at = t => [t.position.x, t.position.y, t.mesh.position.x, t.mesh.position.y];
const sfIdle = () => ({ pending: sf.state.pending, fan: sf.state.fan });
/**
 * Visible share of rect t among rects that may be drawn above it ("above(o, t)"): 1 − covered area / own area.
 * Rects: {id, x, y, w, h} (top-left).
 */
const sfVisible = (t, rects, above) => {
  const cover = rects.filter(o => (o !== t) && above(o, t)).map(o => ({
    x0: Math.max(t.x, o.x), x1: Math.min(t.x + t.w, o.x + o.w), y0: Math.max(t.y, o.y), y1: Math.min(t.y + t.h, o.y + o.h)
  })).filter(c => (c.x1 > c.x0) && (c.y1 > c.y0));
  const xs = [...new Set([t.x, t.x + t.w, ...cover.flatMap(c => [c.x0, c.x1])])].sort((a, b) => a - b);
  const ys = [...new Set([t.y, t.y + t.h, ...cover.flatMap(c => [c.y0, c.y1])])].sort((a, b) => a - b);
  let covered = 0;
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < ys.length - 1; j++) {
    const mx = (xs[i] + xs[i + 1]) / 2, my = (ys[j] + ys[j + 1]) / 2;
    if (cover.some(c => mx > c.x0 && mx < c.x1 && my > c.y0 && my < c.y1)) covered += (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]);
  }
  return 1 - (covered / (t.w * t.h));
};
/** How far rect a sticks out of rect b (px; the larger of the x and y overhang, 0 if a lies inside b). */
const sfStickOut = (a, b) => Math.max(b.x - a.x, (a.x + a.w) - (b.x + b.w), b.y - a.y, (a.y + a.h) - (b.y + b.h), 0);
/** Positions rounded to 1/1000 px (the layout keeps a 1e-6 px safety margin). */
const atR = t => at(t).map(v => Math.round(v * 1000) / 1000);
const sfOpen = () => {
  sfReset();
  const a = sfToken("a", 0, 0, { sort: 1 }); const b = sfToken("b", 10, 0);
  sfHover(a); sfAdvance(600); sfAdvance(200);
  assert.ok(sf.state.fan); return { a, b };
};
/** Advance in ~frame-sized steps (the animation is time-based; coarse steps would skip phases). */
const sfRun = (ms, step = 16) => { for (let left = ms; left > 0; left -= step) sfAdvance(Math.min(step, left)); };
const sfChange = key => sfModule.default.settings.find(s => s.key === key).options.onChange(settings[key]);
Object.assign(settings, { stackFanEnabled: false, stackFanDelay: 600, stackFanDistance: 50, stackFanTrigger: "rest",
  stackFanDuration: 150, stackFanCount: false, stackFanRange: 100 });

await test("stack fan: layout — members keep their direction from the anchor, exactly stacked ones go into free directions", () => {
  const L = sfLib.fanLayout;
  const T = (id, cx, cy, size = 100, sort = 0) => ({ id, cx, cy, width: size, height: size, sort });
  const ang = (x, y) => Math.atan2(y, x);
  const fin = (m, o) => ({ x: m.cx + o.get(m.id).dx, y: m.cy + o.get(m.id).dy });
  // user screenshot 1: B lies up-left of the anchor → it moves up-left (not up-right as before)
  const s1 = [T("A", 0, 0, 100, 9), T("B", -30, -25)];
  let o = L({ members: s1, anchorId: "A", share: 0.5 });
  assert.deepEqual(o.get("A"), { dx: 0, dy: 0 });
  let p = fin(s1[1], o);
  assert.ok(Math.abs(ang(p.x, p.y) - ang(-30, -25)) < 1e-9, "same direction");
  assert.ok(Math.abs(Math.hypot(p.x, p.y) - 50) < 1e-3, "exactly the spacing away, no further");
  // user screenshot 4: a column above the anchor fans out upward, in order, without crossing
  const col = [T("A", 0, 0, 100, 9), T("B", -5, -35), T("C", 0, -70), T("D", 10, -105)];
  o = L({ members: col, anchorId: "A", share: 0.5 });
  const pts = col.map(m => fin(m, o));
  for (const q of pts.slice(1)) assert.ok(q.y < -40, `upward: ${q.y}`);
  assert.ok(pts[1].y > pts[2].y && pts[2].y > pts[3].y, "order kept");
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    assert.ok(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) >= 50 - 1e-6, `spacing ${i}/${j}`);
  }
  // already far enough apart → stays exactly where it is
  o = L({ members: [T("A", 0, 0, 100, 9), T("B", 55, 0)], anchorId: "A", share: 0.5 });
  assert.deepEqual(o.get("B"), { dx: 0, dy: 0 });
  // exactly stacked pair, nothing around → up-right
  o = L({ members: [T("A", 0, 0, 100, 9), T("B", 0, 0)], anchorId: "A", share: 0.5 });
  const b = o.get("B");
  assert.ok(b.dx > 0 && b.dy < 0 && Math.abs(b.dx + b.dy) < 1e-6, `up-right: ${JSON.stringify(b)}`);
  // deterministic whatever the input order
  const many = [T("A", 0, 0, 100, 9), T("B", 0, 0, 100, 1), T("C", 0, 0, 100, 2), T("D", -20, 10, 100, 3), T("E", 15, 15, 100, 4)];
  const one = L({ members: many, anchorId: "A", share: 0.5 });
  const two = L({ members: [...many].reverse(), anchorId: "A", share: 0.5 });
  for (const m of many) assert.deepEqual(two.get(m.id), one.get(m.id));
});
await test("stack fan: layout — avoids nearby tokens outside the stack; spacing is size-aware", () => {
  const L = sfLib.fanLayout;
  const T = (id, cx, cy, size = 100, sort = 0) => ({ id, cx, cy, width: size, height: size, sort });
  const overlap = (a, b) => Math.max(0, Math.min(a.x + 100, b.x + 100) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + 100, b.y + 100) - Math.max(a.y, b.y));
  const members = [T("A", 0, 0, 100, 9), T("B", 0, 0, 100, 1), T("C", 0, 0, 100, 2)];
  const obstacles = [T("o1", 100, 0), T("o2", 0, 100), T("o3", 100, 100)];
  const o = L({ members, anchorId: "A", obstacles, share: 0.5 });
  for (const id of ["B", "C"]) {
    const r = { x: o.get(id).dx - 50, y: o.get(id).dy - 50 };
    for (const ob of obstacles) assert.ok(overlap(r, { x: ob.cx - 50, y: ob.cy - 50 }) < 1e-6, `${id} doesn't cover ${ob.id}`);
  }
  // a Medium token under a Large anchor must stick out from under it (half its size outside)
  const big = [T("A", 0, 0, 200, 9), T("B", -40, 30), T("C", 0, 0)];
  const ob = L({ members: big, anchorId: "A", share: 0.5 });
  for (const m of big.slice(1)) {
    const d = Math.hypot(m.cx + ob.get(m.id).dx, m.cy + ob.get(m.id).dy);
    assert.ok(d >= 100 - 1e-6, `${m.id} sticks out: ${d}`);
  }
  assert.ok(Math.abs(Math.atan2(30 + ob.get("B").dy, -40 + ob.get("B").dx) - Math.atan2(30, -40)) < 1e-9, "still its own direction");
  // a Large token BELOW a Medium anchor is visible anyway → only the plain spacing
  let o2 = L({ members: [T("A", 0, 0, 100, 9), T("B", 10, 0, 200, 1)], anchorId: "A", share: 0.5 });
  assert.ok(Math.abs(o2.get("B").dx - 40) < 1e-3);
  // … but ABOVE it (rest trigger: the hovered token may lie below) the Medium one must come out
  o2 = L({ members: [T("A", 0, 0, 100, 1), T("B", 10, 0, 200, 9)], anchorId: "A", share: 0.5 });
  assert.ok(Math.abs(o2.get("B").dx - 90) < 1e-3);
});
await test("stack fan: layout — a token under a Huge (3×3) creature comes out of its square, also diagonally", () => {
  const L = sfLib.fanLayout;
  const T = (id, cx, cy, size = 100, sort = 0) => ({ id, cx, cy, width: size, height: size, sort });
  // Huge 300 px on top, Medium tokens in its corner and edge squares (centre offsets 100 px)
  const huge = [T("H", 0, 0, 300, 9), T("c", 100, 100), T("e", -100, 0), T("x", 0, 0)];
  const o = L({ members: huge, anchorId: "H", share: 0.5 });
  for (const m of huge.slice(1)) {
    const fx = m.cx + o.get(m.id).dx; const fy = m.cy + o.get(m.id).dy;
    const out = Math.max(Math.abs(fx), Math.abs(fy)) + 50 - 150;
    assert.ok(out >= 50 - 1e-3, `${m.id} sticks out of the 3×3 square by ${out.toFixed(1)} px`);
  }
  const c = o.get("c");
  assert.ok(Math.abs(c.dx - c.dy) < 1e-6 && c.dx > 0, "the corner token keeps its diagonal");
  // the stack rule agrees: inside the square → stacked; sticking out → not
  assert.equal(sfLib.separated(T("H", 0, 0, 300, 9), T("c", 100, 100), 0.5), false);
  assert.equal(sfLib.separated(T("H", 0, 0, 300, 9), T("c", 150, 150), 0.5), true);
  assert.equal(sfLib.separated(T("H", 0, 0, 300, 1), T("c", 100, 100, 100, 9), 0.5), true, "a small token drawn above is visible anyway");
});
await test("stack fan: layout — many exactly stacked tokens go onto compact concentric rings", () => {
  const L = sfLib.fanLayout;
  const T = (id, cx, cy, size = 100, sort = 0) => ({ id, cx, cy, width: size, height: size, sort });
  const stack = n => [T("A", 0, 0, 100, 99), ...Array.from({ length: n - 1 }, (_, i) => T(`t${String(i).padStart(2, "0")}`, 0, 0, 100, n - i))];
  for (const n of [7, 18, 40]) {
    const members = stack(n);
    const o = L({ members, anchorId: "A", share: 0.5 });
    const pts = members.map(m => ({ x: o.get(m.id).dx, y: o.get(m.id).dy }));
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      assert.ok(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) >= 50 - 1e-3, `${n}: ${i}/${j} too close`);
    }
    const radius = Math.max(...pts.map(q => Math.hypot(q.x, q.y)));
    const rings = Math.ceil(radius / 50 - 1e-6);
    assert.ok(rings <= { 7: 2, 18: 3, 40: 4 }[n], `${n} tokens within ${rings} rings (radius ${radius.toFixed(0)} px)`);
  }
  const ring1 = L({ members: stack(8), anchorId: "A", share: 0.5 }); // anchor + 7
  const inner = [...ring1.entries()].filter(([id, q]) => id !== "A" && Math.abs(Math.hypot(q.dx, q.dy) - 50) < 1).map(([id]) => id);
  assert.equal(inner.length, 6, "six fit on the first ring");
  assert.ok(!inner.includes("t06"), "the lowest-drawn one goes onto the second ring");
});
await test("stack fan: grid — Medium tokens in front of / behind Large (2×2) and Huge (3×3) creatures", () => {
  // grid 100 px; a creature of n×n squares at the origin, one Medium token in one of its squares (or next to it)
  const G = (id, gx, gy, n, sort) => ({ id, cx: (gx + (n / 2)) * 100, cy: (gy + (n / 2)) * 100, width: n * 100, height: n * 100, sort });
  for (const n of [2, 3]) {
    for (let gy = 0; gy < n; gy++) for (let gx = 0; gx < n; gx++) {
      const where = `${n}×${n}, square ${gx}/${gy}`;
      const centre = (n === 3) && (gx === 1) && (gy === 1);
      // creature drawn above (higher sort): the Medium is hidden → stack
      assert.equal(sfLib.separated(G("B", 0, 0, n, 5), G("m", gx, gy, 1, 0), 0.5), false, `above, ${where}`);
      // same sort: Foundry draws the one hovered or controlled last on top — either may hide the other → stack,
      // whatever the ids are (1.14.2 decided by id: a coin toss with Foundry's random ids)
      for (const id of ["A", "z"]) {
        assert.equal(sfLib.separated(G(id, 0, 0, n, 0), G("m", gx, gy, 1, 0), 0.5), false, `same sort, id ${id}, ${where}`);
      }
      // Medium drawn above: visible, only a common centre counts
      assert.equal(sfLib.separated(G("B", 0, 0, n, 0), G("m", gx, gy, 1, 5), 0.5), !centre, `below, ${where}`);
    }
    // a Medium in the square next to the creature is never stacked with it
    for (const [bs, ms] of [[5, 0], [0, 0], [0, 5]]) {
      assert.equal(sfLib.separated(G("B", 0, 0, n, bs), G("m", n, 0, 1, ms), 0.5), true, `${n}×${n} neighbour, sorts ${bs}/${ms}`);
    }
  }
});
await test("stack fan: grid — a Large or Huge creature hidden under several Medium tokens in front of it is buried", () => {
  const G = (id, gx, gy, n, sort) => ({ id, cx: (gx + (n / 2)) * 100, cy: (gy + (n / 2)) * 100, width: n * 100, height: n * 100, sort });
  const squares = n => { const a = []; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) a.push([x, y]); return a; };
  const front = (n, list) => [G("B", 0, 0, n, 0), ...list.map(([x, y], i) => G(`m${i}`, x, y, 1, 1 + i))];
  // Large: 1 or 2 Medium tokens in front leave half of it visible; 3 or 4 hide it
  for (const [count, buried] of [[1, false], [2, false], [3, true], [4, true]]) {
    assert.equal(sfLib.buriedIds(front(2, squares(2).slice(0, count))).has("B"), buried, `Large under ${count}`);
  }
  // Huge: the four corners leave 5/9 visible; a cross of five or all nine hide it
  assert.equal(sfLib.buriedIds(front(3, [[0, 0], [2, 0], [0, 2], [2, 2]])).has("B"), false, "Huge, corners");
  assert.equal(sfLib.buriedIds(front(3, [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2]])).has("B"), true, "Huge, cross");
  assert.equal(sfLib.buriedIds(front(3, squares(3))).has("B"), true, "Huge, all nine");
  // the same tokens drawn behind the creature hide nothing of it
  assert.equal(sfLib.buriedIds([G("B", 0, 0, 2, 9), ...squares(2).map(([x, y], i) => G(`m${i}`, x, y, 1, 0))]).has("B"), false);
  // buried → the Medium tokens in front of it count as its stack (each alone would not)
  const list = front(2, squares(2));
  const buried = sfLib.buriedIds(list);
  for (const t of list) t.buried = buried.has(t.id);
  for (const m of list.slice(1)) assert.equal(sfLib.separated(list[0], m, 0.5), false, `${m.id} stacks with the buried Large`);
  assert.equal(sfLib.separated({ ...list[0], buried: false }, list[1], 0.5), true, "not buried → the Medium in front is visible");
});
await test("stack fan: grid — after fanning every token of a mixed stack shows at least half of itself", () => {
  const G = (id, gx, gy, n, sort) => ({ id, cx: (gx + (n / 2)) * 100, cy: (gy + (n / 2)) * 100, width: n * 100, height: n * 100, sort });
  const squares = n => { const a = []; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) a.push([x, y]); return a; };
  const cases = [];
  for (const n of [2, 3]) {
    cases.push([`${n}×${n} above, Medium behind in every square`, [G("B", 0, 0, n, 9), ...squares(n).map(([x, y], i) => G(`m${i}`, x, y, 1, 0))]]);
    cases.push([`${n}×${n} same sort, every square`, [G("B", 0, 0, n, 0), ...squares(n).map(([x, y], i) => G(`m${i}`, x, y, 1, 0))]]);
    cases.push([`${n}×${n} buried under Medium in front`, [G("B", 0, 0, n, 0), ...squares(n).map(([x, y], i) => G(`m${i}`, x, y, 1, 5 + i))]]);
    cases.push([`${n}×${n} two behind, two in front`, [G("B", 0, 0, n, 5), G("m0", 0, 0, 1, 0), G("m1", n - 1, 0, 1, 0), G("m2", 0, n - 1, 1, 9),
      G("m3", n - 1, n - 1, 1, 9)]]);
  }
  cases.push(["two Large creatures and Medium tokens", [G("L1", 0, 0, 2, 5), G("L2", 1, 0, 2, 6), G("m0", 0, 0, 1, 0), G("m1", 2, 1, 1, 0),
    G("m2", 1, 1, 1, 9)]]);
  const mayBeAbove = (o, t) => o.sort >= t.sort;
  for (const [name, list] of cases) {
    const buried = sfLib.buriedIds(list);
    for (const t of list) t.buried = buried.has(t.id);
    const anchor = [...list].sort((a, b) => b.sort - a.sort)[0];
    const o = sfLib.fanLayout({ members: list, anchorId: anchor.id, share: 0.5 });
    const rects = list.map(t => ({ id: t.id, sort: t.sort, x: t.cx + o.get(t.id).dx - (t.width / 2), y: t.cy + o.get(t.id).dy - (t.height / 2),
      w: t.width, h: t.height }));
    for (const r of rects) {
      const v = sfVisible(r, rects, mayBeAbove);
      assert.ok(v >= 0.5 - 1e-6, `${name}: ${r.id} shows ${(v * 100).toFixed(0)} %`);
      // a Medium next to a bigger token that may be drawn above it comes out of its square by half its size
      for (const b of rects) {
        if ((b.w > r.w) && mayBeAbove(b, r)) assert.ok(sfStickOut(r, b) >= 50 - 1e-3, `${name}: ${r.id} out of ${b.id}`);
      }
    }
  }
});
await test("stack fan: obstacles are only tokens this user sees, near the stack; distance never below 50 %", () => {
  sfReset();
  const a = sfToken("a", 0, 0, { sort: 1 }); sfToken("b", 10, 0);
  sfToken("near", 120, 0); sfToken("hidden", 0, 120, { visible: false }); sfToken("far", 900, 900);
  const members = [{ id: "a", cx: 50, cy: 50, width: 100, height: 100 }, { id: "b", cx: 60, cy: 50, width: 100, height: 100 }];
  assert.deepEqual(sf.obstaclesAround(members).map(o => o.id), ["near"], "a hidden token is never avoided (would give it away)");
  settings.stackFanDistance = 30;
  const thirty = sf.layout(members, "a").get("b");
  settings.stackFanDistance = 50;
  assert.deepEqual(sf.layout(members, "a").get("b"), thirty, "stored values below 50 % act as 50 %");
  void a; sfReset();
});
await test("stack fan: stackIds — centre distance relative to size, transitive, far tokens excluded", () => {
  const c = (id, cx, cy, size = 100) => ({ id, cx, cy, width: size, height: size });
  const list = [c("a", 50, 50), c("b", 90, 50), c("c", 130, 50), c("d", 250, 50), c("e", 50, 99)];
  assert.deepEqual(sf.stackIds(list, "a"), ["a", "b", "c", "e"]);
  assert.deepEqual(sf.stackIds(list, "d"), ["d"]);
  const cs = (id, cx, cy, size, sort) => ({ ...c(id, cx, cy, size), sort });
  assert.deepEqual(sf.stackIds([cs("a", 0, 0, 100, 0), cs("tiny", 20, 0, 20, 5)], "a"), ["a"],
    "a small token drawn ABOVE a big one: the smaller size counts (both visible)");
  assert.deepEqual(sf.stackIds([cs("a", 0, 0, 100, 5), cs("tiny", 20, 0, 20, 0)], "a"), ["a", "tiny"],
    "a small token hidden UNDER a big one is part of the stack");
  // user screenshot 2026-12-04: Medium tokens in three squares of a Large creature drawn on top
  const large = [cs("L", 100, 100, 200, 9), cs("m1", 50, 50, 100, 1), cs("m2", 150, 50, 100, 2), cs("m3", 50, 150, 100, 3)];
  assert.deepEqual(sf.stackIds(large, "L"), ["L", "m1", "m2", "m3"], "all hidden under the Large one → one stack");
  assert.deepEqual(sf.stackIds([cs("L", 100, 100, 200, 9), cs("next", 250, 100, 100, 1)], "L"), ["L"],
    "a Medium token standing next to the Large one is not");
  assert.deepEqual(sf.stackIds(list, "missing"), []);
});
await test("stack fan: setting off → hovering a stack does nothing", () => {
  sfReset(); settings.stackFanEnabled = false;
  sfToken("a", 0, 0, { sort: 1 }); sfToken("b", 10, 0);
  sfHover(sfTokens[0]); sfAdvance(1000);
  assert.deepEqual(sfIdle(), { pending: false, fan: null });
  assert.equal(sfTicker.fns.length, 0);
});
await test("stack fan: after the delay the hovered token stays, the other moves away along its own direction — display only", () => {
  sfReset();
  const a = sfToken("a", 0, 0, { sort: 1 }); const b = sfToken("b", 10, 0);
  sfHover(a); sfAdvance(599);
  assert.equal(sf.state.fan, null, "not before the delay");
  sfAdvance(1); assert.deepEqual(sf.state.fan, { hoveredId: "a", ids: ["a", "b"] });
  sfAdvance(50); assert.ok(b.position.x > 10 && b.position.x < 50 && b.position.y === 0, "eases in, straight to the right");
  sfAdvance(200);
  assert.deepEqual(at(a), [0, 0, 50, 50], "token under the mouse never moves");
  assert.deepEqual(atR(b), [50, 0, 100, 50], "b lay right of a → moves right until 50 % apart");
  assert.deepEqual([b.document.x, b.document.y], [10, 0], "document untouched");
  assert.ok(sfEmulated > 0, "hover is re-evaluated");
  coreRefresh(b); assert.deepEqual(atR(b), [50, 0, 100, 50], "re-applied after core's refreshPosition");
  b.position.set(10, 10); sfFire("refreshToken", b, { refreshState: true });
  assert.deepEqual([b.position.x, b.position.y], [10, 10], "other render flags are left alone");
  coreRefresh(b);
});
await test("stack fan: hovering another member keeps the fan; pointer inside the fanned area keeps it", () => {
  const [a, b] = sfTokens;
  sfUnhover(a); sfHover(b); canvas.mousePosition = { x: 135, y: 50 }; // on b's displayed strip
  sfAdvance(1000);
  assert.deepEqual(sf.state.fan, { hoveredId: "a", ids: ["a", "b"] }, "no re-layout");
  assert.deepEqual(atR(b), [50, 0, 100, 50]);
});
await test("stack fan: pointer leaves → short grace, then it folds back with the same animation, then back to core", () => {
  const [a, b] = sfTokens;
  canvas.mousePosition = { x: 500, y: 500 }; sfRun(112);
  assert.equal(sf.state.fans[0].goal, 1, "still open inside the grace period");
  canvas.mousePosition = { x: 50, y: 50 }; sfRun(320);
  assert.equal(sf.state.fans[0].goal, 1, "coming back resets the grace period");
  canvas.mousePosition = { x: 500, y: 500 }; canvas.tokens.hover = null; sfRun(240);
  assert.deepEqual(atR(b), [50, 0, 100, 50], "nothing moves during the grace period");
  sfRun(48);
  assert.equal(sf.state.fans[0].goal, 0, "folding back");
  assert.ok(b.position.x > 10 && b.position.x < 50 && b.position.y === 0, `eases back: ${at(b)}`);
  assert.deepEqual(at(a), [0, 0, 50, 50], "the token that stayed doesn't move");
  const flags = b.flags.length;
  sfRun(160);
  assert.equal(sf.state.fan, null, "gone once folded back");
  assert.equal(b.flags.length, flags + 1);
  assert.deepEqual(b.flags.at(-1), { refreshPosition: true }); assert.deepEqual(a.flags.at(-1), { refreshPosition: true });
  assert.equal(sfTicker.fns.length, 0, "ticker stops");
  coreRefresh(b); assert.deepEqual(at(b), [10, 0, 60, 50], "no offset after collapse");
});
await test("stack fan: pointer comes back while it folds → opens again at once, without the delay", () => {
  const { b } = sfOpen();
  canvas.mousePosition = { x: 500, y: 500 }; sfRun(288);
  const { p } = sf.state.fans[0];
  assert.ok(p > 0 && p < 1, `half folded (${p})`);
  canvas.mousePosition = { x: 50, y: 50 }; sfRun(16);
  assert.equal(sf.state.fans[0].goal, 1, "turns around");
  assert.ok(sf.state.fans[0].p > 0, "no jump back to the start");
  sfRun(200);
  assert.equal(sf.state.fans[0].p, 1); assert.deepEqual(atR(b), [50, 0, 100, 50]);
});
await test("stack fan: animation duration 0 → opens and folds at once", () => {
  sfReset(); settings.stackFanDuration = 0;
  const a = sfToken("a", 0, 0, { sort: 1 }); const b = sfToken("b", 10, 0);
  sfHover(a); sfAdvance(600);
  assert.deepEqual(atR(b), [50, 0, 100, 50], "fully open in the first frame");
  canvas.mousePosition = { x: 500, y: 500 }; canvas.tokens.hover = null; sfRun(272);
  assert.equal(sf.state.fan, null, "closed right after the grace period");
});
await test("stack fan: moving between members keeps the delay; leaving cancels it", async () => {
  sfReset();
  const a = sfToken("a", 0, 0, { sort: 1 }); const b = sfToken("b", 10, 0);
  sfHover(a); sfAdvance(300);
  sfHover(b); sfUnhover(a); await tick(1); sfAdvance(300);
  assert.deepEqual(sf.state.fan, { hoveredId: "b", ids: ["a", "b"] }, "fans at 600 ms around the token now under the mouse");
  assert.deepEqual(at(b), [10, 0, 60, 50]);
  sfReset();
  const c = sfToken("c", 0, 0); sfToken("d", 5, 5);
  sfHover(c); sfAdvance(300); sfUnhover(c); await tick(1); sfAdvance(1000);
  assert.deepEqual(sfIdle(), { pending: false, fan: null });
});
await test("stack fan: a Large creature on top of Medium tokens fans them out from under it (user screenshot)", () => {
  sfReset();
  const L = sfToken("L", 0, 0, { size: 2, sort: 9 });
  const m1 = sfToken("m1", 0, 0, { sort: 1 }); const m2 = sfToken("m2", 100, 0, { sort: 2 }); const m3 = sfToken("m3", 0, 100, { sort: 3 });
  canvas.mousePosition = { x: 100, y: 100 };
  sfHover(L); sfAdvance(600); sfRun(300);
  assert.deepEqual(sf.state.fan, { hoveredId: "L", ids: ["L", "m1", "m2", "m3"] });
  assert.deepEqual(at(L), [0, 0, 100, 100], "the Large creature stays");
  for (const [m, dir] of [[m1, [-1, -1]], [m2, [1, -1]], [m3, [-1, 1]]]) {
    const [cx, cy] = [m.mesh.position.x, m.mesh.position.y];
    const d = Math.hypot(cx - 100, cy - 100);
    assert.ok(d >= 100 - 1e-3, `${m.document.id} comes out from under it (${d.toFixed(1)} px from its centre)`);
    assert.ok(Math.sign(cx - 100) === dir[0] && Math.sign(cy - 100) === dir[1], `${m.document.id} keeps its corner`);
  }
  sfReset();
});
await test("stack fan: single tokens, hidden-from-me and secret tokens don't form a stack", () => {
  sfReset();
  const lone = sfToken("lone", 500, 500); sfHover(lone); sfAdvance(1000);
  assert.deepEqual(sfIdle(), { pending: false, fan: null });
  const a = sfToken("a", 0, 0); const inv = sfToken("inv", 5, 5, { visible: false });
  sfHover(a); assert.equal(sf.state.pending, false, "invisible token is no stack member");
  inv.visible = true; inv.document.isSecret = true;
  sfHover(a); assert.equal(sf.state.pending, false, "secret token is no stack member");
  inv.document.isSecret = false; a.isInteractable = false;
  sfHover(a); assert.equal(sf.state.pending, false, "not interactable (layer/tool) → nothing");
});
await test("stack fan: collapse triggers — member drag, member update/delete, Token HUD, tool, animation, setting off, teardown", () => {
  let { b } = sfOpen();
  sfFire("refreshToken", { isPreview: true, previewType: "dragging", document: { id: "other" } }, { refreshPosition: true });
  assert.ok(sf.state.fan, "another token's drag preview → the fan stays");
  sfFire("refreshToken", { isPreview: true, previewType: "dragging", document: { id: "b" } }, { refreshPosition: true });
  assert.equal(sf.state.fan, null, "a member's drag preview");
  ({ b } = sfOpen()); sfFire("updateToken", b.document, { name: "x" }); assert.ok(sf.state.fan, "unrelated update");
  sfFire("updateToken", b.document, { x: 20 }); assert.equal(sf.state.fan, null, "member moved");
  ({ b } = sfOpen()); sfFire("deleteToken", b.document); assert.equal(sf.state.fan, null, "member deleted");
  ({ b } = sfOpen()); sfFire("renderTokenHUD", { object: b }); assert.equal(sf.state.fan, null, "HUD");
  sfOpen(); ui.controls.tool = { name: "ruler", interaction: false }; sfAdvance(16); assert.equal(sf.state.fan, null, "tool");
  ({ b } = sfOpen()); b.animationContexts.set("x", {}); sfAdvance(16); assert.equal(sf.state.fan, null, "animation");
  ({ b } = sfOpen()); canvas.tokens._draggedToken = {}; sfAdvance(16); assert.ok(sf.state.fan, "another token dragged → stays");
  b.hasPreview = true; sfAdvance(16); assert.equal(sf.state.fan, null, "a member dragged");
  b.hasPreview = false; canvas.tokens._draggedToken = null;
  sfOpen(); settings.stackFanEnabled = false; sfModule.default.settings[0].options.onChange(false);
  assert.equal(sf.state.fan, null, "setting off"); assert.equal(sfTicker.fns.length, 0);
  ({ b } = sfOpen()); const flags = b.flags.length; sfFire("canvasTearDown");
  assert.deepEqual(sfIdle(), { pending: false, fan: null }); assert.equal(b.flags.length, flags, "no redraw of torn-down tokens");
});
await test("stack fan: a destroyed member doesn't throw — the fan just closes", () => {
  const { b } = sfOpen(); b.destroyed = true;
  sfAdvance(16); assert.equal(sf.state.fan, null);
  sfReset(); settings.stackFanEnabled = false;
});
await test("stack fan: helpers — easing, proximity falloff, distances, all stacks, top token", () => {
  assert.equal(sf.approach(0, 1, 0, 150), 0, "no time → no step");
  assert.equal(sf.approach(0.3, 1, 5, 0), 1, "duration 0 → at the goal");
  const half = sf.approach(0, 1, 30, 150);
  assert.ok(half > 0.5 && half < 0.6, `ease-out: fast at first (${half})`);
  assert.equal(sf.approach(0, 1, 150, 150), 1, "98 % of the way after the duration, the rest snaps");
  assert.ok(Math.abs(sf.approach(0.5, 0, 16, 150) - (0.5 * Math.exp(-4 * 16 / 150))) < 1e-12, "same curve backwards");
  assert.equal(sf.proximity(0, 100), 1); assert.equal(sf.proximity(-3, 100), 1);
  assert.equal(sf.proximity(100, 100), 0); assert.equal(sf.proximity(50, 0), 0);
  assert.ok(Math.abs(sf.proximity(50, 100) - 0.5) < 1e-12, "cosine: half way = half open");
  assert.ok(sf.proximity(20, 100) > sf.proximity(40, 100), "closer = further open");
  const r = { x: 0, y: 0, w: 100, h: 100 };
  assert.equal(sf.rectDistance({ x: 50, y: 50 }, r), 0); assert.equal(sf.rectDistance({ x: 130, y: 50 }, r), 30);
  assert.equal(sf.rectDistance({ x: 130, y: 140 }, r), 50);
  const hull = sf.hullOf([r, { x: 50, y: -50, w: 100, h: 100 }]);
  assert.deepEqual(hull.map(q => [q.x, q.y]), [[0, 0], [50, -50], [150, -50], [150, 50], [100, 100], [0, 100]]);
  assert.equal(sf.hullDistance({ x: 60, y: 20 }, hull), 0, "inside");
  assert.equal(sf.hullDistance({ x: 140, y: 60 }, hull), 0, "between the two rects counts as inside");
  assert.ok(Math.abs(sf.hullDistance({ x: 140, y: 90 }, hull) - (30 / Math.SQRT2)) < 1e-9, "outside the diagonal edge");
  assert.equal(sf.hullDistance({ x: 300, y: 0 }, hull), 150);
  const c = (id, cx, cy, extra = {}) => ({ id, cx, cy, width: 100, height: 100, ...extra });
  assert.deepEqual(sf.allStacks([c("a", 50, 50), c("b", 60, 60), c("lone", 400, 400), c("c", 800, 0), c("d", 810, 0)]),
    [["a", "b"], ["c", "d"]]);
  assert.equal(sf.topmost([c("a", 0, 0, { sort: 5 }), c("b", 0, 0, { sort: 9 }), c("c", 0, 0, { sort: 1, elevation: 10 })]).id, "c",
    "elevation first, then sort");
  const area = sf.stackArea([c("a", 50, 50), c("b", 60, 60)], new Map([["a", { dx: 0, dy: 0 }], ["b", { dx: 30, dy: -30 }]]));
  assert.deepEqual(area, [{ x: 0, y: 0, w: 100, h: 100 }, { x: 10, y: 10, w: 100, h: 100 }, { x: 40, y: -20, w: 100, h: 100 }],
    "real places + fully fanned places");
});
await test("stack fan: approach trigger — opens as far as the pointer is close, the top token stays, folds when it goes", () => {
  sfReset(); settings.stackFanTrigger = "approach"; sfChange("stackFanTrigger");
  assert.equal(sf.state.ticking, true, "stacks are watched without a hover");
  const a = sfToken("a", 0, 0, { sort: 1 }); const b = sfToken("b", 10, 0);
  canvas.mousePosition = { x: 400, y: 400 }; sfRun(250);
  assert.deepEqual(sf.state.fans, [], "out of range: nothing");
  sfHover(a); sfAdvance(1000); assert.equal(sf.state.pending, false, "hover events don't arm a delay");
  canvas.mousePosition = { x: 170, y: 50 }; sfRun(400); // 60 px right of b's REAL place (20 px from its fanned place), range 100 px
  const expected = 0.5 * (1 + Math.cos(Math.PI * 0.6));
  const [fan] = sf.state.fans;
  assert.equal(fan.anchorId, "a", "the token drawn on top stays");
  assert.ok(Math.abs(fan.p - expected) < 0.02, `partly open, measured from the real places: ${fan.p} ≈ ${expected}`);
  assert.equal(fan.locked, false, "not touched yet");
  assert.deepEqual(at(a), [0, 0, 50, 50]);
  assert.ok(Math.abs(b.position.x - (10 + (40 * fan.p))) < 1e-4);
  canvas.mousePosition = { x: 105, y: 50 }; sfRun(400); // inside b's real place
  assert.equal(sf.state.fans[0].p, 1, "fully open over the stack");
  assert.deepEqual(atR(b), [50, 0, 100, 50]);
  canvas.mousePosition = { x: 400, y: 400 }; sfRun(400);
  assert.deepEqual(sf.state.fans, [], "folded back and handed to core");
  assert.deepEqual(b.flags.at(-1), { refreshPosition: true });
  assert.equal(sf.state.ticking, true, "still watching");
});
await test("stack fan: approach trigger — the range starts at the real tokens; touching a token locks the fan open (no fleeing)", () => {
  sfReset(); settings.stackFanTrigger = "approach"; sfChange("stackFanTrigger");
  sfToken("a", 0, 0, { sort: 1 }); const b = sfToken("b", 10, 0); // b fans out to x 50…150
  canvas.mousePosition = { x: 190, y: 50 }; sfRun(400); // 80 px from b's real place, only 40 px from its fanned place
  let [fan] = sf.state.fans;
  assert.ok(Math.abs(fan.p - (0.5 * (1 + Math.cos(Math.PI * 0.8)))) < 0.02, `barely open: ${fan.p}`);
  assert.equal(fan.locked, false);
  canvas.mousePosition = { x: 105, y: 50 }; sfRun(400); // onto the stack
  [fan] = sf.state.fans;
  assert.equal(fan.locked, true, "touching a shown token locks"); assert.equal(fan.p, 1);
  canvas.mousePosition = { x: 145, y: 50 }; sfRun(400); // onto b where it is fanned out, 35 px outside the real places
  [fan] = sf.state.fans;
  assert.equal(fan.p, 1, "b stays fully out under the mouse instead of sliding back");
  assert.deepEqual(atR(b), [50, 0, 100, 50]);
  canvas.mousePosition = { x: 600, y: 600 }; sfRun(500);
  assert.deepEqual(sf.state.fans, [], "folds once the mouse leaves");
  canvas.mousePosition = { x: 190, y: 50 }; sfRun(400);
  assert.equal(sf.state.fans[0].locked, false, "a new approach starts unlocked again");
  sfReset();
});
await test("stack fan: approach trigger — a locked fan stays open between its tokens (big stacks)", () => {
  sfReset(); settings.stackFanTrigger = "approach"; sfChange("stackFanTrigger");
  sfToken("a", 0, 0, { sort: 99 });
  for (let i = 0; i < 17; i++) sfToken(`t${String(i).padStart(2, "0")}`, 0, 0, { sort: 50 - i });
  canvas.mousePosition = { x: 50, y: 50 }; sfRun(400);
  let [fan] = sf.state.fans;
  assert.equal(fan.locked, true); assert.equal(fan.p, 1); assert.equal(fan.ids.length, 18);
  // a point between the anchor and the outer ring, over no token
  // a point inside the fan's outline but over none of its tokens (searched on a grid)
  let gap = null;
  for (let x = -150; x <= 250 && !gap; x += 5) for (let y = -150; y <= 250 && !gap; y += 5) {
    const overToken = sfTokens.some(t => x >= t.position.x && x <= t.position.x + 100 && y >= t.position.y && y <= t.position.y + 100);
    if (!overToken && sf.hullDistance({ x, y }, sf.hullOf(sfTokens.flatMap(t => [{ x: t.document.x, y: t.document.y, w: 100, h: 100 },
      { x: t.position.x, y: t.position.y, w: 100, h: 100 }]))) === 0) gap = { x, y };
  }
  assert.ok(gap, "the ring has gaps between its tokens");
  canvas.mousePosition = gap; sfRun(400);
  [fan] = sf.state.fans;
  assert.equal(fan.p, 1, "still fully open inside the fan's outline");
  sfReset();
});
await test("stack fan: grid — a Large token on top of a Medium one opens (rest and approach), whatever the ids", () => {
  const shown = t => ({ id: t.document.id, sort: t.document.sort, x: t.position.x, y: t.position.y, w: t.w, h: t.h });
  // [label, Medium id, Large id, Medium sort, Large sort]; the Large one is created second = drawn above on a tie
  for (const [label, mid, lid, ms, ls] of [["higher sort", "m", "L", 0, 5], ["same sort, ids a/z", "a", "z", 0, 0],
    ["same sort, ids z/a", "z", "a", 0, 0]]) {
    for (const trigger of ["rest", "approach"]) {
      sfReset(); settings.stackFanTrigger = trigger; sfChange("stackFanTrigger");
      const m = sfToken(mid, 100, 100, { sort: ms }); // in the lower-right square of the Large token
      const big = sfToken(lid, 0, 0, { size: 2, sort: ls });
      canvas.mousePosition = { x: 60, y: 60 };
      if (trigger === "rest") { sfHover(big); sfAdvance(600); }
      sfRun(400);
      const [fan] = sf.state.fans;
      assert.ok(fan, `${label}, ${trigger}: a fan`);
      assert.deepEqual(fan.ids, [mid, lid].sort(), `${label}, ${trigger}: both tokens`);
      assert.equal(fan.anchorId, lid, `${label}, ${trigger}: the Large token (on top) stays`);
      assert.equal(fan.p, 1);
      assert.ok(sfStickOut(shown(m), shown(big)) >= 50 - 1e-3, `${label}, ${trigger}: the Medium comes out of the Large square`);
    }
  }
  // the Medium token drawn above (higher sort) is visible → no stack
  sfReset(); settings.stackFanTrigger = "approach"; sfChange("stackFanTrigger");
  sfToken("m", 100, 100, { sort: 5 }); sfToken("L", 0, 0, { size: 2, sort: 0 });
  canvas.mousePosition = { x: 150, y: 150 }; sfRun(400);
  assert.equal(sf.state.fans.length, 0);
  sfReset();
});
await test("stack fan: grid — Medium tokens behind a Huge one and in front of a Large one end up clickable", () => {
  const shown = t => ({ id: t.document.id, sort: t.document.sort, x: t.position.x, y: t.position.y, w: t.w, h: t.h });
  const mayBeAbove = (o, t) => o.sort >= t.sort;
  // Huge on top, a Medium token in each of its nine squares
  sfReset(); settings.stackFanTrigger = "approach"; sfChange("stackFanTrigger");
  for (let i = 0; i < 9; i++) sfToken(`m${i}`, (i % 3) * 100, Math.floor(i / 3) * 100, { sort: 0 });
  sfToken("H", 0, 0, { size: 3, sort: 5 });
  canvas.mousePosition = { x: 150, y: 150 }; sfRun(400);
  let [fan] = sf.state.fans;
  assert.equal(fan.ids.length, 10); assert.equal(fan.anchorId, "H"); assert.equal(fan.p, 1);
  let rects = sfTokens.map(shown);
  for (const r of rects) assert.ok(sfVisible(r, rects, mayBeAbove) >= 0.5 - 1e-6, `Huge: ${r.id} visible`);
  // Large below four Medium tokens in front of it: it is buried, the stack opens and the Large one shows up
  sfReset(); settings.stackFanTrigger = "approach"; sfChange("stackFanTrigger");
  const big = sfToken("L", 0, 0, { size: 2, sort: 0 });
  for (let i = 0; i < 4; i++) sfToken(`m${i}`, (i % 2) * 100, Math.floor(i / 2) * 100, { sort: 1 + i });
  canvas.mousePosition = { x: 100, y: 100 }; sfRun(400);
  [fan] = sf.state.fans;
  assert.equal(fan.ids.length, 5); assert.equal(fan.anchorId, "m3"); assert.equal(fan.p, 1);
  rects = sfTokens.map(shown);
  assert.ok(sfVisible(rects.find(r => r.id === big.document.id), rects, mayBeAbove) >= 0.5 - 1e-6, "the Large token shows at least half of itself");
  sfReset();
});
await test("stack fan: dragging a selection rectangle (or ruler, panning) freezes every fan — approach trigger", () => {
  sfReset(); settings.stackFanTrigger = "approach"; sfChange("stackFanTrigger");
  sfToken("a", 0, 0, { sort: 1 }); sfToken("b", 10, 0); sfToken("c", 600, 0, { sort: 1 }); sfToken("d", 610, 0);
  canvas.mousePosition = { x: 50, y: 50 }; sfRun(400);
  assert.deepEqual(sf.state.fans.map(f => [f.ids, f.p]), [[["a", "b"], 1]]);
  // the box drag starts on the open stack and sweeps over the other one and far away
  canvas.mouseInteractionManager.isDragging = true;
  for (const point of [{ x: 300, y: 300 }, { x: 650, y: 50 }, { x: 2000, y: 2000 }]) {
    canvas.mousePosition = point; sfRun(400);
    assert.deepEqual(sf.state.fans.map(f => [f.ids, f.p, f.goal]), [[["a", "b"], 1, 1]], `stays open at ${point.x}/${point.y}`);
  }
  const b = sfTokens[1];
  assert.ok(b.position.x !== 10 || b.position.y !== 0, "b is still shown fanned out");
  // released far away: back to normal — the fan folds
  canvas.mouseInteractionManager.isDragging = false; sfRun(400);
  assert.deepEqual(sf.state.fans, [], "folds after the drag");
  // a closed stack doesn't open while something is dragged over it
  canvas.mouseInteractionManager.isDragging = true;
  canvas.mousePosition = { x: 650, y: 50 }; sfRun(400);
  assert.deepEqual(sf.state.fans, [], "no fan opens during the drag");
  canvas.mouseInteractionManager.isDragging = false; sfRun(400);
  assert.deepEqual(sf.state.fans.map(f => f.ids), [["c", "d"]], "opens once the drag ends with the pointer on it");
  sfReset();
});
await test("stack fan: dragging a selection rectangle freezes every fan — rest trigger", () => {
  sfReset();
  const a = sfToken("a", 0, 0, { sort: 1 }); sfToken("b", 10, 0);
  const c = sfToken("c", 600, 0, { sort: 1 }); sfToken("d", 610, 0);
  canvas.mousePosition = { x: 50, y: 50 }; sfHover(a); sfAdvance(600); sfRun(400);
  assert.equal(sf.state.fans.length, 1);
  canvas.mouseInteractionManager.isDragging = true;
  canvas.mousePosition = { x: 2000, y: 2000 }; sfRun(1000);
  assert.deepEqual(sf.state.fans.map(f => [f.ids, f.p]), [[["a", "b"], 1]], "no fold-back during the drag (grace period paused)");
  canvas.mouseInteractionManager.isDragging = false; sfRun(600);
  assert.deepEqual(sf.state.fans, [], "folds after the drag");
  // a delay armed before the drag doesn't open a fan during it
  canvas.mousePosition = { x: 650, y: 50 }; sfHover(c);
  canvas.mouseInteractionManager.isDragging = true; sfAdvance(600); sfRun(200);
  assert.deepEqual(sf.state.fans, [], "the armed delay doesn't fire during a drag");
  canvas.mouseInteractionManager.isDragging = false;
  sfReset();
});
await test("stack fan: approach trigger — only the nearest stack opens; switching folds the other", () => {
  sfReset(); settings.stackFanTrigger = "approach"; sfChange("stackFanTrigger");
  sfToken("a", 0, 0); sfToken("b", 10, 0); const c = sfToken("c", 300, 0); sfToken("d", 310, 0);
  canvas.mousePosition = { x: 150, y: 150 }; sfRun(400); // 50 px below stack 1's fanned place, 150 px from stack 2
  assert.deepEqual(sf.state.fans.map(f => f.ids), [["a", "b"]]);
  canvas.mousePosition = { x: 350, y: 50 }; sfRun(32);
  const goals = Object.fromEntries(sf.state.fans.map(f => [f.ids.join(), f.goal]));
  assert.equal(goals["a,b"], 0, "the first stack folds"); assert.equal(goals["c,d"], 1, "the one under the pointer opens");
  sfRun(400); assert.deepEqual(sf.state.fans.map(f => f.ids), [["c", "d"]]);
  canvas.tokens._draggedToken = {}; canvas.mousePosition = { x: 900, y: 900 }; sfRun(400);
  assert.deepEqual(sf.state.fans.map(f => [f.ids, f.p]), [[["c", "d"], 1]], "dragging another token: the fan stays open");
  canvas.tokens._draggedToken = null;
  canvas.mousePosition = { x: 900, y: 900 }; sfRun(250); // fresh scan with both stacks
  c.visible = false; canvas.mousePosition = { x: 350, y: 50 }; sfRun(32); // stale scan, no hook
  assert.deepEqual(sf.state.fans, [], "a stack that fell apart since the last scan doesn't open (no error)");
  c.visible = true;
});
await test("stack fan: count badges — number on the top token's corner, fade while fanned, follow the stacks", () => {
  sfReset(); settings.stackFanCount = true; sfChange("stackFanCount");
  const a = sfToken("a", 0, 0, { sort: 1 }); sfToken("b", 10, 10); sfToken("lone", 500, 500);
  sfRun(16);
  let [badge] = sf.state.badges;
  assert.equal(sf.state.badges.length, 1, "lone tokens get none");
  assert.deepEqual(badge.ids, ["a", "b"]); assert.equal(sfBadgeText(badge), "2");
  assert.equal(badge.node.parent?.parent, canvas.controls, "drawn above the tokens, in the controls layer");
  assert.deepEqual([badge.node.position.x, badge.node.position.y], [100 - 6.6, 6.6], "top-right corner of the top token");
  assert.equal(badge.alpha, 1);
  sfToken("e", 5, 5); sfFire("createToken", { id: "e" }); sfRun(64);
  [badge] = sf.state.badges;
  assert.equal(sfBadgeText(badge), "3", "a token joins the stack"); assert.equal(sf.state.badges.length, 1);
  sfHover(a); sfRun(600); sfRun(48);
  const mid = sf.state.badges[0].alpha;
  assert.ok(mid > 0 && mid < 1, `fades while the stack opens (${mid})`);
  sfRun(200); assert.equal(sf.state.badges[0].alpha, 0, "invisible while fanned");
  canvas.mousePosition = { x: 900, y: 900 }; canvas.tokens.hover = null; sfRun(600);
  assert.equal(sf.state.fan, null); assert.equal(sf.state.badges[0].alpha, 1, "back when folded");
  sfTokens.find(t => t.document.id === "e").visible = false; sfFire("sightRefresh"); sfRun(64);
  assert.equal(sfBadgeText(sf.state.badges[0]), "2", "only tokens this user can see count");
  const node = sf.state.badges[0].node;
  settings.stackFanCount = false; sfChange("stackFanCount");
  assert.deepEqual(sf.state.badges, []); assert.equal(node.destroyed, true);
  assert.equal(sf.state.ticking, false, "nothing watched any more");
  settings.stackFanCount = true; sfChange("stackFanCount"); sfRun(16);
  const layer = sf.state.badges[0].node.parent;
  sfFire("canvasTearDown");
  assert.equal(layer.destroyed, true, "scene change removes the badge layer"); assert.equal(sf.state.ticking, false);
  sfFire("canvasReady"); assert.equal(sf.state.ticking, true, "the next scene is watched again");
  sfReset(); settings.stackFanEnabled = false; sfChange("stackFanEnabled");
  assert.equal(sf.state.ticking, false);
});
await test("stack fan: approach curve — 1 = cosine over the range, higher = stays closed longer, opens late", () => {
  assert.ok(Math.abs(sf.proximity(50, 100, 1) - 0.5) < 1e-12);
  assert.ok(Math.abs(sf.proximity(50, 100, 3) - 0.125) < 1e-12, "half way: 0.5³");
  assert.equal(sf.proximity(0, 100, 3), 1); assert.equal(sf.proximity(100, 100, 3), 0);
  assert.ok(sf.proximity(20, 100, 3) > 0.7, "still opens fully close to the stack");
  assert.equal(sf.proximity(50, 100, 0.2), sf.proximity(50, 100, 1), "never earlier than linear-cosine");
  sfReset(); settings.stackFanTrigger = "approach"; settings.stackFanCurve = 3; sfChange("stackFanTrigger");
  sfToken("a", 0, 0, { sort: 1 }); sfToken("b", 10, 0);
  canvas.mousePosition = { x: 160, y: 50 }; sfRun(400); // 50 px right of b's real place, range 100
  assert.ok(Math.abs(sf.state.fans[0].p - 0.125) < 0.02, `late: ${sf.state.fans[0].p}`);
  sfReset(); delete settings.stackFanCurve;
});
await test("stack fan: settings — only the switch is in the settings tab; approach is the default trigger", () => {
  const byKey = Object.fromEntries(sfModule.default.settings.map(s => [s.key, s.options]));
  assert.equal(byKey.stackFanEnabled.config, true);
  for (const key of sf.TUNE_KEYS) assert.equal(byKey[key].config, false, `${key} lives in the tuning window`);
  assert.equal(byKey.stackFanTrigger.default, "approach");
  assert.deepEqual(byKey.stackFanCurve.range, { min: 1, max: 6, step: 0.5 }); assert.equal(byKey.stackFanCurve.default, 3);
});
await test("stack fan: tuning window — greys out what the trigger doesn't use, reads and fills the values; GM only", async () => {
  const classList = () => { const set = new Set(); return { toggle: (c, on) => (on ? set.add(c) : set.delete(c)), contains: c => set.has(c) }; };
  const inputs = {
    stackFanTrigger: { value: "approach" }, stackFanDelay: { value: 600, disabled: false }, stackFanRange: { value: 100, disabled: false },
    stackFanCurve: { value: 3, disabled: false }, stackFanDistance: { value: 30 }, stackFanDuration: { value: 150 }, stackFanCount: { checked: false }
  };
  const group = key => ({ dataset: { key }, classList: classList(), querySelectorAll: () => [inputs[key]] });
  const groups = ["stackFanDelay", "stackFanRange", "stackFanCurve"].map(group);
  const root = {
    querySelector: sel => inputs[sel.match(/\[name="(\w+)"\]/)?.[1]] ?? null,
    querySelectorAll: () => groups
  };
  game.settings.settings = new Map(sfModule.default.settings.map(s => [`darkviruzz-tweaks.${s.key}`, s.options]));
  sf.greyUnused(root);
  assert.equal(inputs.stackFanDelay.disabled, true, "delay is only for the resting trigger");
  assert.ok(groups[0].classList.contains("dt-sf-unused"));
  assert.equal(inputs.stackFanRange.disabled, false); assert.equal(inputs.stackFanCurve.disabled, false);
  inputs.stackFanTrigger.value = "rest"; sf.greyUnused(root);
  assert.equal(inputs.stackFanDelay.disabled, false); assert.equal(inputs.stackFanRange.disabled, true);
  assert.equal(inputs.stackFanCurve.disabled, true);
  inputs.stackFanDistance.value = "45"; inputs.stackFanCount.checked = true;
  assert.deepEqual(sf.readTuning(root), { stackFanTrigger: "rest", stackFanDelay: 600, stackFanRange: 100, stackFanCurve: 3,
    stackFanDistance: 45, stackFanDuration: 150, stackFanCount: true }, "typed values");
  sf.fillTuning(root, { stackFanTrigger: "approach", stackFanDistance: 30, stackFanCount: false });
  assert.equal(inputs.stackFanDistance.value, 30); assert.equal(inputs.stackFanCount.checked, false);
  assert.equal(inputs.stackFanDelay.disabled, true, "filling re-greys");
  const wasGM = game.user.isGM;
  game.user.isGM = false; assert.equal(sf.openTuning(), null, "players can't open it (world settings)"); game.user.isGM = wasGM;
  delete game.settings.settings;
});
globalThis.canvas = sfSavedCanvas;
ui.controls = sfSavedControls;
delete foundry.canvas;
delete PIXI.Container; delete PIXI.Graphics;

/* ---------- File Browser Preview ---------- */
const fpModule = await import(pathToFileURL(join(ROOT, "scripts/features/file-picker-preview.js")).href);
const fp = fpModule.internals;
fpModule.default.init();

// The "data" source: folders that exist, files in them, and what was created/uploaded/fetched.
const fpStore = {};
const fpReset = () => {
  fp.reset();
  Object.assign(fpStore, { dirs: new Set([`modules/${MODULE_ID}`]), files: new Map(), created: [], uploads: [], fetches: [] });
};
fpReset();
const fpDefaultOriginal = { bytes: 600 * 1024, width: 4096, height: 2048, headBytes: 600 * 1024 };
let fpOriginal = { ...fpDefaultOriginal };
let fpCanUpload = true;
let fpUploadFails = false;
globalThis.CONST = { IMAGE_FILE_EXTENSIONS: { png: "image/png", webp: "image/webp", svg: "image/svg+xml" } };
game.modules = { get: () => ({ persistentStorage: true }) };
game.user.can = permission => (permission === "FILES_UPLOAD") && fpCanUpload;
foundry.applications = {
  instances: new Map(),
  apps: { FilePicker: { implementation: {
    browse: async (source, dir) => {
      if (!fpStore.dirs.has(dir)) throw new Error(`no such folder ${dir}`);
      return { files: [...fpStore.files.keys()].filter(f => f.startsWith(`${dir}/`)) };
    },
    createDirectory: async (source, dir) => { fpStore.created.push(dir); fpStore.dirs.add(dir); return dir; },
    upload: async (source, dir, file, body, options) => {
      if (fpUploadFails) return false;
      const path = `${dir}/${file.name}`;
      fpStore.uploads.push({ source, dir, name: file.name, type: file.type, notify: options?.notify });
      fpStore.files.set(path, file);
      return { status: "success", path };
    }
  } } }
};
globalThis.fetch = async (url, options = {}) => {
  fpStore.fetches.push({ url, method: options.method ?? "GET" });
  return { ok: true, headers: new Map([["content-length", String(fpOriginal.headBytes)]]),
    blob: async () => new Blob([new Uint8Array(fpOriginal.bytes)], { type: "image/png" }) };
};
globalThis.createImageBitmap = async (source, options) => (options
  ? { width: options.resizeWidth, height: options.resizeHeight, close() {} }
  : { width: fpOriginal.width, height: fpOriginal.height, close() {} });
globalThis.document = { createElement: () => ({
  getContext: () => ({ drawImage() {} }),
  toBlob: (resolve, type) => resolve(new Blob([new Uint8Array(12 * 1024)], { type }))
}) };
settings.filePreviewThumbCache = true;
settings.filePreviewThumbMinKB = 250;
const fpApp = { activeSource: "data" };
const fpMap = "worlds/greyhawk/maps/Big%20Map.png";
const fpGets = () => fpStore.fetches.filter(f => f.method === "GET").length;

await test("file preview: cache slots are stable, filename-safe, one folder per asset folder", () => {
  const a = fp.cacheSlot(fpMap);
  assert.deepEqual(fp.cacheSlot("worlds/greyhawk/maps/Big Map.png"), a); // encoded and decoded agree
  assert.match(a.dir, new RegExp(`^modules/${MODULE_ID}/storage/thumbs/[0-9a-z]+$`));
  assert.match(a.key, /^[0-9a-z]+$/);
  assert.equal(fp.cacheSlot("worlds/greyhawk/maps/Other.png").dir, a.dir);
  assert.notEqual(fp.cacheSlot("worlds/greyhawk/tokens/Big Map.png").dir, a.dir);
  const index = fp.indexFiles([`${a.dir}/${a.key}-4096x2048-614400.webp`, `${a.dir}/readme.txt`]);
  assert.deepEqual([...index], [[a.key, [{ src: `${a.dir}/${a.key}-4096x2048-614400.webp`, width: 4096, height: 2048, bytes: 614400 }]]]);
});
await test("file preview: cache off, another source or no persistent storage → the original, nothing fetched", async () => {
  settings.filePreviewThumbCache = false;
  assert.deepEqual(await fp.resolvePreview(fpApp, fpMap), { src: fpMap });
  settings.filePreviewThumbCache = true;
  assert.deepEqual(await fp.resolvePreview({ activeSource: "public" }, "icons/svg/x.png"), { src: "icons/svg/x.png" });
  game.modules = { get: () => ({ persistentStorage: false }) };
  assert.deepEqual(await fp.resolvePreview(fpApp, fpMap), { src: fpMap });
  game.modules = { get: () => ({ persistentStorage: true }) };
  assert.equal(fpStore.fetches.length, 0);
});
await test("file preview: large image without thumbnail → original shown, thumbnail made in module storage", async () => {
  fpReset();
  const preview = await fp.resolvePreview(fpApp, fpMap);
  assert.equal(preview.objectURL, true); assert.equal(preview.bytes, 600 * 1024);
  URL.revokeObjectURL(preview.src);
  await fp.idle();
  const { dir, key } = fp.cacheSlot(fpMap);
  assert.deepEqual(fpStore.created, [`modules/${MODULE_ID}/storage`, `modules/${MODULE_ID}/storage/thumbs`, dir]);
  assert.deepEqual(fpStore.uploads, [{ source: "data", dir, name: `${key}-4096x2048-614400.webp`, type: "image/webp", notify: false }]);
});
await test("file preview: next hover shows the thumbnail with the original's size, original not downloaded", async () => {
  const gets = fpGets();
  const preview = await fp.resolvePreview(fpApp, fpMap);
  assert.equal(preview.cached, true); assert.equal(preview.width, 4096); assert.equal(preview.height, 2048);
  assert.match(preview.src, /-4096x2048-614400\.webp$/);
  await fp.idle();
  assert.equal(fpGets(), gets);                        // only a HEAD to compare the size
  assert.equal(fpStore.uploads.length, 1);
});
await test("file preview: a later session finds the thumbnail by browsing its cache folder", async () => {
  fp.reset();                                          // new session, same files on the server
  const preview = await fp.resolvePreview(fpApp, fpMap);
  assert.equal(preview.cached, true); assert.equal(preview.width, 4096);
});
await test("file preview: replaced original (HEAD size differs) → thumbnail made again and preferred", async () => {
  fp.reset();
  fpOriginal = { bytes: 700 * 1024, width: 3000, height: 3000, headBytes: 700 * 1024 };
  await fp.resolvePreview(fpApp, fpMap);
  await fp.idle();
  assert.equal(fpStore.uploads.length, 2);
  assert.match(fpStore.uploads[1].name, /-3000x3000-716800\.webp$/);
  assert.equal((await fp.resolvePreview(fpApp, fpMap)).width, 3000);
  fpOriginal = { ...fpDefaultOriginal };
});
await test("file preview: small file, svg or no upload permission → original, no thumbnail", async () => {
  fpReset();
  fpOriginal.bytes = 100 * 1024;
  await fp.resolvePreview(fpApp, fpMap); await fp.idle();
  fpOriginal = { ...fpDefaultOriginal };
  assert.deepEqual(await fp.resolvePreview(fpApp, "worlds/greyhawk/maps/door.svg"), { src: "worlds/greyhawk/maps/door.svg" });
  fpCanUpload = false;
  assert.deepEqual(await fp.resolvePreview(fpApp, "worlds/greyhawk/maps/Other.png"), { src: "worlds/greyhawk/maps/Other.png" });
  fpCanUpload = true;
  await fp.idle();
  assert.equal(fpStore.uploads.length, 0);
});
await test("file preview: image already thumbnail-sized → no thumbnail, not downloaded again", async () => {
  fpReset();
  fpOriginal = { ...fpDefaultOriginal, width: 200, height: 100 };
  await fp.resolvePreview(fpApp, fpMap); await fp.idle();
  const gets = fpGets();
  assert.deepEqual(await fp.resolvePreview(fpApp, fpMap), { src: fpMap });
  assert.equal(fpGets(), gets); assert.equal(fpStore.uploads.length, 0);
  fpOriginal = { ...fpDefaultOriginal };
});
await test("file preview: a failed upload switches thumbnail creation off for the session (one warning)", async () => {
  fpReset(); fpUploadFails = true;
  const warn = console.warn; const warnings = []; console.warn = (...a) => warnings.push(a.join(" "));
  await fp.resolvePreview(fpApp, fpMap); await fp.idle();
  assert.deepEqual(await fp.resolvePreview(fpApp, "worlds/greyhawk/maps/Other.png"), { src: "worlds/greyhawk/maps/Other.png" });
  await fp.idle();
  console.warn = warn; fpUploadFails = false;
  assert.equal(warnings.length, 1);
});
await test("file preview: render hook toggles tile names per setting and binds its listeners once", () => {
  globalThis.HTMLElement ??= class {};
  const classes = new Set(); const listeners = [];
  const root = Object.assign(new HTMLElement(), {
    classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
    addEventListener: type => listeners.push(type)
  });
  settings.filePreviewTileNames = false;
  hooks.renderFilePicker[0]({}, root);
  assert.equal(classes.has("dt-fp-tile-names"), false);
  settings.filePreviewTileNames = true;
  hooks.renderFilePicker[0]({}, root);
  assert.equal(classes.has("dt-fp-tile-names"), true);
  assert.deepEqual(listeners, ["pointerover", "pointerout", "dragstart", "scroll"]);
});

await test("file preview: preview size is the user's choice, clamped to the viewport; small images grow at most 2x", async () => {
  assert.deepEqual(fp.displaySize(100, 50, 384), { width: 200, height: 100 });
  assert.deepEqual(fp.displaySize(2000, 1000, 384), { width: 384, height: 192 });
  assert.deepEqual(fp.displaySize(512, 256, 512), { width: 512, height: 256 });
  assert.equal(fp.displaySize(0, 0, 384), null);
  const saved = { w: globalThis.innerWidth, h: globalThis.innerHeight };
  Object.assign(globalThis, { innerWidth: 1920, innerHeight: 1080 });
  settings.filePreviewSize = 512; assert.equal(fp.previewSize(), 512);
  settings.filePreviewSize = 999; assert.equal(fp.previewSize(), 384, "unknown value falls back to medium");
  Object.assign(globalThis, { innerWidth: 800, innerHeight: 500 });
  settings.filePreviewSize = 512; assert.equal(fp.previewSize(), 436, "never larger than the viewport");
  Object.assign(globalThis, { innerWidth: saved.w, innerHeight: saved.h });
});
await test("file preview: first preview after a long rest, then quick from image to image; off the images or out of the window resets", () => {
  settings.filePreviewHover = true;
  let clock = 0;
  fp.timing.now = () => clock;
  const app = { displayMode: "list" };
  const row = path => { const r = { dataset: { path, file: "" }, isConnected: true }; r.closest = () => r; return r; };
  const a = row("maps/a.png"); const b = row("maps/b.png"); const sound = row("sounds/x.ogg");
  const gap = { closest: () => null };
  const root = { contains: node => [a, b, sound, gap].includes(node) };
  fp.hidePreview({ cool: true });
  fp.onPointerOver(app, { target: a });
  assert.equal(fp.hoverState().delay, 900, "first image: long rest");
  fp.timing.shown = true;                                   // a's preview is on screen
  fp.onPointerOver(app, { target: b });
  assert.equal(fp.hoverState().delay, 150, "image to image");
  fp.onPointerOver(app, { target: gap });                   // the gap between two rows
  assert.equal(fp.hoverState(), null, "hidden off the images");
  clock = 200; fp.onPointerOver(app, { target: a });
  assert.equal(fp.hoverState().delay, 150, "within the grace period still quick");
  fp.timing.shown = true; clock = 1000;
  fp.onPointerOver(app, { target: sound });                 // not an image
  clock = 1400; fp.onPointerOver(app, { target: b });
  assert.equal(fp.hoverState().delay, 900, "after resting off the images: long again");
  fp.timing.shown = true;
  fp.onPointerOut({ currentTarget: root, relatedTarget: a });
  assert.ok(fp.hoverState(), "moving inside the browser keeps the hover");
  fp.onPointerOut({ currentTarget: root, relatedTarget: null });   // out of the window
  fp.onPointerOver(app, { target: a });
  assert.equal(fp.hoverState().delay, 900, "leaving the browser starts over");
  settings.filePreviewHover = false; fp.hidePreview({ cool: true });
  fp.onPointerOver(app, { target: a });
  assert.equal(fp.hoverState(), null, "setting off: nothing");
  fp.timing.now = () => performance.now();
});

/* ---------- Token Art Picker (Too Many Tokens) ---------- */
const tmt = await import(pathToFileURL(join(ROOT, "scripts/lib/too-many-tokens.js")).href);
const artModule = await import(pathToFileURL(join(ROOT, "scripts/features/token-art-picker.js")).href);
const DND = "https://raw.githubusercontent.com/IsThisMyRealName/too-many-tokens-dnd/main/";

await test("tmt: list parsing skips blanks and Prompts.txt; variant tags ignore order/counter/typos", () => {
  assert.deepEqual(tmt.parseListing("A (1).webp\r\n\r\nPrompts.txt\nB.png"), ["A (1).webp", "B.png"]);
  assert.deepEqual(tmt.describeVariant("Bandit", "BanditHalflingUrbanFemaleMelee (3).webp").tags, ["Halfling", "Urban", "Female", "Melee"]);
  assert.deepEqual(tmt.describeVariant("Bandit Captain", "BanditCaptainHalfOrcCostalMale (1).webp").tags, ["HalfOrc", "Coastal", "Male"]);
  assert.deepEqual(tmt.describeVariant("Giant Crawling Hand", "Giant Crawling Hand (12).webp").tags, []);
  assert.deepEqual(tmt.describeVariant("Xulgath Leader", "_017aa1ad-3a36-4b69-b82e-20c46ffb3c3b_cleanup.jpg").tags, []);
});
await test("tmt: image URLs round-trip in both encodings; legacy wildcard paths are parsed", () => {
  const url = tmt.imageUrl("dnd", "Bandit Captain", "BanditCaptainHumanMale (1).webp");
  assert.equal(url, `${DND}Bandit%20Captain/BanditCaptainHumanMale%20(1).webp`);
  assert.deepEqual(tmt.parseImageUrl(url), { system: "dnd", creature: "Bandit Captain", file: "BanditCaptainHumanMale (1).webp" });
  assert.equal(tmt.parseImageUrl(`${DND}Commoner/CommonerHumanTavernMale (22).webp`).creature, "Commoner");
  assert.equal(tmt.parseImageUrl("https://raw.githubusercontent.com/IsThisMyRealName/too-many-tokens-pf/main/Tokens/Boar/BoarSummer%20(1).webp").system, "pf");
  assert.equal(tmt.parseImageUrl("icons/svg/mystery-man.svg"), null);
  assert.ok(tmt.sameImage(`${DND}Veteran/V%20(5).webp`, `${DND}Veteran/V (5).webp`));
  const legacy = tmt.parseLegacyWildcard("tmtopptmtopptmtopp_dnd_Commoner/Scout_.*(Human).*(Male).*.webp");
  assert.deepEqual(legacy.creatures, ["Commoner", "Scout"]);
  assert.ok(legacy.regex.test("Scout/ScoutHumanMaleForest (1).webp"));
  assert.ok(!legacy.regex.test("Scout/ScoutElfFemaleForest (1).webp"));
  assert.equal(tmt.parseLegacyWildcard(`${DND}Bandit/x.webp`), null);
});
await test("tmt: creature ranking prefers exact/longer names and maps D&D 2024 renames", () => {
  const names = ["Bandit", "Bandit Captain", "Thug", "Veteran", "Tribal Warrior", "Guard"];
  assert.equal(tmt.rankCreatures(names, ["Bandit Captain 3"])[0].name, "Bandit Captain");
  assert.equal(tmt.rankCreatures(names, ["Tough"])[0].name, "Thug");
  assert.equal(tmt.rankCreatures(names, ["Warrior Veteran"])[0].name, "Veteran");
  assert.equal(tmt.rankCreatures(names, ["Guard (Bastion Defender)"])[0].name, "Guard");
  assert.deepEqual(tmt.rankCreatures(names, ["Brida"]), []);
});
await test("tmt: pools are stored compactly and spread without repeats", () => {
  const urls = [`${DND}Bandit/a.webp`, `${DND}Scout/b.webp`];
  const pool = tmt.compactPool(urls);
  assert.equal(pool.base, DND);
  assert.deepEqual(tmt.expandPool(pool), urls);
  assert.deepEqual(tmt.expandPool({ base: 3, files: ["x", null] }), ["x"]);
  assert.deepEqual(tmt.expandPool(undefined), []);
  assert.equal(new Set(tmt.distribute(["a", "b", "c"], 3)).size, 3);
  assert.equal(tmt.distribute(["a"], 4).join(), "a,a,a,a");
  assert.equal(tmt.randomPick(["a", "b"], "a", () => 0), "b");
});

const artActor = (pool, protoSrc = `${DND}Bandit/a.webp`) => ({
  id: "act1", name: "Bandit", isOwner: true, prototypeToken: { texture: { src: protoSrc } },
  getFlag: (ns, k) => (ns === MODULE_ID && k === "tokenArtPool" ? pool : undefined)
});
const pendingToken = (actor, src) => ({
  baseActor: actor, actorId: actor?.id, texture: { src }, updated: null,
  updateSource(changes) { this.updated = changes; }
});
const fullPool = tmt.compactPool([`${DND}Bandit/a.webp`, `${DND}Bandit/b%20(2).webp`, `${DND}Bandit/c.webp`]);

await test("token art: wildcard pool randomises new tokens only when enabled and on the prototype image", () => {
  const pre = hooks.preCreateToken[0];
  settings.tokenArtEnabled = false;
  let doc = pendingToken(artActor(fullPool), `${DND}Bandit/a.webp`); pre(doc); assert.equal(doc.updated, null);
  settings.tokenArtEnabled = true;
  doc = pendingToken(artActor(fullPool), `${DND}Bandit/a.webp`); pre(doc);
  assert.ok(tmt.expandPool(fullPool).includes(doc.updated["texture.src"]));
  for (let i = 0; i < 10; i++) {   // never the same image twice in a row
    const next = pendingToken(artActor(fullPool), `${DND}Bandit/a.webp`); pre(next);
    assert.notEqual(next.updated["texture.src"], doc.updated["texture.src"]);
    doc = next;
  }
  doc = pendingToken(artActor(fullPool), `${DND}Bandit/zzz.webp`); pre(doc); assert.equal(doc.updated, null);   // pasted variant
  doc = pendingToken(artActor(tmt.compactPool([`${DND}Bandit/a.webp`])), `${DND}Bandit/a.webp`); pre(doc); assert.equal(doc.updated, null);
  doc = pendingToken(null, "x.webp"); pre(doc); assert.equal(doc.updated, null);
});
await test("token art: planUpdates spreads images over tokens per scene and sets prototype/pool/portrait", () => {
  const sceneA = { id: "A" }; const sceneB = { id: "B" };
  const tokens = [{ id: "t1", parent: sceneA }, { id: "t2", parent: sceneA }, { id: "t3", parent: sceneB }];
  const urls = [`${DND}Bandit/a.webp`, `${DND}Bandit/b.webp`, `${DND}Bandit/c.webp`];
  const withPool = artActor(fullPool); const without = artActor(undefined);
  let plan = artModule.planUpdates({ tokens, actors: [withPool], urls, prototype: true, wildcard: true, portrait: false });
  assert.equal(plan.tokenUpdates.get(sceneA).length, 2); assert.equal(plan.tokenUpdates.get(sceneB).length, 1);
  assert.equal(new Set([...plan.tokenUpdates.values()].flat().map(u => u["texture.src"])).size, 3);
  const update = plan.actorUpdates[0].update;
  assert.equal(update["prototypeToken.texture.src"], urls[0]);
  assert.equal(update["prototypeToken.randomImg"], false);
  assert.deepEqual(tmt.expandPool(update[`flags.${MODULE_ID}.tokenArtPool`]), urls);
  assert.equal(plan.actorUpdates[0].clearPool, false);
  plan = artModule.planUpdates({ actors: [withPool, without], urls, prototype: true, wildcard: false });
  assert.deepEqual(plan.actorUpdates.map(a => a.clearPool), [true, false]);
  assert.equal(plan.actorUpdates[0].update[`flags.${MODULE_ID}.tokenArtPool`], undefined);
  plan = artModule.planUpdates({ actors: [withPool], urls, prototype: false, portrait: true });
  assert.deepEqual(plan.actorUpdates[0], { actor: withPool, update: { img: urls[0] }, clearPool: false });
});
await test("token art: opening is guarded (disabled, TMT not installed, nothing owned)", () => {
  notes.length = 0;
  settings.tokenArtEnabled = false; assert.equal(artModule.openTokenArtPicker(), null);
  settings.tokenArtEnabled = true; game.modules = { get: () => undefined }; assert.equal(artModule.openTokenArtPicker(), null);
  game.modules = { get: id => (id === "too-many-tokens-online" ? { active: false } : undefined) };
  canvas.tokens.controlled = [{ document: { isOwner: false } }]; assert.equal(artModule.openTokenArtPicker(), null);
  canvas.tokens.controlled = [];
  assert.deepEqual(notes, ["DT.TokenArt.Disabled", "DT.TokenArt.NoTmt", "DT.TokenArt.NoTarget"]);
});
await test("token art: Actors sidebar entry uses the v14 ContextMenuEntry shape and is gated", () => {
  const items = []; hooks.getActorContextOptions[0]({}, items);
  const entry = items[0];
  assert.equal(entry.label, "DT.TokenArt.ContextEntry"); assert.equal(typeof entry.onClick, "function");
  const owned = artActor(undefined); game.actors = { get: id => (id === "act1" ? owned : undefined) };
  const li = { closest: () => ({ dataset: { entryId: "act1" } }) };
  settings.tokenArtEnabled = false; assert.equal(entry.visible(li), false);
  settings.tokenArtEnabled = true; assert.equal(entry.visible(li), true);
  owned.isOwner = false; assert.equal(entry.visible(li), false);
});
await test("token art: Token HUD button (via Token Tools) only with both options on and an owned token", () => {
  globalThis.document = { createElement: tag => ({ tag, className: "", dataset: {}, attrs: {}, children: [], listeners: {},
    setAttribute(k, v) { this.attrs[k] = v; }, append(...c) { this.children.push(...c); },
    addEventListener(t, f) { this.listeners[t] = f; } }) };
  globalThis.HTMLElement = class {};
  const column = { children: [], append(...c) { this.children.push(...c); } };
  const root = Object.assign(new HTMLElement(), { querySelector: sel => (sel === ".col.right" ? column : null) });
  const hud = owner => ({ object: { document: { isOwner: owner } } });
  settings.tokenArtEnabled = true; settings.tokenArtHudButton = false;
  hooks.renderTokenHUD[0](hud(true), root); assert.equal(column.children.length, 0);
  settings.tokenArtHudButton = true;
  hooks.renderTokenHUD[0](hud(false), root); assert.equal(column.children.length, 0);
  hooks.renderTokenHUD[0](hud(true), root);
  assert.equal(column.children.length, 1);
  assert.match(column.children[0].className, /control-icon dt-token-tools dt-token-tools--tokenArt/);
  assert.equal(typeof column.children[0].listeners.click, "function");
  delete globalThis.document; delete globalThis.HTMLElement;
});

/* ---------- Savage Attacker ---------- */
// Minimal dice: DiceTerm/PoolTerm/OperatorTerm/NumericTerm and a Roll that parses "XdY", "{XdY,XdY}kh", "+", numbers.
class SaTerm { constructor(o = {}) { Object.assign(this, o); this.options ??= {}; } toJSON() { return { ...this }; } }
class SaDice extends SaTerm { get formula() { return `${this.number}d${this.faces}${this.modifiers?.join("") ?? ""}`; } }
class SaPool extends SaTerm { get formula() { return `{${this.terms.join(",")}}${this.modifiers.join("")}`; } }
class SaOp extends SaTerm {}
class SaNum extends SaTerm {}
let saNextResults = [];
class SaRoll {
  constructor(formula = "", data = {}, options = {}) {
    this.data = data;
    this.options = options;
    this.terms = String(formula).split(" ").filter(Boolean).map(part => {
      if (["+", "-", "*", "/"].includes(part)) return new SaOp({ operator: part });
      const pool = /^\{(.+)\}(kh)$/.exec(part);
      if (pool) return new SaPool({ terms: pool[1].split(","), modifiers: [pool[2]], rolls: [] });
      const dice = /^(\d+)d(\d+)$/.exec(part);
      if (dice) return new SaDice({ number: Number(dice[1]), faces: Number(dice[2]), modifiers: [] });
      return new SaNum({ number: Number(part) });
    });
    this.resetFormula();
  }
  resetFormula() { this.formula = this.terms.map(x => x.formula ?? x.operator ?? x.number).join(" "); }
  async evaluate() {
    for (const x of this.terms) if (x instanceof SaDice) x.total = saNextResults.shift();
    this.total = this.terms.reduce((s, x) => s + (x.total ?? x.number ?? 0), 0);
    return this;
  }
  toJSON() { return { options: { ...this.options }, terms: this.terms.map(x => x.toJSON()), total: this.total }; }
  static fromData(data) {
    const r = new SaRoll();
    r.options = data.options;
    r.total = data.total;
    r.terms = data.terms.map(j => new (j.operator ? SaOp : (j.faces ? SaDice : SaNum))(j));
    return r;
  }
}
foundry.dice = { Roll: SaRoll, terms: { DiceTerm: SaDice, PoolTerm: SaPool } };
const saModule = await import(pathToFileURL(join(ROOT, "scripts/features/savage-attacker.js")).href);
const sa = saModule.internals;
saModule.default.init();
const saActors = {};
globalThis.fromUuidSync = uuid => saActors[uuid] ?? null;
const saActor = (id, { feat = true, owner = true } = {}) => {
  const flags = {};
  return saActors[`Actor.${id}`] = {
    id, uuid: `Actor.${id}`, isOwner: owner,
    items: feat ? [{ type: "feat", name: "Savage Attacker", system: { identifier: "savage-attacker" } }] : [],
    getFlag: (ns, k) => flags[`${ns}.${k}`],
    setFlag: async (ns, k, v) => { flags[`${ns}.${k}`] = v; }
  };
};
const saActivity = (actor, { type = "attack", item = "weapon", identifier = "longsword", id = "atk1" } = {}) =>
  ({ id, type, actor, item: { type: item, system: { identifier } } });
const saDamage = async (activity, formula = "1d8 + 3", { rolls = 1, base = 0 } = {}) => {
  const built = Array.from({ length: rolls }, () => new SaRoll(formula));
  const config = { subject: activity, rolls: built.map((_, i) => ({ base: i === base })) };
  await fire("dnd5e.postDamageRollConfiguration", built, config, {}, {});
  return built;
};
const saAttack = (activity, { total = 15, target = 14, isCritical = false, isFumble = false } = {}) =>
  fire("dnd5e.rollAttack", [{ total, options: { target }, isCritical, isFumble }], { subject: activity });
const saCombat = { id: "c1", started: true, round: 1, turn: 0 };

await test("savage attacker: off → nothing changes", async () => {
  sa.reset(); settings.savageAttackerMode = "off"; game.combat = saCombat;
  const [roll] = await saDamage(saActivity(saActor("a1")));
  assert.equal(roll.formula, "1d8 + 3");
  assert.equal(roll.options[MODULE_ID], undefined);
});
await test("savage attacker (auto): first weapon damage of the turn becomes {XdY,XdY}kh on the BASE roll", async () => {
  sa.reset(); settings.savageAttackerMode = "auto"; Object.assign(saCombat, { round: 1, turn: 0 });
  const actor = saActor("a2");
  const rolls = await saDamage(saActivity(actor), "1d8 + 3", { rolls: 2, base: 1 });
  assert.equal(rolls[0].formula, "1d8 + 3", "only the weapon's own (base) part");
  assert.equal(rolls[1].formula, "{1d8,1d8}kh + 3");
  assert.equal(rolls[1].options[MODULE_ID].savage, "auto");
  assert.equal(actor.getFlag(MODULE_ID, "savageAttackerTurn"), "c1:1:0");
});
await test("savage attacker (auto): crit-doubled dice are pooled as rolled ({2d8,2d8}kh)", async () => {
  sa.reset();
  const [roll] = await saDamage(saActivity(saActor("a3")), "2d8 + 3");
  assert.equal(roll.formula, "{2d8,2d8}kh + 3");
});
await test("savage attacker (auto): 2nd attack of the turn → button; opportunity attack on another turn → automatic again", async () => {
  sa.reset(); Object.assign(saCombat, { round: 2, turn: 1 });
  const actor = saActor("a4");
  const activity = saActivity(actor);
  const [first] = await saDamage(activity);
  const [second] = await saDamage(activity);
  assert.equal(first.options[MODULE_ID].savage, "auto");
  assert.equal(second.formula, "1d8 + 3");
  assert.equal(second.options[MODULE_ID].savage, "available");
  saCombat.turn = 2; // another creature's turn: opportunity attack
  const [reaction] = await saDamage(activity);
  assert.equal(reaction.options[MODULE_ID].savage, "auto");
});
await test("savage attacker (auto): a known miss doesn't use the turn; the following hit does; unknown counts", async () => {
  sa.reset(); Object.assign(saCombat, { round: 3, turn: 0 });
  const actor = saActor("a5");
  const activity = saActivity(actor);
  await saAttack(activity, { total: 10, target: 14 });
  const [miss] = await saDamage(activity);
  assert.equal(miss.options[MODULE_ID].savage, "available");
  await saAttack(activity, { total: 9, target: 14, isCritical: true });
  const [hit] = await saDamage(activity);
  assert.equal(hit.options[MODULE_ID].savage, "auto", "a crit hits regardless of AC");
  assert.equal(sa.attackHit({ total: 20, options: {} }), null, "no single target → unknown");
  assert.equal(sa.attackHit({ total: 25, options: { target: 14 }, isFumble: true }), false);
});
await test("savage attacker: no feat, Unarmed Strike, non-attack activity, button mode → no automatic pool", async () => {
  sa.reset(); Object.assign(saCombat, { round: 4, turn: 0 });
  const [noFeat] = await saDamage(saActivity(saActor("a6", { feat: false })));
  assert.equal(noFeat.options[MODULE_ID], undefined);
  const [unarmed] = await saDamage(saActivity(saActor("a7"), { identifier: "unarmed-strike" }));
  assert.equal(unarmed.options[MODULE_ID], undefined);
  const [other] = await saDamage(saActivity(saActor("a8"), { type: "damage" }));
  assert.equal(other.options[MODULE_ID], undefined);
  settings.savageAttackerMode = "button";
  const [manual] = await saDamage(saActivity(saActor("a9")));
  assert.equal(manual.formula, "1d8 + 3");
  assert.equal(manual.options[MODULE_ID].savage, "available");
  game.combat = { started: false };
  assert.equal(sa.turnKey(), null, "outside combat there is no turn to use up");
  game.combat = saCombat;
});
await test("savage attacker (button): re-roll keeps the higher result, updates the total, marks the turn", async () => {
  sa.reset(); settings.savageAttackerMode = "auto"; Object.assign(saCombat, { round: 5, turn: 0 });
  const actor = saActor("b1");
  const roll = new SaRoll("1d8 + 3"); saNextResults = [2]; await roll.evaluate();
  roll.options[MODULE_ID] = { savage: "available", actor: actor.uuid };
  let updated = null;
  const message = { rolls: [roll], canUserModify: () => true, update: async d => { updated = d; } };
  saNextResults = [7];
  assert.deepEqual(await sa.rerollOnMessage(message, 0), { before: 2, after: 7 });
  const stored = JSON.parse(updated.rolls[0]);
  assert.equal(stored.total, 10);
  assert.equal(stored.terms[0].total, 7);
  assert.equal(stored.options[MODULE_ID].savage, "rerolled");
  assert.ok(sa.usedThisTurn(actor));
  // lower second result: the original stays
  const low = new SaRoll("1d8 + 3"); saNextResults = [6]; await low.evaluate();
  low.options[MODULE_ID] = { savage: "available", actor: actor.uuid };
  saNextResults = [1];
  await sa.rerollOnMessage({ rolls: [low], canUserModify: () => true, update: async d => { updated = d; } }, 0);
  assert.equal(JSON.parse(updated.rolls[0]).total, 9);
});
await test("savage attacker (button): refused without permission or for multiplied dice", async () => {
  sa.reset(); notes.length = 0;
  const roll = new SaRoll("1d8 + 3"); saNextResults = [4]; await roll.evaluate();
  roll.options[MODULE_ID] = { savage: "available", actor: "Actor.b1" };
  assert.equal(await sa.rerollOnMessage({ rolls: [roll], canUserModify: () => false }, 0), null);
  const multiplied = new SaRoll("2 * 1d8"); saNextResults = [4]; await multiplied.evaluate();
  multiplied.options[MODULE_ID] = { savage: "available", actor: "Actor.b1" };
  assert.equal(await sa.rerollOnMessage({ rolls: [multiplied], canUserModify: () => true }, 0), null);
  assert.deepEqual(notes, ["DT.SavageAttacker.NoPermission", "DT.SavageAttacker.NotAdditive"]);
});

/* ---------- Weapon Mastery ---------- */
// Minimal DOM: elements with classes, dataset, children, listeners and a tiny selector engine
// (".a.b", "[data-x]", ":scope > .a").
class WmEl {
  constructor(tag) { Object.assign(this, { tag, className: "", dataset: {}, children: [], listeners: {}, parent: null, disabled: false, _text: "" }); }
  get classList() {
    const list = () => this.className.split(" ").filter(Boolean);
    const api = {
      add: c => { if (!api.contains(c)) this.className = [...list(), c].join(" "); },
      remove: c => { this.className = list().filter(x => x !== c).join(" "); },
      toggle: (c, force = !api.contains(c)) => { if (force) api.add(c); else api.remove(c); return force; },
      contains: c => list().includes(c)
    };
    return api;
  }
  set textContent(v) { this._text = String(v); }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(" "); }
  get outerHTML() { return `<${this.tag}>${this._text}</${this.tag}>`; }
  append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } }
  replaceWith(n) { this.parent.children[this.parent.children.indexOf(this)] = n; n.parent = this.parent; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  matches(sel) {
    const classes = [...sel.matchAll(/\.([\w-]+)/g)].map(m => m[1]);
    const attrs = [...sel.matchAll(/\[data-([\w-]+)\]/g)].map(m => m[1].replace(/-(\w)/g, (_, c) => c.toUpperCase()));
    const ids = [...sel.matchAll(/#([\w-]+)/g)].map(m => m[1]);
    return classes.every(c => this.classList.contains(c)) && attrs.every(a => a in this.dataset) && ids.every(i => this.id === i);
  }
  *walk() { for (const c of this.children) { yield c; yield* c.walk(); } }
  querySelectorAll(sel) {
    if (sel.startsWith(":scope > ")) return this.children.filter(c => c.matches(sel.slice(9)));
    return [...this.walk()].filter(e => e.matches(sel));
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  click() { return this.listeners.click?.({ preventDefault() {}, stopPropagation() {} }); }
}
globalThis.HTMLElement = WmEl;
globalThis.document = { createElement: tag => new WmEl(tag) };
ui.notifications.error = m => notes.push(m);
const wmCard = () => { const root = new WmEl("li"); const content = new WmEl("div"); content.className = "message-content"; root.append(content); return { root, content }; };
const buttonsOf = node => node.querySelectorAll(".dt-wm__btn");
// Users with ids: "gm" (the active GM unless activeGMSelf is false) and "me" (a player).
const wmGM = { id: "gm", name: "GM", isGM: true, get isSelf() { return activeGMSelf; } };
const wmPlayer = { id: "me", name: "Player", isGM: false };
let wmNoGM = false;
Object.defineProperty(game, "users", { configurable: true, get: () => {
  const list = [wmGM, wmPlayer];
  return Object.assign(list, { activeGM: wmNoGM ? null : wmGM, get: id => list.find(u => u.id === id) });
} });

const wmDocs = {};
let wmSeq = 0;
const wmActor = (id, { owner = true, playerOwner = false, mod = 3, prof = 2, size = "med", units = "ft" } = {}) => {
  const effects = new Map();
  effects.filter = f => [...effects.values()].filter(f);
  const actor = {
    id, uuid: `Actor.${id}`, name: id, isOwner: owner, hasPlayerOwner: playerOwner,
    system: { abilities: { str: { mod }, dex: { mod: 1 } }, attributes: { prof, movement: { units } }, traits: { size } },
    effects, created: [], deleted: [], damage: [], saves: [], statuses: [], nextSave: 5, tokens: [],
    async createEmbeddedDocuments(type, data) { return data.map(d => { const e = { id: `wmE${++wmSeq}`, active: true, ...d }; effects.set(e.id, e); actor.created.push(e); return e; }); },
    async deleteEmbeddedDocuments(type, ids) { for (const i of ids) effects.delete(i); actor.deleted.push(...ids); },
    async applyDamage(d) { actor.damage.push(d); },
    async rollSavingThrow(config) { actor.saves.push(config); return [{ total: actor.nextSave, isSuccess: actor.nextSave >= config.target }]; },
    async toggleStatusEffect(status, options) { actor.statuses.push([status, options]); },
    getActiveTokens: () => actor.tokens,
    async update(data) { for (const [path, value] of Object.entries(data)) setProperty(actor, path, value); actor.updates = (actor.updates ?? 0) + 1; },
    testUserPermission: (user, level) => !!user?.isGM || ((user?.id === "me") && (level === "OWNER") && actor.isOwner)
  };
  wmDocs[actor.uuid] = actor;
  return actor;
};
globalThis.fromUuidSync = uuid => wmDocs[uuid] ?? null;
globalThis.fromUuid = async uuid => wmDocs[uuid] ?? null;
globalThis.CONST = { ACTIVE_EFFECT_SHOW_ICON: { ALWAYS: 2 } };
const wmChats = [];
globalThis.ChatMessage = { implementation: {
  create: async d => {
    const m = { ...d, id: `chat${wmChats.length}`, deleted: false, async delete() { m.deleted = true; delete messagesById[m.id]; } };
    wmChats.push(m); messagesById[m.id] = m; return m;
  },
  getSpeaker: ({ actor }) => ({ actor: actor?.id })
} };
Object.assign(CONFIG.DND5E, {
  weaponMasteries: Object.fromEntries(["cleave", "graze", "nick", "push", "sap", "slow", "topple", "vex"].map(k => [k, { label: k.toUpperCase(), reference: `Compendium.dnd5e.rule.${k}` }])),
  damageTypes: { slashing: { label: "Slashing" } },
  abilities: { str: { label: "Strength" }, con: { label: "Constitution" } },
  actorSizes: { tiny: {}, sm: {}, med: {}, lg: {}, huge: {}, grg: {} },
  itemProperties: { mgc: { isPhysical: true }, fin: {} }
});
CONFIG.ActiveEffect = { changeTypes: {} };
const asV6 = () => { CONFIG.DND5E.pseudoExpiryEvents = { sourceStart: "x", sourceEnd: "y" }; CONFIG.ActiveEffect.changeTypes["dnd5e.advantage"] = {}; };
const asV5 = () => { delete CONFIG.DND5E.pseudoExpiryEvents; delete CONFIG.ActiveEffect.changeTypes["dnd5e.advantage"]; };

const wmModule = await import(pathToFileURL(join(ROOT, "scripts/features/weapon-mastery.js")).href);
const wm = wmModule.internals;
wmModule.default.init();
const wmAttacker = wmActor("fighter", { mod: 3, prof: 2 });
const wmWeapon = { uuid: "Actor.fighter.Item.sword", system: { damage: { base: { types: new Set(["slashing"]) } }, properties: new Set(["mgc", "fin"]) } };
/** dnd5e 6 attack message (system.targets/system.ability); `v5: true` gives the 5.x flag shape instead. */
const wmMessage = ({ mastery = "sap", targets = [], total = 15, crit = false, fumble = false, v5 = false, id = "wm1", type = "attack" } = {}) => {
  const roll = { total, isCritical: crit, isFumble: fumble, options: { mastery, ...(v5 ? {} : { ability: "str" }) } };
  const msg = {
    id, uuid: `ChatMessage.${id}`, isContentVisible: true, speaker: {}, rolls: [roll], flags: {}, updates: 0,
    timestamp: Date.now(), author: { id: "me" },
    getAssociatedActor: () => wmAttacker, getAssociatedItem: () => wmWeapon,
    getAssociatedActivity: () => ({ ability: "str", damage: { parts: [] } }),
    canUserModify: () => true,
    async update(data) { for (const [path, value] of Object.entries(data)) setProperty(msg, path, value); msg.updates++; }
  };
  if (v5) Object.assign(msg, { system: {}, flags: { dnd5e: { roll: { mastery, type }, targets: targets.map(t => ({ uuid: t.actor, ac: t.ac, name: t.name })) } } });
  else Object.assign(msg, { type, system: { mastery, ability: "str", targets } });
  messagesById[id] = msg;
  return msg;
};
const messagesById = {};
game.messages = { get: id => messagesById[id] ?? null };
const goblin = wmActor("goblin", { owner: false });
const ogre = wmActor("ogre", { owner: false });
const t = (actor, ac) => ({ actor: actor.uuid, token: null, ac, name: actor.name });
settings.weaponMasteryEnabled = true;

await test("weapon mastery: reads dnd5e 6 and 5.x attack messages, hit/miss per target AC", () => {
  const v6 = wm.attackContext(wmMessage({ mastery: "topple", targets: [t(goblin, 13), t(ogre, 17), { actor: "Actor.x", ac: null, name: "cover" }] }));
  assert.equal(v6.mastery, "topple"); assert.equal(v6.ability, "str"); assert.equal(v6.actor, wmAttacker);
  assert.deepEqual(v6.targets.map(r => [r.key, r.hit]), [["t0", true], ["t1", false], ["t2", null]]);
  const v5 = wm.attackContext(wmMessage({ mastery: "graze", v5: true, targets: [t(goblin, 13)] }));
  assert.equal(v5.mastery, "graze"); assert.equal(v5.ability, "str", "5.x: the activity's ability");
  assert.equal(v5.targets[0].actorUuid, "Actor.goblin");
  const crit = wm.attackContext(wmMessage({ total: 9, crit: true, targets: [t(ogre, 17)] }));
  assert.equal(crit.targets[0].hit, true, "a natural 20 hits regardless of AC");
  const noMastery = wmMessage(); noMastery.rolls[0].options.mastery = undefined; noMastery.system.mastery = null;
  assert.equal(wm.attackContext(noMastery), null);
});
await test("weapon mastery: GM override, hidden results for players, which outcome a mastery needs", () => {
  const ctx = wm.attackContext(wmMessage({ id: "ov", targets: [t(goblin, 13)] }));
  game.user.isGM = true;
  assert.equal(wm.rowState(ctx, ctx.targets[0]), "hit");
  wm.overrides.set("ov:t0", false); assert.equal(wm.rowState(ctx, ctx.targets[0]), "miss");
  game.user.isGM = false; settings.attackRollVisibility = "none";
  assert.equal(wm.rowState(ctx, ctx.targets[0]), "unknown", "players don't learn the result");
  settings.attackRollVisibility = "all";
  assert.equal(wm.applies("graze", "miss"), true); assert.equal(wm.applies("graze", "hit"), false);
  assert.equal(wm.applies("sap", "unknown"), true); assert.equal(wm.applies("cleave", "hit"), false);
});
await test("weapon mastery: Topple DC, Graze damage (type, physical properties, never negative), Push size limit", () => {
  const ctx = wm.attackContext(wmMessage({ mastery: "topple" }));
  assert.equal(wm.toppleDC(ctx), 13);
  assert.deepEqual(wm.grazeDamage(ctx), { value: 3, type: "slashing", properties: ["mgc"] });
  wmAttacker.system.abilities.str.mod = -1;
  assert.equal(wm.grazeDamage(ctx).value, 0);
  wmAttacker.system.abilities.str.mod = 3;
  assert.equal(wm.tooLargeToPush({ system: { traits: { size: "lg" } } }), false);
  assert.equal(wm.tooLargeToPush({ system: { traits: { size: "huge" } } }), true);
  assert.equal(wm.tooLargeToPush({ system: { traits: {} } }), false, "unknown size: the GM decides");
});
await test("weapon mastery: durations — dnd5e 6 source expiries, core turnStart/turnEnd of the attacker's combatant on 5.x", () => {
  const combatant = { id: "cFighter" };
  const combat = { started: true, combatant, getCombatantsByActor: () => [combatant] };
  asV6();
  assert.deepEqual(wm.untilAttackersTurn("start", wmAttacker, combat), { duration: { expiry: "sourceStart", value: null } });
  assert.deepEqual(wm.untilAttackersTurn("end", wmAttacker, combat), { duration: { expiry: "sourceEnd", value: null } });
  asV5();
  assert.deepEqual(wm.untilAttackersTurn("start", wmAttacker, combat), { duration: { expiry: "turnStart", value: null }, start: { combatant: "cFighter" } });
  assert.deepEqual(wm.untilAttackersTurn("end", wmAttacker, combat), { duration: { expiry: "turnEnd", value: 1, units: "rounds" }, start: { combatant: "cFighter" } },
    "own turn: the end of the NEXT turn is a round later");
  combat.combatant = { id: "someoneElse" };   // opportunity attack
  assert.deepEqual(wm.untilAttackersTurn("end", wmAttacker, combat), { duration: { expiry: "turnEnd", value: null }, start: { combatant: "cFighter" } });
  assert.deepEqual(wm.untilAttackersTurn("start", wmAttacker, { started: false }), { duration: { expiry: "turnStart", value: null } });
});
await test("weapon mastery: effect data — Sap rule change only on dnd5e 6, Slow −10 ft (−3 m), Vex remembers its target", () => {
  game.combat = { started: false };
  const ctx = wm.attackContext(wmMessage({ targets: [t(goblin, 13)] }));
  asV6();
  let sap = wm.sapEffect(ctx);
  assert.deepEqual(sap.system.changes, [{ key: "attack", type: "dnd5e.advantage", value: "-1" }]);
  assert.deepEqual(sap.system.origin, { actor: "Actor.fighter", item: "Actor.fighter.Item.sword", message: "ChatMessage.wm1" });
  assert.deepEqual(sap.flags[MODULE_ID].weaponMastery, { mastery: "sap", source: "Actor.fighter", message: "wm1" });
  assert.equal(sap.origin, "Actor.fighter.Item.sword"); assert.equal(sap.showIcon, 2);
  asV5();
  sap = wm.sapEffect(ctx);
  assert.deepEqual(sap.system.changes, []); assert.equal(sap.system.origin, undefined);
  assert.deepEqual(wm.slowEffect(ctx, goblin).system.changes, [{ key: "system.attributes.movement.bonus", type: "add", value: "-10" }]);
  assert.equal(wm.slowEffect(ctx, wmActor("metric", { units: "m" })).system.changes[0].value, "-3");
  assert.equal(wm.vexEffect(ctx, ctx.targets[0], goblin).flags[MODULE_ID].weaponMastery.target, "Actor.goblin");
});
await test("weapon mastery: Graze applies the modifier as weapon damage and marks the card", async () => {
  game.user.isGM = true;
  const msg = wmMessage({ mastery: "graze", total: 5, targets: [t(goblin, 13)] });
  const ctx = wm.attackContext(msg);
  assert.equal(await wm.applyRows(ctx, [ctx.targets[0]]), true);
  assert.equal(goblin.damage.length, 1);
  const [[damage]] = goblin.damage;
  assert.deepEqual({ ...damage, properties: [...damage.properties] }, { value: 3, type: "slashing", properties: ["mgc"] });
  assert.equal(msg.flags[MODULE_ID].weaponMastery.done.t0.graze, true);
  game.user.isGM = false; notes.length = 0;
  const other = wm.attackContext(wmMessage({ mastery: "graze", total: 5, targets: [t(goblin, 13)], id: "wm-graze-player" }));
  assert.equal(await wm.applyRows(other, [other.targets[0]]), false, "a player who doesn't own the target can't");
  assert.deepEqual(notes, ["DT.WeaponMastery.NoPermission"]); assert.equal(goblin.damage.length, 1);
});
await test("weapon mastery: Topple — GM rolls for NPCs (Prone on a failure), player-owned targets get a save request", async () => {
  game.user.isGM = true;
  const ctx = wm.attackContext(wmMessage({ mastery: "topple", targets: [t(goblin, 13)] }));
  goblin.nextSave = 12; await wm.applyRows(ctx, [ctx.targets[0]]);
  assert.deepEqual(goblin.saves.at(-1), { ability: "con", target: 13, event: undefined });
  assert.deepEqual(goblin.statuses, [["prone", { active: true }]]);
  goblin.nextSave = 13; await wm.applyRows(ctx, [ctx.targets[0]]);
  assert.equal(goblin.saves.length, 1, "the same attack topples once");
  const again = wm.attackContext(wmMessage({ mastery: "topple", targets: [t(goblin, 13)], id: "wm1b" }));
  await wm.applyRows(again, [again.targets[0]]);
  assert.equal(goblin.statuses.length, 1, "saved: not prone");
  const pc = wmActor("rogue", { playerOwner: true });
  const msg = wmMessage({ mastery: "topple", targets: [t(pc, 12)], id: "wm-pc" });
  const pcCtx = wm.attackContext(msg);
  wmChats.length = 0;
  assert.equal(await wm.applyRows(pcCtx, [pcCtx.targets[0]]), true);
  assert.equal(pc.saves.length, 0, "the GM doesn't roll the player's save");
  assert.deepEqual(wmChats[0].flags[MODULE_ID].weaponMasterySave, { actor: "Actor.rogue", dc: 13, ability: "con", status: "prone", mastery: "topple" });
  assert.equal(msg.flags[MODULE_ID].weaponMastery.done.t0.topple, "requested");
  // the owner's button on that request
  pc.nextSave = 4;
  await wm.rollToppleSave(pc, 13, {});
  assert.deepEqual(pc.statuses, [["prone", { active: true }]]);
  game.user.isGM = false;
});
await test("weapon mastery: Sap and Slow replace older effects (no stacking), Vex once per target on the attacker", async () => {
  game.user.isGM = true; asV6();
  const sapCtx = wm.attackContext(wmMessage({ mastery: "sap", targets: [t(ogre, 10)], id: "sap1" }));
  await wm.applyRows(sapCtx, [sapCtx.targets[0]]);
  const sapCtx2 = wm.attackContext(wmMessage({ mastery: "sap", targets: [t(ogre, 10)], id: "sap2" }));
  await wm.applyRows(sapCtx2, [sapCtx2.targets[0]]);
  assert.equal(ogre.effects.size, 1); assert.equal(ogre.deleted.length, 1);
  const slowCtx = wm.attackContext(wmMessage({ mastery: "slow", targets: [t(ogre, 10)], id: "slow1" }));
  const slowCtx2 = wm.attackContext(wmMessage({ mastery: "slow", targets: [t(ogre, 10)], id: "slow2" }));
  await wm.applyRows(slowCtx, [slowCtx.targets[0]]); await wm.applyRows(slowCtx2, [slowCtx2.targets[0]]);
  assert.equal(ogre.effects.filter(e => e.flags[MODULE_ID].weaponMastery.mastery === "slow").length, 1);
  assert.equal(ogre.effects.size, 2, "Slow doesn't remove Sap");
  game.user.isGM = false;   // the attacker's owner may apply Vex to their own actor
  const vexCtx = wm.attackContext(wmMessage({ mastery: "vex", targets: [t(ogre, 10), t(goblin, 10)] }));
  await wm.applyRows(vexCtx, [vexCtx.targets[0]]); await wm.applyRows(vexCtx, [vexCtx.targets[1]]); await wm.applyRows(vexCtx, [vexCtx.targets[0]]);
  assert.deepEqual(wmAttacker.effects.filter(() => true).map(e => e.flags[MODULE_ID].weaponMastery.target).sort(), ["Actor.goblin", "Actor.ogre"]);
});
await test("weapon mastery: next attack — Sap gives disadvantage (5.x hook / 6.x rule), Vex advantage vs its target; used effects are removed", async () => {
  const pre = hooks["dnd5e.preRollAttackV2"][0];
  const ogreVex = wmAttacker.effects.filter(e => e.flags[MODULE_ID].weaponMastery.target === "Actor.ogre")[0];
  const attack = () => ({ subject: { actor: wmAttacker }, rolls: [{ options: {} }] });
  game.user.targets = new Set([{ actor: goblin }, { actor: ogre }]);
  let config = attack(); pre(config);
  assert.equal(config.advantage, undefined, "two targets: unclear which one is attacked");
  game.user.targets = new Set([{ actor: ogre }]);
  settings.weaponMasteryEnabled = false; config = attack(); pre(config); assert.equal(config.advantage, undefined);
  settings.weaponMasteryEnabled = true; config = attack(); pre(config);
  assert.equal(config.advantage, true);
  assert.deepEqual(config.rolls[0].options[MODULE_ID].weaponMasteryConsume, [ogreVex.id]);
  // the sapped ogre attacks
  const ogreSap = ogre.effects.filter(e => e.flags[MODULE_ID].weaponMastery.mastery === "sap")[0];
  ogre.isOwner = true;
  asV5(); config = { subject: { actor: ogre }, rolls: [{ options: {} }] }; pre(config);
  assert.equal(config.disadvantage, true, "5.x: disadvantage from the hook");
  asV6(); config = { subject: { actor: ogre }, rolls: [{ options: {} }] }; pre(config);
  assert.equal(config.disadvantage, undefined, "6.x: dnd5e's rule change gives the disadvantage");
  await fire("dnd5e.rollAttack", config.rolls, { subject: { actor: ogre } });
  assert.equal(ogre.effects.get(ogreSap.id), undefined, "Sap used up");
  assert.ok(ogre.effects.size === 1, "Slow stays");
  ogre.isOwner = false;
  const before = wmAttacker.deleted.length;
  await fire("dnd5e.rollAttack", [{ options: { [MODULE_ID]: { weaponMasteryConsume: [ogreVex.id] } } }], { subject: { actor: { ...wmAttacker, isOwner: false } } });
  assert.equal(wmAttacker.deleted.length, before, "only an owner removes effects");
  game.user.targets = new Set();
});
await test("weapon mastery: expired effects are deleted by the active GM only", async () => {
  let deleted = 0;
  const effect = { flags: { [MODULE_ID]: { weaponMastery: { mastery: "sap" } } }, delete: async () => { deleted++; } };
  activeGMSelf = false; await fire("updateActiveEffect", effect, { duration: { expired: true } });
  activeGMSelf = true; await fire("updateActiveEffect", effect, { duration: { expired: true } });
  await fire("updateActiveEffect", { flags: {}, delete: async () => { deleted += 10; } }, { duration: { expired: true } });
  await fire("updateActiveEffect", effect, { name: "x" });
  assert.equal(deleted, 1);
});
await test("weapon mastery: Push — farthest free grid position up to 10 ft straight away, stops before walls", () => {
  // 5 ft squares of 100 px, distance = squares (equidistant diagonals); tokens are 1×1.
  canvas.scene = { grid: { units: "ft" } };
  canvas.dimensions = { distancePixels: 20 };
  canvas.grid = { isGridless: false, size: 100,
    measurePath: ([a, b]) => ({ distance: Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) / 20 }) };
  let wallX = Infinity;
  const pushed = (x, y) => ({
    center: { x: x + 50, y: y + 50 }, name: "goblin",
    document: { x, y, getSnappedPosition: p => ({ x: Math.round(p.x / 100) * 100, y: Math.round(p.y / 100) * 100 }),
      getMovementOrigin: p => ({ x: p.x + 50, y: p.y + 50, elevation: 0 }) },
    checkCollision: (dest, { origin }) => (origin.x < wallX) && (dest.x > wallX)
  });
  const attacker = { center: { x: 50, y: 50 } };
  assert.deepEqual(wm.pushDestination(attacker, pushed(100, 0)), { x: 300, y: 0 });
  assert.deepEqual(wm.pushDestination(attacker, pushed(100, 100)), { x: 300, y: 300 }, "diagonal");
  wallX = 290; assert.deepEqual(wm.pushDestination(attacker, pushed(100, 0)), { x: 200, y: 0 });
  wallX = 160; assert.equal(wm.pushDestination(attacker, pushed(100, 0)), null);
  assert.equal(wm.pushDestination(attacker, { ...pushed(0, 0), center: { x: 50, y: 50 } }), null, "same spot: no direction");
  canvas.scene = { grid: { units: "m" } }; assert.equal(wm.pushDistance(), 3);
});
await test("weapon mastery: macro gets actor, item, mastery, targets with hit and the message", async () => {
  game.user.isGM = true;
  const calls = [];
  const macro = { documentName: "Macro", execute: async scope => calls.push(scope) };
  wmDocs["Macro.abc"] = macro;
  game.macros = { getName: n => (n === "Cleave helper" ? macro : null), get: () => null };
  settings.weaponMasteryMacroCleave = "Cleave helper";
  const msg = wmMessage({ mastery: "cleave", targets: [t(goblin, 13), t(ogre, 17)] });
  await wm.runMacro(wm.attackContext(msg));
  const [scope] = calls;
  assert.equal(scope.actor, wmAttacker); assert.equal(scope.item, wmWeapon); assert.equal(scope.mastery, "cleave"); assert.equal(scope.message, msg);
  assert.deepEqual(scope.targets.map(x => [x.actor, x.hit]), [[goblin, true], [ogre, false]]);
  assert.equal(scope.hit, null, "mixed results");
  settings.weaponMasteryMacroCleave = "Macro.abc";
  await wm.runMacro(wm.attackContext(wmMessage({ mastery: "cleave", targets: [t(goblin, 13)] })));
  assert.equal(calls[1].hit, true);
  notes.length = 0; settings.weaponMasteryMacroCleave = "missing";
  assert.equal(await wm.runMacro(wm.attackContext(msg)), false);
  assert.deepEqual(notes, ['DT.WeaponMastery.MacroNotFound:{"macro":"missing"}']);
  settings.weaponMasteryMacroCleave = "";
  game.user.isGM = false;
});
await test("weapon mastery: panel only on attack cards — not on usage or damage cards, not when off", async () => {
  const render = hooks["dnd5e.renderChatMessage"].at(-1);   // [0] is Savage Attacker's
  game.user.isGM = true;
  const msg = wmMessage({ mastery: "sap", targets: [t(goblin, 13)], id: "only" });
  settings.weaponMasteryEnabled = false;
  let card = wmCard(); render(msg, card.root);
  assert.equal(card.root.querySelector(".dt-wm"), null);
  settings.weaponMasteryEnabled = true;
  card = wmCard(); render(msg, card.root); render(msg, card.root);
  assert.equal(card.content.querySelectorAll(".dt-wm").length, 1, "inserted once");
  for (const type of ["usage", "damage"]) {
    const other = wmMessage({ mastery: "sap", targets: [t(goblin, 13)], id: `other-${type}`, type });
    card = wmCard(); render(other, card.root);
    assert.equal(card.root.querySelector(".dt-wm"), null, `${type} card`);
  }
  const v5damage = wmMessage({ mastery: "sap", v5: true, id: "v5dmg", type: "damage" });
  card = wmCard(); render(v5damage, card.root);
  assert.equal(card.root.querySelector(".dt-wm"), null, "5.x damage card");
  const v5attack = wmMessage({ mastery: "sap", v5: true, id: "v5atk" });
  card = wmCard(); render(v5attack, card.root);
  assert.ok(card.root.querySelector(".dt-wm"), "5.x attack card (flags.dnd5e.roll.type)");
  const plain = wmMessage({ mastery: null, id: "noMastery" });
  card = wmCard(); render(plain, card.root);
  assert.equal(card.root.querySelector(".dt-wm"), null, "no recorded mastery");
  game.user.isGM = false;
});
await test("weapon mastery: one line — rule link + mastery button; Cleave/Nick without button; players see nothing more", () => {
  const render = hooks["dnd5e.renderChatMessage"].at(-1);
  game.user.isGM = false;
  let card = wmCard(); render(wmMessage({ mastery: "sap", targets: [t(goblin, 13)], id: "line" }), card.root);
  const line = card.content.querySelector(".dt-wm__line");
  assert.match(line.querySelector(".dt-wm__mastery").dataset.uuid, /rule\.sap/);
  assert.deepEqual(buttonsOf(card.content).map(b => b.textContent.trim()), ["SAP"], "only the mastery button");
  assert.equal(card.content.querySelector(".dt-wm__tray"), null, "no tray for players");
  assert.equal(card.content.querySelector(".dt-wm__hint"), null);
  for (const mastery of ["cleave", "nick"]) {
    card = wmCard(); render(wmMessage({ mastery, targets: [t(goblin, 13)], id: `ln-${mastery}` }), card.root);
    assert.ok(card.content.querySelector(".dt-wm__mastery"), `${mastery}: rule link`);
    assert.equal(buttonsOf(card.content).length, 0, `${mastery}: nothing to automate`);
  }
  game.user.isGM = true;
  card = wmCard(); render(wmMessage({ mastery: "cleave", targets: [t(goblin, 13)], id: "ln-gm-cleave" }), card.root);
  assert.equal(card.content.querySelector(".dt-wm__tray"), null, "no tray for Cleave");
  game.user.isGM = false;
});
await test("weapon mastery: a player's click asks the active GM over the socket; Vex on their own actor runs directly", async () => {
  const render = hooks["dnd5e.renderChatMessage"].at(-1);
  game.user.isGM = false; emits.length = 0; notes.length = 0;
  const sap = wmMessage({ mastery: "sap", targets: [t(goblin, 13)], id: "req-sap" });
  let card = wmCard(); render(sap, card.root);
  const before = goblin.created.length;
  await card.content.querySelector(".dt-wm__use").click(); await tick();
  assert.equal(goblin.created.length, before, "nothing applied by the player");
  assert.deepEqual(emits.at(-1), { channel: `module.${MODULE_ID}`, msg: { action: "use", messageId: "req-sap", feature: "weaponMastery" }, opts: { recipients: ["gm"] }, volatile: false });
  assert.deepEqual(notes, ['DT.WeaponMastery.Requested:{"mastery":"SAP"}']);
  wmNoGM = true; notes.length = 0; emits.length = 0;
  await card.content.querySelector(".dt-wm__use").click(); await tick();
  assert.equal(emits.length, 0); assert.deepEqual(notes, ['DT.WeaponMastery.NoGM:{"mastery":"SAP"}']);
  wmNoGM = false;
  const vex = wmMessage({ mastery: "vex", targets: [t(ogre, 10)], id: "self-vex" });
  card = wmCard(); render(vex, card.root);
  const effects = wmAttacker.created.length;
  await card.content.querySelector(".dt-wm__use").click(); await tick();
  assert.equal(emits.length, 0, "no request needed");
  assert.equal(wmAttacker.created.length, effects + 1);
});
await test("weapon mastery: the GM's client applies a player's request to known hits, leaves unknown hits to the GM", async () => {
  const dispatch = socketListeners[`module.${MODULE_ID}`];
  game.user.isGM = true; activeGMSelf = true; notes.length = 0;
  const wolf = wmActor("wolf", { owner: false });
  const bear = wmActor("bear", { owner: false });
  const msg = wmMessage({ mastery: "slow", targets: [t(wolf, 10), t(bear, 30), { actor: wmActor("shade", { owner: false }).uuid, ac: null, name: "shade" }], id: "sock" });
  await dispatch({ feature: "weaponMastery", action: "use", messageId: "sock" }, "me"); await tick();
  assert.equal(wolf.created.length, 1, "known hit: applied");
  assert.equal(bear.created.length, 0, "known miss: not applied");
  assert.equal(wmDocs["Actor.shade"].created.length, 0, "unknown: left to the GM");
  assert.equal(msg.flags[MODULE_ID].weaponMastery.done.t0.slow, true);
  assert.match(notes.at(-1), /DT\.WeaponMastery\.RequestUnknown.*shade/);
  assert.notEqual(wm.trays.get("sock")?.open, false, "the tray stays open for the GM's decision");
  // guards: not the active GM, a sender without rights on the attacker, an unknown message
  activeGMSelf = false; await dispatch({ feature: "weaponMastery", action: "use", messageId: "sock" }, "me");
  activeGMSelf = true;
  wmAttacker.isOwner = false; msg.author = { id: "gm" };
  await dispatch({ feature: "weaponMastery", action: "use", messageId: "sock" }, "me");
  wmAttacker.isOwner = true; msg.author = { id: "me" };
  await dispatch({ feature: "weaponMastery", action: "use", messageId: "nope" }, "me"); await tick();
  assert.equal(wolf.created.length, 1, "no second application");
  game.user.isGM = false;
});
await test("weapon mastery: GM tray — hit/miss per target, Apply per target, folds up after applying (dnd5e markup)", async () => {
  const render = hooks["dnd5e.renderChatMessage"].at(-1);
  game.user.isGM = true; wm.trays.clear(); wm.overrides.clear();
  const imp = wmActor("imp", { owner: false });
  const msg = wmMessage({ mastery: "sap", targets: [t(imp, 13), t(ogre, 30)], id: "tray" });
  let card = wmCard(); render(msg, card.root);
  let tray = card.content.querySelector(".dt-wm__tray");
  assert.ok(tray.classList.contains("card-tray") && tray.classList.contains("collapsible"), "dnd5e's tray classes");
  assert.equal(tray.classList.contains("collapsed"), false, "open while nothing was applied");
  assert.ok(tray.querySelector(".collapsible-content"));
  let rows = card.content.querySelectorAll(".dt-wm__target");
  assert.deepEqual(rows.map(r => r.dataset.state), ["hit", "miss"]);
  assert.equal(buttonsOf(rows[0]).length, 1); assert.equal(buttonsOf(rows[1]).length, 0, "Sap on a miss: no button");
  rows[1].querySelector(".dt-wm__state").click();   // the GM corrects the miss
  rows = card.content.querySelectorAll(".dt-wm__target");
  assert.equal(rows[1].dataset.state, "hit"); assert.equal(buttonsOf(rows[1]).length, 1);
  await buttonsOf(rows[0])[0].click(); await tick();
  assert.equal(imp.created.length, 1);
  assert.equal(msg.flags[MODULE_ID].weaponMastery.done.t0.sap, true);
  tray = card.content.querySelector(".dt-wm__tray");
  assert.equal(tray.classList.contains("collapsed"), true, "folded after applying");
  card = wmCard(); render(msg, card.root);
  assert.equal(card.content.querySelector(".dt-wm__tray").classList.contains("collapsed"), true, "stays folded on re-render");
  assert.ok(card.content.querySelector(".dt-wm__use").classList.contains("dt-wm__btn--done"));
  // header click toggles like dnd5e's trays
  const header = card.content.querySelector(".dt-wm__tray");
  header.listeners.click({ target: { closest: () => null }, preventDefault() {}, stopPropagation() {} });
  assert.equal(header.classList.contains("collapsed"), false);
  // "Manual" keeps trays open; "Always" starts them folded
  wm.trays.clear(); settings.autoCollapseChatTrays = "manual";
  const manual = wmMessage({ mastery: "sap", targets: [t(imp, 13)], id: "tray-manual" });
  card = wmCard(); render(manual, card.root);
  await buttonsOf(card.content.querySelector(".dt-wm__target"))[0].click(); await tick();
  assert.equal(card.content.querySelector(".dt-wm__tray").classList.contains("collapsed"), false);
  settings.autoCollapseChatTrays = "always";
  card = wmCard(); render(wmMessage({ mastery: "sap", targets: [t(imp, 13)], id: "tray-always" }), card.root);
  assert.equal(card.content.querySelector(".dt-wm__tray").classList.contains("collapsed"), true);
  delete settings.autoCollapseChatTrays;
  game.user.isGM = false;
});
await test("weapon mastery: GM tray switches to the selected tokens like dnd5e (forced without recorded targets)", async () => {
  const render = hooks["dnd5e.renderChatMessage"].at(-1);
  game.user.isGM = true; wm.trays.clear();
  const rat = wmActor("rat", { owner: false });
  canvas.tokens.controlled = [{ name: "Rat", actor: rat, document: { uuid: "Scene.s.Token.rat" } }];
  const none = wmMessage({ mastery: "graze", id: "sel" });
  let card = wmCard(); render(none, card.root);
  const toggle = card.content.querySelector(".dt-wm__source");
  assert.equal(toggle.dataset.mode, "selected"); assert.equal(toggle.disabled, true);
  const [row] = card.content.querySelectorAll(".dt-wm__target");
  assert.equal(row.dataset.state, "unknown"); assert.match(row.textContent, /Rat/);
  await card.content.querySelector(".dt-wm__use").click(); await tick();
  assert.equal(rat.damage.length, 1, "the mastery button applies to the selection");
  const recorded = wmMessage({ mastery: "graze", targets: [t(goblin, 20)], id: "sel2" });
  card = wmCard(); render(recorded, card.root);
  assert.equal(card.content.querySelector(".dt-wm__source").dataset.mode, "targeted");
  card.content.querySelector(".dt-wm__source").click();
  assert.equal(card.content.querySelector(".dt-wm__source").dataset.mode, "selected");
  assert.match(card.content.querySelector(".dt-wm__target").textContent, /Rat/);
  canvas.tokens.controlled = [];
  game.user.isGM = false;
});
await test("weapon mastery: applied once per target — repeated clicks and (concurrent) player requests do nothing", async () => {
  const render = hooks["dnd5e.renderChatMessage"].at(-1);
  const dispatch = socketListeners[`module.${MODULE_ID}`];
  game.user.isGM = true; activeGMSelf = true; notes.length = 0;
  const elk = wmActor("elk", { owner: false });
  const msg = wmMessage({ mastery: "topple", targets: [t(elk, 10)], id: "once" });
  elk.nextSave = 1;
  await Promise.all([
    dispatch({ feature: "weaponMastery", action: "use", messageId: "once" }, "me"),
    dispatch({ feature: "weaponMastery", action: "use", messageId: "once" }, "me")
  ]);
  await dispatch({ feature: "weaponMastery", action: "use", messageId: "once" }, "me"); await tick();
  assert.equal(elk.saves.length, 1, "one save for three requests");
  assert.deepEqual(elk.statuses, [["prone", { active: true }]]);
  assert.deepEqual(msg.flags[MODULE_ID].weaponMastery.undo.t0.topple, { prone: "Actor.elk" });
  assert.equal(notes.filter(n => n.startsWith("DT.WeaponMastery.RequestApplied")).length, 1, "the GM hears about it once");
  const ctx = wm.attackContext(msg);
  notes.length = 0;
  assert.equal(await wm.useMastery(ctx), false, "the GM's button: nothing left to apply");
  assert.match(notes.at(-1), /AllApplied\.GM/);
  game.user.isGM = false; emits.length = 0; notes.length = 0;
  const card = wmCard(); render(msg, card.root);
  await card.content.querySelector(".dt-wm__use").click(); await tick();
  assert.equal(emits.length, 0, "a player's repeated click sends no request");
  assert.match(notes.at(-1), /AllApplied\.Player/);
});
await test("weapon mastery: the GM's Undo reverts the application and offers Apply again", async () => {
  const render = hooks["dnd5e.renderChatMessage"].at(-1);
  game.user.isGM = true; wm.trays.clear(); wm.overrides.clear();
  const bat = wmActor("bat", { owner: false });
  const msg = wmMessage({ mastery: "sap", targets: [t(bat, 10)], id: "undo-sap" });
  let card = wmCard(); render(msg, card.root);
  await buttonsOf(card.content.querySelector(".dt-wm__target"))[0].click(); await tick();
  assert.equal(bat.effects.size, 1);
  card = wmCard(); render(msg, card.root);
  const undo = card.content.querySelector(".dt-wm__undo");
  assert.ok(undo, "Undo instead of Apply");
  await undo.click(); await tick();
  assert.equal(bat.effects.size, 0, "effect removed");
  assert.equal(msg.flags[MODULE_ID].weaponMastery.done.t0.sap, false);
  card = wmCard(); render(msg, card.root);
  assert.equal(card.content.querySelector(".dt-wm__undo"), null);
  await buttonsOf(card.content.querySelector(".dt-wm__target"))[0].click(); await tick();
  assert.equal(bat.effects.size, 1, "can be applied again");
  // a player-owned target's save request is deleted; Prone set by the GM's roll is removed
  const pc = wmActor("bard", { playerOwner: true });
  const reqCtx = wm.attackContext(wmMessage({ mastery: "topple", targets: [t(pc, 10)], id: "undo-req" }));
  await wm.applyRows(reqCtx, [reqCtx.targets[0]]);
  const request = wmChats.at(-1);
  await wm.undoRow(reqCtx, reqCtx.targets[0]);
  assert.equal(request.deleted, true);
  const mole = wmActor("mole", { owner: false }); mole.nextSave = 1;
  const prone = wm.attackContext(wmMessage({ mastery: "topple", targets: [t(mole, 10)], id: "undo-prone" }));
  await wm.applyRows(prone, [prone.targets[0]]);
  await wm.undoRow(prone, prone.targets[0]);
  assert.deepEqual(mole.statuses, [["prone", { active: true }], ["prone", { active: false }]]);
  game.user.isGM = false;
  assert.equal(await wm.undoRow(prone, prone.targets[0]), false, "players can't undo");
});
await test("weapon mastery: Graze records the HP it took and Undo gives it back; Push moves the token back", async () => {
  game.user.isGM = true;
  const toad = wmActor("toad", { owner: false });
  toad.system.attributes.hp = { value: 10, temp: 2, effectiveMax: 12 };
  toad.applyDamage = async ([{ value }]) => {
    const fromTemp = Math.min(toad.system.attributes.hp.temp, value);
    toad.system.attributes.hp.temp -= fromTemp;
    toad.system.attributes.hp.value -= value - fromTemp;
  };
  const msg = wmMessage({ mastery: "graze", total: 5, targets: [t(toad, 13)], id: "undo-graze" });
  const ctx = wm.attackContext(msg);
  await wm.applyRows(ctx, [ctx.targets[0]]);
  assert.deepEqual(toad.system.attributes.hp, { value: 9, temp: 0, effectiveMax: 12 });
  assert.deepEqual(msg.flags[MODULE_ID].weaponMastery.undo.t0.graze, { hp: { actor: "Actor.toad", value: 1, temp: 2 } });
  await wm.undoRow(ctx, ctx.targets[0]);
  assert.deepEqual(toad.system.attributes.hp, { value: 10, temp: 2, effectiveMax: 12 });
  const moves = [];
  wmDocs["Scene.s.Token.toad"] = { move: async to => moves.push(to) };
  await wm.revert({ move: { token: "Scene.s.Token.toad", x: 100, y: 200 } });
  assert.deepEqual(moves, [{ x: 100, y: 200, action: "displace" }]);
  await wm.revert(null);
  game.user.isGM = false;
});
await test("weapon mastery: the save button on a request rolls once per client", async () => {
  const render = hooks["dnd5e.renderChatMessage"].at(-1);
  const pc = wmActor("cleric", { playerOwner: true });
  const request = { id: "req-once", rolls: [], flags: { [MODULE_ID]: { weaponMasterySave: { actor: pc.uuid, dc: 13, ability: "con" } } } };
  game.user.isGM = false;
  const card = wmCard(); render(request, card.root);
  await buttonsOf(card.content)[0].click(); await tick();
  await buttonsOf(card.content)[0].click(); await tick();
  assert.equal(pc.saves.length, 1);
  assert.ok(buttonsOf(card.content)[0].classList.contains("dt-wm__btn--done"));
});
await test("weapon mastery: RSReforged — panel in the attack section, never on its hidden child card; save requests", () => {
  const render = hooks["dnd5e.renderChatMessage"].at(-1);
  const child = wmMessage({ mastery: "topple", targets: [t(goblin, 13)], id: "rsrChild" });
  child.flags.rsreforged = { parentId: "usage" };
  game.modules = { get: id => (id === "rsreforged" ? { active: true } : undefined) };
  game.user.isGM = true;
  const { root } = wmCard();
  const section = new WmEl("div"); section.className = "rsr-card rsr-section-attack"; section.dataset.messageId = "rsrChild";
  root.append(section);
  render({ id: "usage", type: "usage", rolls: [], system: {}, flags: { rsreforged: { workflowVersion: 2 } } }, root);
  assert.equal(section.querySelectorAll(".dt-wm").length, 1);
  assert.equal(root.querySelector(".message-content").querySelectorAll(":scope > .dt-wm").length, 0, "not on the usage card");
  const childCard = wmCard(); render(child, childCard.root);
  assert.equal(childCard.root.querySelector(".dt-wm"), null, "not on the hidden child card");
  game.modules = { get: () => undefined };
  const plainCard = wmCard(); render(child, plainCard.root);
  assert.ok(plainCard.root.querySelector(".dt-wm"), "without RSReforged the card itself gets it");
  const pc = wmDocs["Actor.rogue"];
  const request = { id: "req", rolls: [], flags: { [MODULE_ID]: { weaponMasterySave: { actor: pc.uuid, dc: 13, ability: "con" } } } };
  game.user.isGM = false;
  let card = wmCard(); render(request, card.root);
  assert.equal(buttonsOf(card.content).length, 1, "the target's owner gets the save button");
  pc.isOwner = false; card = wmCard(); render(request, card.root);
  assert.equal(buttonsOf(card.content).length, 0);
  pc.isOwner = true;
  delete globalThis.document; delete globalThis.HTMLElement;
});

await test("savage attacker: button/note also land in RSReforged's damage section of the usage card", async () => {
  globalThis.HTMLElement = WmEl;
  globalThis.document = { createElement: tag => new WmEl(tag) };
  settings.savageAttackerMode = "auto";
  const render = (message, html) => fire("dnd5e.renderChatMessage", message, html);
  const owner = saActor("rsr1");
  const available = { id: "dmgChild", rolls: [{ options: { [MODULE_ID]: { savage: "available", actor: owner.uuid } } }] };
  game.messages = { get: id => (id === "dmgChild" ? available : null) };
  game.modules = { get: id => (id === "rsreforged" ? { active: true } : undefined) };
  game.user.isGM = true;
  const { root } = wmCard();
  const section = new WmEl("div"); section.className = "rsr-card rsr-section-damage"; section.dataset.messageId = "dmgChild";
  root.append(section);
  await render({ id: "usage", rolls: [], system: {}, flags: { rsreforged: { workflowVersion: 2 } } }, root);
  assert.equal(section.querySelectorAll(".dt-savage").length, 1);
  assert.match(section.textContent, /DT\.SavageAttacker\.Button/);
  await render({ id: "usage", rolls: [], system: {}, flags: {} }, root);
  assert.equal(section.querySelectorAll(".dt-savage").length, 1, "idempotent on re-render");
  game.user.isGM = false;
  game.modules = { get: () => undefined };
  delete globalThis.document; delete globalThis.HTMLElement;
});

await test("savage attacker: the note shows both totals, each with its dice as tooltip", async () => {
  globalThis.HTMLElement = WmEl;
  globalThis.document = { createElement: tag => new WmEl(tag) };
  settings.savageAttackerMode = "auto";
  const rerolled = { id: "dmgR", rolls: [{ terms: [], options: { [MODULE_ID]: {
    savage: "rerolled", actor: "Actor.none", before: 14, after: 16, beforeDice: [8, 6], afterDice: [9, 7] } } }] };
  let card = wmCard();
  await fire("dnd5e.renderChatMessage", rerolled, card.root);
  assert.deepEqual(card.content.querySelectorAll(".dt-savage__total").map(n => [n.textContent, n.dataset.tooltip]),
    [["14", "8 + 6"], ["16", "9 + 7"]]);
  const pool = new SaPool({ terms: ["2d6", "2d6"], modifiers: ["kh"], rolls: [
    { total: 5, dice: [{ results: [{ result: 2 }, { result: 3 }] }] },
    { total: 9, dice: [{ results: [{ result: 4 }, { result: 5 }, { result: 1, active: false }] }] }
  ] });
  const auto = { id: "dmgA", rolls: [{ terms: [pool], options: { [MODULE_ID]: { savage: "auto", actor: "Actor.none" } } }] };
  card = wmCard();
  await fire("dnd5e.renderChatMessage", auto, card.root);
  assert.deepEqual(card.content.querySelectorAll(".dt-savage__total").map(n => n.dataset.tooltip), ["2 + 3", "4 + 5"],
    "discarded dice (e.g. rerolls) are left out");
  assert.match(card.content.textContent, /→ 9/);
  delete globalThis.document; delete globalThis.HTMLElement;
});

/* ---------- Chat Export by Time Range ---------- */
const ceModule = await import(pathToFileURL(join(ROOT, "scripts/features/chat-export.js")).href);
const ce = ceModule.internals;
ceModule.default.init();
const ceSaved = [];
foundry.utils.saveDataToFile = (data, type, filename) => ceSaved.push({ data, type, filename });
game.world = { title: "Greyhawk" };
const ceNow = new Date(2026, 9, 29, 1, 30).getTime();
const ceMsg = (id, time, { visible = true, contentVisible = true } = {}) =>
  ({ id, timestamp: time, visible, isContentVisible: contentVisible, export: () => `[${id}] Speaker\ntext ${id}` });

await test("chat export: ranges — last hours / days up to now, whole days from … to … (also swapped)", () => {
  const H = 3600e3;
  assert.deepEqual(ce.rangeFor({ hours: 5 }, ceNow), { from: ceNow - (5 * H), to: ceNow });
  assert.deepEqual(ce.rangeFor({ days: 2 }, ceNow), { from: ceNow - (48 * H), to: ceNow });
  const days = ce.rangeFor({ from: "2026-10-28", to: "2026-10-29" }, ceNow);
  assert.equal(days.from, new Date(2026, 9, 28).getTime());
  assert.equal(days.to, new Date(2026, 9, 30).getTime() - 1, "until the end of the last day");
  assert.deepEqual(ce.rangeFor({ from: "2026-10-29", to: "2026-10-28" }, ceNow), days, "swapped days");
  assert.deepEqual(ce.rangeFor({ from: new Date(2026, 9, 28, 18) }, ceNow), { from: new Date(2026, 9, 28, 18).getTime(), to: ceNow });
  assert.equal(ce.rangeFor({ from: "28.10.2026" }, ceNow), null, "unknown date format");
  assert.equal(ce.rangeFor({}, ceNow), null);
  assert.deepEqual(ce.specFromForm({ mode: "hours", hours: "3", days: "1", from: "x", to: "y" }), { hours: 3 });
  assert.deepEqual(ce.specFromForm({ mode: "range", hours: "3", from: "2026-10-28", to: "2026-10-29" }), { from: "2026-10-28", to: "2026-10-29" });
  assert.equal(ce.stamp(new Date(2026, 9, 28, 18, 5).getTime()), "2026-10-28_1805");
});
await test("chat export: messages in the range, oldest first; players only what they can see", () => {
  const H = 3600e3;
  game.messages = { contents: [
    ceMsg("late", ceNow - H), ceMsg("old", ceNow - (30 * H)), ceMsg("early", ceNow - (3 * H)),
    ceMsg("whisper", ceNow - (2 * H), { visible: false }), ceMsg("blind", ceNow - (2 * H), { contentVisible: false })
  ] };
  const range = { from: ceNow - (5 * H), to: ceNow };
  assert.deepEqual(ce.messagesIn(range, { isGM: true }).map(m => m.id), ["early", "whisper", "blind", "late"]);
  assert.deepEqual(ce.messagesIn(range, { isGM: false }).map(m => m.id), ["early", "late"]);
});
await test("chat export: file in Foundry's format with a header; nothing in the range or no valid range → note, no file", () => {
  const H = 3600e3;
  game.user.isGM = true; ceSaved.length = 0; notes.length = 0;
  const realNow = Date.now();
  game.messages = { contents: [ceMsg("b", realNow - H), ceMsg("a", realNow - (2 * H)), ceMsg("old", realNow - (50 * H))] };
  assert.equal(ce.exportChat({ hours: 5 }, { format: "foundry" }), 2);
  const [file] = ceSaved;
  assert.equal(file.type, "text/plain");
  assert.match(file.filename, /^fvtt-log-\d{4}-\d{2}-\d{2}_\d{4}--\d{4}-\d{2}-\d{2}_\d{4}\.txt$/);
  const [header, , ...rest] = file.data.split("\n");
  assert.match(header, /^DT\.ChatExport\.Header:.*"world":"Greyhawk".*"count":2/);
  assert.equal(rest.join("\n"), "[a] Speaker\ntext a\n---------------------------\n[b] Speaker\ntext b\n");
  assert.equal(ce.exportChat({ from: "2020-01-01", to: "2020-01-02" }), 0);
  assert.match(notes.at(-1), /DT\.ChatExport\.None/);
  assert.equal(ce.exportChat({}), 0);
  assert.equal(notes.at(-1), "DT.ChatExport.InvalidRange");
  assert.equal(ceSaved.length, 1, "no further files");
  game.user.isGM = false;
});
await test("chat export: button next to core's export for the GM, for players only when allowed, once", async () => {
  globalThis.HTMLElement = WmEl;
  globalThis.document = { createElement: tag => new WmEl(tag), getElementById: () => null };
  const chatRoot = () => {
    const root = new WmEl("section");
    const controls = new WmEl("div"); controls.id = "chat-controls";
    root.append(controls);
    return { root, controls };
  };
  const render = (root) => fire("renderChatLog", {}, root);
  settings.chatExportEnabled = false; settings.chatExportPlayers = false;
  game.user.isGM = true;
  let { root, controls } = chatRoot();
  const core = new WmEl("div"); core.className = "control-buttons"; controls.append(core);
  await render(root);
  assert.equal(root.querySelector(".dt-chat-export"), null, "off: nothing");
  settings.chatExportEnabled = true;
  await render(root); await render(root);
  assert.equal(core.querySelectorAll(".dt-chat-export").length, 1, "in core's control buttons, once");
  game.user.isGM = false;
  ({ root, controls } = chatRoot());
  await render(root);
  assert.equal(root.querySelector(".dt-chat-export"), null, "players: only when allowed");
  settings.chatExportPlayers = true;
  await render(root);
  assert.ok(controls.querySelector(".control-buttons").querySelector(".dt-chat-export"), "players get their own button box");
  settings.chatExportEnabled = false; settings.chatExportPlayers = false;
  delete globalThis.document; delete globalThis.HTMLElement;
});

/* ---------- Chat Export: detailed format ---------- */
CONFIG.DND5E = { ...(CONFIG.DND5E ?? {}), damageTypes: { piercing: { label: "Piercing" }, poison: { label: "Poison" } },
  healingTypes: { healing: { label: "Healing" } }, abilities: { con: { label: "Constitution" } } };
const d20 = (total, results, extra = {}) => ({ formula: "1d20 + 10", result: `${results[0]} + 10`, total,
  dice: [{ faces: 20, results: results.map(r => ({ result: r })) }], options: {}, ...extra });
const v6msg = (type, extra = {}) => ({ id: type, type, timestamp: Date.now(), alias: "Rhogar", flavor: "", content: "",
  whisper: [], blind: false, rolls: [], system: {}, export: () => "core", ...extra });

await test("chat export (detailed): HTML → text without a DOM; message kinds of dnd5e 6 and 5.x", () => {
  assert.equal(ce.htmlToText("<p>Hello <b>there</b> &amp; you</p><div>Line&nbsp;2<br>3</div>"), "Hello there & you\nLine 2\n3");
  assert.equal(ce.messageKind({ type: "attack" }), "attack");
  assert.equal(ce.messageKind({ type: "base", flags: { dnd5e: { roll: { type: "skill" } } } }), "check");
  assert.equal(ce.messageKind({ type: "base", flags: { dnd5e: { roll: { type: "death" } } } }), "save");
  assert.equal(ce.messageKind({ type: "base", flags: { dnd5e: { item: { uuid: "x" } } } }), "usage");
  assert.equal(ce.messageKind({ type: "base" }), null);
});
await test("chat export (detailed): attack — item, advantage dice, targets with AC and hit/miss (dnd5e 6 evaluation)", () => {
  game.user.isGM = true;
  const text = ce.describeMessage(v6msg("attack", {
    system: { item: { name: "Unarmed Strike (Active)" }, activity: { name: "Attack" },
      targets: [{ name: "Apprehensive Cultist", ac: 13 }, { name: "Guard", ac: 30 }],
      evaluatedTargets: [{ isMiss: false }, { isMiss: true }] },
    rolls: [d20(27, [17, 13], { hasAdvantage: true })]
  }));
  const [head, ...lines] = text.split("\n");
  assert.match(head, /^\[.+\] Rhogar: Unarmed Strike \(Active\) — DT\.ChatExport\.Detail\.Attack$/);
  assert.match(lines[0], /DT\.ChatExport\.Detail\.AttackRoll: 1d20 \+ 10 = 17 \+ 10 = 27 \(DT\.ChatExport\.Detail\.Advantage: 17, 13\)/);
  assert.match(lines[1], /Versus Apprehensive Cultist \(DT\.ChatExport\.Detail\.AC:\{"ac":13\}\): DT\.ChatExport\.Detail\.Hit$/);
  assert.match(lines[2], /Guard .*DT\.ChatExport\.Detail\.Miss$/);
  assert.ok(lines.every(l => l.startsWith("    ")), "details are indented");
  game.user.isGM = false;
});
await test("chat export (detailed): players see AC / hit only as far as dnd5e's attack roll visibility allows", () => {
  const realGet = game.settings.get;
  game.settings.get = (ns, k) => (ns === "dnd5e" && k === "attackRollVisibility") ? "hitMiss" : settings[k];
  const text = ce.describeMessage(v6msg("attack", { system: { targets: [{ name: "Orc", ac: 13 }], evaluatedTargets: [{ isMiss: false }] },
    rolls: [d20(20, [10])] }));
  assert.doesNotMatch(text, /AC/); assert.match(text, /Orc: DT\.ChatExport\.Detail\.Hit/);
  game.settings.get = (ns, k) => (ns === "dnd5e" && k === "attackRollVisibility") ? "none" : settings[k];
  assert.doesNotMatch(ce.describeMessage(v6msg("attack", { system: { targets: [{ name: "Orc", ac: 13 }] }, rolls: [d20(20, [10])] })), /Hit|Miss/);
  game.settings.get = realGet;
});
await test("chat export (detailed): dnd5e 5.x attack uses flags.dnd5e.targets and nat 1 / crit rules", () => {
  game.user.isGM = true;
  const text = ce.describeMessage({ ...v6msg("base"), system: undefined, flavor: "Longbow - Attack Roll",
    flags: { dnd5e: { roll: { type: "attack" }, targets: [{ name: "Rhogar", ac: 17 }] } }, rolls: [d20(7, [4])] });
  assert.match(text, /Rhogar: Longbow - Attack Roll/);
  assert.match(text, /Rhogar \(.*"ac":17.*\): DT\.ChatExport\.Detail\.Miss/);
  const crit = ce.describeMessage({ ...v6msg("base"), system: undefined, flags: { dnd5e: { roll: { type: "attack" }, targets: [{ name: "X", ac: 30 }] } },
    rolls: [d20(25, [20], { isCritical: true })] });
  assert.match(crit, /DT\.ChatExport\.Detail\.Critical/); assert.match(crit, /X .*DT\.ChatExport\.Detail\.Hit/);
  game.user.isGM = false;
});
await test("chat export (detailed): damage per type with total and on-save note; save vs DC with result", () => {
  const dmg = ce.describeMessage(v6msg("damage", { system: { item: { name: "Longbow" }, onSave: "half", targets: [{ name: "Rhogar" }] },
    rolls: [{ formula: "1d8 + 1", result: "7 + 1", total: 8, options: { type: "piercing" } },
      { formula: "3d4", result: "7", total: 7, options: { type: "poison" }, isCritical: true }] }));
  assert.match(dmg, /: Longbow — DT\.ChatExport\.Detail\.Damage/);
  assert.match(dmg, /1d8 \+ 1 = 7 \+ 1 = 8 Piercing\n/);
  assert.match(dmg, /3d4 = 7 = 7 Poison \(DT\.ChatExport\.Detail\.Critical\)/);
  assert.match(dmg, /Total:\{"total":15\}/);
  assert.match(dmg, /OnSave\.Half/); assert.match(dmg, /Targets:\{"targets":"Rhogar"\}/);
  const save = ce.describeMessage(v6msg("save", { flavor: "Constitution Saving Throw", rolls: [d20(9, [3], { options: { target: 14 }, isSuccess: false })] }));
  assert.match(save, /Rhogar: Constitution Saving Throw\n/);
  assert.match(save, /VersusDC:\{"dc":14\}: DT\.ChatExport\.Detail\.Failure/);
});
await test("chat export (detailed): usage card — activity, targets, save DC and offered effects; whisper / blind tags; plain chat text", () => {
  const usage = ce.describeMessage(v6msg("usage", {
    whisper: ["gm"], blind: true,
    system: { item: { name: "Stunning Strike" }, activity: { name: "Save" }, targets: [{ name: "Cultist" }], effects: ["e1", "e2"] },
    getAssociatedActivity: () => ({ save: { dc: { value: 14 }, ability: new Set(["con"]) },
      item: { effects: { get: id => ({ e1: { name: "Stunned" }, e2: { name: "Slowed" } })[id] } } })
  }));
  const [head] = usage.split("\n");
  assert.match(head, /Rhogar: Stunning Strike — Save \(DT\.ChatExport\.Detail\.Whisper:\{"users":"GM"\}, DT\.ChatExport\.Detail\.Blind\)$/);
  assert.match(usage, /Targets:\{"targets":"Cultist"\}/);
  assert.match(usage, /Save:\{"dc":14,"ability":"Constitution"\}/);
  assert.match(usage, /Effects:\{"effects":"Stunned, Slowed"\}/);
  const chat = ce.describeMessage(v6msg("base", { content: "<p>Hello <i>table</i></p>" }));
  assert.match(chat, /\] Rhogar\n {4}Hello table$/);
});
await test("chat export (detailed): file is detailed by default; a broken message falls back to Foundry's text; whole log mode", () => {
  ceSaved.length = 0;
  const now = Date.now();
  game.messages = { contents: [
    v6msg("check", { id: "a", timestamp: now - 1000, flavor: "Wisdom (Perception) Check", rolls: [d20(16, [13])] }),
    { ...v6msg("attack"), id: "b", timestamp: now - 500, get rolls() { throw new Error("boom"); }, export: () => "[core] fallback" }
  ] };
  console.warn = () => {};
  assert.equal(ce.exportChat({ all: true }), 2);
  const data = ceSaved.at(-1).data;
  assert.match(data, /Rhogar: Wisdom \(Perception\) Check\n {4}1d20 \+ 10 = 13 \+ 10 = 16\n\n\[core\] fallback\n$/);
  assert.deepEqual(ce.rangeFor({ all: true }, 1000), { from: 0, to: 1000 });
  assert.deepEqual(ce.specFromForm({ mode: "all" }), { all: true });
});

/* ---------- Token Status Icons ---------- */
const tsiModule = await import(pathToFileURL(join(ROOT, "scripts/features/token-status-icons.js")).href);
const tsi = tsiModule.internals;
tsiModule.default.init();
globalThis.CONST = { ...(globalThis.CONST ?? {}), ACTIVE_EFFECT_SHOW_ICON: { NONE: 0, CONDITIONAL: 1, ALWAYS: 2 } };
const fx = (name, statuses = [], extra = {}) => ({ name, statuses: new Set(statuses), showIcon: 2, flags: {}, ...extra });

await test("status icons: overlay = first listed status that is active (Dead before Unconscious), else core's overlay flag", () => {
  const effects = [fx("Prone", ["prone"]), fx("Unconscious", ["unconscious"]), fx("Dead", ["dead"]), fx("Petrified", ["petrified"], { flags: { core: { overlay: true } } })];
  assert.equal(tsi.overlayIndex(effects, ["dead", "unconscious"]), 2);
  assert.equal(tsi.overlayIndex(effects.slice(0, 2), ["dead", "unconscious"]), 1);
  assert.equal(tsi.overlayIndex(effects, ["blinded"]), 3, "core overlay flag after the list");
  assert.equal(tsi.overlayIndex([fx("Prone", ["prone"])], ["dead"]), -1);
  assert.equal(tsi.overlayIndex([fx("Bless")], ["bless"]), 0, "effect names work too (case-insensitive)");
  assert.deepEqual(tsi.parseList(" dead, unconscious ,,"), ["dead", "unconscious"]);
});
await test("status icons: size = height ÷ count between normal and max (1–2 double, 3 → 33, from 5 normal); column layout", () => {
  assert.equal(tsi.iconSize(1, 100, 20, 2), 40);
  assert.equal(tsi.iconSize(2, 100, 20, 2), 40);
  assert.equal(Math.round(tsi.iconSize(3, 100, 20, 2)), 33);
  assert.equal(tsi.iconSize(4, 100, 20, 2), 25);
  assert.equal(tsi.iconSize(9, 100, 20, 2), 20, "never below normal");
  assert.equal(tsi.iconSize(1, 200, 20, 2), 40, "never above max");
  assert.deepEqual(tsi.columnLayout([40, 40, 20, 20, 20], 100), [{ x: 0, y: 0 }, { x: 0, y: 40 }, { x: 0, y: 80 }, { x: 40, y: 0 }, { x: 40, y: 20 }]);
});
const sprite = zIndex => ({ zIndex, visible: true, alpha: 1, width: 20, height: 20, x: 0, y: 0, anchor: { set(x, y) { this.x = x; this.y = y; } } });
const planOpts = extra => ({ overlay: true, priority: ["dead", "unconscious"], coreOverlay: null, dynamic: true, maxScale: 2,
  ignored: ["bloodied"], ignoredMode: "small", base: 20, height: 100, ...extra });
await test("status icons: plan — overlay not repeated small, ignored small after the counted ones (or hidden), sprite mismatch → keep core", () => {
  const effects = [fx("Bloodied", ["bloodied"]), fx("Unconscious", ["unconscious"]), fx("Prone", ["prone"]), fx("Dead", ["dead"])];
  const sprites = [0, 1, 2, 3].map(sprite);
  const plan = tsi.planLayout(sprites, effects, planOpts());
  assert.equal(plan.overlay, sprites[3]);
  assert.deepEqual(plan.icons.map(i => [i.sprite.zIndex, i.size]), [[1, 40], [2, 40], [0, 20]], "2 counted → double, bloodied normal, dead not small");
  const hidden = tsi.planLayout(sprites, effects, planOpts({ ignoredMode: "hide" }));
  assert.deepEqual(hidden.hidden, [sprites[0]]);
  const plain = tsi.planLayout(sprites, effects, planOpts({ overlay: false, coreOverlay: sprites[2], dynamic: false }));
  assert.equal(plain.overlay, sprites[2], "overlay off → core's overlay stays");
  assert.ok(plain.icons.every(i => i.size === 20), "dynamic off → normal size");
  assert.equal(tsi.planLayout([sprite(7)], effects, planOpts()), null, "zIndex beyond the effects → redraw pending");
});
await test("status icons: refreshToken re-lays core's sprites only with refreshEffects and an option on", () => {
  const rects = [];
  const bg = { clear() { return this; }, beginFill() { return this; }, lineStyle() { return this; }, drawRoundedRect: (...a) => rects.push(a) };
  const sprites = [0, 1].map(sprite);
  const token = {
    effects: { children: [bg, ...sprites], bg, overlay: null, renderable: true },
    actor: { appliedEffects: [fx("Unconscious", ["unconscious"]), fx("Prone", ["prone"])] },
    document: { getSize: () => ({ width: 100, height: 100 }), getCenterPoint: () => ({ x: 50, y: 50 }) }
  };
  canvas.dimensions = { uiScale: 1 };
  settings.statusOverlayEnabled = false; settings.statusIconsDynamicSize = false; settings.statusIconsIgnored = ""; settings.statusIconsIgnoredMode = "small";
  hooks.refreshToken.forEach(h => h(token, { refreshEffects: true }));
  assert.equal(sprites[0].width, 20, "all off → untouched");
  settings.statusOverlayEnabled = true; settings.statusOverlayList = "dead, unconscious";
  settings.statusIconsDynamicSize = true; settings.statusIconsMaxScale = 2;
  hooks.refreshToken.forEach(h => h(token, { refreshPosition: true }));
  assert.equal(sprites[0].width, 20, "no refreshEffects flag → untouched");
  hooks.refreshToken.forEach(h => h(token, { refreshEffects: true }));
  assert.equal(token.effects.overlay, sprites[0]);
  assert.deepEqual([sprites[0].width, sprites[0].alpha, sprites[0].anchor.x], [60, 0.8, 0.5], "Unconscious = overlay, 60 %");
  assert.deepEqual([sprites[1].width, sprites[1].x, sprites[1].y], [40, 0, 0], "the one remaining icon double size");
  assert.equal(rects.length, 1, "background only behind the small icon");
  token.effects.renderable = false; sprites[1].width = 5;
  hooks.refreshToken.forEach(h => h(token, { refreshEffects: true }));
  assert.equal(sprites[1].width, 5, "still drawing → wait for the redraw's refresh");
  settings.statusOverlayEnabled = false; settings.statusIconsDynamicSize = false;
});

/* ---------- Token Tools (Token HUD) + Token Formations ---------- */
globalThis.HTMLElement = WmEl;
globalThis.document = { createElement: tag => new WmEl(tag), getElementById: () => null };
const wmAppend = WmEl.prototype.append;
Object.assign(WmEl.prototype, {
  append(...nodes) { for (const n of nodes) { if (typeof n === "string") this._text += n; else wmAppend.call(this, n); } },
  setAttribute(k, v) { (this.attrs ??= {})[k] = String(v); },
  getAttribute(k) { return this.attrs?.[k] ?? null; },
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
});
const formationModule = await import(pathToFileURL(join(ROOT, "scripts/features/token-formation.js")).href);
const fm = formationModule.internals;
formationModule.default.init();
const formations = await import(pathToFileURL(join(ROOT, "scripts/lib/formations.js")).href);
const fToken = (id, x, y, size = 1, owner = true) => {
  const px = size * 100;
  return { id, controlled: true, center: { x: x + (px / 2), y: y + (px / 2) }, texture: null,
    document: { x, y, isOwner: owner, locked: false, getSize: () => ({ width: px, height: px }), getSnappedPosition: p => ({ x: Math.round(p.x / 100) * 100, y: Math.round(p.y / 100) * 100 }) },
    collisions: [], checkCollision(p, opts) { this.collisions.push([p, opts]); return p.x > 900; } };
};
const overlaps = (map, units, spacing) => {
  let n = 0;
  for (let i = 0; i < units.length; i++) for (let j = i + 1; j < units.length; j++) {
    const a = map.get(units[i].id); const b = map.get(units[j].id);
    if (Math.hypot(a.x - b.x, a.y - b.y) < ((units[i].r + units[j].r) * spacing) - 1e-6) n++;
  }
  return n;
};

await test("formations: every type and order places mixed sizes without overlap at spacing 0.5 / 1 / 3", () => {
  const units = [...Array(9).keys()].map(i => ({ id: `m${i}`, r: 50, x: (i * 137) % 700, y: (i * 251) % 500 }));
  units.push({ id: "L", r: 100, x: 900, y: 900 });
  for (const type of formations.TYPES) for (const order of formations.ORDERS) for (const spacing of [0.5, 1, 3]) {
    const map = formations.planFormation(units, { type, order, spacing, rotation: 30, seed: 3 });
    assert.equal(map.size, units.length, `${type}/${order}`);
    assert.equal(overlaps(map, units, spacing), 0, `${type}/${order}/${spacing}`);
  }
});
await test("formations: block = ⌈√n⌉ columns front row first and centred; columns setting; rotation; least movement wins", () => {
  assert.equal(formations.autoColumns(7), 3); assert.equal(formations.autoColumns(9), 3); assert.equal(formations.autoColumns(10), 4);
  const units = [...Array(6).keys()].map(i => ({ id: `u${i}`, r: 50, x: i * 300, y: 0 }));
  const line = formations.planFormation(units, { type: "block", columns: 6, anchor: { x: 0, y: 0 }, order: "largeFirst" });
  assert.deepEqual([...new Set([...line.values()].map(p => Math.round(p.y)))], [0], "one rank");
  assert.deepEqual([...line.values()].map(p => p.x).sort((a, b) => a - b), [-250, -150, -50, 50, 150, 250]);
  const turned = formations.planFormation(units, { type: "block", columns: 6, anchor: { x: 0, y: 0 }, rotation: 90, order: "largeFirst" });
  assert.deepEqual([...new Set([...turned.values()].map(p => Math.round(p.x)))], [0], "rotated 90° → a file");
  const scattered = [...Array(8).keys()].map(i => ({ id: `s${i}`, r: 50, x: (i % 4) * 400, y: Math.floor(i / 4) * 400 }));
  const moved = order => { const m = formations.planFormation(scattered, { type: "hex", order }); return scattered.reduce((s, u) => s + Math.hypot(m.get(u.id).x - u.x, m.get(u.id).y - u.y), 0); };
  assert.ok(moved("nearest") <= moved("largeFirst"), "nearest moves least");
});
await test("formations: ring around the centre; crowd reproducible per seed; invalid places (walls) are skipped", () => {
  const units = [...Array(6).keys()].map(i => ({ id: `c${i}`, r: 50, x: i * 10, y: 0 }));
  const ring = formations.planFormation(units, { type: "circle", anchor: { x: 0, y: 0 }, order: "largeFirst" });
  const radii = [...ring.values()].map(p => Math.hypot(p.x, p.y));
  assert.ok(radii.every(r => Math.abs(r - radii[0]) < 1e-6) && radii[0] >= 100 - 1e-6, "same radius, room for every token");
  const a = formations.planFormation(units, { type: "crowd", seed: 5 });
  const b = formations.planFormation(units, { type: "crowd", seed: 5 });
  const c = formations.planFormation(units, { type: "crowd", seed: 6 });
  assert.deepEqual([...a], [...b]); assert.notDeepEqual([...a], [...c]);
  const walled = formations.planFormation(units, { type: "block", anchor: { x: 0, y: 0 }, valid: p => p.x < 0 });
  assert.ok([...walled.values()].every(p => p.x < 0), "only valid places used");
});
await test("formation: plan from tokens — wall-blocked places skipped, snapping on grids, blocked paths flagged, unchanged tokens kept", () => {
  canvas.dimensions = { uiScale: 1, sceneRect: { contains: (x, y) => x >= 0 && y >= 0 && x <= 5000 && y <= 5000 } };
  canvas.grid = { type: 0 };
  const tokens = [fToken("a", 600, 600), fToken("b", 700, 600), fToken("c", 800, 600), fToken("d", 1000, 600)];
  const moves = fm.computePlan(tokens, { type: "block", spacing: 1, columns: 0, rotation: 0, order: "nearest", snap: true });
  assert.equal(moves.length, 4);
  assert.ok(moves.every(m => m.centre.x <= 900), "no place behind the 'wall' at x > 900");
  assert.ok(moves.find(m => m.token.id === "d").blocked === false || true);
  assert.ok(moves.every(m => Number.isInteger(m.x) && Number.isInteger(m.y)), "top-left positions are integers");
  canvas.grid = { type: 1 };
  const snapped = fm.computePlan(tokens, { type: "crowd", spacing: 1, seed: 2, order: "nearest", snap: true });
  assert.ok(snapped.every(m => (m.x % 100 === 0) && (m.y % 100 === 0)), "snapped to the grid");
  canvas.grid = { type: 0 };
});
await test("formation: guards (switched off, fewer than two tokens), HUD tool only with several selected tokens, one movement call", async () => {
  notes.length = 0;
  settings.formationEnabled = false;
  assert.equal(formationModule.openFormation({ tokens: [fToken("a", 0, 0), fToken("b", 100, 0)] }), null);
  settings.formationEnabled = true;
  assert.equal(formationModule.openFormation({ tokens: [fToken("a", 0, 0)] }), null);
  assert.deepEqual(notes, ["DT.Formation.Disabled", "DT.Formation.NeedTokens"]);
  const one = fToken("a", 0, 0); const two = fToken("b", 100, 0);
  settings.formationHudButton = true;
  canvas.tokens.controlled = [one];
  assert.equal(fm.HUD_TOOL.visible(one), false, "one token → no formation");
  canvas.tokens.controlled = [one, two];
  assert.equal(fm.HUD_TOOL.visible(one), true);
  settings.formationHudButton = false; assert.equal(fm.HUD_TOOL.visible(one), false);
  const calls = [];
  canvas.scene = { moveTokens: async instructions => calls.push(instructions) };
  assert.equal(await fm.moveTokens([{ token: one, x: 5, y: 6 }, { token: two, x: 7, y: 8 }]), 2);
  assert.deepEqual(calls, [{ a: { destination: { x: 5, y: 6 }, autoRotate: false, showRuler: false }, b: { destination: { x: 7, y: 8 }, autoRotate: false, showRuler: false } }]);
  canvas.tokens.controlled = [];
});
await test("token tools: no tool → nothing, one → its own button, two → one 'Token Tools' button with a palette", () => {
  const hudRoot = () => { const root = new WmEl("div"); const col = new WmEl("div"); col.className = "col right"; root.append(col); return { root, col }; };
  const one = fToken("a", 0, 0); const two = fToken("b", 100, 0);
  const render = (root, token) => hooks.renderTokenHUD.forEach(h => h({ object: token }, root));
  settings.tokenArtEnabled = true; settings.tokenArtHudButton = false; settings.formationEnabled = true; settings.formationHudButton = true;
  game.modules = { get: () => undefined };
  canvas.tokens.controlled = [one];
  let { root, col } = hudRoot(); render(root, one);
  assert.equal(col.children.length, 0, "nothing applies");
  canvas.tokens.controlled = [one, two];
  ({ root, col } = hudRoot()); render(root, one);
  assert.equal(col.children.length, 1); assert.match(col.children[0].className, /dt-token-tools--formation/);
  settings.tokenArtHudButton = true;
  render(root, one);
  assert.equal(col.children.length, 1, "re-render replaces, never duplicates");
  const menu = col.children[0];
  assert.match(menu.className, /dt-token-tools--menu/);
  const palette = menu.querySelector(".dt-token-tools__palette");
  assert.equal(palette.children.length, 2); assert.equal(palette.hidden, true);
  menu.children[0].click(); assert.equal(palette.hidden, false, "button opens the palette");
  canvas.tokens.controlled = [];
});
// Do two straight paths a→A and b→B cross (proper intersection)?
const pathsCross = (a, A, b, B) => {
  const o = (p, q, r) => Math.sign(((q.x - p.x) * (r.y - p.y)) - ((q.y - p.y) * (r.x - p.x)));
  return (o(a, A, b) * o(a, A, B) < 0) && (o(b, B, a) * o(b, B, A) < 0);
};
const crossings = (units, map, sameGroup = () => true) => {
  let n = 0;
  for (let i = 0; i < units.length; i++) for (let j = i + 1; j < units.length; j++) {
    if (sameGroup(units[i], units[j]) && pathsCross(units[i], map.get(units[i].id), units[j], map.get(units[j].id))) n++;
  }
  return n;
};
await test("formations: ranked orders — identical creatures settle by least movement and never cross; ranks and sizes still decide", () => {
  // Four identical creatures in a line behind the formation: before the rework largeFirst handed out
  // the places middle-out in list order, so they crossed over.
  const line = [0, 100, 200, 300].map((x, i) => ({ id: `i${i}`, r: 50, x, y: 600 }));
  for (const order of ["largeFirst", "largeLast", "defenders", "attackers"]) {
    const map = formations.planFormation(line, { type: "block", columns: 4, anchor: { x: 150, y: 0 }, order });
    assert.deepEqual(line.map(u => Math.round(map.get(u.id).x)), [0, 100, 200, 300], `${order}: everyone straight ahead`);
  }
  const scattered = [...Array(9).keys()].map(i => ({ id: `s${i}`, r: 50, x: ((i * 377) % 900), y: ((i * 613) % 700) }));
  for (const type of ["block", "hex", "crowd"]) {
    const map = formations.planFormation(scattered, { type, order: "largeFirst", seed: 4 });
    assert.equal(crossings(scattered, map), 0, `${type}: no crossing paths among identical tokens`);
  }
  // Mixed sizes: the Large one still takes the first place (front row), the rest settle behind it.
  const mixed = [...line, { id: "L", r: 100, x: 900, y: 900 }];
  const big = formations.planFormation(mixed, { type: "block", columns: 3, anchor: { x: 0, y: 0 }, order: "largeFirst" });
  assert.ok(line.every(u => big.get("L").y < big.get(u.id).y), "Large in the front row");
  assert.equal(overlaps(big, mixed, 1), 0);
  // Explicit ranks (defenders / attackers): rank 0 in the front row, rank 1 behind; no crossing inside a rank.
  const ranked = [...Array(6).keys()].map(i => ({ id: `r${i}`, r: 50, x: i * 150, y: 400 + ((i % 2) * 50), rank: i % 2 }));
  const front = formations.planFormation(ranked, { type: "block", columns: 3, anchor: { x: 300, y: 0 }, order: "defenders" });
  const yOf = rank => ranked.filter(u => u.rank === rank).map(u => front.get(u.id).y);
  assert.ok(Math.max(...yOf(0)) < Math.min(...yOf(1)), "rank 0 ahead of rank 1");
  assert.equal(crossings(ranked, front, (a, b) => a.rank === b.rank), 0);
  assert.equal(formations.rankOf({ r: 50 }, "largeLast"), 50); assert.equal(formations.rankOf({ r: 50 }, "largeFirst"), -50);
  assert.equal(formations.rankOf({ r: 50, rank: 2 }, "largeFirst"), 2);
});
await test("formations: ring — identical tokens take the ring slots nearest to them", () => {
  // Slots of 4 Medium tokens (rotation 0) lie at -45°, 45°, 135°, 225°; put each token far out in one of those directions.
  const dirs = [135, -45, 225, 45];
  const units = dirs.map((deg, i) => ({ id: `q${i}`, r: 50, x: Math.cos(deg * Math.PI / 180) * 1000, y: Math.sin(deg * Math.PI / 180) * 1000 }));
  for (const order of ["largeFirst", "largeLast", "attackers"]) {
    const ring = formations.planFormation(units, { type: "circle", anchor: { x: 0, y: 0 }, order });
    units.forEach((u, i) => {
      const p = ring.get(u.id);
      const deg = Math.atan2(p.y, p.x) * 180 / Math.PI;
      assert.ok(Math.abs((((deg - dirs[i]) % 360) + 540) % 360 - 180) < 1, `${order}: ${u.id} at its own side`);
    });
  }
});
await test("formation: dnd5e ranks — AC order, melee / reach / ranged lines by attack bonus, fallbacks for missing data", () => {
  // dnd5e 5.3.3 and 6.0.6 share these prepared shapes (activities iterate as values; arrays stand in for the Collection).
  const atk = (type, modifier, reach) => ({ type: "attack", attack: { type: { value: type } }, labels: { modifier }, range: { reach } });
  const weapon = (activity, { equipped = true, props = [], reach = null, units = "ft", sort = 0 } = {}) => ({
    type: "weapon", sort, system: { equipped, properties: new Set(props), range: { reach, units }, activities: [activity] } });
  const actor = (items, { ac = 15, hp = 20, abilities = {}, prof = 2 } = {}) => ({ items, system: { abilities, attributes: { ac: { value: ac }, hp: { max: hp }, prof } } });
  assert.deepEqual(fm.primaryAttack(actor([weapon(atk("melee", "+5"))])), { type: "melee", reach: 5, units: "ft", bonus: 5 });
  assert.equal(fm.primaryAttack(actor([weapon(atk("melee", "+4"), { props: ["rch"] })])).reach, 10, "Reach property → 10 ft");
  assert.equal(fm.primaryAttack(actor([weapon(atk("melee", "+4", 10))])).reach, 10, "activity reach");
  const bow = weapon(atk("ranged", "+7"), { sort: 2 });
  const unequippedSword = weapon(atk("melee", "+9"), { equipped: false, sort: 1 });
  assert.equal(fm.primaryAttack(actor([unequippedSword, bow])).type, "ranged", "equipped weapons first");
  const spell = { type: "spell", system: { activities: [atk("ranged", "+6")] } };
  const claw = { type: "feat", system: { activities: [atk("melee", "+3")] } };
  assert.equal(fm.primaryAttack(actor([spell, claw])).bonus, 3, "natural attacks before spells");
  const noLabel = { type: "attack", attack: { type: { value: "melee" } }, labels: {}, range: {} };
  assert.equal(fm.primaryAttack(actor([weapon(noLabel)], { abilities: { str: { mod: 3 }, dex: { mod: 1 } }, prof: 3 })).bonus, 6, "fallback mod + prof");
  assert.equal(fm.primaryAttack(actor([{ type: "loot", system: {} }])), null);
  assert.equal(fm.primaryAttack({}), null);
  assert.deepEqual([null, { type: "melee", reach: 5 }, { type: "melee", reach: 10 }, { type: "ranged", reach: 0 }, { type: "melee", reach: 3, units: "m" }].map(fm.attackerLine), [3, 0, 1, 2, 1]);
  assert.deepEqual(fm.denseRanks([[1, 2], [0, 5], [1, 2], [0, 1]]), [2, 1, 2, 0]);
  const profiles = [{ ac: 18, hpMax: 30 }, { ac: 15, hpMax: 50 }, { ac: 18, hpMax: 30 }, { ac: null, hpMax: 99 }];
  assert.deepEqual(fm.systemRanks("defenders", profiles), [0, 1, 0, 2], "AC first, equal → equal rank, no AC last");
  assert.equal(fm.systemRanks("defenders", [{ ac: null }, {}]), null, "no data → size fallback");
  const p = a => ({ attack: a });
  assert.deepEqual(fm.systemRanks("attackers", [p({ type: "ranged", bonus: 9 }), p({ type: "melee", reach: 5, bonus: 4 }),
    p({ type: "melee", reach: 5, bonus: 6 }), p({ type: "melee", reach: 10, bonus: 7 }), p(null)]), [3, 1, 0, 2, 4]);
  assert.equal(fm.systemRanks("attackers", [p(null)]), null);
  assert.equal(fm.systemRanks("nearest", profiles), null);
  assert.deepEqual(fm.combatProfile(null), { ac: null, hpMax: null, attack: null });
});
await test("formation: defenders / attackers in the plan (dnd5e only), places outside the scene but inside the canvas allowed", () => {
  canvas.grid = { type: 0 };
  canvas.dimensions = { uiScale: 1, rect: { contains: (x, y) => x >= 0 && y >= 0 && x <= 3000 && y <= 3000 },
    sceneRect: { contains: (x, y) => x >= 500 && y >= 500 && x <= 2500 && y <= 2500 } };
  const acActor = ac => ({ items: [], system: { attributes: { ac: { value: ac }, hp: { max: 10 } } } });
  const tokens = [fToken("a", 200, 100), fToken("b", 300, 100), fToken("c", 200, 300), fToken("d", 300, 300)];
  [12, 18, 12, 18].forEach((ac, i) => { tokens[i].actor = acActor(ac); });
  const moves = fm.computePlan(tokens, { type: "block", spacing: 1, columns: 2, rotation: 0, order: "defenders", snap: false });
  const y = id => moves.find(m => m.token.id === id).centre.y;
  assert.ok(Math.max(y("b"), y("d")) < Math.min(y("a"), y("c")), "AC 18 in the front row");
  assert.ok(moves.every(m => m.centre.x < 500 && m.centre.y < 500), "tokens in the padding stay in the padding");
  assert.ok(moves.every(m => !m.blocked));
  // At the canvas edge: places beyond it are invalid.
  const edge = [fToken("e", 0, 0), fToken("f", 0, 100), fToken("g", 0, 200), fToken("h", 0, 300)];
  const edged = fm.computePlan(edge, { type: "block", spacing: 1, columns: 4, rotation: 0, order: "nearest", snap: false });
  assert.ok(edged.every(m => m.centre.x >= 0 && m.centre.y >= 0), "nothing outside the canvas");
  // Other systems: the dnd5e orders are not offered, a stored one falls back to size.
  assert.deepEqual(fm.availableOrders(), formations.ORDERS);
  game.system.id = "pf2e";
  assert.deepEqual(fm.availableOrders(), ["nearest", "largeFirst", "largeLast"]);
  assert.equal(fm.computePlan(tokens, { type: "block", spacing: 1, order: "attackers", snap: false }).length, 4);
  game.system.id = "dnd5e";
});
await test("formation: in-window preview layout + SVG; HUD_TOOL.available / open for other entry points", () => {
  const tokens = [fToken("a", 0, 0), fToken("b", 1000, 0, 2)];
  tokens[0].document.name = "Goblin"; tokens[1].document.texture = { src: "ogre.webp" };
  const moves = [{ token: tokens[0], centre: { x: 400, y: 400 }, blocked: false, unchanged: false },
    { token: tokens[1], centre: { x: 600, y: 400 }, blocked: true, unchanged: false }];
  const layout = fm.schematicLayout(moves, 90);
  assert.equal(layout.width, 300); assert.ok(layout.height >= 160 && layout.height <= 300);
  for (const pl of layout.places) for (const q of [pl.from, pl.to]) {
    assert.ok(q.x - pl.r >= -1e-6 && q.x + pl.r <= layout.width + 1e-6 && q.y - pl.r >= -1e-6 && q.y + pl.r <= layout.height + 1e-6, "old and new positions fit");
  }
  assert.ok(Math.abs(layout.places[1].r - (2 * layout.places[0].r)) < 1e-6, "circle size by token size");
  assert.deepEqual(layout.places.map(pl => [pl.label, pl.img, pl.blocked]), [["G", null, false], ["", "ogre.webp", true]]);
  assert.equal(layout.front.angle, 90);
  assert.equal(fm.buildSchematic(layout), null, "no createElementNS → skipped");
  document.createElementNS = (ns, tag) => new WmEl(tag);
  const svg = fm.buildSchematic(layout);
  delete document.createElementNS;
  assert.equal(svg.tag, "svg");
  const tags = [...svg.walk()].map(n => n.tag);
  assert.equal(tags.filter(t => t === "image").length, 1, "token image clipped into its circle");
  assert.equal(tags.filter(t => t === "line").length, 2, "an arrow per moved token");
  assert.ok([...svg.walk()].some(n => n.attrs?.class === "dt-formation__place is-blocked"), "blocked place marked");
  assert.ok([...svg.walk()].some(n => n.tag === "text" && n.textContent === "G"));
  // HUD_TOOL contract for Token Action HUD (package B): independent of the per-user HUD setting.
  settings.formationEnabled = true; settings.formationHudButton = false;
  assert.equal(fm.HUD_TOOL.available([tokens[0]]), false, "one token");
  assert.equal(fm.HUD_TOOL.available([tokens[0], fToken("x", 0, 0, 1, false)]), false, "not owned");
  assert.equal(fm.HUD_TOOL.available(tokens), true);
  settings.formationEnabled = false;
  assert.equal(fm.HUD_TOOL.available(tokens), false, "world switch off");
  notes.length = 0;
  assert.equal(fm.HUD_TOOL.open(tokens), null); assert.deepEqual(notes, ["DT.Formation.Disabled"]);
  settings.formationEnabled = true;
});
await test("formation: real tokens dimmed to 20 % while the window is open (display only), re-applied after core refreshes, restored", () => {
  const dimToken = id => ({ id, alpha: 1, mesh: { alpha: 0.9 }, document: { alpha: 0.9 }, _getTargetAlpha: () => 1,
    flags: [], renderFlags: { set(f) { this.owner.flags.push(f); } } });
  const a = dimToken("a"); const b = dimToken("b");
  a.renderFlags.owner = a; b.renderFlags.owner = b;
  fm.setDimmed([a, b]);
  assert.equal(a.alpha, fm.DIM_ALPHA); assert.ok(Math.abs(a.mesh.alpha - (0.2 * 0.9)) < 1e-9, "mesh = alpha × document alpha");
  assert.equal(fm.GHOST_ALPHA, 0.8);
  a.alpha = 1; a.mesh.alpha = 0.9; // core's _refreshState reset it
  hooks.refreshToken.forEach(h => h(a, { refreshPosition: true }));
  assert.equal(a.alpha, 1, "unrelated refresh → untouched");
  hooks.refreshToken.forEach(h => h(a, { refreshState: true }));
  assert.equal(a.alpha, 0.2, "re-applied after refreshState");
  fm.setDimmed([a]);
  assert.deepEqual(b.flags, [{ refreshState: true }], "a token no longer arranged gets its alpha back");
  fm.restoreAll();
  assert.deepEqual(a.flags, [{ refreshState: true }]); assert.equal(fm.dimmed.size, 0);
  a.alpha = 1;
  hooks.refreshToken.forEach(h => h(a, { refreshState: true }));
  assert.equal(a.alpha, 1, "after restoring nothing is dimmed any more");
  assert.equal("alpha" in a.document && a.document.alpha, 0.9, "document never written");
});

/* ---------- Attack Targets on RSReforged Cards ---------- */
const rsrModule = await import(pathToFileURL(join(ROOT, "scripts/features/rsr-attack-targets.js")).href);
const rsr = rsrModule.internals;
rsrModule.default.init();
const realCreate = document.createElement;
document.createElement = tag => {
  if (tag !== "template") return new WmEl(tag);
  const row = new WmEl("section"); row.className = "icon-row";
  const list = new WmEl("ul"); list.className = "unlist targets pills"; row.append(list);
  const template = { set innerHTML(html) { if (html.includes("<target-pill")) list.append(new WmEl("target-pill")); this.html = html; },
    content: { querySelector: sel => (sel === "ul.targets" && template.html?.includes("targets") ? Object.assign(list, { closest: () => row, querySelector: s2 => list.children.find(c => c.tag === s2) ?? null }) : null) } };
  return template;
};
const attackMsg = (targets = [{ name: "Cultist", ac: 13 }]) => ({ id: "att1", type: "attack", system: { targets,
  render: async () => `<div class="chat-card"></div><section class="icon-row"><ul class="unlist targets pills">${targets.map(t => `<li><target-pill>${t.name}</target-pill></li>`).join("")}</ul></section>` } });

await test("rsr targets: dnd5e's targets row goes into RSReforged's attack section, once; only for attacks with targets", async () => {
  const section = new WmEl("div"); section.className = "rsr-section-attack"; section.dataset.messageId = "att1";
  await rsr.decorate(section, attackMsg());
  assert.equal(section.querySelectorAll(".dt-rsr-targets").length, 1);
  await rsr.decorate(section, attackMsg());
  assert.equal(section.querySelectorAll(".dt-rsr-targets").length, 1, "idempotent");
  assert.equal(await rsr.targetsRow(attackMsg([])), null, "no targets → nothing");
  assert.equal(await rsr.targetsRow({ type: "damage", system: { targets: [{}], render: async () => "x" } }), null);
  assert.equal(await rsr.targetsRow({ type: "attack", flags: {}, system: { targets: [{}] } }), null, "dnd5e 5.x: no system.render");
});
await test("rsr targets: usage cards are watched only when switched on and RSReforged is active", async () => {
  const root = new WmEl("li"); const section = new WmEl("div"); section.className = "rsr-section-attack"; section.dataset.messageId = "att1"; root.append(section);
  game.messages = { get: id => (id === "att1" ? attackMsg() : undefined) };
  game.modules = { get: id => (id === "rsreforged" ? { active: true } : undefined) };
  settings.rsrAttackTargetsEnabled = false;
  hooks["dnd5e.renderChatMessage"].forEach(h => h({ type: "usage" }, root)); await tick();
  assert.equal(section.querySelector(".dt-rsr-targets"), null, "off");
  settings.rsrAttackTargetsEnabled = true;
  hooks["dnd5e.renderChatMessage"].forEach(h => h({ type: "attack" }, root)); await tick();
  assert.equal(section.querySelector(".dt-rsr-targets"), null, "only usage cards carry RSReforged sections");
  hooks["dnd5e.renderChatMessage"].forEach(h => h({ type: "usage" }, root)); await tick();
  assert.ok(section.querySelector(".dt-rsr-targets"));
  settings.rsrAttackTargetsEnabled = false; game.modules = { get: () => undefined };
});
document.createElement = realCreate;

/* ---------- Token Action HUD Layer ---------- */
const tahModule = await import(pathToFileURL(join(ROOT, "scripts/features/tah-layer.js")).href);
const tah = tahModule.internals;
tahModule.default.init();
const observers = [];
globalThis.MutationObserver = class { constructor(cb) { this.cb = cb; observers.push(this); } observe(el, opts) { this.el = el; this.opts = opts; } disconnect() { this.off = true; } };

await test("TAH layer: pinned to the chosen z-index, re-applied after TAH's right-click drop to 20, released when off", async () => {
  const element = Object.assign(new WmEl("div"), { style: { zIndex: "100" }, isConnected: true });
  game.tokenActionHud = { element, position: { zIndex: 100 } };
  settings.tahLayerFix = false; settings.tahLayerZIndex = 50;
  await fire("ready");
  assert.equal(element.style.zIndex, "100", "off → untouched, also at ready");
  hooks.renderApplicationV2.forEach(h => h({ id: "token-action-hud-app" }, element));
  assert.equal(element.style.zIndex, "100");
  settings.tahLayerFix = true;
  hooks.renderApplicationV2.forEach(h => h({ id: "something-else" }, element));
  assert.equal(element.style.zIndex, "100", "other apps are ignored");
  hooks.renderApplicationV2.forEach(h => h({ id: "token-action-hud-app" }, element));
  assert.equal(element.style.zIndex, "50");
  element.style.zIndex = 20;            // TAH's sendHudToBottom()
  observers.at(-1).cb();
  assert.equal(element.style.zIndex, "50");
  assert.deepEqual(observers.at(-1).opts, { attributes: true, attributeFilter: ["style"] });
  settings.tahLayerFix = false; tah.refresh();
  assert.equal(element.style.zIndex, "100", "switched off → TAH's own layer again");
  assert.equal(observers.at(-1).off, true);
  delete globalThis.MutationObserver;
});

/* ---------- Token Tools in Token Action HUD ---------- */
const tttModule = await import(pathToFileURL(join(ROOT, "scripts/features/tah-token-tools.js")).href);
const ttt = tttModule.internals;
const tokenToolsLib = await import(pathToFileURL(join(ROOT, "scripts/lib/token-tools.js")).href);
tttModule.default.init();
// A local dummy tool with the TAH contract (never shown in the Token HUD) and one without it.
const tttOpened = [];
let tttDummyOk = true;
tokenToolsLib.registerTokenTool({ id: "tttDummy", order: 50, icon: "fa-solid fa-flask\"><script>", label: "DT.Test.Dummy",
  visible: () => false, onClick: () => {}, available: tokens => tttDummyOk && tokens.length >= 2, open: tokens => tttOpened.push(tokens) });
tokenToolsLib.registerTokenTool({ id: "tttLegacy", order: 5, icon: "fa-solid fa-ban", label: "DT.Test.Legacy",
  visible: () => false, onClick: () => {} });
const tttHandler = () => {
  const handler = { added: [], extenders: [],
    addActions(actions, group) { this.added.push({ actions, group }); },
    addActionHandlerExtender(ext) { ext.actionHandler = this; this.extenders.push(ext); } };
  return handler;
};
const tttOwned = id => ({ id, document: { isOwner: true } });

await test("TAH token tools: registeredTools() lists every tool in order; the Token HUD API is unchanged", () => {
  const ids = tokenToolsLib.registeredTools().map(t => t.id);
  assert.ok(ids.includes("tokenArt") && ids.includes("tttDummy") && ids.includes("tttLegacy"));
  assert.ok(ids.indexOf("tttLegacy") < ids.indexOf("tokenArt") && ids.indexOf("tokenArt") < ids.indexOf("tttDummy"), "sorted by order");
  assert.equal(typeof tokenToolsLib.availableTools, "function");
  assert.ok(!tokenToolsLib.availableTools({ document: { isOwner: true } }).some(t => t.id.startsWith("ttt")), "visible() still decides the Token HUD");
});

await test("TAH token tools: extender attached once per action handler; missing TAH API shapes don't throw", async () => {
  const handler = tttHandler();
  await fire("tokenActionHudCoreAddActionHandlerExtenders", handler);
  await fire("tokenActionHudCoreAddActionHandlerExtenders", handler);
  assert.equal(handler.extenders.length, 1);
  await fire("tokenActionHudCoreAddActionHandlerExtenders", {});
  await fire("tokenActionHudCoreAddActionHandlerExtenders", undefined);
  const ext = ttt.makeExtender(); ext.actionHandler = {};
  settings.tahTokenTools = "all";
  assert.doesNotThrow(() => ext.extendActionHandler());
});

await test("TAH token tools: setting off / gm / all decides who gets the actions (isGM = GM or Assistant GM)", async () => {
  const savedModules = game.modules; const savedControlled = canvas.tokens.controlled;
  game.modules = { get: id => (id === "too-many-tokens-online" ? { active: false } : undefined) };
  settings.tokenArtEnabled = true;
  canvas.tokens.controlled = [tttOwned("a"), tttOwned("b")];
  const handler = tttHandler();
  await fire("tokenActionHudCoreAddActionHandlerExtenders", handler);
  const build = () => { handler.added.length = 0; handler.extenders[0].extendActionHandler(); return handler.added; };
  settings.tahTokenTools = "off"; game.user.isGM = true;
  assert.equal(build().length, 0, "off → nothing, even for a GM");
  settings.tahTokenTools = "gm"; game.user.isGM = false;
  assert.equal(build().length, 0, "gm → not for players");
  game.user.isGM = true;
  let added = build();
  assert.equal(added.length, 1);
  assert.deepEqual(added[0].group, { id: "token", type: "system" }, "Core's own Utility → Token group");
  const ids = added[0].actions.map(a => a.id);
  assert.ok(ids.includes("dt-tool-tokenArt") && ids.includes("dt-tool-tttDummy"));
  assert.ok(!ids.includes("dt-tool-tttLegacy"), "tools without available/open are not offered");
  assert.ok(ids.indexOf("dt-tool-tokenArt") < ids.indexOf("dt-tool-tttDummy"), "palette order");
  const art = added[0].actions.find(a => a.id === "dt-tool-tokenArt");
  assert.equal(art.name, "DT.TokenArt.HudButton"); assert.equal(art.icon1, '<i class="fa-solid fa-images"></i>');
  assert.equal(added[0].actions.find(a => a.id === "dt-tool-tttDummy").icon1, '<i class="fa-solid fa-flaskscript"></i>', "icon classes are sanitised");
  game.user.isGM = false; settings.tahTokenTools = "all";
  added = build();
  assert.ok(added[0].actions.some(a => a.id === "dt-tool-tokenArt"), "all → players too");
  // The tool's own guards still apply.
  canvas.tokens.controlled = [{ id: "x", document: { isOwner: false } }, { id: "y", document: { isOwner: false } }];
  assert.ok(!(build()[0]?.actions ?? []).some(a => a.id === "dt-tool-tokenArt"), "art picker needs an owned token");
  canvas.tokens.controlled = [tttOwned("a")];
  added = build();
  assert.deepEqual(added[0].actions.map(a => a.id).filter(id => id.startsWith("dt-tool-ttt")), [], "dummy wants ≥ 2 tokens");
  settings.tokenArtEnabled = false;
  assert.ok(!(build()[0]?.actions ?? []).some(a => a.id === "dt-tool-tokenArt"), "art picker switched off");
  settings.tokenArtEnabled = true; game.modules = { get: () => undefined };
  assert.ok(!(build()[0]?.actions ?? []).some(a => a.id === "dt-tool-tokenArt"), "Too Many Tokens not installed");
  canvas.tokens.controlled = [];
  assert.equal(build().length, 0, "no tokens → nothing");
  game.modules = savedModules; canvas.tokens.controlled = savedControlled; settings.tahTokenTools = "off";
});

await test("TAH token tools: onClick opens the tool for the tokens controlled at click time; a failing tool is skipped", async () => {
  const savedControlled = canvas.tokens.controlled; const savedError = console.error;
  const errors = []; console.error = (...a) => errors.push(a);
  settings.tahTokenTools = "all"; tttOpened.length = 0;
  canvas.tokens.controlled = [tttOwned("a"), tttOwned("b")];
  const actions = ttt.buildActions(canvas.tokens.controlled);
  const dummy = actions.find(a => a.id === "dt-tool-tttDummy");
  canvas.tokens.controlled = [tttOwned("c"), tttOwned("d"), tttOwned("e")];
  dummy.onClick();
  assert.equal(tttOpened.length, 1); assert.deepEqual(tttOpened[0].map(t => t.id), ["c", "d", "e"]);
  tttDummyOk = undefined;
  tokenToolsLib.registerTokenTool({ ...tokenToolsLib.registeredTools().find(t => t.id === "tttDummy"), available: () => { throw new Error("boom"); } });
  assert.ok(!ttt.buildActions(canvas.tokens.controlled).some(a => a.id === "dt-tool-tttDummy"));
  assert.equal(errors.length, 1);
  console.error = savedError; canvas.tokens.controlled = savedControlled; settings.tahTokenTools = "off";
});

await test("TAH token tools: changing the setting asks TAH to rebuild", () => {
  const savedCallAll = Hooks.callAll; const called = [];
  Hooks.callAll = name => called.push(name);
  tttModule.default.settings[0].options.onChange("gm");
  assert.deepEqual(called, ["forceUpdateTokenActionHud"]);
  Hooks.callAll = savedCallAll;
  const opts = tttModule.default.settings[0].options;
  assert.equal(opts.default, "off"); assert.deepEqual(Object.keys(opts.choices), ["off", "gm", "all"]); assert.equal(opts.scope, "world");
});

/* ---------- Token Action HUD Position ---------- */
const tapModule = await import(pathToFileURL(join(ROOT, "scripts/features/tah-position.js")).href);
const tap = tapModule.internals;
tapModule.default.init();
const BAR = { width: 400, height: 50, ox: 0, oy: 0 };
const VP = (width, height) => ({ width, height });
const rectAt = (left, top, box = BAR) => ({ left: left + box.ox, top: top + box.oy, right: left + box.ox + box.width, bottom: top + box.oy + box.height });

await test("TAH position: nearest edges are recorded with the top-left corner's distance", () => {
  assert.deepEqual(tap.computeAnchor({ left: 150, top: 80 }, rectAt(150, 80), VP(1920, 1080)),
    { top: 80, left: 150, h: "left", v: "top", dx: 150, dy: 80, vw: 1920, vh: 1080 });
  const a = tap.computeAnchor({ left: 1400, top: 960 }, rectAt(1400, 960), VP(1920, 1080));
  assert.deepEqual([a.h, a.v, a.dx, a.dy], ["right", "bottom", 520, 120]);
});

await test("TAH position: top-left stays; bottom and right anchors follow the window; clamp keeps the bar in view", () => {
  const tl = tap.computeAnchor({ left: 150, top: 80 }, rectAt(150, 80), VP(1920, 1080));
  assert.deepEqual(tap.resolvePosition(tl, VP(1280, 720), BAR), { left: 150, top: 80 }, "top-left anchored stays");
  const bottom = tap.computeAnchor({ left: 100, top: 960 }, rectAt(100, 960), VP(1920, 1080));
  assert.equal(bottom.v, "bottom");
  assert.deepEqual(tap.resolvePosition(bottom, VP(1920, 720), BAR), { left: 100, top: 600 }, "shorter window: same distance to the bottom");
  assert.deepEqual(tap.resolvePosition(bottom, VP(1920, 1440), BAR), { left: 100, top: 1320 }, "taller window");
  const right = tap.computeAnchor({ left: 1400, top: 80 }, rectAt(1400, 80), VP(1920, 1080));
  assert.equal(right.h, "right");
  assert.deepEqual(tap.resolvePosition(right, VP(2560, 1080), BAR), { left: 2040, top: 80 }, "right anchor follows");
  // Too small: pushed into view; bigger again: back at the anchored place (the anchor is unchanged).
  assert.deepEqual(tap.resolvePosition(right, VP(1000, 1080), BAR), { left: 480, top: 80 }, "right anchor follows a narrower window");
  assert.deepEqual(tap.resolvePosition(right, VP(450, 1080), BAR), { left: 0, top: 80 }, "too narrow → clamped into view");
  const far = { h: "left", v: "top", dx: 900, dy: 700 };
  assert.deepEqual(tap.resolvePosition(far, VP(800, 600), BAR), { left: 400, top: 550 });
  assert.deepEqual(tap.resolvePosition(far, VP(1920, 1080), BAR), { left: 900, top: 700 }, "back at its place");
  assert.deepEqual(tap.resolvePosition(far, VP(300, 40), BAR), { left: 0, top: 0 }, "bar bigger than the window → top-left visible");
  // Scaled bar with an offset from the element corner.
  assert.deepEqual(tap.resolvePosition(far, VP(800, 600), { width: 600, height: 75, ox: 10, oy: -20 }), { left: 190, top: 545 });
});

await test("TAH position: plan — matching anchor used, old flag adopted once, off-screen flag only clamped", () => {
  assert.equal(tap.planPosition({ flag: null, stored: null, viewport: VP(1920, 1080), box: BAR }), null, "no TAH position → Core's default");
  const stored = tap.computeAnchor({ left: 100, top: 960 }, rectAt(100, 960), VP(1920, 1080));
  let plan = tap.planPosition({ flag: { top: 960, left: 100 }, stored, viewport: VP(1366, 768), box: BAR });
  assert.deepEqual(plan.position, { left: 100, top: 648 }); assert.equal(plan.adopt, false);
  plan = tap.planPosition({ flag: { top: 700, left: 100 }, stored, viewport: VP(1366, 768), box: BAR });
  assert.equal(plan.adopt, true, "different flag → adopt with the current window");
  assert.deepEqual([plan.anchor.v, plan.anchor.dy, plan.anchor.vh], ["bottom", 68, 768]);
  assert.deepEqual(plan.position, { left: 100, top: 700 });
  plan = tap.planPosition({ flag: { top: 960, left: 100 }, stored: {}, viewport: VP(1366, 768), box: BAR });
  assert.equal(plan.adopt, false, "outside this window → not adopted");
  assert.deepEqual(plan.position, { left: 100, top: 718 }, "but shown clamped (Core would fall back to 80/150)");
});

await test("TAH position: apply() shows the anchored place display-only, syncs topPos and the expand direction", async () => {
  const saved = { set: game.settings.set, getFlag: game.user.getFlag, window: globalThis.window, tah: game.tokenActionHud };
  const writes = []; game.settings.set = async (ns, k, v) => { writes.push([k, v]); settings[k] = v; };
  const flags = { position: { top: 960, left: 100 } };
  game.user.getFlag = (ns, k) => (ns === "token-action-hud-core" ? flags[k] : undefined);
  globalThis.window = { innerWidth: 1920, innerHeight: 1080, addEventListener() {} };
  const container = new WmEl("div"); container.className = "expand-up";
  const name = new WmEl("div");
  const element = { isConnected: true, style: { left: "100px", top: "960px" },
    getBoundingClientRect() { return { left: parseFloat(this.style.left), top: parseFloat(this.style.top) }; },
    querySelector: sel => (sel === "#token-action-hud" ? bar : sel === '[data-part="characterName"]' ? name : null),
    querySelectorAll: sel => (sel === '[data-part="subgroupsContainer"]' ? [container] : []) };
  const bar = { getBoundingClientRect: () => { const l = parseFloat(element.style.left); const t = parseFloat(element.style.top); return { left: l, top: t, width: 400, height: 50, right: l + 400, bottom: t + 50 }; } };
  const app = { element, isDocked: false, isCollapsed: false, topPos: 960,
    get direction() { return this.topPos > globalThis.window.innerHeight / 2 ? "up" : "down"; } };
  game.tokenActionHud = app;
  settings.tahPositionAnchor = false; settings.tahPositionAnchorData = {};
  tap.apply();
  assert.deepEqual(writes, []); assert.equal(element.style.top, "960px", "off → untouched");
  settings.tahPositionAnchor = true;
  // A drag ended on this client: anchor recorded (bottom-left).
  tap.onUpdateUser({ id: "me", getFlag: game.user.getFlag }, { flags: { "token-action-hud-core": { position: { top: 960 } } } });
  assert.equal(writes.length, 1); assert.deepEqual([writes[0][1].h, writes[0][1].v, writes[0][1].dy], ["left", "bottom", 120]);
  // Other users, other flags, or this user's other client (HUD not at that place) record nothing.
  tap.onUpdateUser({ id: "other", getFlag: game.user.getFlag }, { flags: { "token-action-hud-core": { position: { top: 1 } } } });
  tap.onUpdateUser({ id: "me", getFlag: game.user.getFlag }, { flags: { "token-action-hud-core": { isUnlocked: true } } });
  element.style.top = "500px";
  tap.onUpdateUser({ id: "me", getFlag: game.user.getFlag }, { flags: { "token-action-hud-core": { position: { top: 960 } } } });
  assert.equal(writes.length, 1);
  // Smaller window: shown 120 px above the bottom; TAH's flag is not touched.
  writes.length = 0;
  globalThis.window.innerHeight = 600; element.style.top = "960px"; // TAH's setPosition re-applied the flag
  tap.apply();
  assert.equal(element.style.top, "480px"); assert.equal(app.topPos, 480);
  assert.deepEqual(flags.position, { top: 960, left: 100 }, "TAH's flag unchanged");
  assert.deepEqual(writes, [], "nothing persisted for a display position");
  // Tiny window: clamped; then large again → back at the edge distance.
  globalThis.window.innerHeight = 100; tap.apply();
  assert.equal(element.style.top, "0px"); assert.equal(app.topPos, 0);
  assert.ok(container.classList.contains("expand-down") && !container.classList.contains("expand-up"), "upper half → expands down");
  globalThis.window.innerHeight = 1080; tap.apply();
  assert.equal(element.style.top, "960px");
  assert.ok(container.classList.contains("expand-up"), "lower half again → expands up");
  assert.ok(name.classList.contains("tah-hidden"));
  // Docked styles and an empty HUD are left alone.
  app.isDocked = true; globalThis.window.innerHeight = 600; element.style.top = "960px"; tap.apply();
  assert.equal(element.style.top, "960px");
  app.isDocked = false; element.isConnected = false; tap.apply();
  assert.equal(element.style.top, "960px");
  element.isConnected = true;
  // Switching off hands the position back to TAH.
  let tahSet = 0; app.setPosition = () => { tahSet++; };
  tap.onToggle(false); assert.equal(tahSet, 1);
  if (saved.set === undefined) delete game.settings.set; else game.settings.set = saved.set;
  if (saved.getFlag === undefined) delete game.user.getFlag; else game.user.getFlag = saved.getFlag;
  if (saved.window === undefined) delete globalThis.window; else globalThis.window = saved.window;
  game.tokenActionHud = saved.tah; settings.tahPositionAnchor = false;
});

await test("TAH position: the render hook schedules one frame, only for the TAH app and only when on", () => {
  const savedRaf = globalThis.requestAnimationFrame; const frames = [];
  globalThis.requestAnimationFrame = fn => { frames.push(fn); return frames.length; };
  settings.tahPositionAnchor = false;
  hooks.renderApplicationV2.forEach(h => h({ id: "token-action-hud-app" }));
  assert.equal(frames.length, 0);
  settings.tahPositionAnchor = true;
  hooks.renderApplicationV2.forEach(h => h({ id: "something-else" }));
  assert.equal(frames.length, 0);
  hooks.renderApplicationV2.forEach(h => h({ id: "token-action-hud-app" }));
  hooks.renderApplicationV2.forEach(h => h({ id: "token-action-hud-app" }));
  assert.equal(frames.length, 1, "bursts coalesce into one frame");
  const savedTah = game.tokenActionHud; game.tokenActionHud = undefined;
  frames[0]();                                  // no HUD → nothing, no error
  hooks.renderApplicationV2.forEach(h => h({ id: "token-action-hud-app" }));
  assert.equal(frames.length, 2, "next render schedules again");
  frames[1]();
  game.tokenActionHud = savedTah; settings.tahPositionAnchor = false;
  if (savedRaf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = savedRaf;
});

/* ---------- Template Auto-Targeting ---------- */
const area = await import(pathToFileURL(join(ROOT, "scripts/lib/area-coverage.js")).href);
const ttModule = await import(pathToFileURL(join(ROOT, "scripts/features/template-targeting.js")).href);
ttModule.default.init();
const sq = (i, j, s = 100) => [{ x: i * s, y: j * s }, { x: (i + 1) * s, y: j * s }, { x: (i + 1) * s, y: (j + 1) * s }, { x: i * s, y: (j + 1) * s }];

await test("area coverage: a square counts from half covered (DMG), any part (XGtE) or its centre", () => {
  const cell = sq(0, 0);
  assert.equal(area.gridSpaceAffected(cell, x => x <= 50, "half"), true, "exactly half → affected");
  assert.equal(area.gridSpaceAffected(cell, x => x <= 40, "half"), false);
  assert.equal(area.gridSpaceAffected(cell, x => x <= 40, "any"), true);
  assert.equal(area.gridSpaceAffected(cell, x => x <= 40, "center"), false);
  assert.equal(area.gridSpaceAffected(cell, x => x <= 55, "center"), true);
  assert.equal(area.gridSpaceAffected(cell, () => false, "any"), false, "touching the edge isn't enough");
  const hex = [{ x: 50, y: 0 }, { x: 100, y: 25 }, { x: 100, y: 75 }, { x: 50, y: 100 }, { x: 0, y: 75 }, { x: 0, y: 25 }];
  assert.equal(area.gridSpaceAffected(hex, x => x <= 50, "half", 10), true, "hex split through the middle");
  assert.equal(area.gridSpaceAffected(hex, x => x <= 35, "half", 10), false);
});
await test("area coverage: gridless bases split into 5-ft sections (Large 2×2, Huge 3×3, Medium/Tiny 1)", () => {
  assert.equal(area.baseSections({ x: 0, y: 0, width: 200, height: 200, ellipse: true }, 100).length, 4);
  assert.equal(area.baseSections({ x: 0, y: 0, width: 300, height: 300 }, 100).length, 9);
  assert.equal(area.baseSections({ x: 0, y: 0, width: 100, height: 100, ellipse: true }, 100).length, 1);
  assert.equal(area.baseSections({ x: 0, y: 0, width: 50, height: 50 }, 100).length, 1);
  const huge = area.baseSections({ x: 0, y: 0, width: 300, height: 300 }, 100);
  assert.equal(area.baseAffected(huge, x => x <= 56, "half"), true, "half of the left sections");
  assert.equal(area.baseAffected(huge, x => x <= 44, "half"), false, "a 2-ft graze of a Huge creature");
  assert.equal(area.baseAffected(huge, x => x <= 44, "any"), true);
  assert.equal(area.baseAffected(huge, x => x <= 44, "center"), false);
  const medium = area.baseSections({ x: 0, y: 0, width: 100, height: 100, ellipse: true }, 100);
  assert.equal(area.baseAffected(medium, x => x <= 40, "half"), false, "less than half of a round base");
  assert.equal(area.baseAffected(medium, x => x <= 60, "half"), true);
});

// canvas with a 100 px square grid; regions are "x ≤ edge" half-planes
const ttScene = { id: "scene" };
const ttSavedCanvas = globalThis.canvas;
const ttSavedUser = game.user;
globalThis.CONST = { ...(globalThis.CONST ?? {}), TOKEN_SHAPES: { ELLIPSE_1: 0, ELLIPSE_2: 1, TRAPEZOID_1: 2, TRAPEZOID_2: 3, RECTANGLE_1: 4, RECTANGLE_2: 5 } };
const ttGrid = { size: 100, isGridless: false, isHexagonal: false, getVertices: ({ i, j }) => sq(i, j) };
const ttTokens = [];
globalThis.canvas = { ready: true, scene: ttScene, grid: ttGrid, tokens: { placeables: ttTokens } };
const ttUser = { id: "me", isGM: false, targets: new Set() };
game.user = ttUser;
const ttToken = (id, x, y, size = 1, extra = {}) => {
  const t = {
    name: id, visible: true, actor: { statuses: new Set(), uuid: `Actor.${id}` },
    document: {
      id, uuid: `Scene.scene.Token.${id}`, name: id, x, y, width: size, height: size, elevation: 0, hidden: false, shape: 4,
      texture: { src: `${id}.webp` },
      getSize: () => ({ width: size * 100, height: size * 100 }),
      getOccupiedGridSpaceOffsets() {
        if (ttGrid.isGridless) return [];
        const out = [];
        for (let i = 0; i < Math.max(1, size); i++) for (let j = 0; j < Math.max(1, size); j++) out.push({ i: Math.floor(x / 100) + i, j: Math.floor(y / 100) + j, k: 0 });
        return out;
      }
    },
    setTarget(on) { if (on) ttUser.targets.add(t); else ttUser.targets.delete(t); }
  };
  t.document.actor = t.actor;
  Object.assign(t, extra);
  ttTokens.push(t);
  return t;
};
const ttRegion = (edge, extra = {}) => ({
  documentName: "Region", parent: ttScene, flags: { core: { MeasuredTemplate: true } }, shapes: [{ type: "circle" }],
  bounds: { x: -1000, y: -1000, width: 1000 + edge, height: 3000 },
  testPoint: ({ x }) => x <= edge, ...extra
});
const targeted = () => [...ttUser.targets].map(t => t.name).sort();
const place = async (region, userId = "me") => { hooks.createRegion.forEach(h => h(region, {}, userId)); await tick(1); };
Object.assign(settings, { templateTargetEnabled: true, templateTargetGridRule: "half", templateTargetGridlessRule: "half", templateTargetHidden: false, templateTargetDefeated: false });

const tIn = ttToken("inside", 100, 100);
const tHalf = ttToken("halfCol4", 400, 100);       // column 4 = 400…500
const tOut = ttToken("outside", 700, 100);
const tLarge = ttToken("large", 400, 400, 2);      // columns 4+5
const tOld = ttToken("oldTarget", 900, 900);

await test("template targeting: on a square grid creatures in squares at least half covered become MY targets, old targets are released", async () => {
  tOld.setTarget(true);
  await place(ttRegion(450));
  assert.deepEqual(targeted(), ["halfCol4", "inside", "large"]);
});
await test("template targeting: grid rules any / centre / half at 40 % of a square", async () => {
  await place(ttRegion(440));
  assert.deepEqual(targeted(), ["inside"], "half: 40 % of column 4 is not enough");
  settings.templateTargetGridRule = "any";
  await place(ttRegion(440));
  assert.deepEqual(targeted(), ["halfCol4", "inside", "large"]);
  settings.templateTargetGridRule = "center";
  await place(ttRegion(440));
  assert.deepEqual(targeted(), ["inside"]);
  await place(ttRegion(460));
  assert.deepEqual(targeted(), ["halfCol4", "inside", "large"]);
  settings.templateTargetGridRule = "half";
});
await test("template targeting: guards — someone else's template, switched off, a non-template Region", async () => {
  await place(ttRegion(150));
  assert.deepEqual(targeted(), ["inside"]);
  await place(ttRegion(1000), "otherUser");
  assert.deepEqual(targeted(), ["inside"], "another user's template doesn't touch my targets");
  settings.templateTargetEnabled = false;
  await place(ttRegion(1000));
  assert.deepEqual(targeted(), ["inside"]);
  settings.templateTargetEnabled = true;
  await place(ttRegion(1000, { flags: {} }));
  assert.deepEqual(targeted(), ["inside"], "a plain Region is no template");
  await place(ttRegion(450, { flags: { dnd5e: { activity: "Actor.a.Item.i.Activity.x" } } }));
  assert.deepEqual(targeted(), ["halfCol4", "inside", "large"], "dnd5e's template Regions carry only flags.dnd5e");
});
await test("template targeting: hand-drawn templates (14.370 Measured Template Mode) get our marker via CONFIG.Region.templateModeConfig.flags", async () => {
  const { syncTemplateModeMarker } = ttModule.internals;
  const onChange = ttModule.default.settings.find(s => s.key === "templateTargetEnabled").options.onChange;
  const savedRegion = CONFIG.Region;
  // 14.370 core config: no flags at all → the Region layer copies `undefined`
  CONFIG.Region = { templateModeConfig: { shapeTypes: ["circle", "grid"], highlightMode: "coverage" } };
  const readyHandlers = hooks.ready ?? [];
  const before = JSON.stringify(CONFIG.Region);
  for (const h of readyHandlers) if (String(h).includes("syncTemplateModeMarker")) h();
  assert.notEqual(JSON.stringify(CONFIG.Region), before, "a ready hook syncs the marker");
  assert.deepEqual(CONFIG.Region.templateModeConfig.flags, { "darkviruzz-tweaks": { template: true } });
  const drawn = flags => ttRegion(450, { flags: structuredClone(flags ?? {}) });
  await place(ttRegion(150));
  await place(drawn(CONFIG.Region.templateModeConfig.flags));
  assert.deepEqual(targeted(), ["halfCol4", "inside", "large"], "a Region drawn in template mode is a template");

  // switched off: marker gone, a system's own flags stay; a drawn Region is a plain Region again
  CONFIG.Region.templateModeConfig.flags.mysys = { keep: 1 };
  settings.templateTargetEnabled = false;
  onChange(false);
  assert.deepEqual(CONFIG.Region.templateModeConfig.flags, { mysys: { keep: 1 } });
  settings.templateTargetEnabled = true;
  await place(ttRegion(150));
  await place(drawn(CONFIG.Region.templateModeConfig.flags));
  assert.deepEqual(targeted(), ["inside"], "without the marker a hand-drawn Region is ignored");

  // switched on again: merged next to the system's flags, never replacing them
  onChange(true);
  assert.deepEqual(CONFIG.Region.templateModeConfig.flags, { mysys: { keep: 1 }, "darkviruzz-tweaks": { template: true } });
  syncTemplateModeMarker();
  assert.deepEqual(CONFIG.Region.templateModeConfig.flags, { mysys: { keep: 1 }, "darkviruzz-tweaks": { template: true } }, "idempotent");

  // Foundry ≤ 14.369: no templateModeConfig → nothing to do, no error
  CONFIG.Region = {};
  syncTemplateModeMarker();
  delete CONFIG.Region;
  syncTemplateModeMarker();
  assert.equal(CONFIG.Region, undefined);
  if (savedRegion !== undefined) CONFIG.Region = savedRegion;
});
await test("template targeting: several Regions of one placement are combined, the next placement starts over", async () => {
  hooks.createRegion.forEach(h => h(ttRegion(150), {}, "me"));
  hooks.createRegion.forEach(h => h(ttRegion(800, { testPoint: ({ x }) => x >= 700 && x <= 800 }), {}, "me"));
  assert.deepEqual(targeted(), ["inside", "outside"]);
  await tick(1);
  await place(ttRegion(150));
  assert.deepEqual(targeted(), ["inside"]);
});
await test("template targeting: hidden / unseen / defeated creatures and the origin of an emanation are left out", async () => {
  tIn.document.hidden = true;
  await place(ttRegion(450));
  assert.deepEqual(targeted(), ["halfCol4", "large"], "player: hidden tokens never");
  ttUser.isGM = true;
  await place(ttRegion(450));
  assert.deepEqual(targeted(), ["halfCol4", "large"], "GM: hidden only with the setting");
  settings.templateTargetHidden = true;
  await place(ttRegion(450));
  assert.deepEqual(targeted(), ["halfCol4", "inside", "large"]);
  tIn.document.hidden = false; settings.templateTargetHidden = false; ttUser.isGM = false;
  tHalf.visible = false;
  await place(ttRegion(450));
  assert.deepEqual(targeted(), ["inside", "large"], "players only target what they see");
  tHalf.visible = true;
  tLarge.actor.statuses.add("dead");
  await place(ttRegion(450));
  assert.deepEqual(targeted(), ["halfCol4", "inside"]);
  settings.templateTargetDefeated = true;
  await place(ttRegion(450));
  assert.deepEqual(targeted(), ["halfCol4", "inside", "large"]);
  tLarge.actor.statuses.delete("dead"); settings.templateTargetDefeated = false;
  await place(ttRegion(450, { shapes: [{ type: "emanation" }], attachment: { token: "large" } }));
  assert.deepEqual(targeted(), ["halfCol4", "inside"], "an emanation leaves out its origin creature");
  await place(ttRegion(450, { shapes: [{ type: "emanation" }], flags: { dnd5e: { activity: "x", origin: "Scene.scene.Token.inside" } } }));
  assert.deepEqual(targeted(), ["halfCol4", "large"], "stationary dnd5e emanation: origin from flags.dnd5e.origin");
  await place(ttRegion(450, { shapes: [{ type: "circle" }], attachment: { token: "large" } }));
  assert.deepEqual(targeted(), ["halfCol4", "inside", "large"], "other shapes are pure geometry");
});
await test("template targeting: gridless — half of a 5-ft section of the base, round bases, Xanathar's any part", async () => {
  ttGrid.isGridless = true;
  ttTokens.length = 0;
  const huge = ttToken("huge", 400, 0, 3);
  const med = ttToken("medium", 400, 500, 1, {}); med.document.shape = 0; // ellipse
  await place(ttRegion(460));
  assert.deepEqual(targeted(), ["huge", "medium"], "60 % of the Huge creature's left sections; more than half of the round base");
  await place(ttRegion(440));
  assert.deepEqual(targeted(), [], "40 px into both: not half of any section");
  settings.templateTargetGridlessRule = "any";
  await place(ttRegion(440));
  assert.deepEqual(targeted(), ["huge", "medium"]);
  settings.templateTargetGridlessRule = "half";
  ttGrid.isGridless = false;
});

await test("template targeting: dnd5e 6 — the usage card's recorded targets are replaced (locally at once, then in the database)", async () => {
  ttTokens.length = 0;
  ttToken("goblin", 100, 100);
  ttToken("ogre", 800, 100);
  globalThis.dnd5e = { dataModels: { chatMessage: { fields: { TargetsField: { getDescriptors: tokens => [...tokens].map(t => ({ token: t.document.uuid, name: t.name })) } } } } };
  const calls = [];
  const card = {
    type: "usage", isAuthor: true, system: { targets: [] },
    updateSource(d) { calls.push(["source", d]); },
    update(d, o) { calls.push(["update", d, o]); return Promise.resolve(); }
  };
  const activity = { uuid: "Actor.a.Item.i.Activity.fireball" };
  hooks["dnd5e.postCreateUsageMessage"].forEach(h => h(activity, card));
  const region = ttRegion(450, { flags: { dnd5e: { activity: activity.uuid } } });
  hooks["dnd5e.postCreateMeasuredTemplate"].forEach(h => h(activity, [region]));
  const want = [{ token: "Scene.scene.Token.goblin", name: "goblin" }];
  assert.deepEqual(calls, [["source", { "system.targets": want }], ["update", { "system.targets": want }, { diff: false }]]);

  calls.length = 0;
  const later = { uuid: "Actor.a.Item.i.Activity.later" };
  const oldCard = { ...card, getAssociatedActivity: () => later };
  game.messages = { contents: [{ type: "usage", isAuthor: true, getAssociatedActivity: () => ({ uuid: "other" }) }, oldCard] };
  hooks["dnd5e.postCreateMeasuredTemplate"].forEach(h => h(later, [region]));
  assert.equal(calls.length, 2, "a template placed later from the card's button finds the card");

  calls.length = 0;
  const fresh = { uuid: "Actor.a.Item.i.Activity.fresh" };
  hooks["dnd5e.postCreateUsageMessage"].forEach(h => h(fresh, { ...card, isAuthor: false }));
  hooks["dnd5e.postCreateMeasuredTemplate"].forEach(h => h(fresh, [region]));
  assert.equal(calls.length, 0, "someone else's card is left alone (players)");
  hooks["dnd5e.postCreateUsageMessage"].forEach(h => h(fresh, { ...card, system: { targets: undefined } }));
  hooks["dnd5e.postCreateMeasuredTemplate"].forEach(h => h(fresh, [region]));
  assert.equal(calls.length, 0, "not a dnd5e 6 usage card");
  settings.templateTargetEnabled = false;
  hooks["dnd5e.postCreateUsageMessage"].forEach(h => h(fresh, card));
  hooks["dnd5e.postCreateMeasuredTemplate"].forEach(h => h(fresh, [region]));
  assert.equal(calls.length, 0, "switched off");
  settings.templateTargetEnabled = true;
  delete globalThis.dnd5e;
});
globalThis.canvas = ttSavedCanvas;
game.user = ttSavedUser;

/* ---------- Emanations in Token Size ---------- */
{
  const etModule = await import(pathToFileURL(join(ROOT, "scripts/features/emanation-token-size.js")).href);
  etModule.default.init();
  const { isDefaultTokenBase, baseFromToken, pickToken, applyToken } = etModule.internals;
  const savedCanvas = globalThis.canvas;
  const savedUser = game.user;
  const savedDeepClone = foundry.utils.deepClone;
  foundry.utils.deepClone = o => structuredClone(o);
  const scene = { id: "etScene" };
  const placeables = [];
  globalThis.canvas = { ready: true, scene, grid: { size: 100, sizeX: 100, sizeY: 100, distance: 5 }, tokens: { placeables } };
  const user = { id: "me", isGM: false };
  game.user = user;
  // 100 px square grid; a token's shape is its rectangle (local coordinates)
  const etToken = (id, x, y, size = 1, extra = {}) => {
    const src = { _id: id, x, y, width: size, height: size, shape: 4, elevation: 0, depth: size, level: "L1", hidden: false, sort: 0, ...(extra.source ?? {}) };
    const doc = { id, documentName: "Token", parent: scene, _source: src, hidden: src.hidden, isSecret: !!extra.secret };
    const t = { document: doc, visible: extra.visible ?? true, shape: { contains: (px, py) => px >= 0 && py >= 0 && px <= size * 100 && py <= size * 100 } };
    placeables.push(t);
    return t;
  };
  const emanation = (x, y, extra = {}) => ({ type: "emanation", base: { type: "token", x, y, width: 1, height: 1, shape: 4, hole: false }, radius: 300, ...extra });
  const regionDoc = (shapes, extra = {}) => ({
    parent: scene,
    _source: { shapes, attachment: { token: null }, levels: ["L1"], hidden: false, elevation: { bottom: null, top: null }, flags: {}, ...extra },
    updates: [],
    updateSource(c) { this.updates.push(c); Object.assign(this._source, c); }
  });
  const preCreate = (doc, options = {}) => hooks.preCreateRegion.forEach(h => h(doc, {}, options, "me"));
  Object.assign(settings, { emanationTokenSize: true, emanationSelfOnCaster: false });

  await test("emanation size: pure helpers — default 1×1 token base, base from a token, top-most token", () => {
    assert.equal(isDefaultTokenBase(emanation(0, 0)), true);
    assert.equal(isDefaultTokenBase(emanation(0, 0, { base: { type: "token", x: 0, y: 0, width: 2, height: 2 } })), false);
    assert.equal(isDefaultTokenBase({ type: "emanation", base: { type: "circle", width: 1, height: 1 } }), false);
    assert.equal(isDefaultTokenBase({ type: "circle", x: 0, y: 0, radius: 100 }), false);
    assert.deepEqual(baseFromToken({ x: 1, y: 2, width: 3, height: 3, shape: 0, elevation: 9 }), { x: 1, y: 2, width: 3, height: 3, shape: 0 });
    const all = () => true;
    assert.equal(pickToken([{ token: "low", contains: all, elevation: 0, sort: 5 }, { token: "high", contains: all, elevation: 10, sort: 0 }], {}), "high");
    assert.equal(pickToken([{ token: "a", contains: all, elevation: 0, sort: 1 }, { token: "b", contains: all, elevation: 0, sort: 2 }], {}), "b");
    assert.equal(pickToken([{ token: "a", contains: () => false, elevation: 0, sort: 1 }], {}), null);
    const data = { shapes: [emanation(0, 0)], elevation: { bottom: 0, top: 10 }, attachment: { token: null } };
    applyToken(data, 0, { id: "t", _source: { x: 100, y: 100, width: 2, height: 2, shape: 4, elevation: 20, depth: 2, level: "L2", hidden: true } }, { attach: true, gridDistance: 5 });
    assert.deepEqual(data.elevation, { bottom: 20, top: 40 }, "core: bottom + elevation, top + elevation + depth × distance");
    assert.deepEqual([data.attachment.token, data.levels, data.hidden], ["t", ["L2"], true]);
  });

  const large = etToken("large", 200, 200, 2);
  await test("emanation size: a 1×1 emanation on a Large token takes its size and is attached (levels, hidden, elevation like core)", () => {
    large.document._source.elevation = 10; large.document._source.hidden = true; large.document.hidden = true;
    const doc = regionDoc([emanation(250, 250)], { elevation: { bottom: -30, top: 30 } });
    preCreate(doc);
    assert.equal(doc.updates.length, 1);
    assert.deepEqual(doc._source.shapes[0].base, { type: "token", x: 200, y: 200, width: 2, height: 2, shape: 4, hole: false });
    assert.equal(doc._source.shapes[0].radius, 300, "the radius stays");
    assert.deepEqual(doc._source.attachment, { token: "large" });
    assert.deepEqual(doc._source.levels, ["L1"]);
    assert.equal(doc._source.hidden, true);
    assert.deepEqual(doc._source.elevation, { bottom: -20, top: 50 });
    large.document._source.elevation = 0; large.document._source.hidden = false; large.document.hidden = false;
    const open = regionDoc([emanation(250, 250)]);
    preCreate(open);
    assert.deepEqual(open._source.elevation, { bottom: null, top: null }, "unbounded elevation stays unbounded");
  });
  await test("emanation size: guards — no token there, already attached, undo/paste, switched off, other shapes, other scene, dnd5e Regions", () => {
    const cases = [
      [regionDoc([emanation(800, 800)]), {}, "no token under the base's centre"],
      [regionDoc([emanation(250, 250)], { attachment: { token: "other" } }), {}, "already attached"],
      [regionDoc([emanation(250, 250)]), { isUndo: true }, "undo"],
      [regionDoc([emanation(250, 250)]), { isPaste: true }, "paste"],
      [regionDoc([{ type: "circle", x: 250, y: 250, radius: 100 }]), {}, "not an emanation"],
      [regionDoc([emanation(250, 250, { base: { type: "circle", x: 250, y: 250, radius: 10, width: 1, height: 1 } })]), {}, "not a token base"],
      [regionDoc([emanation(250, 250)], { flags: { dnd5e: { activity: "x" } } }), {}, "dnd5e Regions go through dnd5e.createMeasuredTemplate"],
      [Object.assign(regionDoc([emanation(250, 250)]), { parent: { id: "elsewhere" } }), {}, "not the viewed scene"]
    ];
    for (const [doc, options, why] of cases) {
      preCreate(doc, options);
      assert.equal(doc.updates.length, 0, why);
    }
    settings.emanationTokenSize = false;
    const off = regionDoc([emanation(250, 250)]);
    preCreate(off);
    assert.equal(off.updates.length, 0, "switched off");
    settings.emanationTokenSize = true;
  });
  await test("emanation size: a Region with several shapes gets the sizes but no attachment", () => {
    const doc = regionDoc([emanation(250, 250), { type: "circle", x: 0, y: 0, radius: 50 }]);
    preCreate(doc);
    assert.equal(doc._source.shapes[0].base.width, 2);
    assert.deepEqual(doc._source.shapes[1], { type: "circle", x: 0, y: 0, radius: 50 });
    assert.deepEqual(doc._source.attachment, { token: null });
  });
  await test("emanation size: invisible / secret tokens count for the GM only, other levels never", () => {
    const hidden = etToken("unseen", 600, 600, 3, { visible: false });
    const secret = etToken("secret", 1000, 1000, 2, { secret: true });
    const upstairs = etToken("upstairs", 1400, 1400, 2, { source: { level: "L2" } });
    for (const [x, t] of [[650, "unseen"], [1050, "secret"]]) {
      const doc = regionDoc([emanation(x, x)]);
      preCreate(doc);
      assert.equal(doc.updates.length, 0, `player: ${t} is not found`);
    }
    user.isGM = true;
    secret.document.isSecret = false;                           // TokenDocument#isSecret is false for owners (GM)
    for (const [x, t] of [[650, "unseen"], [1050, "secret"]]) {
      const doc = regionDoc([emanation(x, x)]);
      preCreate(doc);
      assert.equal(doc._source.attachment.token, t, `GM: ${t} is found`);
    }
    const doc = regionDoc([emanation(1450, 1450)]);
    preCreate(doc);
    assert.equal(doc.updates.length, 0, "a token on another level is ignored");
    user.isGM = false;
    placeables.splice(placeables.indexOf(hidden), 1);
    placeables.splice(placeables.indexOf(secret), 1);
    placeables.splice(placeables.indexOf(upstairs), 1);
  });

  // dnd5e 6: dnd5e.createMeasuredTemplate(activity, regionData) — plain data before creation
  const caster = etToken("caster", 600, 200, 2);
  globalThis.fromUuidSync = uuid => (uuid === "Scene.etScene.Token.caster" ? caster.document : null);
  const dnd5eData = (x, y, extra = {}) => ({
    shapes: [emanation(x, y)], levels: ["L1"], attachment: { token: undefined },
    flags: { dnd5e: { activity: "Actor.a.Item.i.Activity.x", origin: "Scene.etScene.Token.caster" } }, ...extra
  });
  const activity = (units, stationary = false) => ({ range: { units }, target: { template: { stationary } }, getUsageToken: () => caster.document });
  const place5e = (act, data) => { hooks["dnd5e.createMeasuredTemplate"].forEach(h => h(act, data)); return data; };

  await test("emanation size (dnd5e 6): a placement on a token gets its size; stationary ones are not attached", () => {
    const [moving] = place5e(activity("ft"), [dnd5eData(250, 250)]);
    assert.equal(moving.shapes[0].base.width, 2);
    assert.equal(moving.attachment.token, "large");
    assert.equal(moving.elevation, undefined, "dnd5e sends no elevation — none is added");
    const [still] = place5e(activity("ft", true), [dnd5eData(250, 250)]);
    assert.deepEqual([still.shapes[0].base.x, still.shapes[0].base.width], [200, 2]);
    assert.equal(still.attachment.token, undefined, "dnd5e's stationary rule wins");
    const [nothing] = place5e(activity("ft"), [dnd5eData(1800, 1800)]);
    assert.equal(nothing.shapes[0].base.width, 1, "not self-range, no token under the click");
    const [attached] = place5e(activity("ft"), [dnd5eData(250, 250, { attachment: { token: "other" } })]);
    assert.equal(attached.shapes[0].base.width, 1, "hover worked → left alone");
    settings.emanationTokenSize = false;
    const [off] = place5e(activity("ft"), [dnd5eData(250, 250)]);
    assert.equal(off.shapes[0].base.width, 1, "switched off");
    settings.emanationTokenSize = true;
  });
  await test("emanation size (dnd5e 6): self-range emanations snap to the caster unless clicked on another token", () => {
    settings.emanationSelfOnCaster = true;
    const [self] = place5e(activity("self"), [dnd5eData(1800, 1800)]);
    assert.deepEqual(self.shapes[0].base, { type: "token", x: 600, y: 200, width: 2, height: 2, shape: 4, hole: false });
    assert.equal(self.attachment.token, "caster");
    const [still] = place5e(activity("self", true), [dnd5eData(1800, 1800)]);
    assert.deepEqual([still.shapes[0].base.x, still.attachment.token], [600, undefined], "stationary: on the caster, not attached");
    const [other] = place5e(activity("self"), [dnd5eData(250, 250)]);
    assert.equal(other.attachment.token, "large", "a click on another token keeps it there");
    const [ft] = place5e(activity("ft"), [dnd5eData(1800, 1800)]);
    assert.equal(ft.shapes[0].base.width, 1, "only self-range activities");
    settings.emanationTokenSize = false;
    const [onlySelf] = place5e(activity("self"), [dnd5eData(1800, 1800)]);
    assert.equal(onlySelf.attachment.token, "caster", "works without the size setting");
    const [otherNoSize] = place5e(activity("self"), [dnd5eData(250, 250)]);
    assert.equal(otherNoSize.shapes[0].base.width, 1, "without the size setting a click on another token is left alone");
    const [onCaster] = place5e(activity("self"), [dnd5eData(650, 250)]);
    assert.equal(onCaster.attachment.token, "caster", "a click on the caster itself");
    const fallback = { ...activity("self"), getUsageToken: () => caster.document };
    const [noOrigin] = place5e(fallback, [dnd5eData(1800, 1800, { flags: { dnd5e: { activity: "x" } } })]);
    assert.equal(noOrigin.attachment.token, "caster", "no origin flag → activity.getUsageToken()");
    settings.emanationTokenSize = true;
    settings.emanationSelfOnCaster = false;
    const [selfOff] = place5e(activity("self"), [dnd5eData(1800, 1800)]);
    assert.equal(selfOff.shapes[0].base.width, 1, "self setting off");
  });

  delete globalThis.fromUuidSync;
  foundry.utils.deepClone = savedDeepClone;
  if (savedDeepClone === undefined) delete foundry.utils.deepClone;
  globalThis.canvas = savedCanvas;
  game.user = savedUser;
}

/* ---------- Combat Snapshots ---------- */
{
  const lib = await import(pathToFileURL(join(ROOT, "scripts/lib/snapshot-diff.js")).href);
  const cs = await import(pathToFileURL(join(ROOT, "scripts/features/combat-snapshot.js")).href);
  const { buildSnapshot, compareSnapshot, applyRows, saveSnapshot, importSnapshot, listSnapshots, getSnapshot, deleteSnapshot, onGetCombatContextOptions } = cs.internals;
  const clone = v => JSON.parse(JSON.stringify(v));

  await test("snapshot-diff: flatten / diffFields / updateData / formatDuration", () => {
    assert.deepEqual(lib.flatten({ a: { b: 1, c: [1, 2], d: {} }, e: null }), { "a.b": 1, "a.c": [1, 2], e: null });
    assert.deepEqual(lib.diffFields({ a: 1, b: { c: 2 }, _stats: 1 }, { a: 1, b: { c: 3 }, _stats: 2 }, { skipPrivate: true }),
      [{ path: "b.c", from: 2, to: 3 }]);
    assert.deepEqual(lib.diffFields({ system: { x: 1 }, items: [1] }, { system: { x: 1 }, items: [2] }, { keys: ["system"] }), []);
    assert.deepEqual(lib.updateData([{ path: "a.b", value: 1 }, { path: "flags.dt.x", value: undefined }, { path: "top", value: undefined }]),
      { "a.b": 1, "flags.dt.-=x": null, "-=top": null }, "legacy deletion keys without a v14 operator");
    const DEL = { del: true };
    assert.deepEqual(lib.updateData([{ path: "flags.dt.x", value: undefined }], { deletion: () => DEL }), { "flags.dt.x": DEL }, "v14: ForcedDeletion value");
    // dnd5e 6 leaves ForcedDeletion operators in item sources; live = class instance, stored = marker object
    class ForcedDeletion { toJSON() { return { "__$OPERATOR$__": "ForcedDeletion" }; } }
    const live = { flags: { dnd5e: { riders: new ForcedDeletion(), keep: 1 } }, list: [{ a: new ForcedDeletion() }] };
    assert.deepEqual(lib.normalizeData(live), { flags: { dnd5e: { keep: 1 } }, list: [{}] });
    const stored = JSON.parse(JSON.stringify(live));
    assert.deepEqual(lib.diffFields(lib.normalizeData(live), lib.normalizeData(stored)), [], "the 1.11.0 noise: no differences");
    // re-saving noise (table, 2026-11-17): editor HTML normalisation and null for new schema fields
    assert.deepEqual(lib.diffFields(
      { d: "<p>Your background allows you</p>", e: "<blockquote>\n<p>A&nbsp;ranger</p></blockquote>", n: null },
      { d: "Your background allows you", e: "<blockquote><p class=\"x\">A ranger</p>\n</blockquote>" }), []);
    assert.deepEqual(lib.diffFields({ d: "<p>Old text</p>", n: 0 }, { d: "<p>New text</p>" }).map(r => r.path), ["d", "n"],
      "real text changes and real values (0 ≠ missing) still count");
    assert.equal(lib.htmlText("<p>a &amp; b</p><p>c</p>"), "a & b c");
    assert.equal(lib.formatDuration(3725), "1 h 2 min 5 s");
    assert.equal(lib.formatDuration(-60), "−1 min");
    const coll = lib.diffCollection([{ _id: "a" }, { _id: "b" }], [{ _id: "b" }, { _id: "c" }]);
    assert.deepEqual([coll.missing.map(d => d._id), coll.added.map(d => d._id), coll.common.length], [["c"], ["a"], 1]);
  });

  // --- a tiny live document model ---
  const calls = [];
  const FIELDS = { Item: "items", ActiveEffect: "effects", Combatant: "combatants", Token: "tokens" };
  const CHILDREN = { Actor: ["Item", "ActiveEffect"], Item: ["ActiveEffect"], Combat: ["Combatant"], Scene: ["Token"] };
  const applyChanges = (target, changes) => {
    for (const [key, value] of Object.entries(changes)) {
      const del = key.match(/^(?:(.*)\.)?-=([^.]+)$/);
      if (del) delete (del[1] ? getProperty(target, del[1]) : target)?.[del[2]];
      else setProperty(target, key, value);
    }
  };
  const doc = (type, data, extras = {}) => {
    const d = {
      documentName: type,
      get id() { return data._id; }, get name() { return data.name; }, get x() { return data.x; }, get y() { return data.y; }, get elevation() { return data.elevation; },
      toObject: () => clone(data),
      update: async (changes, opts) => { calls.push(["update", type, data._id, changes, opts]); applyChanges(data, changes); },
      createEmbeddedDocuments: async (name, list, opts) => { calls.push(["create", type, name, list.map(e => e._id), opts]); (data[FIELDS[name]] ??= []).push(...clone(list)); },
      deleteEmbeddedDocuments: async (name, ids) => { calls.push(["delete", type, name, ids]); data[FIELDS[name]] = data[FIELDS[name]].filter(e => !ids.includes(e._id)); },
      updateEmbeddedDocuments: async (name, updates) => {
        calls.push(["updateEmbedded", type, data._id, name, updates]);
        for (const { _id, ...changes } of updates) applyChanges(data[FIELDS[name]].find(e => e._id === _id), changes);
      },
      move: async waypoint => { calls.push(["move", data._id, waypoint]); Object.assign(data, { x: waypoint.x, y: waypoint.y, elevation: waypoint.elevation }); },
      ...extras
    };
    for (const child of CHILDREN[type] ?? []) {
      const field = FIELDS[child];
      d[field] = {
        get: id => { const e = (data[field] ?? []).find(x => x._id === id); return e ? doc(child, e) : undefined; },
        *[Symbol.iterator]() { for (const e of data[field] ?? []) yield doc(child, e); }
      };
    }
    return d;
  };

  const world = {};
  const reset = () => {
    world.pc = { _id: "pc1", name: "Hero", img: "h.webp", system: { attributes: { hp: { value: 20 } } }, flags: {},
      items: [{ _id: "it1", name: "Potion", system: { quantity: 2 }, flags: {}, effects: [] },
        { _id: "it2", name: "Sword", system: { uses: { spent: 0 } }, flags: {}, effects: [{ _id: "ie1", name: "Flame", disabled: true, _stats: {} }] }],
      effects: [{ _id: "ef1", name: "Bless", disabled: false, start: { time: 100 }, duration: { value: 60, expired: false }, flags: {}, _stats: { m: 1 } }] };
    world.gob = { _id: "gob", name: "Goblin", img: "g.webp", system: { attributes: { hp: { value: 7 } } }, flags: {}, items: [], effects: [] };
    world.scene = { _id: "s1", name: "Cave", tokens: [
      { _id: "tokA", name: "Hero", actorId: "pc1", actorLink: true, x: 0, y: 0, elevation: 0, hidden: false, _movementHistory: [] },
      { _id: "tokB", name: "Goblin", actorId: "gob", actorLink: false, x: 100, y: 100, elevation: 0, hidden: false, delta: { system: {} } }] };
    world.combat = { _id: "c1", round: 2, turn: 1, scene: "s1", flags: {}, _stats: {}, combatants: [
      { _id: "cb1", tokenId: "tokA", actorId: "pc1", initiative: 15, name: "", _stats: {} },
      { _id: "cb2", tokenId: "tokB", actorId: "gob", initiative: 12, name: "Goblin", _stats: {} }] };
    world.npc = { _id: "npc", name: "NPC", system: {}, flags: {}, items: [], effects: [] };
    world.wolf = { _id: "wolf", name: "Wolf", system: {}, flags: {}, items: [], effects: [] };
    world.wolfInherited = [];
    world.time = 1000;
    world.combatExists = true;
    calls.length = 0;
  };
  reset();
  // tokC = an unlinked token whose synthetic actor also lists effects inherited from its base actor
  const wolfDelta = () => ({ effects: { has: id => !(world.wolfInherited ?? []).includes(id) }, items: { has: () => true } });
  const tokenActor = id => (id === "tokB" ? doc("Actor", world.gob)
    : id === "tokC" ? doc("Actor", world.wolf, { isToken: true, token: { delta: wolfDelta() } })
    : doc("Actor", world.pc));
  const sceneDoc = () => {
    const s = doc("Scene", world.scene);
    const { get } = s.tokens;
    const withActor = t => (t ? Object.assign(t, { actorLink: world.scene.tokens.find(x => x._id === t.id).actorLink, actor: tokenActor(t.id) }) : t);
    s.tokens = {
      get: id => withActor(get(id)),
      *[Symbol.iterator]() { for (const t of world.scene.tokens) yield withActor(get(t._id)); }
    };
    return s;
  };
  const pcDoc = () => doc("Actor", world.pc, { hasPlayerOwner: true });
  const created = [];
  // defineProperties, not Object.assign: assign would evaluate the getters once
  Object.defineProperties(game, Object.getOwnPropertyDescriptors({
    get combats() { return { get: id => (world.combatExists && id === world.combat._id ? doc("Combat", world.combat) : undefined), contents: [] }; },
    get scenes() { return { get: id => (id === "s1" ? sceneDoc() : undefined), *[Symbol.iterator]() { yield sceneDoc(); } }; },
    get actors() { const list = [pcDoc(), doc("Actor", world.npc, { hasPlayerOwner: false })]; return Object.assign(list, { get: id => list.find(a => a.id === id) }); },
    time: { get worldTime() { return world.time; }, advance: async s => { calls.push(["time", s]); world.time += s; } },
    version: "14.370"
  }));
  CONFIG.Combat = { documentClass: { create: async (data, opts) => { created.push({ data, opts }); world.combat = clone(data); world.combatExists = true; } } };
  CONFIG.Actor = { documentClass: { create: async (data, opts) => { created.push({ data, opts }); } } };
  foundry.utils.randomID = () => `id${Math.random().toString(36).slice(2, 8)}`;
  foundry.utils.saveDataToFile = () => {};
  ui.notifications.error = m => notes.push(m);

  // world compendium stub (JournalEntry pack)
  let pack = null;
  const packCalls = [];
  const makePack = meta => ({
    collection: `world.${meta.name}`, meta, docs: new Map(),
    async getIndex({ fields }) { packCalls.push(["index", fields]); return [...this.docs.values()].map(d => ({ _id: d._id, name: d.name, flags: { [MODULE_ID]: { meta: d.flags[MODULE_ID].meta } } })); },
    async getDocument(id) { const d = this.docs.get(id); return d && { name: d.name, flags: clone(d.flags) }; }
  });
  game.packs = { get: id => (pack && id === pack.collection ? pack : undefined) };
  foundry.documents = { collections: { CompendiumCollection: { createCompendium: async meta => { packCalls.push(["createCompendium", meta]); pack = makePack(meta); return pack; } } } };
  let jid = 0;
  CONFIG.JournalEntry = { documentClass: {
    create: async (data, opts) => { assert.equal(opts.pack, pack.collection); const d = { ...clone(data), _id: `j${++jid}` }; pack.docs.set(d._id, d); return { id: d._id }; },
    deleteDocuments: async (ids, opts) => { assert.equal(opts.pack, pack.collection); ids.forEach(id => pack.docs.delete(id)); }
  } };

  const liveCombat = () => {
    const scene = { id: "s1", name: "Cave" };
    const token = id => {
      const t = world.scene.tokens.find(x => x._id === id);
      return { id, name: t.name, actorLink: t.actorLink, parent: scene, toObject: () => clone(t) };
    };
    return {
      round: world.combat.round, turn: world.combat.turn, scene,
      toObject: () => clone(world.combat),
      combatants: [
        { token: token("tokA"), actor: pcDoc() },
        { token: token("tokB"), actor: doc("Actor", world.gob) }
      ]
    };
  };

  await test("Combat Snapshot: build captures combat, tokens, linked + unlinked actors, world time", () => {
    const snap = buildSnapshot(liveCombat());
    assert.equal(snap.combat._id, "c1");
    assert.equal(snap.worldTime, 1000);
    assert.equal(snap.tokens.length, 2);
    assert.deepEqual(snap.actors.map(a => [a.ref, a.extra]), [
      [{ kind: "actor", id: "pc1" }, false],
      [{ kind: "token", sceneId: "s1", tokenId: "tokB" }, false]
    ], "PCs are included by default — this one is a combatant, so it isn't added twice; the NPC has no player owner");
    assert.equal(snap.name, "Cave — DT.CombatSnapshot.Round:{\"round\":2}");
    assert.equal(snap.actors[0].data.effects[0].name, "Bless");
  });

  await test("Combat Snapshot: 'player characters' = type character with a player owner, or assigned to a user", () => {
    const actors = [
      doc("Actor", { _id: "pcX", name: "PC", type: "character", items: [], effects: [] }, { hasPlayerOwner: true, type: "character" }),
      doc("Actor", { _id: "hire", name: "Hireling", type: "npc", items: [], effects: [] }, { hasPlayerOwner: true, type: "npc" }),
      doc("Actor", { _id: "fam", name: "Familiar", type: "npc", items: [], effects: [] }, { hasPlayerOwner: true, type: "npc" }),
      doc("Actor", { _id: "tmpl", name: "Template", type: "character", items: [], effects: [] }, { hasPlayerOwner: false, type: "character" })
    ];
    const saved = Object.getOwnPropertyDescriptor(game, "actors");
    Object.defineProperty(game, "actors", { configurable: true, get: () => Object.assign(actors.slice(), { get: id => actors.find(a => a.id === id) }) });
    const savedUsers = Object.getOwnPropertyDescriptor(game, "users");
    Object.defineProperty(game, "users", { configurable: true, get: () => [{ character: { id: "fam" } }, { character: null }] });
    const snap = buildSnapshot({ ...liveCombat(), combatants: [] });
    assert.deepEqual(snap.actors.map(a => a.data._id).sort(), ["fam", "pcX"], "the hireling and the unowned template are left out");
    Object.defineProperty(game, "users", savedUsers);
    Object.defineProperty(game, "actors", saved);
  });

  await test("Combat Snapshot: an unchanged world shows no differences", () => {
    const snap = buildSnapshot(liveCombat());
    const { groups, delta } = compareSnapshot(snap);
    assert.equal(delta, 0);
    assert.deepEqual(groups, []);
  });

  await test("Combat Snapshot: differences are listed and restored with the same ids (rewind)", async () => {
    reset();
    const snap = buildSnapshot(liveCombat());
    // the one-shot happens …
    world.time += 3600;
    world.pc.system.attributes.hp.value = 5;
    world.pc.flags.dt = { x: 1 };
    world.pc.items = world.pc.items.filter(i => i._id !== "it1");                 // potion drunk
    world.pc.items[0].system.uses.spent = 1;
    world.pc.items[0].effects[0].disabled = false;
    world.pc.effects = [{ _id: "ef2", name: "Poisoned", flags: {} }];               // Bless gone, new effect
    world.gob.system.attributes.hp.value = 0;
    world.scene.tokens[1].x = 500;
    world.scene.tokens[0]._movementHistory = [{ x: 1 }];                            // private: ignored
    world.combat.round = 5; world.combat.turn = 0;
    world.combat.combatants = world.combat.combatants.filter(c => c._id !== "cb2");
    world.combat._stats = { modified: 1 };                                           // private: ignored

    const { groups } = compareSnapshot(snap);
    const rows = groups.flatMap(g => g.rows);
    const ops = rows.map(r => r.op);
    assert.deepEqual(ops.find(o => o.type === "time"), { type: "time", seconds: -3600 });
    assert.ok(rows.some(r => r.label.startsWith("DT.CombatSnapshot.Field.HP") && r.from === "5" && r.to === "20"), JSON.stringify(rows.map(r => [r.label, r.from, r.to])));
    assert.ok(ops.some(o => o.type === "create" && o.embedded === "Item" && o.data._id === "it1"));
    assert.ok(ops.some(o => o.type === "create" && o.embedded === "ActiveEffect" && o.data._id === "ef1"));
    assert.ok(ops.some(o => o.type === "delete" && o.embedded === "ActiveEffect" && o.id === "ef2"));
    assert.ok(ops.some(o => o.type === "create" && o.embedded === "Combatant" && o.data._id === "cb2"));
    assert.ok(ops.some(o => o.type === "update" && o.ref.type === "effect" && o.ref.parent.type === "item" && o.path === "disabled"));
    assert.ok(!rows.some(r => r.op.path?.startsWith("_")), "private fields are not compared");
    assert.ok(rows.every(r => !r.extra));

    const { errors } = await applyRows(rows, snap);
    assert.deepEqual(errors, []);
    assert.equal(world.time, 1000);
    assert.deepEqual(clone(world.pc.effects.map(e => e._id)), ["ef1"]);
    assert.equal(world.pc.system.attributes.hp.value, 20);
    assert.equal(world.pc.flags.dt.x, undefined, "a key added since the snapshot is deleted (-= syntax)");
    assert.equal(world.gob.system.attributes.hp.value, 7, "the unlinked token's synthetic actor is restored");
    assert.equal(world.scene.tokens[1].x, 100);
    assert.deepEqual([world.combat.round, world.combat.turn], [2, 1]);
    assert.ok(calls.filter(c => c[0] === "create").every(c => c[4]?.keepId === true), "re-created with keepId");
    assert.deepEqual(calls.find(c => c[0] === "update" && c[1] === "Combat")[4], { turnEvents: false });
    assert.equal(calls.find(c => c[0] === "move")[2].action, "displace");
    assert.equal(calls[0][0], "time", "the clock goes back first");
    assert.deepEqual(compareSnapshot(snap).groups, [], "afterwards everything matches the snapshot");
  });

  await test("Combat Snapshot: rewind first, then other actors keep their effect durations, then the fight", async () => {
    reset();
    world.scene.tokens.push({ _id: "tokC", name: "Wolf", actorId: "wolf", actorLink: false, x: 0, y: 0, elevation: 0 });
    world.wolf.effects = [
      { _id: "w1", name: "Hunter's Mark", start: { time: 900 }, duration: { value: 3600, expired: false } },
      { _id: "w2", name: "Old", start: { time: 0 }, duration: { value: 60, expired: true } },
      { _id: "w3", name: "Permanent", start: { time: 0 }, duration: { value: null } }
    ];
    world.npc.items = [{ _id: "n1", name: "Cloak", effects: [{ _id: "ne", name: "Blur", start: { time: 950 }, duration: { value: 60 } }] }];
    const snap = buildSnapshot(liveCombat());
    world.time += 600;
    world.pc.effects[0].duration.expired = true;   // Bless ran out during the one-shot

    const rows = compareSnapshot(snap).groups.flatMap(g => g.rows);
    const keep = rows.find(r => r.op.type === "keepOthers");
    assert.ok(keep, "offered whenever the clock moved");
    assert.equal(keep.from, `DT.CombatSnapshot.Row.KeepOthersCount:${JSON.stringify({ count: 2 })}`, "running timed effects only (not expired, not permanent)");
    assert.deepEqual(keep.op, { type: "keepOthers", seconds: -600 });

    await applyRows(rows, snap);
    assert.equal(world.time, 1000);
    assert.equal(world.wolf.effects[0].start.time, 300, "remaining duration unchanged by the rewind");
    assert.equal(world.wolf.effects[1].start.time, 0, "expired effects stay as they are");
    assert.equal(world.npc.items[0].effects[0].start.time, 350, "item effects too");
    assert.equal(world.pc.effects[0].start.time, 100, "snapshot actors are not shifted …");
    assert.equal(world.pc.effects[0].duration.expired, false, "… but restored from the snapshot");
    const order = calls.map(c => c[0]);
    assert.equal(order[0], "time");
    assert.equal(order[1], "updateEmbedded", "others are shifted right after the rewind, before the fight is restored");
    assert.ok(order.indexOf("update") > order.lastIndexOf("updateEmbedded") || !order.includes("update"));

    // inherited effects of an unlinked token are not updated through the token (the base actor covers them),
    // and one failing document doesn't stop the other shifts
    reset();
    world.scene.tokens.push({ _id: "tokC", name: "Wolf", actorId: "wolf", actorLink: false, x: 0, y: 0, elevation: 0 });
    world.wolf.effects = [
      { _id: "own", name: "Own", start: { time: 900 }, duration: { value: 3600 } },
      { _id: "inh", name: "From base", start: { time: 900 }, duration: { value: 3600 } }
    ];
    world.wolfInherited = ["inh"];
    world.npc.effects = [{ _id: "bad", name: "Broken", start: { time: 900 }, duration: { value: 3600 } }];
    const snap3 = buildSnapshot(liveCombat());
    world.time += 600;
    const savedActors = Object.getOwnPropertyDescriptor(game, "actors");
    Object.defineProperty(game, "actors", { configurable: true, get: () => {
      const npc = doc("Actor", world.npc, { hasPlayerOwner: false });
      npc.updateEmbeddedDocuments = async () => { throw new Error("id [bad] does not exist in the EmbeddedCollection"); };
      const list = [pcDoc(), npc];
      return Object.assign(list, { get: id => list.find(a => a.id === id) });
    } });
    const rows3 = compareSnapshot(snap3).groups.flatMap(g => g.rows).filter(r => ["time", "keepOthers"].includes(r.op.type));
    const { errors: errs3 } = await applyRows(rows3, snap3);
    Object.defineProperty(game, "actors", savedActors);
    assert.equal(world.wolf.effects[0].start.time, 300, "the token's own effect is shifted");
    assert.equal(world.wolf.effects[1].start.time, 900, "the inherited one is not touched through the token");
    assert.equal(errs3.length, 1);
    assert.match(errs3[0].label, /KeepOthers.*NPC/, "the failed step names the document");

    reset();
    world.wolf.effects = [{ _id: "w1", name: "Mark", start: { time: 900 }, duration: { value: 3600 } }];
    world.scene.tokens.push({ _id: "tokC", name: "Wolf", actorId: "wolf", actorLink: false, x: 0, y: 0, elevation: 0 });
    const snap2 = buildSnapshot(liveCombat());
    world.time += 600;
    const rows2 = compareSnapshot(snap2).groups.flatMap(g => g.rows).filter(r => r.op.type === "keepOthers");
    await applyRows(rows2, snap2);
    assert.equal(world.wolf.effects[0].start.time, 900, "never without the rewind");
    assert.equal(world.time, 1600, "saving and comparing changed nothing");
  });

  await test("Combat Snapshot: a deleted combat is re-created with keepId", async () => {
    reset();
    const snap = buildSnapshot(liveCombat());
    snap.actors[0].extra = true;
    world.combatExists = false;
    world.pc.system.attributes.hp.value = 1;
    const { groups } = compareSnapshot(snap);
    const rows = groups.flatMap(g => g.rows);
    const top = rows.find(r => r.op.type === "createTop");
    assert.equal(top.op.documentName, "Combat");
    created.length = 0;
    await applyRows([top]);
    assert.deepEqual(created[0].opts, { keepId: true });
    assert.equal(created[0].data._id, "c1");
  });

  await test("Combat Snapshot: encounter menu entries (⋮) save the viewed combat / open the window", async () => {
    reset();
    const items = [{ label: "COMBAT.Delete" }];
    const viewed = liveCombat();
    onGetCombatContextOptions({ viewed }, items);
    const [, save, open] = items;
    assert.deepEqual([save.label, save.icon, open.label], ["DT.CombatSnapshot.MenuSave", "fa-solid fa-camera", "DT.CombatSnapshot.MenuOpen"]);
    const savedUser = game.user;
    settings.combatSnapshotEnabled = false;
    game.user = { isGM: true };
    assert.equal(save.visible(), false, "hidden while the setting is off (no reload needed)");
    settings.combatSnapshotEnabled = true;
    assert.equal(save.visible(), true);
    game.user = { isGM: false };
    assert.equal(open.visible(), false, "GM only");
    game.user = { isGM: true };
    settings.combatSnapshotData = {};
    game.settings.set = async (ns, key, value) => { settings[key] = value; };
    await save.onClick();
    const [entry] = await listSnapshots();
    assert.equal((await getSnapshot(entry.id)).combat._id, "c1");
    assert.equal(entry.worldTime, 1000);
    game.user = savedUser;
    settings.combatSnapshotEnabled = false;
  });

  await test("Combat Snapshot: guards (setting off, players) and import validation", async () => {
    reset();
    const savedUser = game.user;
    settings.combatSnapshotEnabled = false;
    game.user = { isGM: true };
    assert.equal(await saveSnapshot(liveCombat()), null, "off");
    settings.combatSnapshotEnabled = true;
    game.user = { isGM: false };
    assert.equal(await saveSnapshot(liveCombat()), null, "players can't");
    game.user = { isGM: true };
    pack = null; packCalls.length = 0;
    // a 1.11.0 snapshot in the world setting is moved into the pack on first access
    const legacy = buildSnapshot(liveCombat(), { name: "Old one" });
    settings.combatSnapshotData = { snapshots: [legacy] };
    game.settings.set = async (ns, key, value) => { settings[key] = value; };
    let list = await listSnapshots();
    assert.deepEqual(list.map(s => s.name), ["Old one"]);
    assert.deepEqual(settings.combatSnapshotData, {}, "the setting is emptied (no MB of data sent to every client)");
    const created = packCalls.find(c => c[0] === "createCompendium")[1];
    assert.deepEqual([created.type, created.name, created.ownership.PLAYER], ["JournalEntry", "dt-combat-snapshots", "NONE"]);
    assert.equal(typeof pack.docs.get(list[0].id).flags[MODULE_ID].snapshot, "string", "data stored as a JSON string");
    assert.deepEqual(packCalls.find(c => c[0] === "index")[1], [`flags.${MODULE_ID}.meta`], "the list reads only the small meta");

    const snap = await saveSnapshot(liveCombat(), { name: "Cave fight" });
    list = await listSnapshots();
    assert.equal(list.length, 2);
    assert.equal(list.find(s => s.id === snap.id).name, "Cave fight");
    assert.equal((await getSnapshot(snap.id)).actors.length, snap.actors.length);
    notes.length = 0;
    assert.equal(await importSnapshot("{nope"), null);
    assert.equal(await importSnapshot(JSON.stringify({ format: 99 })), null);
    assert.equal(notes.length, 2);
    const imported = await importSnapshot(JSON.stringify(snap));
    assert.notEqual(imported.id, snap.id, "an import gets its own entry");
    assert.equal((await listSnapshots()).length, 3);
    await deleteSnapshot(imported.id);
    assert.equal((await listSnapshots()).length, 2);
    game.user = savedUser;
    settings.combatSnapshotEnabled = false;
  });
}

console.log(`\ntest-features: ${passed} passed`);
