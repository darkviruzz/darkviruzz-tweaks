# CLAUDE.md — working guide for this module

> **This file is the source of truth for how to work in this repo. Read it fully before
> making changes. KEEP IT UP TO DATE: whenever you learn something new (a Foundry/dnd5e
> API detail, a gotcha, a new convention, a new feature), update this file in the same
> change so the next session benefits. Treat that as part of "done". If you find a "fact"
> here to be wrong, correct it (and say what disproved it) — don't leave contradictions.**

## What this module is

**Darkviruzz Tweaks & QoL** (`id: darkviruzz-tweaks`) is a personal collection of
quality-of-life tweaks for a home game. It is intentionally a multi-feature "grab bag":
each tweak is a self-contained feature that the user can toggle on/off.

> **This repository also hosts a second, independent Foundry module.**
> `caverns-of-blackthorn/` is a *content* module (an adventure with compendium packs),
> not a tweak. It has its own `module.json`, its own build and its own
> **[caverns-of-blackthorn/CLAUDE.md](caverns-of-blackthorn/CLAUDE.md)** — read that one
> when working in it, not this file. The rules below (one feature per file, settings
> grouped by feature, defaults off) do not apply there. Its CI/release workflow is
> `.github/workflows/blackthorn.yml` (root — GitHub only runs workflows from there; an
> earlier copy inside the sub-folder never ran). Blackthorn releases use the tag prefix
> `cob-v*` and are **never** marked "Latest" — otherwise this module's manifest URL
> (`releases/latest/download/module.json`) would serve the Blackthorn manifest. Blackthorn's
> stable manifest is the rolling release `cob-latest`. Details in its CLAUDE.md.
> Consequence for THIS module: its release workflow must keep `make_latest: true`.

## Non-negotiable conventions

All of these except 7 are checked by `tools/validate.mjs` (see *Tooling*).

1. **Target platform.** Always build for **Foundry VTT v14+**. System-specific features
   target the **dnd5e** system (D&D 2024 / "5.5e"): support **5.3.x and 6.x** — the table
   moved to **Foundry 14.369 + dnd5e 6.0.6 + RSReforged 6.0.2 on 2026-10-27** (before: 5.3.3) and to
   **Foundry 14.370 (Node 24.22.3) + RSReforged 6.0.5 + Tidy 14.4.2 on 2026-11-12**; dnd5e stays on 6.0.6
   (locked) until Tidy ships dnd5e 6.1 support. A feature is either dnd5e-specific
   (`requiresSystem: "dnd5e"`) or **system-agnostic** (no `requiresSystem`, must not assume
   any system). Never declare `relationships.systems` in module.json — that would hide the
   module from worlds of other systems.
2. **Defaults = vanilla behaviour.** Every Boolean setting defaults to **false**, every
   keybinding ships **unbound** (`editable: []`). The module must never alter default
   Foundry/system behaviour unless the user opts in. New features start disabled.
3. **One feature = one file** under `scripts/features/`, registered in
   `scripts/features/index.js`. No mixing unrelated tweaks in a file. Shared helpers go in
   `scripts/lib/`.
4. **No Foundry globals at import time.** Feature files may only touch `game`, `Hooks`,
   `CONFIG`, `canvas`, `ui`, `foundry`… inside functions / `init()` — never at module top
   level. (The validator imports the registry in plain Node to check the contract.)
5. **All settings in one settings tab, grouped by feature.** Each feature declares a
   `category`; the loader injects category headers (see `scripts/lib/settings-categories.js`).
   Do not create separate settings menus per feature — **unless the user asks for one**: *Stacked
   Tokens Fan Out* keeps only its switch in the tab plus a "Configure…" button (injected by the feature in
   `renderSettingsConfig`, no `registerMenu`) that opens a tuning window with Apply (user's wish 2026-12-04:
   try values on the canvas without reopening the settings). Its other settings are `config: false`.
6. **Docs move with the code.** README explains every feature (*how it works* + every
   setting/keybinding with its default), this file's *Current features* table lists every
   feature, and CHANGELOG.md gets a section for every release.
7. **Localise all user-facing strings** via `lang/en.json` and `lang/de.json` using `DT.*`
   keys (same keys, same `{placeholders}` in both). Never hard-code display strings in JS;
   build DOM with `textContent`, not `innerHTML` with translated strings.
8. **Verify APIs against real source before using them.** Don't guess Foundry/dnd5e APIs.
   dnd5e: clone `foundryvtt/dnd5e` at the `release-x.y.z` tag. Foundry has no public source
   repo, but **an installed Foundry ships its real source**: readable client code in
   `<install>/client/**/*.mjs` and the (minified) server in `<install>/dist/`. On the dev
   machine a v14 install lives in `Documents/foundryuserdata/foundry` — **build 14.370** since
   2026-11-12 (= what the table runs; the previous 14.364 copy sits next to it as `foundry-14.364`,
   handy for diffs) — grep it first; it beats every other source. Facts below marked "14.364" were
   verified against the older build. The bundled sources of the systems and modules the table
   runs are in the data snapshots under `C:\Users\nogar\Programme\Claude\foundry\`:
   `foundryuserdata-v6-prod/Data/systems/dnd5e/dnd5e.mjs` (dnd5e **6.0.6**, + `templates/`,
   `lang/`), `foundryuserdata/Data/systems/dnd5e` (**5.3.3**), and `…/Data/modules/<id>/`
   (RSReforged 6.0.2 `src/utils/native-*.js`, Token Action HUD Core 2.1.2 `dist/*.min.mjs`, …). Otherwise use the v14 API docs
   (https://foundryvtt.com/api/), release notes, the League `foundry-vtt-types` repo, a v13
   client-source mirror for implementation details (mark those "v14 impl unverified"), and
   modules verified on v14. Record confirmed facts in
   *Verified facts & gotchas* below. Prefer reusing the system's own code paths over
   re-implementing them (see *Spell Effect Auto-Apply*).

## Architecture

```
module.json                     manifest (id, compatibility v14+, esmodule = scripts/main.js, socket: true)
CHANGELOG.md                    one "## [x.y.z]" section per release = the release notes
scripts/
  constants.js                  exports MODULE_ID (must match module.json id)
  main.js                       loader: registers settings + keybindings, runs init(), injects category headers
  features/
    index.js                    FEATURES registry (settings-display order) — add new features here
    ability-score-prominence.js dnd5e display tweak (per-user)
    spell-effect-autoapply.js   dnd5e auto-apply of self-used spell/feature/item effects (world/GM; pure list logic in lib/autoapply-list.js)
    find-my-token.js            pan/zoom/select/ping your own token (per-user + keybinding)
    movement-history-reset.js   clear combat movement history each round (world/GM)
    defeated-tokens.js          defeated = full overlay + sent to back (world/GM)
    zero-hit-points.js          dnd5e: Unconscious at 0 HP + GM card Dead / Knocked out / Reset, massive damage (world/GM)
    pause-control.js            auto pause/unpause: world load, combat start, NPC turns, restore (world/GM)
    live-token-drag.js          everyone sees token drags live (world/GM; module socket)
    token-stack-fan.js          stacked tokens fan out/in locally on mouse rest or approach, count badges (world setting; display only)
    file-picker-preview.js      File Browser hover preview, thumbnail cache, tile names (user + world)
    token-art-picker.js         Too Many Tokens art picker window + wildcard on placement (world + user)
    savage-attacker.js          dnd5e: Savage Attacker — pooled weapon dice once per turn + card button (world/GM)
    weapon-mastery.js           dnd5e: weapon mastery line + GM tray on attack cards — effects, macros (world/GM; module socket)
    chat-export.js              chat export by time range, detailed or Foundry format (world/GM, optional for players)
    token-status-icons.js       token icons: overlay by priority list, dynamic icon size, ignored effects (world; display only)
    token-formation.js          arrange selected tokens: block / hex / ring / crowd with canvas preview (world + user HUD entry)
    template-targeting.js       target the creatures in a placed template by D&D area rules; dnd5e 6 card targets (world)
    emanation-token-size.js     emanations take the size of the token they come from; dnd5e 6 self-range → caster (world)
    rsr-attack-targets.js       dnd5e 6: dnd5e's targets row inside RSReforged's attack section (world)
    tah-layer.js                keep Token Action HUD on a fixed z-index above the docked UI (world)
    tah-token-tools.js          token tools (art picker, formation…) as Token Action HUD actions (world: off/gm/all)
    tah-position.js             Token Action HUD remembers the nearest screen edges, clamped into view (world; anchor per user)
    combat-snapshot.js          save a combat + its tokens/actors, compare, restore selected differences (world/GM)
  lib/
    settings-categories.js      renderSettingsConfig -> per-feature category headers
    socket.js                   the module socket channel, messages routed per feature id
    too-many-tokens.js          data adapter for TMT Online's image lists (fetch, parse, match, pools)
    attack-roll.js              hitAgainst(roll, ac): dnd5e hit/miss incl. nat 20/1 (Savage Attacker, Weapon Mastery)
    rsr-sections.js             watchRsrSections(root, selector, decorate): decorate RSReforged 6 attack/damage sections
    token-tools.js              registerTokenTool(): ONE Token HUD entry for all token tools (own button / palette); registeredTools() + tool available()/open() for Token Action HUD
    formations.js               pure formation geometry (block, hex, ring, crowd; spacing, rank/order with tie-group swapping, walls via callback)
    autoapply-list.js           pure list logic of Spell Effect Auto-Apply: parse/serialise, classify items (ok / choice / never fires), candidates, CURATED_DEFAULTS
    area-coverage.js            pure AoE coverage: grid space / creature-base sections vs. an inside(x, y) callback
    snapshot-diff.js            pure diff of toObject() data: flatten, field/collection diff, update data with -= deletions
    stack-fan-layout.js         pure fan layout of a token stack: keep each member's direction, size-aware spacing, visibility, avoid obstacles; stack rule separated(), buriedIds()
styles/
  settings.css                  category-header styling
  <feature>.css                 per-feature styling (every file must be listed in module.json "styles")
lang/
  en.json, de.json              DT.* localisation keys
tools/validate.mjs              zero-dependency convention/consistency checks (`npm run validate`)
tools/test-features.mjs         behaviour tests with stubbed Foundry/dnd5e objects (`npm test`)
package.json                    repo tooling only (type: module, scripts) — NOT shipped
.github/workflows/validate.yml  runs the validator on every PR and push to main
.github/workflows/release.yml   the ONLY release path (tag v* or manual dispatch; make_latest: true)
.github/workflows/blackthorn.yml CI + releases of caverns-of-blackthorn (tag cob-v*, never "Latest")
```

`scripts/main.js` is the only esmodule entry; it imports everything else with relative
`./...js` paths (browser ESM — always include the `.js` extension). The shipped zip contains
only `module.json scripts styles lang README.md LICENSE`.

The loader isolates features: each feature's registration + `init()` runs in its own
try/catch, so one broken feature doesn't stop the others from loading.

## How to add a new feature (do exactly this)

1. Create `scripts/features/<kebab-name>.js` that default-exports a **feature object**:

   ```js
   import { MODULE_ID } from "../constants.js";

   const KEY = "myFeatureToggle";

   function doThing() { /* may use game, canvas, … — only inside functions */ }

   export default {
     id: "myFeature",                    // unique camelCase id
     requiresSystem: "dnd5e",            // OMIT for system-agnostic features
     category: {
       label: "DT.Categories.MyFeature.Label",
       hint:  "DT.Categories.MyFeature.Hint"   // optional
     },
     settings: [
       { key: KEY, options: {
           name: "DT.Settings.MyFeatureToggle.Name",
           hint: "DT.Settings.MyFeatureToggle.Hint",
           scope: "user",                // "user" (per-user), "world" (GM/global) or "client"
           config: true,
           type: Boolean,
           default: false,               // ALWAYS vanilla behaviour
           onChange: () => {}
       } }
     ],
     keybindings: [                      // optional
       { action: "myAction", options: {
           name: "DT.Keybindings.MyAction.Name",
           hint: "DT.Keybindings.MyAction.Hint",
           editable: [],                 // ALWAYS unbound — the user assigns a key
           onDown: () => { doThing(); return true; }
       } }
     ],
     init() { /* register Hooks here; called once during "init" */ }
   };
   ```

2. Register it in `scripts/features/index.js` (import + `FEATURES` entry).
3. Add the `DT.*` i18n keys to **both** `lang/en.json` and `lang/de.json`.
4. If it needs CSS, add `styles/<feature>.css` and list it in `module.json` `"styles"`.
5. Add a **README section** (how it works + table of every setting/keybinding with default),
   a row in *Current features* below, and an entry in CHANGELOG.md.
6. Add behaviour tests to `tools/test-features.mjs` (drive the feature's hooks/keybindings
   with stubbed documents — happy path AND the guards: setting off, not the active GM,
   wrong system shape…).
7. Run `npm run validate` and `npm test`. Then release (see below). Update this file with
   anything learned.

Settings keys are unique strings registered under `MODULE_ID`; prefix them per feature
(e.g. `ability*`, `spellAutoApply*`, `findToken*`, `defeated*`). The first setting in a
feature's `settings` array is the anchor the category header is inserted before (settings of
one feature are registered contiguously by the loader). Settings that need a reload to take
effect (e.g. ones read by `getSceneControlButtons`) use `requiresReload: true`.

World-level features that write documents (tokens, effects of other actors…) must run on
exactly one client: guard with `game.users.activeGM?.isSelf`.

Features that need to talk to other clients without writing documents use the shared module
socket in `scripts/lib/socket.js`: `onSocketMessage(featureId, handler)` in `init()` and
`emitSocketMessage(featureId, payload, {recipients, volatile})`. No socketlib, no globals.
`module.json` has `"socket": true` (the validator checks it whenever a script listens on
`game.socket`).

Features that act on selected tokens and want a Token HUD button register a tool with
`registerTokenTool({id, order, icon, label, visible(token), onClick(token)})` from
`scripts/lib/token-tools.js` instead of adding their own button: the HUD then shows only the
tools whose `visible()` is true — one as its own button, several behind one "Token Tools"
button with a palette (the user's wish: no extra submenu when only one tool applies).
A tool may also define `available(tokens)` (usable for these controlled tokens right now —
independent of any per-user Token HUD button setting) and `open(tokens)`; then *Token Tools in
Token Action HUD* (`tah-token-tools.js`) offers it as a Token Action HUD action.
`registeredTools()` returns every registered tool in `order`.

## Tooling

`npm run validate` (= `node tools/validate.mjs`, Node 20+, no dependencies) fails on:
module.json inconsistencies (version format, `download` must be
`<url>/releases/download/v<version>/module.zip`, stable `manifest`, referenced files exist,
every `styles/*.css` listed, MODULE_ID match, `compatibility.minimum` ≥ 14, no
`relationships.systems`); syntax errors in any script; i18n keys used in scripts but missing
from en.json; en/de key or `{placeholder}` mismatch; a lang key that is both a string and the parent of another key (Foundry would drop the whole file); feature-contract violations (ids,
duplicate keys/actions, missing i18n keys, Boolean default ≠ false, bound keybindings, init()
throwing against stubbed globals, a feature touching Foundry globals at import time); README
not mentioning a setting/keybinding name; a feature id missing from this file; no CHANGELOG
section for the current version; a script listening on `game.socket` without
`"socket": true` in module.json. It warns about en.json keys that look unused.

`npm test` (= `node tools/test-features.mjs`) loads the real feature files, captures the
hooks/keybindings they register and drives them with stubbed Foundry/dnd5e objects (both
dnd5e 5.x and 6.x message shapes). It verifies OUR logic and guards against the APIs as
documented below — it cannot prove Foundry behaves like the stubs, so keep the stubs in sync
with the verified facts and still test in a real world when possible. A feature whose logic
is mostly DOM/network glue may export its pure parts as a named `internals` object for the
tests (see `file-picker-preview.js`); the loader only uses the default export. Both commands run in
CI on every PR and before every release.

## Release process

`module.json` is the single source of truth for the version. The manifest URL is stable:
`https://github.com/darkviruzz/darkviruzz-tweaks/releases/latest/download/module.json`.

1. Add a `## [x.y.z] — YYYY-MM-DD` section to CHANGELOG.md (written for players/GMs — it
   becomes the release notes verbatim). Feature branches that are not tied to a release yet
   (several run in parallel) put their entries under `## [Unreleased]` and leave `version`
   alone; move the entries into the version section when that release is cut.
2. Bump `version` in `module.json` and set `download` to the new `v<version>` zip URL.
3. `npm run validate`, commit, PR, squash-merge to `main`.
4. Release: push the matching tag (`git tag vX.Y.Z <merge-commit> && git push origin vX.Y.Z`)
   **or** run *Actions → Release Module → Run workflow* on `main`. The workflow validates,
   refuses a tag that doesn't match module.json, extracts the CHANGELOG section, builds the
   zip (files at the root, no wrapping folder) and publishes `module.json` + `module.zip`.
   **Never** create releases by hand with `gh release create` — a manual release plus the
   tag-triggered workflow race each other and overwrite assets/notes.
5. Verify the public manifest serves the new version and the zip downloads (HTTP 200).
   GitHub's release CDN can lag a few seconds and this machine's connection to it is
   flaky (resets/404 right after publishing) — retry before concluding something is wrong.

Compatibility note: the install/manifest mechanism requires the **repo to stay public**.

### Unreleased work in another clone (found 2026-11-06)

Version 1.8.0 was developed and deployed to the table from a SECOND local clone
(`C:\Users\nogar\Programme\darkviruzz-tweaks`, branch `claude/integration-1.8.0`) and never
pushed, while `main` on GitHub stayed at 1.7.0. Before starting new work, compare the module
version the table runs (`foundry\darkviruzz-tweaks-*.tar.gz`, the data snapshots) with
`origin/main`, and look at the other clone's branches; build on the newest state.

### Windows line endings

Python's text mode on Windows writes CRLF. `.gitattributes` (`* text=auto eol=lf`) normalises
commits, but keep the working tree LF too: `open(p, "w", newline="\n")`. Long `python - <<'EOF'`
heredocs in the Bash tool can break on quoting — write the script to the scratchpad and run it.

### Squash-merge conflict gotcha

PRs here are **squash-merged**, so `main` gets ONE commit whose tree matches the branch but
whose history doesn't contain the branch's commits. If you then keep working on that same
branch and open another PR, git's 3-way merge (base = the old merge-base) sees both sides
editing the same regions and reports **conflicts even when `main`'s tree is identical to an
ancestor of your branch**. Fix: branch fresh off `main`, put the final content there, and PR
that — it merges as a clean fast-forward. Don't try to resolve the phantom conflict.

## Verified facts & gotchas (keep adding here)

### Foundry VTT v14 — general (verified 2026-10, v14 API docs 14.368 unless noted)

- **ApplicationV2 render hooks fire for the whole class chain**, e.g. `renderActorSheetV2`
  for dnd5e's `CharacterActorSheet`/`NPCActorSheet` and Tidy's Quadrone sheet; the element
  argument is an `HTMLElement`. `renderActorSheet` (V1) is only a fallback for legacy sheets;
  handle both shapes: `html instanceof HTMLElement ? html : html?.[0]`.
- **Re-render open sheets:** iterate `foundry.applications.instances` (ApplicationV2) AND
  `ui.windows` (legacy V1 only). `ui.windows` is not deprecated in v14 (no warning found).
- **Settings scopes:** `"user"` (per-user, synced across the user's devices; v13+),
  `"world"` (GM/global), `"client"` (per-browser/device).
- **Settings window:** `SettingsConfig` → `CategoryBrowser` → ApplicationV2; inputs are named
  `"<namespace>.<key>"` inside `.form-group`; the module's settings sit in
  `section[data-category="<moduleId>"]`. Per-feature headers: find
  `[name="<MODULE_ID>.<key>"]`, `.closest(".form-group")`,
  `insertAdjacentElement("beforebegin", header)` — idempotent, degrade gracefully.
- **Localization:** `game.i18n.has(key, fallback = true)`, `localize(key)`, `format(key, data)`.
- **GOTCHA — a lang key must never be both a string and a parent** (`"DT.A.B"` next to
  `"DT.A.B.C"`). Foundry loads a language file with `expandObject()`; `setProperty` then runs
  `"C" in "<string>"` → TypeError, `Localization#_loadTranslationFile` catches it, logs *"Unable to
  parse localization file …"* and uses `{}` — the WHOLE file is dropped and every `DT.*` key shows
  raw (v1.8.0/1.9.0, found 2026-11-06 from the user's settings screenshot; reproduced with the v13
  `expandObject`/`setProperty` source — v14 impl unverified, but the symptom matches). If the child
  comes first, the string silently overwrites the subtree instead. Name it `"DT.A.B.Label"`;
  `tools/validate.mjs` fails on such pairs.
- **Keybindings:** `game.keybindings.register(ns, action, {name, hint, editable, uneditable,
  onDown, onUp, repeat, reservedModifiers, restricted, precedence})`; `editable: []` = no
  default key; registering after `init` throws. `onDown` returning true consumes the event.
- **Scene controls (v13+):** `getSceneControlButtons(controls)` where `controls` is
  `Record<string, SceneControl>` (`controls.tokens` = token layer) and `tools` is a record.
  One-shot button tool: `{name, title (i18n key), icon, order, button: true, visible,
  onChange}`. `onClick` is deprecated since v13 (until v15).
- **Canvas:** `canvas.animatePan({x, y, scale, duration = 250, speed, easing})`;
  `canvas.ping(origin, {color, duration, name, size, style, pull})` displays locally AND on
  every other client; styles `CONFIG.Canvas.pings.types` (PULSE, ALERT, PULL, ARROW).
- **Core Tab key** (`core.cycleView`): only with the select tool and no active ruler; first
  press → controlled token, else `game.user.character`'s token; then cycles through every
  non-hidden token the user can OBSERVE (all tokens for a GM), sorted by distance from the
  top-left; pans without zoom and controls the token (v13 source; v14 id unverified).
- **Tokens of an actor:** `Actor#getActiveTokens(linked = false, document = false)` (viewed
  scene only); `Actor#getDependentTokens({concreteOnly, linked, scenes})` (all scenes;
  `concreteOnly` excludes ephemeral tokens and becomes the default in v15; a synthetic actor
  returns exactly its own token). `canvas.tokens.ownedTokens` = every token for a GM.
- **Stacking order:** `TokenDocument#sort` exists. Drawing and mouse hit-testing order by
  elevation, then sort (then controlled/hover) (v13 source; v14 impl unverified). Core
  keybindings `core.sendToBack` `[` / `core.bringToFront` `]` act on controlled objects
  (`PlaceablesLayer#_sendToBackOrBringToFront`, skips locked documents).
- **Movement history:** `TokenDocument#movementHistory`, `#clearMovementHistory()`,
  `Combat#clearMovementHistories(combatants?)` (all combatants when omitted; skips empty
  histories; updates with `noHook`, so no `updateToken` hook). Recorded only while the
  token's combat has started. Core clears it in `Combat#_clearMovementHistoryOnStartTurn`
  — since **14.353 for ALL combatants at every turn start** (before: only the starting
  combatant) — and on combatant exit / combat deletion. Turn events run only on the active
  GM's client, only when moving forward, never for `{turnEvents: false}` updates; no setting
  controls this ("up to the system", foundryvtt#13686). Combat Tracker has a *Clear Movement
  Histories* button (v13+). `combatTurnChange(combat, prior, current)` fires on all clients
  after the update; `combatRound` fires BEFORE the update on the initiating (maybe player)
  client — don't write from it.
- **Combat update options:** `nextRound`/`nextTurn` pass `{direction: 1}`,
  `previousRound`/`previousTurn` `{direction: -1}` to `combat.update` (visible as `options`
  in the `updateCombat` hook).
- **Status effects:** `CONFIG.specialStatusEffects.DEFEATED` = `"dead"` (core and dnd5e).
  In v14 `CONFIG.statusEffects` is an object keyed by id (array access still works).
  The full-token **overlay is still `flags.core.overlay`** (ActiveEffect has no overlay field;
  the new `showIcon` 0|1|2 is unrelated). `Actor#toggleStatusEffect(id, {active, overlay})`
  sets the overlay only when CREATING; with `active: true` on an existing effect it returns
  `true` and changes nothing. The combat tracker's defeated toggle uses `overlay: true`; a
  Token HUD left-click does not. Hook `applyTokenStatusEffect(token, statusId, active)` fires
  on every client but only for rendered tokens on the viewed scene and only for special
  statuses — for document-level reactions prefer `create/deleteActiveEffect`.
- **Active effect durations:** `ActiveEffect.getInitialDuration()` is deprecated in v14
  (until v16) → `ActiveEffect.getEffectStart(combat = game.combat)`. `ActiveEffect#changes`
  moved to `system.changes` in v14.
- **Users:** `game.users.activeGM` and `User#isActiveGM` both exist; use
  `game.users.activeGM?.isSelf` to pick the one client that writes.
- **Context menus (v14):** `ContextMenuEntry` is `{label, icon, visible, onClick, group,
  classes}` — `label` is localised by the menu, `visible: boolean | (target: HTMLElement) =>
  boolean`, `onClick(event: PointerEvent, target: HTMLElement)`. (The v13 keys
  `name`/`condition`/`callback` are what older modules use.) Document directories fire
  `get<DocumentName>ContextOptions(application, menuItems)`, e.g. `getActorContextOptions`;
  mutate `menuItems`. Sidebar entries carry `data-entry-id` (v13; v14 impl unverified — we
  also fall back to `data-document-id`).
- **`preCreate<Document>` hooks** `(document, data, options, userId)` fire **only on the
  client that initiates the creation**, may modify the pending document with
  `document.updateSource(...)` and cancel with `return false` — the right place to change a
  token's image before it exists (no second update, no other client involved).
  `TokenDocument#baseActor` = the world-level actor a token represents.
- **Token HUD (v13/v14):** `renderTokenHUD(hud, html)` — `html` is an HTMLElement with
  `.col.left` / `.col.right` columns of `<button type="button" class="control-icon">`;
  `hud.object` is the Token placeable. Add buttons with your own click listener and **no**
  `data-action` (the HUD is ApplicationV2 and would try to dispatch it). Source: module
  token-border 1.0 (verified v14) and Token Variant Art 6.1 (v13); TokenHUD is replaceable via
  `CONFIG.Token.hudClass`.
- **ApplicationV2 without Handlebars:** implement `_renderHTML(context, options)` (return an
  element) and `_replaceHTML(result, content, options)` (`content.replaceChildren(result)`);
  `_prepareContext` may be async (load data there). Actions: `DEFAULT_OPTIONS.actions` map
  `data-action` → static handler `(event, target)` with `this` = the app (left click only
  unless `{buttons, handler}`). We override `get title()` to localise the window title
  ourselves. A feature file must not `extend foundry.applications.api.ApplicationV2` at
  import time (Foundry global) — build the class lazily inside a function (see
  `token-art-picker.js` `pickerClass()`).
- **CSS gotcha:** an element with the `hidden` attribute is still shown if one of our rules
  sets `display` on it — scope a `[hidden] { display: none !important; }` rule.

### dnd5e default actor sheet (verified against dnd5e 6.0.6; same structure in 5.3.3)

- **Ability tile DOM:** `.ability-score[data-ability]` containing `a.label.ability-check`
  (`data-action="roll"`), `.mod` and `.score` — character sheet partial
  `templates/actors/character-ability-scores.hbs` (top row rendered with `flipped`), the NPC
  header (`templates/actors/npc-header.hbs`) inlines the same structure (+ optional img,
  `.save-tab`). "Editable" means **edit mode** (`isEditable && isEditMode`): then `.mod`
  holds only a config `<button>` (the modifier is NOT shown) and `.score` an
  `<input name="system.abilities.<key>.value">`. Don't hijack that input/button.
- **Vanilla sizes:** modifier **16px bold** (`--font-size-16`), score **13px** in a 50×23
  black pill (`less/v2/actors.less`, `character.less`). dnd5e uses **no `!important`** there.
  *(Corrected 2026-10-13: earlier notes claimed dnd5e uses `!important` and that vanilla
  shows the score large — both disproved by the LESS source and the user's screenshots.)*
- **Why our overrides need `!important`:** specificity. dnd5e scopes everything under
  `.dnd5e2.sheet.actor` (e.g. `.dnd5e2.sheet.actor .ability-scores .ability-score .mod` =
  6 classes), which beats our `.dt-asp-swap .ability-scores .ability-score .mod` (4 classes).
- **Ability check roll:** `actor.rollAbilityCheck({ ability })` (5.x and 6.x). The legacy
  `rollAbilityTest` no longer exists in 6.0.

### Tidy 5e Sheets (module `tidy5e-sheet`, verified against v13.4.3 — NOT re-checked for dnd5e 6)

- The non-classic **Quadrone** character sheet is ApplicationV2 and fires the STANDARD
  `renderActorSheetV2` hook. **It does NOT fire `tidy5e-sheet.renderActorSheet`** — that
  hook is for Tidy's legacy **V1** sheets only (verified: `Tidy5eSheetsApi.ts` says "App V1
  ... or the standard sheet render hooks in App V2", and
  `Tidy5eCharacterSheetQuadrone.svelte.ts` only calls `tidy5eSheetsPrepareSheetContext`,
  never `tidy5eSheetsRenderActorSheet`). So to touch the Quadrone DOM, hook
  `renderActorSheetV2`; the Svelte DOM is already mounted by then (a short
  `requestAnimationFrame` retry covers any late mount).
- Verified ability DOM (Quadrone, `AbilityScore.svelte`): tile
  `[data-tidy-sheet-part="ability-container"]` (= `.ability.<key>`); modifier number
  `[data-tidy-sheet-part="ability-value"]` (large by default) with its sign in
  `[data-tidy-sheet-part="ability-mod"]`, both inside the roll button
  `[data-tidy-sheet-part="ability-roller"]`; score number = the value span inside the
  `<label data-tidy-sheet-part="ability-score">` (use `> span:not(.ability-proficiency-indicator)`);
  save in `[data-tidy-sheet-part="ability-save-roller"]`. The Tidy **classic** sheet uses a
  different DOM — don't assume these selectors there.
- **Font / colour tokens** (`src/less/variables-quadrone.css` v13.4.3):
  `--t5e-font-data-xlarge = 700 var(--font-size-28)` (modifier value);
  `--t5e-font-label-xlarge = 500 var(--font-size-28)` (modifier sign, but abilities.css
  overrides sign to `font-size: 1.5rem`);
  `--t5e-font-title-small = 400 var(--font-size-18) title-font` (score);
  `--t5e-color-text-lightest = var(--t5e-color-palette-grey-40)` (sign colour, dark theme: grey-60).
- **CSS + JS data-attribute pattern** (Ability Score Prominence): when a pure CSS reorder
  would move unwanted siblings (abbreviation tied to the modifier container), JS stamps
  `data-*` attributes onto the tiles after `renderActorSheetV2`, and CSS
  `content: attr(...)` pseudo-elements display the swapped values. Rules are guarded with
  `[data-attribute]` selectors so nothing flashes before the attributes exist. Stamped:
  `labelContainer.dataset.dtAspScore` (score for the badge), `scoreLabel.dataset.dtAspRowlabel`
  (localised "Mod" label), `scoreLabel.dataset.dtAspMod` ("+3"). The "Score" text node is
  hidden via `font-size: 0` on the label; `.ability-proficiency-indicator` gets
  `font-size: revert`.

### General patterns

- **Presentational sheet tweaks = root class + CSS.** Toggle one class on the sheet root in
  the render hook and put all per-sheet selectors in CSS. The CSS cascades whenever the
  (possibly Svelte-mounted) inner DOM appears — no render-timing races, and supporting
  another sheet is just more selectors.
- **Derive UI state from live documents, not just flags.** A flag saying "applied" goes stale
  if the effect is deleted; re-checking the actor's effects on each render keeps the UI honest.

### dnd5e Activities / Active Effects — 5.3.3 (verified against `release-5.3.3`)

> dnd5e git tags are prefixed `release-` (e.g. `release-5.3.3`), **not** bare `5.3.3` — plain
> tag URLs on raw.githubusercontent.com 404. Clone the repo to inspect it properly.

- **Activity use hooks** (`module/documents/activity/mixin.mjs`, in `Activity#use()`):
  `dnd5e.preUseActivity(activity, usageConfig, dialogConfig, messageConfig)` and
  `dnd5e.postUseActivity(activity, usageConfig, results)` (same signatures in 6.0).
  `dnd5e.useActivity` and `dnd5e.postUseItem` **do not exist**; the 3.x `dnd5e.useItem` was
  removed in 4.x.
- **Hooks fire only on the triggering client.** dnd5e has no socket layer. The cross-client
  signal is the chat message. So for "the caster does X to their own actor", act in
  `postUseActivity` — the caster's client runs it and owns the actor.
- **`postUseActivity` fires AFTER the chat message is created**; `results.message` is the
  created ChatMessage document (raw data if `create === false`).
- **The activity passed to the hooks belongs to a temporary item CLONE** (also in 6.0) —
  `use()` does `item = this.item.clone({}, { keepId: true })`. Resolve real documents before
  relying on uuids: `actor.items.get(activity.item.id)` then `realItem.effects.get(id)`.
- **`activity.applicableEffects`** (5.x) → the `ActiveEffect5e[]` the tray would offer,
  filtered by spell level. `activity.isSpell` → `item.type === "spell"`.
- **Range / target live on BOTH item and activity.** The activity inherits the item's values
  unless `range.override` / `target.override` is set, so `activity.range` is the effective
  value. `range.units` ∈ movement units ∪ rangeTypes (`self`,`touch`,`spec`,`any`).
- **GOTCHA — don't detect "self-cast" via `target.affects.type === "self"`.** The 2024
  *Mage Armor* is `range.units: "touch"` with `target.affects.type: "willing"`. Key off
  **range** (`self`/`touch`) plus the actual targets.
- **Targets (5.x)** are snapshotted onto the usage message as `flags.dnd5e.targets`,
  `{name, img, uuid, ac}` with `uuid` = the targeted token's ACTOR uuid; dnd5e builds that
  flag into `messageConfig.data` before firing `preUseActivity`, so the hook can fill it in.
- **Tray visibility (5.x):** `game.user.isGM || (e.transfer && message.author === game.user)`
  — spell effects are `transfer: false`, so players never see the apply button.
- **Applying an effect (5.x):** `EffectApplicationElement#_applyEffectToActor(effect, actor)`
  uses only the element's `chatMessage` (concentration via `message.system.concentration`,
  `scaling`, `spellLevel`, origin = concentration ?? effect, refresh-instead-of-duplicate by
  `e.origin === origin.uuid`, `getInitialDuration()`). We call it on a detached element
  (see below) instead of re-implementing it.
- **Chat-card effect tray targets** (`targeted-application-mixin.mjs`): with no recorded
  targets the tray hides its Targeted/Selected switch, forces `"selected"` mode and prints
  *"No Tokens Selected"* — that's why untargeted self-casts showed it.
- **No native "already applied" state** for a target; any indicator is your own element,
  inserted as a **sibling** of `<effect-application>` (the tray builds its inner DOM in
  `connectedCallback`).
- **`dnd5e.renderChatMessage(message, html)`** fires after dnd5e's card modifications
  (also in 6.0); `html` is an `HTMLElement`. Prefer it for decorating dnd5e chat cards.

### dnd5e 6.0 changes (verified against `release-6.0.6`, requires Foundry ≥ 14.367)

- **Targets moved:** `messageConfig.data.system.targets` / `message.system.targets`
  (`TargetsField`, `module/data/chat-message/fields/targets-field.mjs`), entries
  `{actor, ac, img, name, token}` — `actor` = actor uuid, `token` = token uuid, **no `uuid`**.
  Still filled before `preUseActivity`. Nothing writes `flags.dnd5e.targets` any more (a
  migration deletes it). `getTargetDescriptors()` is deprecated (6.0 → 6.2).
  `TargetsField.getDescriptors(tokens)` is static.
- Other chat-message flags moved into system data: `item`/`activity` → `system.item`/
  `system.activity`, `originatingMessage` → `system.origin`. The card HTML changed
  substantially ("don't rely on the previous structure").
- **`activity.applicableEffects` now returns effect PROFILES**, not documents; use
  `await activity.getApplicableEffects()`. The tray itself uses
  `await message.system.getEffects()` (usage messages) — prefer that.
- **Tray visibility:** `game.user.isGM || (dnd5e setting allowPlayerEffectsTray &&
  (a recorded target's token is owned || (author is user && activity targets "self")))`.
  `allowPlayerEffectsTray` is a world setting, default false. The template renders
  `<effect-application>` only `{{#if effects.length}}` — players without permission get no
  tray element at all.
- **Tray selection is single-select:** only the first effect is pre-checked; click selects
  one, Shift-click toggles several. So multi-effect spells are a CHOICE.
- **Applying:** the Apply button calls `_prepareEffectData(effect, actor)` and batches
  creates/updates via `foundry.documents.modifyBatch`; `_applyEffectToActor` still exists but
  nothing in dnd5e calls it any more. `_prepareEffectData` uses only `this.chatMessage`:
  origin in `system.origin {activity|item, effect: concentration, message, profile}` (core
  `origin` derived from it), duplicates found via `e._stats[compendiumSource|duplicateSource]
  === effect.uuid`, refresh uses `getEffectStart()`, flags `dependentOn` (concentration),
  `scaling`, `spellLevel: message.system.level`, plus `activity.getAppliedEffectChanges()` and
  `ActiveEffect.forApplication()`.
- **Reusing it:** `EffectApplicationElement` (`customElements.get("effect-application")`)
  has no constructor and a public `chatMessage` field, so
  `const t = new (customElements.get("effect-application"))(); t.chatMessage = message;`
  gives dnd5e's exact apply logic in both 5.x (`_applyEffectToActor`) and 6.x
  (`_prepareEffectData`). Protected API — feature-detect each method.
- **Downed automation:** world setting `autoApplyDowned` (none/deadOnly/npcs/all, default
  none; added in 6.0) applies Unconscious/Dead in combat at 0 HP; its "dead" effect carries
  `flags.core.overlay: true` and `flags.dnd5e.autoDowned`; removed again above 0 HP.
- **Combat5e** overrides `_onStartTurn`/`_onEndTurn`/`_onStartRound` but only adds
  `_recoverUses` after `super` — no movement-history changes.
- **Auto-apply for any item type (feature *Spell Effect Auto-Apply*, 2026-11-22, verified against the
  bundled `dnd5e.mjs` of 6.0.6 and 5.3.3 — NOT tested on the table yet).** Up to 1.11 the feature only
  fired for `item.type === "spell"`, so `feat` items on the user's list (Rage, Draconic Flight) were dead;
  multi-effect items (Guidance: 18 effects, one per skill) never fired either; Hunter's Mark (range 90 ft,
  its effect marks the enemy) can't fire by design. Facts behind the rework:
  - `activity.type` is a read-only schema field (`BaseActivityData`, initial `metadata.type`) in both
    versions: attack, save, damage, heal, utility, check, enchant, summon, cast, forward, transform.
    Effects of attack/save/damage activities are riders for the creature hit — Color Spray, the Smites,
    Ensnaring Strike, Spirit Guardians have range **self** but are save activities; Shocking Grasp /
    Chill Touch are touch attacks. Enchant effects go onto items. We never auto-apply from those four.
  - Activity `range` is the effective value: `prepareFinalData` → `_setOverride("range")` copies the
    item's range unless `range.override` (6.0.6 ~l. 20580).
  - Activity effects (`AppliedEffectField`): `{_id, uuid?, level {min, max}}`; 6.0 adds `uuid` (effect
    outside the item) and `getEffect()` (the old `effect` getter is deprecated until 6.2).
    `activity.applicableEffects` filters by `relevantLevel`.
  - An effect referenced by an activity is prepared with `transfer = disabled = false`
    (`ActiveEffect5e`-system `prepareBaseData`, `isOnActivity`) even if stored `transfer: true,
    disabled: true` (Rage) — `message.system.getEffects()` resolves `system.effects` uuids (relative to
    the item) to documents and returns them; `_prepareEffectData` copies `toObject()` with
    `disabled: false, transfer: false` and `_stats.duplicateSource = effect.uuid`, so applying an
    item's own effect to its own actor is fine.
  - Usage messages: `message.type === "usage"` in both versions (5.3 creates them with `type: "usage"`);
    `ChatMessage5e#getAssociatedActivity()` / `getAssociatedItem()` exist in both (6.0 with `{scaled}`).
  - **`dnd5e.getItemContextOptions(item, menuItems)`** is fired by dnd5e's own actor-sheet inventory
    (`_onOpenContextMenu`, not for activity rows) in both versions; mutate `menuItems`. Entry shape:
    6.0 `{label, icon: "fa-solid …", visible, onClick, group}`, 5.3 `{name, icon: "<i …></i>",
    condition, callback}` — we mirror the shape the menu already uses. Tidy sheets don't fire it
    (not checked).
  - **DialogV2 (14.370 `client/applications/api/dialog.mjs`):** `wait({rejectClose = false, …})`
    resolves to the button callback's return value (else its `action`), `null` when dismissed;
    button `label` is localised (`_loc`); `content` may be a `<div>` WITHOUT attributes (its innerHTML
    is used, not cleaned) or a string (cleaned with `cleanHTML`).
  Untested at the table: the settings list widget (no DOM tests — only its pure parts), the choice
  dialog, the quick-add button's placement on real cards, the context-menu entry, and whether the
  curated defaults behave as the research says in the world's actual items.

### Pause (feature *Pause Control*, v1.7.0)

- History: *Unpause When World Loads* existed in v1.2, was removed in v1.3.0 in favour of
  *Koboldworks – Pause Control*, and came back in v1.7.0 as part of *Pause Control* because
  Koboldworks is unmaintained (last release 2024-08-28, verified Foundry 12). Verified
  2026-10-13 from its source: its "pause on NPC turns" reads `combat.data.combatants`, and
  `Document#data` no longer exists in v13+ → throws on every combat update; its "unpause on
  combat" runs on EVERY `updateCombat` of a started combat (unpauses after each turn); it
  calls `game.togglePause(state, true)` — v13/v14 still convert a boolean second argument to
  `{broadcast}` with a deprecation warning (removal planned for v15).
- Worlds always activate paused; `game.togglePause(paused, { broadcast: true })` (GM only),
  unpause on `ready`; no client-side signal distinguishes a server start from a GM reload.
- Combat: `startCombat()` updates `{round: 1, turn: 0}` WITHOUT a `direction` option (fires
  `combatStart` before the update on the initiating client); `Combat#started` = `round > 0`;
  `Combat#combatant` = current combatant; `Combatant#isNPC` = `!actor || !hasPlayerOwner`
  (independent of the viewed scene; `Combatant#actor` resolves via token or actorId).
- A previous session noted a non-GM unpause workaround
  (`game.data.paused = false; game.socket.emit('pause', false); …`) — not an official API,
  not re-verified; we don't use it.

### Dropping to 0 HP (feature *Dropping to 0 Hit Points*, verified 2026-11-22 against dnd5e 6.0.6 / 5.3.3 `dnd5e.mjs` and the core 14.370 client source — NOT tested on the table yet)

- **Previous HP in every HP update:** dnd5e's `preUpdateHP` (6.0.6 ~10212, 5.3.3 ~26275) does
  `setProperty(options, "dnd5e.hp", {...this.attributes.hp})` (the derived object: `value, temp, max,
  effectiveMax …`) and, when HP go from ≤ 0 to > 0, sets `death.success/failure = 0` in the changes. So
  `updateActor`'s `options.dnd5e.hp.value` is the HP before the update on every client.
- **Custom update options reach every client:** core 14.370 `client/data/client-backend.mjs`
  `#preUpdateDocumentArray` runs `doc._preUpdate` then `Hooks.call("preUpdate<Type>", doc, changes,
  options, userId)` with a shallow copy of the options and then `Object.assign(operation, options)` ("Hooks
  may have changed options") — keys a `preUpdateActor` listener adds go out with the request. That they
  come back to other clients' `updateActor` is inferred from dnd5e relying on `options.dnd5e.hp` there
  (server code not read).
- **Unlinked tokens:** a synthetic actor's update is sent as an ActorDelta update
  (`#adjustActorDeltaRequest`), but `preUpdateActor` fires with the synthetic actor (pre-update runs
  before the translation) and `ActorDelta#_onUpdate` (`client/documents/actor-delta.mjs`) calls
  `Hooks.callAll("updateActor", this.syntheticActor, changed, {...options, documentName: "Actor"},
  userId)` on every client.
- **`Actor5e#applyDamage`** (6.0.6 ~43261, same hook in 5.3.3 ~36739): `amount` = total after
  resistances/multiplier; temp HP absorb first (`deltaTemp = min(temp, amount)`), the HP loss is
  CLAMPED to the current HP (overflow lost), then `Hooks.call("dnd5e.preApplyDamage", actor, amount,
  updates, options)` (cancelable; `updates["system.attributes.hp.value"]` = the new HP), the
  `modifyTokenAttribute` hook (may cancel too), `actor.update(updates, …)` and `dnd5e.applyDamage`. All on
  the applying client. The damage tray passes `origin: chatMessage` (and `originatingMessage` from its
  target options), another caller only `originatingMessage`. The token HP bar
  (`modifyTokenAttribute`) also goes through `applyDamage`; a sheet edit does not. → massive damage:
  remaining = `amount − previous temp − previous value`, massive when ≥ `effectiveMax ?? max`.
- **dnd5e 6 `autoApplyDowned`** (world, `config: false`, in *Configure Combat*, labels "Auto-Apply
  Downed": Never / For NPCs (dead only) / For NPCs (dead and unconscious) / Always; default `none`;
  not in 5.3.3). `Actor5e#updateDowned` runs from `onUpdateHP` only on the updating client
  (`userId === game.userId`), async after the update: HP > 0 → deletes all effects flagged
  `flags.dnd5e.autoDowned`; HP 0 and `inCombat` and not dead → NPC without `traits.important` → dead,
  important NPC (not `deadOnly`) / character (`all`) → unconscious (dead with 3 failed death saves);
  created with `fromStatusEffect` + `keepId` (static id). Our feature skips its own auto effect exactly
  when that function will apply something, and turns dnd5e's Unconscious into ours (`autoDowned: false`)
  before setting 1 HP for a knock-out — otherwise dnd5e would delete it right after the HP update, and
  creating our own with the same static id would collide.
- **Status effects:** `Actor#toggleStatusEffect(id, {active, overlay})` (14.370) finds the static-`_id`
  effect; `ActiveEffect.fromStatusEffect` → dnd5e 6 `_fromStatusEffect` makes it `type: "condition"`,
  `system.type: <id>`; dnd5e's Unconscious adds `incapacitated` and the rider `prone`.
  `Combat#getCombatantsByActor(actor)` handles synthetic actors (by token); `Actor#inCombat` only looks
  at `game.combat`. Core's tracker skull = `combatant.update({defeated})` + `toggleStatusEffect(DEFEATED,
  {overlay: true, active})` — "Dead" mirrors that over all `game.combats`.
- **Timed effects (14.370):** `duration {value, units ∈ CONST.ACTIVE_EFFECT_DURATION_UNITS (years …
  seconds, rounds, turns), expiry}`; `expiry` defaults to `"turnStart"` when `value` is a number, so pass
  `expiry: null` for "time alone" (`isExpiryEvent`: no expiry → true). `Time` calls
  `ActiveEffect.registry.refresh("updateWorldTime")` on every world-time change; the active GM then marks
  expired effects `duration.expired: true` (`CONFIG.ActiveEffect.expiryAction = "update"`). dnd5e 6
  `ActiveEffect5e#_onUpdate` deletes an expired effect at once when its actor has no combatant in
  `start.combat ?? game.combat`; we delete ours a moment later only if it still exists. Time-based
  remaining = `start.time + seconds − worldTime` (`start` filled by `_preCreate` for actor effects; set
  `start.time` yourself when converting an existing effect).
- **Card render hook:** `ChatMessage5e#renderHTML` calls core's `renderHTML` (fires
  `renderChatMessageHTML`) and then `dnd5e.renderChatMessage` for EVERY message (6.0.6 ~55582, 5.3.3
  ~69159) — so a plain whispered message with our flags is decorated there.

### Damage rolls (feature *Savage Attacker*, verified 2026-10-25 against the bundled `dnd5e.mjs` of 5.3.3 and 6.0.6)

- **Roll workflow** (`BasicRoll.build` → `buildConfigure` / `buildEvaluate` / `buildPost`, same in
  both versions): `dnd5e.preRoll<Name>` / `…V2` (config, dialog, message) → rolls built (dialog or
  `fromConfig`) → `dnd5e.post<Name>RollConfiguration(rolls, config, dialog, message)` with the
  **constructed but unevaluated** rolls → evaluate → chat message. For damage `hookNames` is
  `["damage"]`, i.e. `dnd5e.postDamageRollConfiguration`. `Activity#rollDamage` sets
  `rollConfig.subject = this` (the activity) and fires `dnd5e.rollDamage(rolls, {subject})`
  only AFTER the message exists — too late to change the roll.
- **Criticals are applied before that hook:** `DamageRoll`'s constructor calls
  `configureDamage()` (6.0: guarded by `options.configured`, applied exactly once; 5.3: also
  re-run by the damage dialog when "Critical" is chosen). Plain dice are doubled with
  `term.alter()`; dice WITH modifiers (e.g. Great Weapon Fighting `min3`) are duplicated as extra
  terms — Savage Attacker then only pools the first copy (known limitation).
- **Weapon base damage:** `AttackActivity#_processDamagePart` marks the weapon's own part
  `base: true` on the roll CONFIG (`config.rolls[i].base`, not on the roll's options) and appends
  `@mod` / `@magicalBonus` as further parts of the same roll. Roll order = `config.rolls` order.
- **Attack hit:** `dnd5e.rollAttack(rolls, {subject, ammoUpdate})` fires after evaluation;
  `roll.options.target` is the AC only when exactly ONE target was selected
  (`targets.length === 1 ? targets[0].ac : undefined`). `D20Roll#isSuccess` ignores nat 20/1 —
  use `isCritical` / `isFumble` first.
- **`chunkTerms`** (damage application by type) rebuilds every non-operator term with
  `RollTerm.fromData(term.toJSON())`, so a `PoolTerm` in a damage roll is fine.
- **RSReforged 6 hides dnd5e's attack AND damage messages** and shows them as
  `.rsr-section-attack[data-message-id]` / `.rsr-section-damage[data-message-id]` sections of its
  usage card (id = the child message), appended after an await. Anything added to a child card
  must also go into that section — use `lib/rsr-sections.js` (found 2026-10-25: Savage Attacker's
  button was invisible on RSReforged cards until then).
- Marks that must survive other modules' cards go into `roll.options` (serialised with the
  roll); `message.update({rolls: rolls.map(r => JSON.stringify(r))})` replaces a card's rolls
  (author or GM only — `message.canUserModify(user, "update")`).

### Weapon masteries, rule effects & expiry (feature *Weapon Mastery*, verified 2026-10-25)

Against the bundled `dnd5e.mjs` of 5.3.3 and 6.0.6, the local v14 install (14.364:
`common/documents/active-effect.mjs`, `client/documents/{active-effect,combat,token,macro}.mjs`,
`client/helpers/active-effect-registry.mjs`, `client/canvas/placeables/token.mjs`) and
RSReforged 6.0.2 (`src/utils/native-*.js`, `hooks.js`).

- **Where the mastery lives:** `AttackActivity#rollAttack` takes `rollConfig.mastery` from the
  item flag `last.<activityId>.mastery`, else `item.system.masteryOptions[0]`; it ends up in
  `rolls[0].options.mastery` (both versions), in the message — 6.0 `system.mastery` (next to
  `system.ability/ammunition/mode`), 5.3 `flags.dnd5e.roll.mastery` (+ `ammunition`,
  `attackMode`) — and back in the item flag. 6.0 lets you choose the attack ability
  (`rolls[0].options.ability`, `system.ability`); 5.3 has no choice → `AttackActivity#ability`
  (attack.ability, else the best of `availableAbilities`).
- `WeaponData#masteryOptions` is null unless `actor.system.traits.weaponProf.mastery.value` has
  the weapon's `type.baseItem` and the item has `system.mastery`; extra options come from
  `weaponProf.mastery.bonus`. `weaponProf.mastery` exists only on characters (verified again 2026-10-25: `NPCData` traits have no `weaponProf`) → **NPC attacks
  never carry a mastery**. `CONFIG.DND5E.weaponMasteries` = cleave, graze, nick, push, sap, slow,
  topple, vex with `label` (pre-localised) and `reference` (journal page UUID in `content24`),
  identical in both versions.
- **Per-target hit:** dnd5e itself evaluates every recorded target: 6.0
  `AttackMessageData#evaluatedTargets` / 5.3 `_enrichAttackTargets`: miss = `ac === null ||
  (!isCritical && (total < ac || isFumble))`. Descriptor `ac` is null for total cover or no AC
  (we treat that as unknown). 5.3 descriptors `{name, img, uuid, ac}` (uuid = token's actor),
  6.0 `{actor, ac, img, name, token}`.
- `Actor5e#applyDamage(damages, options)` is identical in both: `damages` = a number (then
  `options.ignore = true` — resistances ignored!) or `[{value, type, properties: Set}]`. Weapon
  damage `properties` = item properties with `CONFIG.DND5E.itemProperties[p].isPhysical`.
- `Actor5e#rollSavingThrow(config, dialog, message)` → `D20Roll[] | null` (both); `config.target`
  becomes `roll.options.target` (`BasicRoll.fromConfig`: `options.target ??= process.target`),
  `isSuccess` = `total >= target`.
- **Advantage from a hook:** `BasicRoll.buildConfigure` fires `dnd5e.preRoll<Hook>` / `…V2`
  (config, dialog, message) BEFORE `applyKeybindings`, which uses `roll.options.advantage ||
  config.advantage || key` (same for disadvantage; both → normal). So setting
  `config.advantage` / `config.disadvantage` in `dnd5e.preRollAttackV2` works in 5.3 and 6.0;
  `config.subject` is the activity, and keys put into `config.rolls[0].options` reach the final
  roll's options (seen again in `dnd5e.rollAttack`).
- **dnd5e 6 rule-type changes:** `CONFIG.ActiveEffect.changeTypes` gains `dnd5e.advantage`,
  `dnd5e.bonus`, `dnd5e.maximum`, `dnd5e.minimum` (handler `_applyChangeRule` →
  `actor.appliedRules`). The change `key` is the roll category — `attack`, `check`, `save` or
  `d20` (`attack:advantage` also collects `d20:advantage`); advantage values `"1"` / `"-1"`
  (counted) or `"=1"` / `"=-1"` (forced). Conditions (`FiltersField` on the change or
  `system.conditions`) only see roll data; attack roll data has `roll.ability`,
  `roll.attack.{classification,mode,type}`, `roll.type` — **no target**, so "against that
  creature" (Vex) can't be expressed. Rules are never consumed by a roll (`filterWith`'s
  `consumed` set only avoids double counting across damage parts). dnd5e 5.3 has none of this.
- **dnd5e 6 pseudo expiries:** `duration.expiry` ∈ `sourceStart`/`sourceEnd`/`targetStart`/
  `targetEnd` (`ActiveEffect5e.PSEUDO_EXPIRIES`, labels `CONFIG.DND5E.pseudoExpiryEvents`).
  `isExpiryEvent` checks only that actor's turn start/end in the combat the effect started in
  and skips the turn it was created in; source = `getSourceActor()` (`system.origin.actor ??
  item ?? activity ?? origin`); out of combat any world-time advance expires them; `_preCreate`
  forces `duration.value = null`. `system.origin` = `{activity, actor, behavior, effect, item,
  message, profile}`.
- **Core v14 effects:** `start {combat, combatant, initiative, round, turn, time}` (client
  `_preCreate` fills it from `getEffectStart()` for actor effects but keeps keys you pass),
  `duration {value, units, expiry, expired}`, changes in `system.changes` `{key, type, value,
  phase, priority}` with `type` "add"/"multiply"/"override"/"upgrade"/"downgrade"/"custom" or a
  system type (old `changes` + numeric `mode` are migrated). Expiry events
  `combatStart|roundStart|turnStart|combatEnd|roundEnd|turnEnd` refer to the combatant in
  `start.combatant` (in the start combat) — pass it to make "turnStart" mean the attacker's turn.
  `value: null` → remaining Infinity → expires at the first matching event; `units: "rounds"` →
  remaining `value - (round - start.round)`, not recomputed on turnEnd/roundEnd. Turn events run
  only on the active GM (`Combat#onStartTurn/#onEndTurn` → `ActiveEffect.registry.refresh`;
  turnEnd's context is the turn that ended). `CONFIG.ActiveEffect.expiryAction` defaults to
  `"update"`: expired effects stay on the actor with `duration.expired: true` (suppressed); dnd5e
  6 doesn't change that.
- **Speed:** `system.attributes.movement.bonus` (FormulaField, both versions) is added to every
  speed > 0, never below 0. dnd5e 6 FormulaField "add": `"" + "-10"` → `"-10"`, else
  `"<v> - 10"`. 6.0 moved the speeds to `movement.speeds.<type>` (shims for the old keys).
- **Moving a token (v14):** `TokenDocument#move(waypoint | waypoints, options)`; waypoint
  `action: "displace"` = teleport, ignores walls, recorded with cost 0. `Token#checkCollision(
  destination, {origin, type: "move", mode: "any"})` takes movement origins
  (`TokenDocument#getMovementOrigin({x, y})` = centre + half depth);
  `TokenDocument#getSnappedPosition({x, y})`; `canvas.grid.measurePath([a, b]).distance` uses the
  scene's diagonal rule; `canvas.dimensions.distancePixels`.
- `Macro#execute(scope)`: needs LIMITED (`canExecute`); a script macro gets the scope keys as
  variables.
- **RSReforged 6.0.2 on dnd5e 6** ("native workflow"): runs from `dnd5e.postUseActivity`, calls
  `activity.rollAttack(config, {configure: false}, seed)` and `rollDamage` (all dnd5e hooks
  fire; `dnd5e.rollAttack` before the attack message exists), creates dnd5e's own attack and
  damage messages (`system.origin` = usage card, `system.targets` = copy of the card's targets,
  `flags.rsreforged.parentId`) and shows them as sections
  `div.rsr-section-attack[data-message-id=<attack message id>]` in the usage card — appended
  after an `await` inside its `dnd5e.renderChatMessage` handler, so other hook listeners run
  first (watch with a MutationObserver). The child cards are hidden and emptied; updating a child
  re-renders the parent. It copies none of dnd5e's attack-card extras (no mastery line —
  RSReforged issue #47). The 5.3 (legacy) path merges damage into the attack message instead
  (the usage card then gets the rolls and `flags.dnd5e.roll = {type: "attack", mastery}`).
  RSReforged's children carry `flags.rsreforged.parentId` (+ `workflowVersion: 2`); a child is
  only hidden by RSReforged's reconcile pass (class `rsr-native-combined-original` on
  `.message[data-message-id]`, content emptied) if a registered section represents it.
- **GOTCHA — decorate only the attack message, and never RSReforged's child card** (found
  2026-10-25 from the user's screenshots: the panel showed twice — in the attack section and again
  below the card / as a separate small card). Gate on 6.x `message.type === "attack"` or 5.x
  `flags.dnd5e.roll.type === "attack"` instead of "has a mastery", and skip messages with
  `flags.rsreforged.parentId` while RSReforged is active (decorate their section instead). Which
  path showed the extra copy was not reproduced; chat notifications (`#chat-notifications`, which
  dnd5e's `ChatTrayElement#visible` also checks) render messages a second time and are a
  suspect (unverified).
- **dnd5e trays (5.3 and 6.0):** `.card-tray.<kind>-tray.collapsible(.collapsed) > label.roboto-upper
  (i.icon + span + i.fa-caret-down) + .collapsible-content > .wrapper`. `Item5e.chatListeners`
  toggles `.collapsed` on any click inside a `.collapsible` outside `.collapsible-content`;
  dnd5e's CSS (`.dnd5e2 .collapsible .collapsible-content` grid rows 1fr ↔ 0fr, scoped `@scope`)
  animates it — so the same markup folds natively without a custom element. The custom trays
  (`damage-application`, `effect-application`, base `ChatTrayElement`) reflect it as an `open`
  attribute; after Apply `DamageApplicationElement` sets `open = false` unless the dnd5e setting
  `autoCollapseChatTrays` (manual / never / older (default, > 5 min) / always) is `manual`;
  `ChatMessage5e#_collapseTrays` applies the setting at render time (before
  `dnd5e.renderChatMessage`, so trays added in that hook must apply it themselves). 6.0's
  Targeted / Selected switch is `<recorded-targets>` (`button.target-source-toggle[data-mode]`,
  `targeted` = `message.system.targets` resolved via `TargetsField.resolve`, `selected` =
  `canvas.tokens.controlled`, forced to `selected` without recorded targets, rebuilt on
  `controlToken`) — it renders `target-pill` groups, not suited for per-target buttons.
- dnd5e 6 setting `chatCardSummary`: a usage card that `rendersSummaries` shows its child rolls
  as `.card-summary[data-message-id]` (`message.system.render({summary: true})`, no
  `dnd5e.renderChatMessage`) and the child card itself renders with `hidden` — a panel on it is
  invisible.

### Token drag, animation & module socket (feature *Live Token Drag*, v1.8.0)

Verified 2026-10-25 against the real v14 source (local install, build 14.364:
`client/canvas/placeables/{placeable-object,token}.mjs`, `client/canvas/layers/…`,
`dist/server/sockets.mjs`, `dist/packages/{package,world}.mjs`).

- **Drag workflow:** `PlaceableObject#_initializeDragLeft` clones every draggable controlled
  object (`clone()`, then `_previewType = "dragging"`; `_original` points back), adds the clone
  to `layer.preview` and draws it async → `drawToken(preview)` then `refreshToken(preview,
  flags)`. Token drags move the preview via `Token.#updateDragPreview` (sets
  `preview.document.x/y/elevation/…` + `refreshPosition`) → `refreshToken(preview)`. EVERY
  end goes through `layer.clearPreviewContainer()` (`_onDragEnd()` + `destroy()` →
  `destroyToken(preview)`): on drop in the `finally` after the update promise (also for an
  empty update = dropped on the same spot, and for errors/rejections), on cancel via
  `_finalizeDragLeft`. So `refreshToken`/`destroyToken` filtered by
  `token.previewType === "dragging"` cover the whole drag — no wrapping needed.
- `PlaceableObject#previewType` (public getter): `"dragging"|"controls"|"wheel"|"creation"|
  "config"|"api"|null`; `isPreview`, `hasPreview` (`!!_preview`), `_original`. While dragging,
  core shows the original at alpha 0.4 and the preview at 0.8 (`_getTargetAlpha`).
- Drag input: Shift = no grid snapping (`_onDragLeftMove` → `_updateDragDestination(point,
  {snap: !event.shiftKey})`), Ctrl+click adds a waypoint, right-click removes the last
  waypoint or cancels (`_onDragClickRight` → `_triggerDragLeftCancel`), Ctrl+wheel changes
  elevation, pausing cancels (`interactionData.cancelOnPause`). **Esc does NOT cancel a
  token drag** (`TokenLayer#_onDismissKey` only cancels placement / movement planning; the
  base layer's handler does nothing while a preview exists). Drop → `_prepareDragLeftDropUpdates` → `updateEmbeddedDocuments("Token",
  [{_id}], {method: "dragging", movement: {[id]: {waypoints, …}}})`; contexts whose
  `foundPath.length <= 1` produce no update.
- **MouseInteractionManager callbacks are captured when a placeable's MIM is created**
  (`_createInteractionManager` stores `this._onDragLeftMove` etc.) — patching a prototype
  after tokens are drawn would not reach existing tokens. Another reason to prefer hooks.
- **Core already shares the planned path, not the token:** `Token.#updatePlannedMovement` →
  throttled (100 ms) `game.user.broadcastActivity({plannedMovements: {[id]: …}})`, only with
  the `SHOW_RULER` permission. `hidden` = Alt held at drag start (`token._plannedMovement
  [userId].hidden`, protected field) — other clients then don't show that ruler.
- **Token animation:** `Token#animate(to, {name, duration, easing, chain, action, …})`
  animates the private `#animationData` and merges it into `token.document` every frame
  (derived data — `_source` is untouched) → `_onAnimationUpdate` refreshes
  position/visibility/HUD/occlusion and, with `core.visionAnimation` (default on),
  `initializeSources()`. An explicit `duration` wins over the movement action's defaults; no
  `easing` = linear (string easings are `CanvasAnimation[name]`). CanvasAnimation names are
  GLOBAL — an animation with the same name is terminated, so include the token id.
  `Token#stopAnimation({reset = true})` terminates every animation of the token and
  `document.reset()`s it (jumps to the source state); `Token#_destroy` calls it.
  `movementAnimationPromise` is non-null while a movement animation runs.
- **GOTCHA — `Token#animate` moves vision and light too.** The vision source is built from
  the derived document position (`_getVisionSourceData` → `document.getVisionOrigin()`), and
  for a player with OBSERVER on the token and no controlled sighted token, that token IS a
  vision source (`_isVisionSource`) — so "showing" a position with `animate()` lets them see,
  and explore fog, wherever it is shown. For a display-only move, move `token.position` (the
  container: border, bars, nameplate, tooltip, effects, target pips, turn marker) and
  `token.mesh.position` (= center, lives in the primary group) instead. The token ruler's path
  is in `layer._rulerPaths` and its labels are HTML, so neither moves with the container.
  Core resets both positions in `_refreshPosition` and `visible`/`mesh.visible` in
  `_refreshVisibility` (`mesh.visible = visible && renderable`); re-apply after core.
- **Ticker priorities** (`Canvas.#activateTicker`, set on `PIXI.UPDATE_PRIORITY`): token
  animations OBJECTS+1 (24), render flags OBJECTS = HIGH−2 (23), INTERFACE 22, primary group
  update PRIMARY = NORMAL+3 (3), perception PERCEPTION = NORMAL+2 (2); PIXI's own render
  callback runs after these (PIXI v7 Application uses LOW = −25 — not re-checked in Foundry's
  minified vendor bundle). A ticker at PRIMARY+1 runs after the render flags.
  `VisibilityGroup#restrictVisibility` only sets `refreshVisibility` render flags (applied in
  the next frame's OBJECTS pass).
- **Visibility:** `Token#isVisible` (getter; resets/sets `detectionFilter`): preview → true;
  controlled → true; hidden → GM only; no token vision → not culled; own active vision source
  → true; GM without active vision sources → true; else `canvas.visibility.testVisibility(
  document.getVisibilityTestPoints(), {tolerance: 0, object})`.
  `TokenDocument#getVisibilityTestPoints(data)` takes a partial position (`{x, y}`; defaults
  to the prepared document), constrained by walls from that position's center.
- **Update animation:** `Token#_onUpdate` → `#onUpdateAnimation`: `options.animate === false`
  → `stopAnimation({reset: false})`; otherwise the movement animates from the CURRENT rendered
  state through `options._movement[id].passed.waypoints`. The client backend calls
  `doc._onUpdate()` and then, synchronously, `Hooks.callAll("updateToken")` — stopping the
  animation in the hook means no frame of it is ever drawn (CanvasAnimation's first frame runs
  synchronously at t = 0, i.e. at the start position; terminating before the next microtask
  keeps it off the ticker).
- **Module socket:** manifest `"socket": true`, channel `module.<id>`. Server
  `handleCustomSocket(event, data, {recipients} = {}, ack)`: a `recipients` array of user ids →
  emitted to exactly those users' sockets, otherwise `socket.broadcast` (everyone but the
  sender); listeners get `(data, senderUserId)`. The server registers these listeners per client
  connection for `game.world.modules`, whose manifests are read at world launch — a changed
  manifest needs a relaunch, not just F5. `game.socket` exists before `init` (Game
  constructor). `game.socket.volatile.emit(…)` is what core uses for frequent activity data.
  For a document update the server acks the requester BEFORE broadcasting to the others, so a
  message the requester sends after its update resolved arrives after that update everywhere.
- Hooks: `userConnected(user, connected)`; `canvasTearDown(canvas)` fires after the layers
  were deactivated (the token layer's preview container is already cleared).
  `game.keyboard.isModifierActive("SHIFT")`. Core world setting `core.tokenDragPreview`
  ("Token Drag Vision", default false) previews vision/light for the person dragging only.
- **Original *Live Drag* 1.0.4 (Anyndol/Anyndel, MIT, Foundry 11–12; libWrapper + socketlib):**
  wraps `Token.prototype._onDragLeftStart`, sets the original's `document.alpha` etc. to 0 and
  restores it ONLY in `updateToken` → invisible after drop-on-same-spot/cancel/rejection; sends
  every `refreshToken` of the preview unthrottled via socketlib and moves receivers'
  `token.x/y`/`mesh` directly; no end signal; `animate: false` for the drop; leftover
  `console.log` and an undeclared global `pressedKey`.
### Stacked tokens fan out (feature *Stacked Tokens Fan Out*, written 2026-11-22 — NOT tested on the table yet)

Verified against the local 14.370 client source (`client/canvas/placeables/{token,placeable-object}.mjs`,
`client/canvas/layers/tokens.mjs`, `client/canvas/interaction/{_module,mouse-handler}.mjs`).

- Display-only offset = the *Live Token Drag* technique: `token.position` (container — its hit area is
  `token.shape` in local coordinates, so the clickable area moves too) + `token.mesh.position` (= centre).
  `Token#_refreshPosition` (14.370 l. ~1596) is the ONLY writer of both (`position.set(doc.x, doc.y)`,
  `mesh.position = this.center`, turn marker relative to the container) and calls
  `MouseInteractionManager.emulateMoveEvent()` itself when the container is away from the document
  position — so handing a token back with `renderFlags.set({refreshPosition: true})` re-evaluates hover.
  Re-apply offsets in `refreshToken` when `flags.refreshPosition`.
- `Token#center` = `document.getCenterPoint()`, `Token#w/h` = `document.getSize()`, `Token#bounds` = document
  rect — all document-based, unaffected by display offsets (stack detection uses them). During a movement
  animation the document's derived x/y follow the animation, so animating tokens are never fanned.
- `MouseInteractionManager` is exported as `foundry.canvas.interaction.MouseInteractionManager`;
  `emulateMoveEvent()` is static and throttled.
- `Token#isInteractable` (14.370): false for previews, during Region placement (unless attaching), when
  the token layer is inactive, during token placement / movement planning (except the planned token),
  without a tool with `interaction`, and for secret tokens. `Token#_canHover` = not secret and no
  `layer._draggedToken` (no ownership check). `PlaceableObject#_onHoverIn` returns early while a mouse
  button is held, sets `layer.hover` and calls `Hooks.callAll("hoverToken", token, true)` (local only).
- `TokenLayer#_draggedToken` is set in `Token#_initializeDragLeft` and cleared in `#_finalizeDragLeft`; the drag
  preview (`previewType === "dragging"`) shares the original's `document.id` — check `isPreview` before
  treating a `refreshToken` as the real token. `Token#animationContexts` (Map, any animation),
  `#movementAnimationPromise`.
- Design decisions: a stack is transitive "centre distance < 0.5 × the smaller token's shorter side"
  (`STACK_RATIO`); the token that stays (rest trigger: the hovered one; approach trigger: the topmost by
  elevation, then sort) gets offset exactly 0; the others sit on a "square ring" (directions
  normalised to Chebyshev length 1, start up-right, even angles) with radius = distance % of each token's
  own size, grown ×1.1 until neighbours are ≥ distance % apart; shown offset = full offset × progress p
  (0–1) via `canvas.app.ticker` (never `Token#animate`).
- **Rework 2026-12-03 (fan-in, approach trigger, count badges; NOT tested on the table yet):** p moves
  towards a goal with an exponential ease-out (`p = goal + (p − goal)·e^(−4·dt/duration)`, snap below 2 %) —
  continuous when the goal flips half-way, so a folding fan can turn around without a jump. Several fans
  may exist at once (`fans` Map by sorted-id key: one opening while another folds). The pointer test uses
  the stack's AREA = every member's real rect + its fully fanned rect (10 % margin) — static geometry, so
  the shown position never feeds back into the open/close decision (no oscillation). Rest trigger: goal 1
  while the pointer is in the area, 0 after a 250 ms grace (re-arms the delay for a token hovered
  meanwhile); hover events only arm the delay and are ignored while a fan is open or for fan members.
  Approach trigger: only the stack nearest to the pointer gets goal = cosine falloff of the distance to
  its area over *range* % of the anchor's shorter side (since 1.14.1: the REAL area until the pointer touches a
  shown token, then the full area — see "Approach distance with a lock" below); every other fan folds. Hard ends (drag, member
  update/delete/animation, HUD, tool/layer, settings) still snap at once. Stacks for the approach trigger
  and the badges are re-detected by a ticker that runs while watched (≤ 200 ms, ≥ 50 ms after
  `create/update/deleteToken` or `sightRefresh`).
- **Badges (14.370):** PIXI is v7 in Foundry 14 (core draws with `beginFill().lineStyle().drawCircle()`,
  e.g. `Token#_drawTargetPips`, `ResizeHandle`). `canvas.dimensions.uiScale` = `grid.size / 100 ×
  core.uiConfig.uiScale` (`Canvas#getDimensions`); token status icons are `20 × uiScale`. `PreciseText`
  = `foundry.canvas.containers.PreciseText` (a `PIXI.Text` at resolution 2), `PreciseText.getTextStyle(options)`
  clones `CONFIG.canvasTextStyle` (Signika 36, white, stroke #111, drop shadow) and copies the options;
  the stroke is adaptive only when `stroke` isn't passed. `ControlsLayer#_tearDown` clears only its own
  children (select, doors, pings, cursors, rulers) — a container a module adds to `canvas.controls` survives
  scene changes and must be destroyed in `canvasTearDown`. `Hooks.callAll("sightRefresh", visibilityGroup)`
  after each visibility refresh.
- **Layout rework + tuning window 2026-12-04 (1.14.0; NOT tested on the table yet).** The user's screenshots
  showed the old ring layout (fixed directions from up-right) sending a token that lay up-left of the anchor to
  the right, a column off in random directions, and members onto nearby non-stack tokens. Three subagents built
  competing designs behind one interface (`fanLayout({members, anchorId, obstacles, share})`): greedy candidate
  search, polar sector allocation, 2-D constraint relaxation; a neutral bench (the screenshot cases + 200 seeded
  random stacks × share 0.3/0.5) measured hard rules, direction deviation, extra obstacle overlap, movement,
  order independence, 3-px-nudge continuity and runtime. Baseline: 394/424 hard failures, mean direction error
  62°. All three: 0 failures, ~0.1 ms; greedy best on direction (mean 0.8°) and continuity → `lib/stack-fan-layout.js`.
  Rules now: each member stays on its ray from the anchor (deviates only to resolve conflicts / big obstacle
  savings; never toward the anchor), takes the smallest radius that keeps the spacing to everything placed
  before (exact "jump behind each forbidden interval"), exactly-stacked members get the largest free angular gaps
  (first up-right); spacing between two members = `share × smaller size` **+ half the size difference when the
  bigger one is drawn above** (all three designs left Medium tokens hidden under a Large anchor). `share` =
  `stackFanDistance` clamped to 50–100 % (below 50 % stacked members would not move at all, since < 50 % counts as
  a stack). Obstacles = visible tokens only (`token.visible`) within 1.5 token sizes — avoiding hidden ones would
  reveal them. Continuity barely matters at runtime: a fan's offsets are computed once and any member update ends
  the fan. Approach curve: `proximity = cosineFalloff^curve` (default 3). Tuning window: ApplicationV2 built
  lazily, form groups via core's own field path (`new fields.NumberField({min, max, step}).toFormGroup({label,
  hint, classes}, {name, value})` → `<range-picker>`; `StringField({choices, required: true})` → `<select>` without
  blank; `BooleanField` → checkbox — 14.370 `common/data/fields.mjs` `_toInput`, `client/applications/forms/
  fields.mjs` `createFormGroup`); `AbstractFormInputElement#disabled` setter greys a range-picker.
- **Rings, box rule, hull (1.14.2, table 2026-12-04 — user's screenshots with 18 and 40 stacked tokens and a
  3×3 creature):** (1) The greedy layout put all exactly-stacked members on ONE ring whose radius grew until
  neighbours were `share` apart (40 tokens → radius ~3 token sizes, a hole in the middle); the locked approach area
  was the union of rects, so crossing the hole dropped p and the ring retracted before the pointer reached it. Now
  free members go onto concentric rings (radius ring1 + (j − 1)·spacing, capacity `floor(π / asin(d / 2R))` = 6, 12,
  18, 24 …, rings staggered by half a step, top-drawn innermost), and a fan's area for the rest trigger and for a
  locked approach is the CONVEX HULL of its real + fanned rects (`hullOf`, monotone chain; `hullDistance`, 0 inside).
  (2) The size term was a disc around the bigger token's centre, so a Medium token at the required distance along a
  diagonal was still inside a Huge token's square (the hit area — square-grid token shapes are rectangles); when the
  bigger token is drawn above, the forbidden region is now an axis-aligned box: the small token must stick out of the
  big one's rectangle by share × its size in x or y (`need()` returns `{r}` or `{r, hx, hy}`; `minRadius` exits boxes
  via slab intersection). The stack rule is `!separated(a, b, STACK_RATIO)` with the same regions. Bench (12 cases +
  3 new big-stack/Huge cases + 200 random): still 0 hard failures, mean direction error 1.3°.
- **Approach distance with a lock (1.14.1, user's question 2026-12-04):** 1.13/1.14.0 measured the approach
  distance from the stack's AREA (real + fully fanned rects), so on the fan side the range started too early (from
  empty space). Measuring only from the real rects would make fanned tokens flee: a token fanned 40 px outward has
  the pointer ~40 px outside the real area → p ≈ 0.28 at curve 3 → it slides back from under the pointer. Now each
  fan starts unlocked (distance from `fan.real` / `stack.real`) and locks one-way once the pointer is inside a
  member's SHOWN rect (`touchesShown`: real box + full offset × p); locked → distance from `fan.rects` (real +
  fanned). Both modes are static geometry, the lock only clears when the fan has folded completely (fan removed),
  so nothing oscillates. Approaching from the fan side the shown token moves toward the pointer and locks when it
  reaches it (goal jumps to 1, smoothed by the animation).
- **Stack rule = the layout's spacing rule (1.14.1, found on the table 2026-12-04):** 1.14.0 still detected
  stacks with "centre distance < 0.5 × the smaller size", so Medium tokens in the squares of a Large creature
  drawn above them (centre distance 0.71 Medium sizes) formed no stack at all — the user's screenshot showed a
  Large token covering three Medium ones with no fan. Now `stackIds` uses the layout's own rule from
  `lib/stack-fan-layout.js` (1.14.1: `spacing()`, 0.5 × smaller size + half the size difference when the bigger
  token is drawn above; since 1.14.2 `separated()` with the box rule described above; for "drawn above" see
  the 1.14.3 note below). A small token drawn surely ABOVE a big one still needs the plain 0.5 rule (both are
  visible). Because the layout keeps the same rule with share ≥ 0.5, no two members of a fanned stack count as
  stacked any more.
- **Draw order ties, buried tokens, visibility (1.14.3, table 2026-12-04 — "Medium and Large on a grid: when the
  Large one is on top it's no stack, the Medium can't be selected"):** 1.14.0–1.14.2 broke elevation/sort ties
  by token id — Foundry's ids are random, so with equal sort values (copy & paste keeps `sort`; only a drop from
  the sidebar sets `getMaxSort() + 1`, `client/canvas/layers/tokens.mjs` ~l. 995) the box rule applied in about
  half the cases. Core 14.370: meshes are ordered by `PrimaryCanvasGroup._compareObjects` = elevation, sortLayer,
  sort, zIndex, `_lastSortedIndex` (`client/canvas/groups/primary.mjs`); the token layer's `objects` container
  (mouse hit test) by elevation, sort, zIndex, `_lastSortedIndex` (`PlaceablesLayer.#sortObjectsByElevationAndSort`);
  `Token#zIndex` = preview 3 / controlled 2 / hover 1 / 0 (`PlaceableObject#_refreshState`), `mesh.zIndex` copies
  it. So with equal elevation and sort the token hovered or controlled LAST stays on top (the stable sort keeps
  it there after hover ends) — dynamic. Rules now: `surelyAbove(x, y)` = higher elevation, or same elevation and
  higher sort; the box applies unless the small token is surely above (a tie counts as "either may be on top").
  The live draw order (index in `canvas.tokens.objects.children`, descriptor `order`) is only a tie-break for
  `topmost()` and the layout's priority — never for the stack rule, which would oscillate (hovering the fanned
  small token raises it above the big one → no stack → fan closes → …). `buriedIds()`: a token shows less than
  `BURIED_SHARE` (0.5) of its rect next to tokens that may be drawn above it → `buried`; a buried bigger token
  gets the box rule against smaller ones in front of it too (three or four Medium tokens over a Large one; the
  four corners of a Huge one leave 5/9 visible → not buried). The feature computes `buried` over ALL candidates
  (`candidates()`; `createFan` takes its members from there), `fanLayout` only among the members when not given.
  Layout: for `boxed` members (those with a box relation to another member) candidates get a penalty
  `W_HIDDEN × (BURIED_SHARE − visible share)` for the member itself and for what it takes away from placed boxed
  members it may cover, and each ray offers up to `HIDDEN_STEPS` candidates a spacing further out. Equal-size
  stacks are untouched (an earlier variant applied it to all members: 7 exact tokens went from radius 50 to
  150 px, 40 tokens took 56 ms — the user wants compact rings). Bench: 0 hard failures, direction 1.27° → 1.72°,
  movement per member 0.47 → 0.61 (mixed random stacks get the visibility rule), 0.13 ms per call.
- **Frozen while dragging (1.14.4, user's wish 2026-12-04: "when I drag a selection rectangle everything stays
  where it is"):** 14.370 `client/canvas/board.mjs`: the stage's MouseInteractionManager (`canvas.mouseInteractionManager`)
  handles left drags on empty canvas (ruler if `CONFIG.Canvas.rulerClass.canMeasure` on the token layer, else the
  select / target rectangle `canvas.controls.select` for the select/target tools, else the layer) and right drags
  (`_onDragRightMove` pans); `MouseInteractionManager#isDragging` = `state >= DRAG` (`client/canvas/interaction/
  mouse-handler.mjs`; DRAG is set in `#handleDragStart` after the drag resistance, back to HOVER in `cancel()`).
  Token drags run on the token's own manager (`TokenLayer#_draggedToken`). The drop of a rectangle calls
  `layer.selectObjects` / `targetObjects`, which test `Token#_overlapsSelection(rect)` — it uses `this.position`
  (the container = our shown position) and `this.shape`, so a frozen fan is selected where it is seen. `frozen()` =
  token drag or stage drag: `approachGoals` returns early, `restGoal` is skipped (grace paused), the armed rest delay
  doesn't fire. Fans end only when their own member is dragged (`token.hasPreview` in `fanValid`, the dragging
  preview's `refreshToken`) — the clone is built from the document (`PlaceableObject#clone` → `document.clone`), so
  the preview starts at the real place. 1.13–1.14.3 ended EVERY fan at any token drag.
- **Untested at the table:** how it feels (delay, ease, grace), whether hover flickers when a member's
  hit area moves under a resting pointer, interaction with the Token HUD / targeting (T key) and with
  Live Token Drag on receivers (both features write `token.position`; a stack member that someone else is
  live-dragging is not detected as such here — live drag re-positions it every frame, so its display wins),
  and `TokenLayer#_onDropActiveEffect`, which mixes the quadtree
  (document bounds) with hit areas in container coordinates (a dropped effect on a fanned member's moved
  part may miss).

### Undo (Ctrl+Z) of token changes in core (verified 2026-12-03 against the 14.370 client source)

> A *movement undo* feature was discussed on 2026-12-03 and dropped: the user said core's Ctrl+Z is enough and is
> used at the table. These facts stay as reference in case it comes back.

- Keybinding `core.undo` = **Ctrl+Z, `uneditable`** (`client/helpers/interaction/client-keybindings.mjs`) →
  `canvas.activeLayer._onUndoKey()` → `PlaceablesLayer#undoHistory()`
  (`client/canvas/layers/base/placeables-layer.mjs`). Players can't undo while the game is paused (warning).
- **History = per client, per layer, in memory:** `layer.history` (max 100 entries, LIFO, cleared in
  `_tearDown` = on every scene change / reload). Entries are recorded in `Scene#_preCreate/_preUpdate/
  _preDeleteDescendantDocuments` only when `userId === game.userId`, the scene is viewed and `!options.isUndo`
  → each user can undo only their OWN changes, made on this client since the scene was loaded. A GM cannot undo
  a player's move this way. One entry per operation (a group drag = one entry with all tokens); Ctrl+Z pops
  the newest entry of the LAYER — not per token, ignoring the selection, and it also undoes non-movement
  changes (HUD edits, create, delete).
- `TokenLayer#storeHistory` (`client/canvas/layers/tokens.mjs`) skips stop/pause/resume/clear-movement updates,
  strips `actorData`/`delta`/`_regions`, and for a movement stores undo options `{movement: {[id]: {waypoints:
  [{...movement.origin, action: "displace"}], method: "undo"}}, diff: false, animate: false}` (teleports back to
  where THAT movement started) plus the old `_movementHistory` if the movement was recorded (in combat) — so an
  undone move gives the spent combat movement back. Undo updates carry `isUndo: true`; `TokenDocument` treats
  `method "undo"` / `isUndo` as `displace` and doesn't record them.
- `TokenDocument#revertRecordedMovement(movementId?)` exists (displaces to the waypoint before that movement in
  `_source._movementHistory`, rolls the history back, `isUndo: true`) but nothing in core's UI calls it.
  `_movementHistory` is only recorded while the token's combat has started (`_shouldRecordMovementHistory`),
  waypoints carry `movementId` and `userId` (who moved it; `common/documents/token.mjs` schema). 14.370
  `Combat#_clearMovementHistoryOnStartTurn` = `clearMovementHistories()` for ALL combatants at every turn start →
  in combat a token's `_movementHistory` holds exactly its moves since the current turn began, with the mover —
  stored in the document, so it survives reloads and is visible to the GM for every token.
- `Hooks.callAll("moveToken", document, movement, operation, user)` fires on every client after a movement
  update (`movement.origin`, `.passed`, `.method`, `.id`, `.recorded`) — a GM client could keep its own log of
  everyone's moves from it.

### File Browser / FilePicker (feature *File Browser Preview*, verified 2026-10-25)

Sources: v14 API docs 14.368 (signatures), the *Asset Preview* module 0.1.2 by
BufferUnderrunOK (verified on 14.364 — row DOM and drag details), and modules on this table's
v14.364 world that write to persistent storage (Token Action HUD Core 2.1.1, Dig Down 5.0.0).
FilePicker implementation details are otherwise **v14 impl unverified** (no public source).

- **Class:** `foundry.applications.apps.FilePicker` (ApplicationV2), active class
  `FilePicker.implementation` (= `CONFIG.ux.FilePicker`, which modules may subclass). Render
  hook `renderFilePicker(app, element)` fires for subclasses too and on partial re-renders; the
  root element survives those, so bind delegated listeners once per root (WeakSet).
  `app.activeSource` ∈ `data`/`public`/`s3`; `app.displayMode` ∈ `DISPLAY_MODES` =
  `list`, `thumbs`, `tiles`, `images`.
- **Rows:** files are `li[data-file]` with `data-path` (the URL as browsed — URL-encoded, e.g.
  `Big%20Map.png`) and `data-name` (decoded name). The Tiles list is `ul.tiles`; core shows
  names in the Images view but not in Tiles. The *Asset Grid Size* field
  `input[name="tileSize"]` exists only when the picker is opened with `tileSize: true` (Tile
  Browser); a dropped tile covers `naturalWidth / tileSize` grid squares.
- **14.370 source (`client/applications/apps/file-picker.mjs` `#onDragStart`):** the drag data is
  `{type: "Tile", texture: {src: li.dataset.path}, fromFilePicker: true, tileSize}`; the first
  `<img>` of the row only sizes the drag PREVIEW (`naturalWidth * gridSize / tileSize`), and since
  14.370 the dropped tile uses the realized texture size (#14917). The rule below still holds — a
  foreign `<img>` or swapped `src` would at least distort the preview, and on ≤ 14.369 the tile.
- **DRAG GOTCHA:** core rebinds its DragDrop to `li[data-file]` on every body render, and its
  drag start reads `li.querySelector("img").naturalWidth` to size the dropped tile. Never put
  an `<img>` into a row, never replace rows, never swap core's `img.src` for a thumbnail (a
  512 px thumbnail = a 512 px tile). Keep listeners passive (no preventDefault/stopPropagation).
- **API:** `browse(source, target, {extensions, wildcard, bucket})` → `{target, dirs, files,
  gridSize, private, privateDirs}` (no file sizes!); rejects for a missing folder.
  `createDirectory(source, target, options)` rejects if it exists. `upload(source, path, file,
  body = {}, {notify = true})` returns the response JSON (`{status, path, message}`) or
  `false`/`undefined`/`{}` on failure — check `result?.path`; the target folder must exist.
- **Permissions:** `CONST.USER_PERMISSIONS.FILES_BROWSE` (default role 2 Trusted) and
  `FILES_UPLOAD` (default role 3 Assistant GM; GMs always). Check with
  `game.user.can("FILES_UPLOAD")`. TAH Core only creates its storage folders as GM — not
  verified whether a non-GM with `FILES_UPLOAD` may `createDirectory`; our code handles a
  refusal by switching thumbnail creation off for the session.
- **Upload locations (v13+, article "Asset Management"):** uploads are refused at the top
  level of Data and of `modules/`/`systems/`/`worlds/`, inside (most) installed packages and
  other worlds; allowed in a top-level `assets` folder, new top-level folders, and the running
  world. Packages can opt in with `flags.canUpload: true`. A package with
  `persistentStorage: true` (BasePackage schema field) gets `modules/<id>/storage/`, kept
  across updates; uploading there works on v14 (TAH Core and Dig Down do it; create the
  folders with browse → catch → createDirectory, like TAH). `game.modules.get(id).persistentStorage`
  tells whether the running manifest declares it. The Forge doesn't support persistent storage.
- **Image types:** `CONST.IMAGE_FILE_EXTENSIONS` = apng avif bmp gif jpeg jpg png svg tiff webp
  (object ext → MIME; use `Object.hasOwn`).
### Too Many Tokens – Online (feature *Token Art Picker*, verified 2026-10-25 against v2.0.1)

- Module id `too-many-tokens-online` (IsThisMyRealName/Jojop, MIT, compatibility verified 12,
  last release 2.0.1 in 2024-09; one later commit 2025-12 without release). It ships **only
  text lists**; images live in the GitHub repos `too-many-tokens-dnd` (folder per creature)
  and `too-many-tokens-pf` (`Tokens/<creature>/`) and are loaded from
  `raw.githubusercontent.com/IsThisMyRealName/too-many-tokens-<sys>/main/…` (CORS `*`,
  `max-age=300`, ~40 KB WebP, 256 px).
- Lists: `<sys>/names.txt` (dnd 374, pf 234 creatures, no trailing newline) and
  `<sys>/links/<creature>.txt` (one file name per line, plus `Prompts.txt`-like lines that
  must be skipped). dnd: 16 022 entries, **identical to the GitHub tree**; pf: 7 737, of which
  60 (`Xulgath Leader/_<uuid>_cleanup.jpg`) don't exist on GitHub → handle broken images.
- File names: `<CreatureNoSpaces><Words…> (n).webp` with CamelCase attribute words in **no
  fixed order** (race, gender, environment, weapon…), compounds `HalfOrc`/`HalfElf`, `NSFW`,
  typos (`Costal`, `Halfing`, `Kight`, `Dessert`, `Femorian`…), a few without counter or with
  `_cleanup`, some with spaces (`Giant Crawling Hand (1).webp`).
- The macros in its pack (`DND -`/`PF - Get Too Many Tokens For Selected Tokens`, LevelDB
  pack `packs/too-many-tokens-online-macros`) are byte-identical to the shipped
  `too-many-tokens-online-show-dialogue-<sys>.js`: V1 `Dialog`, datalist of names, then
  checkbox columns by word POSITION → regex `.*(A|B).*(C).*` (case-insensitive, so `Male`
  also matches `Female`); no image preview. Its wildcard writes
  `prototypeToken.texture.src = "tmtopptmtopptmtopp_<sys>_<Creature[/Creature]>_<regex>.webp"`
  + `randomImg: true`, resolved by `scripts/index.js`'s `createToken` hook: runs on **every**
  client, no GM/owner guard, updates the token after creation, and for every token whose
  prototype is NOT such a path it throws (`links.length` of `undefined`; also
  `baseActor.prototypeToken` for actorless tokens) — console errors on each token creation.
- Token URLs in worlds appear both `%20`-encoded and with raw spaces → compare decoded.
- Assumption (not verified in a running v14 world yet): files of an installed but
  **deactivated** module are still served under `modules/<id>/…` (Foundry serves the Data
  folder statically) — the picker relies on it when TMT is deactivated.

### Chat log, export & UI layers (feature *Chat Export by Time Range*, verified 2026-10-29 against the core 14.364 sources)

- `ChatLog#export()` (on `game.messages`, triggered by the action `export` of the sidebar
  `ChatLog`): `this.contents.map(m => m.export()).join("\n---------------------------\n")`,
  saved via `foundry.utils.saveDataToFile(log, "text/plain", "fvtt-log-<Date#toDateString>.txt")`.
  No filter, all messages of the collection.
- `ChatMessage#export()`: content HTML → plain text (DIV/BR become line breaks, whitespace
  collapsed), then one line `${roll.formula} = ${roll.result} = ${roll.total}` per roll, prefixed
  `[<toLocaleDateString("en-US", {hour, minute, second})>] <alias>`.
- Template `templates/sidebar/tabs/chat/notifications.hbs` (part `log` of `ChatLog`):
  `#chat-controls` > `#message-modes` + (GM only) `.control-buttons` with
  `button.ui-control.icon[data-action="export"|"flush"]`. Our button has no `data-action`
  (AppV2's click dispatcher ignores it). `renderChatLog(app, element)` fires on every (partial)
  render → insert idempotently.
- `DialogV2.wait({render})` calls `render(event, dialog)` on the dialog's render event; the
  content sits in `form.dialog-form` (`button.form` in a button callback); button labels and the
  window title are localized by core.
- **UI layers** (core CSS variables): canvas 0, `#ui-left`/`#ui-middle`/`#ui-right` and `.app`
  `--z-index-app` 30, `--z-index-ui` 60, `.application` (AppV2 windows) `--z-index-window` 100 (+
  `ApplicationV2._maxZ` counting up in `bringToFront()`, only for framed apps), tooltip 9999,
  notifications 99999. `#ui-top` is inside `#ui-middle` (`templates/views/game.hbs`), so
  anything docked there (Carousel/combat-tracker-dock in mode `rowDocked`) lives in layer 30.
  Token Action HUD (`#token-action-hud-app`, AppV2 `frame: false`) uses `position.zIndex` 100 and
  sets `element.style.zIndex = 20` on every right-click of a group (`sendHudToBottom`) — then it
  falls below layer 30 until the next reload.

### Token effect icons (feature *Token Status Icons*, verified 2026-11-06 against core 14.364 `client/canvas/placeables/token.mjs`)

- `Token#_drawEffects` (async, via `drawEffects()` → `_partialDraw`): clears `token.effects`, adds
  `effects.bg` (PIXI.Graphics, zIndex -1), takes `actor.appliedEffects` with `showIcon === ALWAYS`
  or (`CONDITIONAL` and `isTemporary`) (`CONST.ACTIVE_EFFECT_SHOW_ICON` NONE 0 / CONDITIONAL 1 /
  ALWAYS 2), draws one PIXI.Sprite per effect (`_drawEffect(img, tint)`, skipped without img) and
  sets `sprite.zIndex = index in that list`; the overlay is `findLast(e => e.flags.core?.overlay)`
  (`_drawOverlay`: alpha 0.8, `effects.overlay = sprite`). `effects.renderable` is false while
  drawing; at the end `sortChildren()` and the render flag `refreshEffects`.
- `Token#_refreshEffects`: size `20 × canvas.dimensions.uiScale`, `rows = floor(document.getSize()
  .height / size)`, columns from the top left, `bg` rounded rect (inset 1 × uiScale, radius 2 ×
  uiScale) behind each small icon; the overlay `min(width, height) × 0.6`, anchor 0.5, at
  `document.getCenterPoint({x: 0, y: 0})`. Small icons' anchors are never reset.
- `PlaceableObject#applyRenderFlags` calls `_applyRenderFlags(flags)` and then synchronously
  `Hooks.callAll("refreshToken", token, flags)` — re-laying sprites there (when
  `flags.refreshEffects`) shows no frame of core's layout. Force a redraw with
  `token.renderFlags.set({redrawEffects: true})`.
- `CONFIG.statusEffects` entries `{id, name (i18n key), img}`; v14 object keyed by id.

### Token movement & formations (feature *Token Formations*, verified 2026-11-06 against core 14.364)

- A plain `TokenDocument#update({x, y})` IS a movement in v14: `#preUpdateMovement` infers the
  waypoints, method `"api"` (others: config, hud, dragging, keyboard, paste, undo) and — for a
  rendered token — `constrainMovementPath` stops it at walls (`constrainOptions: {ignoreWalls,
  ignoreCost}` to bypass). `Scene#moveTokens({[id]: {destination: {x, y} | waypoints, method,
  autoRotate, showRuler, constrainOptions, …}}, options)` moves several tokens in ONE update;
  `TokenDocument#move(waypoints, options)` wraps it for one token.
- `Token#checkCollision(centre, {origin, type: "move", mode: "any"})` (centre points; origin
  defaults to the token's movement origin) → boolean for mode any. `TokenDocument#getSize()`
  → px `{width, height}`, `#getSnappedPosition({x, y})` (top-left), `#getCenterPoint(data)`,
  `#getMovementOrigin(data)` (centre + half depth as elevation). `Token#texture`, `Token#center`.
- `canvas.controls` (ControlsLayer) is a PIXI container in the interface group — a preview
  container added there with `eventMode = "none"` doesn't catch clicks.
  `canvas.dimensions.sceneRect.contains(x, y)`; `CONST.GRID_TYPES.GRIDLESS = 0`.
- **Rework 2026-11-22 (verified against 14.370 / dnd5e 6.0.6 + 5.3.3; NOT tested on the table yet):**
  - **Movement limit = the whole canvas, not the scene.** `Scene#getDimensions()` → `rect` = `(0, 0, width,
    height)` incl. padding, `sceneRect` = the map. `Token#constrainMovementPath` stops a path when
    `!canvas.dimensions.rect.contains(center)` (movement origin); move collisions (`PointMovementSource`) use the
    canvas' `outerBounds` edges only — `innerBounds` (scene rect) are active by default only for sight from inside
    the scene (`ClockwiseSweepPolygon#_determineEdgeTypes`). Hook `destroyToken(token)` fires from `PlaceableObject#destroy`. So tokens may stand in the padding; the formation
    used to reject places outside `sceneRect` and pulled such tokens onto the map — now it tests `rect`.
  - **Ranked orders (lib/formations.js):** units may carry `rank` (lower = earlier place); `largeFirst` /
    `largeLast` derive it from the radius (`rankOf`). After placing, `improveBySwapping(units, result, passes,
    sameGroup)` swaps only inside a tie group (same rank AND same radius; nearest mode: same radius). A
    pairwise-swap-optimal assignment has no crossing paths inside a group (uncrossing two crossing paths always
    shortens them). Ring: slots of a tie group (equal arcs) are swapped the same way. Rolled NPC HP would split
    identical creatures into different defender ranks (tie-break by max HP, as specified).
  - **dnd5e attack data (5.3.3 and 6.0.6 identical):** `AttackActivity#prepareFinalData` sets
    `labels.modifier` (deterministic simplified formula, dnd5e itself `parseInt`s it for the sheet) and
    `labels.toHit`; `attack.type.value ||= item.system.attackType ?? "melee"`; weapons:
    `system.range.reach` (prepared: null for ranged weapons, else 10 ft with property `rch`, else 5 ft),
    `system.equipped`; `item.system.activities` iterates values (Collection). NPC traits have no
    `weaponProf`, but natural weapons are `weapon` items with attack activities.
  - **Token alpha (14.370):** `PlaceableObject#_refreshState` → `this.alpha = _getTargetAlpha()` (1, or 0.4/0.8
    while dragging); `Token#_refreshState` and `#_refreshMesh` → `mesh.alpha = this.alpha * document.alpha`
    (`refresh` propagates to `refreshState`). `refreshToken` fires synchronously after `_applyRenderFlags`, so
    dimming there (when `flags.refreshState || flags.refreshMesh`) shows no undimmed frame; restore with
    `token.renderFlags.set({refreshState: true})`. The dim is display-only on this client (no document write).

### dnd5e 6 targets on usage vs. attack cards (feature *Attack Targets on RSReforged Cards*, verified 2026-11-06 against dnd5e 6.0.6 and RSReforged 6.0.2)

- Activity `metadata.targetPhase`: attack `"post"`, save / check `"pre"`, utility/base `""`.
  `UsageMessageData#_prepareContext`: `showTargets = targetPhase !== "post" && (effects.length ||
  targetPhase === "pre")` → `<recorded-targets>` on the usage card for saves/checks and for
  cards with effects ("No Targets" pill when empty), never for attacks.
- `attack-card.hbs` renders the targets row `section.icon-row > ul.unlist.targets.pills > li >
  target-pill[data-hit|data-miss][data-value=AC]` from `AttackMessageData#_prepareTargetsContext`
  (empty unless `isContentVisible`; `showAC = isGM || attackRollVisibility === "all"`,
  `showResult = isGM || visibility !== "none"`, hits first). `message.system.render(options)` →
  the card's HTML string (template + `_prepareContext`); styles `.dnd5e2 .pills target-pill.pill`.
- RSReforged 6.0.2 `native-card.js` `_attackSection` puts only the roll (+ advantage overlay,
  bonus button) into `.rsr-section-attack` — no targets. Its green check / red X comes from the
  roll's `options.target`, which `native-workflow.js` sets only with exactly ONE target.

### Chat message data for the export (verified 2026-11-06 against dnd5e 6.0.6)

- 6.x `CONFIG.ChatMessage.dataModels`: attack, bastionAttack/Order/Turn, check, damage, generic,
  healing, hitDie, hitPoints, item, prompt, recharge, request, rest, save, timePassed, turn,
  usage. `RollMessageData` (base of attack/check/damage/save…): `activity` / `item` =
  SourceReference `{id, img, name, type, uuid}`, `origin` (parent message), `targets`.
  Check: `ability, skill, tool, type`. Save: `ability, outcome (broken|death|revive|stable),
  resisted, type (ability|concentration|death)`. Damage: `onSave (none|half|full)`. Usage:
  `activity {chatFlavor, …}`, `buttons`, `concentration`, `effects` (effect ids of the item),
  `scaling`. `message.content` of these cards is EMPTY — the card is rendered from `system`,
  which is why core's `ChatMessage#export()` writes only the header line for them.
- `ChatMessage5e#getAssociatedActivity()/Item()/Actor()/Token()/Rolls()`. D20Roll getters
  `hasAdvantage`, `hasDisadvantage`, `isCritical`, `isFumble`; `options.target` = AC / DC;
  `isSuccess` needs a target. DamageRoll `options.type` → `CONFIG.DND5E.damageTypes[type].label`
  (or `healingTypes`).

### Token Action HUD (feature *Token Action HUD Layer*, verified 2026-11-06 against Token Action HUD Core 2.1.2)

- `game.tokenActionHud` = the HUD app, id `token-action-hud-app`, ApplicationV2 with
  `window.frame: false`, `position.zIndex` = DEFAULT_ZINDEX. `addContextMenuListener` binds
  `sendHudToBottom()` → `game.tokenActionHud.element.style.zIndex = 20` to every group's
  `contextmenu`; `clickGroup` calls `bringToFront()`, which does nothing for frameless apps — so
  the HUD stays at 20 until a reload. `renderApplicationV2(app, element)` fires for it (class
  chain). Our fix pins the inline z-index with a MutationObserver on its `style` attribute.

- **Third-party actions (feature *Token Tools in Token Action HUD*, verified 2026-11-22 against TAH Core 2.1.2 source
  from its source map, `dist/token-action-hud-core.min.mjs.map` → `sourcesContent`):** `managers/system-manager.mjs`
  fires `Hooks.callAll("tokenActionHudCoreAddActionHandlerExtenders", actionHandler)` when the HUD's handlers are built;
  `ActionHandler#addActionHandlerExtender(ext)` sets `ext.hudManager/groupHandler/actionHandler` and
  `#buildExtendedActionsCore` awaits `ext.extendActionHandler()` on EVERY build (after system, generic, compendium
  and macro actions). `addActions(actionsData, groupData)` puts every action into `availableActions` (first id wins —
  that map feeds the "+ Add Action" list, so an action is offered there only while some build adds it), then
  `groupData.type ??= "system"` and `groupHandler.getGroups(groupData)` — no group → nothing more. Existing group actions
  with the same id are refreshed (`Object.assign`, `isPreset: true`), so repeated builds don't duplicate. Actions
  placed by the user in other groups are refreshed from `availableActions` by `#updateNonPresetActions` (incl.
  `onClick`). `createAction` keeps `onClick`; `RollHandler#handleActionClickCore` calls `action.onClick()` (no
  arguments) and then `forceUpdateTokenActionHud`. `icon1` is rendered raw (`{{{icon1}}}` in `templates/action.hbs`).
  Core's own "Toggle Combat" / "Make Invisible" (`generic-action-handler.mjs`) go to `{id: "token", type: "system"}`;
  token-action-hud-dnd5e 2.2.0's default layout nests it as `utility_token` under the tab `utility` (label
  `tokenActionHud.utility` = "Utility" / de "Nützliches"). Core's update hooks include `controlToken`, `updateToken`,
  `updateActor`… and `forceUpdateTokenActionHud`. Foundry 14.370 `common/documents/user.mjs`: `User#isGM` =
  `hasRole(ASSISTANT)` → Assistant GMs count as GMs. **Untested at the table.**
- **Position (feature *Token Action HUD Position*, same source):** user flag `flags.token-action-hud-core.position =
  {top, left}` written only at drag end (`#dragEvent` mouseup: `element.offsetTop/offsetLeft`; the drag moves
  `style.left/top` in rAFs) and by `resetPosition()` (80/150). `TokenActionHud#setPosition()` ignores its argument;
  undocked → `document.body.appendChild`, `#setPositionFromFlag` (synchronous when the element exists; values `< 5` or
  `> window.innerHeight/innerWidth + 5` → 80/150; sets `topPos`/`leftPos`) and `#applyDirection` (private; toggles
  `expand-up`/`expand-down` on `[data-part="subgroupsContainer"]` and `tah-hidden` on `[data-part="characterName"]`
  from the public getter `direction`: "auto" = up when `topPos > innerHeight / 2`). Core's `renderTokenActionHud` hook
  runs `postRender()`. Inner `#token-action-hud` carries `transform: scale(…)` (origin top left); subgroup lists are
  `position: absolute`, so its bounding rect is the bar only (CSS of the shipped styles — a custom style could differ).
  No resize handling in Core. **Foundry 14.370 `ApplicationV2#render`** (`client/applications/api/application.mjs`
  ~l. 586–600): `_onFirstRender` → `_onRender` + the `render*` hooks → `_postRender` → THEN
  `setPosition(options.position)` if `"position" in options` (TAH renders with `position: {}`) — so anything that
  moves the HUD must run after the hook, we use `requestAnimationFrame`. Our writes touch only `style.left/top`;
  `tah-layer.js`'s style observer only touches `zIndex` — no loop. The same user's other open clients also get the
  `updateUser`; only the client whose HUD sits at the new flag position records the anchor. **Untested at the table**
  (incl. other HUD styles, scale ≠ 1, and the multi-monitor case).

### Template Regions & D&D area rules (feature *Template Auto-Targeting*, verified 2026-11-06)

Sources: dnd5e 6.0.6 / 5.3.3 (`release-*` clones), Foundry v14 API docs (foundryvtt.com/api, v14),
the v14 release notes in the public repo `foundryvtt/foundryvtt` (`releases/notes-14.*.html` —
readable via raw.githubusercontent.com), and the rules texts below. Core details marked below
were re-checked on 2026-11-12 against the local client source of 14.370 (and 14.364 for comparison).
First real test on the table (2026-11-12): works for templates placed by a dnd5e activity (Fireball).

- **Measured Templates are gone in v14** (notes 14.356/14.359: "the first time that we have ever
  eliminated one of the fundamental types of data"); templates are **Regions**.
- **CORRECTED 2026-11-12 — core's "Measured Template Mode" does NOT set `flags.core.MeasuredTemplate`.**
  The earlier note assumed it (from dnd5e mirroring the flag). The source disproves it:
  `RegionLayer` creation data in template mode (14.364 and 14.370 `client/canvas/layers/regions.mjs`)
  sets only color, levels, restriction `{enabled: true, type: "move"}`, visibility ALWAYS,
  highlightMode `"coverage"`, displayMeasurements and owner ownership — in 14.370 taken from the new
  `CONFIG.Region.templateModeConfig` (`shapeTypes` incl. the new `"grid"` shape, `coneAngle`,
  `coneCurvature`, `ringAlignment`, `gridBased`, …), plus `data.flags = deepClone(templateModeConfig.flags)`,
  which core leaves UNDEFINED. Only the deprecated `MeasuredTemplateDocument.createDocuments` shim
  (`client/documents/measured-template.mjs`, old API used by modules) sets the core flag. So hand-drawn
  template-mode Regions carried no marker and Template Auto-Targeting ignored them up to 1.10.0.
  **Fixed in 1.10.1:** while the feature is on, `syncTemplateModeMarker()` (on `ready` and in the
  setting's `onChange`) merges `flags.darkviruzz-tweaks.template = true` into
  `CONFIG.Region.templateModeConfig.flags` (never replacing the object — a system may set its own) and
  removes it when switched off; `isTemplate()` accepts that marker. Foundry ≤ 14.369 has no
  `templateModeConfig` → hand-drawn templates stay unrecognised there. Untested on the table so far.
  dnd5e 6.0.6 sets `flags.core.MeasuredTemplate` ONLY on its placement previews; the
  Regions it creates carry `flags.dnd5e.{activity, item, origin (usage token uuid), dimensions,
  spellLevel}` — that is what we detect.
- `RegionDocument#testPoint(point)` (14.370 source) = `#testElevation(point.elevation) &&
  polygonTree.testPoint(point)` — the polygon tree is built from all of the Region's shapes, so holes
  and the new 14.370 grid-space shapes (e.g. a "Careful Fireball" hole) should be respected by our
  `inside()` callback (tree construction not traced line by line; untested on the table).
- **dnd5e 6 `TemplatePlacement.fromActivity`** (`module/canvas/template-placement.mjs`):
  `canvas.regions.placeRegions(data, {attachToToken, create: false, onRotate, preConfirm})` for the
  preview, then `scene.createEmbeddedDocuments("Region", regionData)` with `shapes` (types
  `circle`, `cone` (angle `CONFIG.MeasuredTemplate.defaults.angle`), `emanation` `{base: {type:
  "token", x, y, width, height, shape}, radius}`, `line`, `rectangle`, `ring`; sizes in px),
  `levels: [canvas.level.id]`, `restriction: {enabled: true, type: "move"}` (walls cut the area),
  `attachment.token` (non-stationary emanations), `visibility: ALWAYS`, `highlightMode:
  "coverage"`. Hooks: `dnd5e.preCreateMeasuredTemplate(activity, config)` and
  `dnd5e.createMeasuredTemplate(activity, regionData)` (return false cancels),
  `dnd5e.postCreateMeasuredTemplate(activity, createdRegions)`. The activity's chat button "Place
  Template" calls the same `#placeTemplate()` later (no `postCreateUsageMessage` then).
- **Emanation size = the base the Region gets, not the caster's size** (verified 2026-11-12, dnd5e 6.0.6
  `TemplatePlacement#createShapeData` + core 14.370 `RegionLayer#attachPlacementToToken`): dnd5e
  always builds the emanation base as `{type: "token", width: 1, height: 1}` and places with
  `attachToToken: true`. Core adopts the token's `x, y, width, height, shape` (and sets
  `attachment.token`) ONLY while the mouse hovers a token during placement (`canvas.tokens.hover`);
  confirmed elsewhere, the base stays 1×1, so a Large caster gets a Medium-sized emanation that is
  also not attached. A hand-drawn emanation (Region tool) always has a 1×1 base (`shapeData` of the
  tool) and never attaches. Our targeting just follows the Region's geometry (`testPoint`), so the
  area size is never our bug. (Reported by Markus 2026-11-12: "emanation bei large creatures sollte
  größer sein".)
- **Since feature *Emanations in Token Size* (2026-11-22) the module can fix that base** (see the
  facts at the end of this section). The paragraph above still describes core and dnd5e.
- **Targets are recorded BEFORE the template exists:** `Activity#use` builds the usage message
  with `system.targets: TargetsField.getDescriptors()` (the user's targets at that moment), creates
  it, then `_finalizeUsage` places the template, then `dnd5e.postUseActivity`. Readers of those
  targets: `UsageMessageData#evaluatedTargets` (Roll Save / check buttons; recorded targets the
  user owns, or controlled tokens in "selected" mode) and the damage buttons
  (`rollDamage(…, {data: {system: {targets: message.system.targets}}})`). So auto-targeting must
  also rewrite the card's `system.targets` — `dnd5e.dataModels.chatMessage.fields.TargetsField
  .getDescriptors(tokens)`; we `updateSource` it at once (postUseActivity listeners like
  RSReforged run before a database round trip) and `update(…, {diff: false})` (the default diff
  against the already changed source would send nothing).
- dnd5e **5.3.3** is verified for Foundry 14 but still places `MeasuredTemplate` documents
  (`AbilityTemplate`, hook `dnd5e.createActivityTemplate`) — whether that works on v14 is
  unverified; we only handle Regions.
- **Core containment (notes 14.353, #13625):** all grid-space centre points of a token's shape
  are tested for visibility, occlusion and Region containment (before: only the centre). The
  highlight mode *Covered Grid Spaces* shows "the grid spaces on which a 1×1 Token would be
  contained" = the **centre rule**, NOT the DMG's "at least half". 14.349 (#13273): shapes except
  polygons can be grid-based (follow the grid's metric).
- API (v14 docs): `RegionDocument#testPoint(ElevatedPoint)`, `#polygonTree`
  (`PolygonTree#testPoint(point, distance = 0)`), `#bounds`, `#tokens`, `#levels`;
  `TokenDocument#testInsideRegion(region, data)`, `#getContainmentTestPoints(data)`,
  `#getOccupiedGridSpaceOffsets(data)` → `GridOffset3D[]` (walls/surfaces considered; EMPTY on
  gridless); `BaseGrid#getVertices({i, j})` (empty on gridless), `#getCenterPoint`, `isGridless`,
  `isHexagonal`; `Token#setTarget(targeted = true, {releaseOthers})` (no user/groupSelection
  arguments any more); `User#targets: Set<Token>`; `TokenLayer#targetObjects(rect,
  {releaseOthers})`; `Token#shape`; `DatabaseUpdateOperation.diff`.
- **Rules texts** (5etools data `book-xdmg/xge/dmg/xphb.json` on raw.githubusercontent.com
  `5etools-mirror-3/5etools-src`, SRD 5.2 in dnd5e's `packs/_source/content24`):
  DMG 2024 p. 44 *Areas of Effect*: "If the area has a point of origin, choose an intersection of
  squares or hexes … If an area of effect covers at least half a square or hex, the entire square
  or hex is affected." DMG 2014: same, but only "If an area of effect is circular". XGtE p. 86
  template method: any part of a square under the template counts, being adjacent isn't enough, "If
  a creature's miniature is in an affected square, that creature is in the area"; without a grid
  "a creature is included … if any part of the miniature's base is overlapped by the template";
  token method: squares instead of circles. SRD 5.2 glossary: origin included for Sphere and
  Cylinder, NOT for Cone, Cube, Line and Emanation ("unless its creator decides otherwise"); an
  Emanation extends from a creature and moves with it. Creature space DMG 2024: Large 2×2 (3
  hexes), Huge 3×3 (7), Gargantuan 4×4+ (12+). Sage Advice could not be checked (sageadvice.eu,
  dndbeyond.com and wizards.com are not reachable from the cloud session).

**Emanations in Token Size** (feature `emanationTokenSize`, written 2026-11-22 — NOT tested on the table yet; verified
against the 14.370 client source and the dnd5e 6.0.6 bundle):

- `RegionLayer#attachPlacementToToken(position)` (`client/canvas/layers/regions.mjs`, 14.370) runs on every pointermove of
  a placement with `attachToToken` and reads `canvas.tokens.hover?.document`. For a token emanation it writes the base
  from the hovered token's `_source` `{x, y, width, height, shape}` and `elevation = {bottom: data.elevation.bottom +
  source.elevation, top: data.elevation.top + source.elevation + source.depth × canvas.grid.distance}` (each only if the
  ORIGINAL placement data's bound is finite, else null), plus `levels: [source.level]`, `hidden: token.hidden`,
  `attachment: {token: id}`; without a hover it restores the original 1×1 base and `attachment: {token: null}`. During a
  placement `Token#isInteractable` returns `attachToToken`; `_canHover` = `!document.isSecret` (no ownership check);
  `TokenDocument#isSecret` = SECRET disposition AND no OBSERVER permission (false for the GM).
- The Region tool's emanation (`shapeData` `{type: "emanation", base: {type: "token", x: 0, y: 0, width: 1, height: 1,
  shape: hex ? ELLIPSE_1 : RECTANGLE_1}, radius: 0, gridBased}`) never looks for a token. Its creation data
  (`_createDragPreviewData`) has no elevation → schema default (null = ±Infinity) in template mode.
- `RegionDocument.createTokenEmanation(token, range, …)` is core's canonical "emanation from a token" (base from
  `token._source`, `attachment.token`, `levels: [level]`).
- Core keeps an attached base in sync (`TokenDocument##computeAttachedRegionUpdates`, `client/documents/token.mjs`) only
  if it EXACTLY equals the token's old x/y/width/height/shape; otherwise the shape is only translated. Hence the feature
  writes the token's exact `_source` values and attaches single-shape Regions.
- `preCreate<Document>` hooks receive `(doc, createData, options, userId)` where `options` is the operation minus
  `data/noHook/pack/parent` (`client/data/client-backend.mjs` `#preCreateDocumentArray`). Undo of a deletion creates with
  `{isUndo: true, keepId: true}` (`placeables-layer.mjs`); copy & paste creates with NO marker (`isPaste` is only set on
  cut & paste, which UPDATES) — so a pasted 1×1 emanation on a token is corrected too.
- dnd5e 6.0.6 `TemplatePlacement.fromActivity`: unattached placements (and all stationary ones) are combined into ONE
  Region (several shapes if `target.count > 1`), each attached one gets its own Region; the regionData sent to
  `dnd5e.createMeasuredTemplate` has `levels: [canvas.level.id]`, NO `elevation` and NO `hidden` (the placement's
  elevation is dropped — dnd5e TODO), `attachment.token` undefined when stationary. `activity.getUsageToken()` returns a
  TokenDocument (`getSceneTargets(actor)[0]?.document`).
- Our decisions: hand-drawn emanations on a token get size AND attachment (consistent with core's hover); stationary
  dnd5e templates size + position only; multi-shape Regions sizes only; dnd5e Regions (`flags.dnd5e.activity`) are
  skipped in `preCreateRegion` and handled in `dnd5e.createMeasuredTemplate`. Self-range (`activity.range.units ===
  "self"`) emanations: a token under the click wins (with the size setting on, or if it is the caster), otherwise the
  caster (`flags.dnd5e.origin` via `fromUuidSync`, else `getUsageToken()`).
- Interplay with *Template Auto-Targeting*: the corrected base enlarges the area it tests, and the new
  `attachment.token` is the emanation origin it leaves out. No change there.
- Unverified: hex grids (the base centre uses `grid.sizeX/sizeY` × width/height — a hex token's real footprint is a
  polygon); whether core's `_preCreateOperation` shape constraints are recomputed correctly after our `updateSource`
  (expected — that runs after the hooks); the whole feature on the table.

### Combat snapshots (feature *Combat Snapshots*, written 2026-11-17 — NOT tested on the table yet)

- A Combat survives anything that doesn't delete it; bound to its scene (chain icon in the tracker, Combat#scene) it is
  listed only on that scene. Carousel (`combat-tracker-dock`, GitHub main checked 2026-11-17, `scripts/main.js`) shows
  exactly one combat, `ui.combat.viewed`, rebuilds on every `canvasReady` for the viewed scene's combat (or closes), and
  re-targets on `updateCombat` with `active` / `scene: null`; its turn hotkeys act on `game.combat`.
- What a paused combat loses meanwhile is the WORLD TIME: rounds of another combat (6 s each) and rests advance
  `game.time.worldTime` for all actors, so time-based effects of paused combatants run out (round-based ones count the
  rounds of their own `start.combat` — per the effect notes above; the interaction with a long-paused combat is
  unverified).
- Design: snapshot = `combat.toObject()` + `token.toObject()` per combatant + actor `toObject()` (linked: world actor;
  unlinked: `token.actor`, the synthetic actor = base + delta, restored through it so writes land in the delta) + all
  player-owned actors + `worldTime`. Saving only reads (user's requirement: no change to Foundry's normal flow). Diff by
  `_id` for embedded collections, by flattened paths for fields (arrays are leaves, keys starting with `_` skipped).
  Restore order (user's design, refined): 1. `game.time.advance(-delta)`; 2. "keep others": every running timed
  effect (numeric `start.time`, `duration.value` set, not expired) of world actors and unlinked tokens on all scenes
  outside the snapshot gets `start.time - delta`, so its remaining duration is unchanged — done AFTER the rewind,
  because doing it before would shorten the remaining duration in between (expiry risk), while after the rewind it is
  only temporarily longer; skipped without step 1; 3. the snapshot's rows (last, so the clock change can't touch them).
  Missing documents are re-created with `{keepId: true}` so UUID links (concentration `dependentOn`,
  `system.origin`, combatant → token) stay valid. Token positions via `TokenDocument#move({x, y, elevation, action:
  "displace"})` (no walls, cost 0), combat fields with `{turnEvents: false}`.
- **Combat Tracker encounter menu (⋮):** hook `getCombatContextOptions(app, menuItems)` (and
  `getCombatantContextOptions` for combatant rows), fired in `CombatTracker#_onFirstRender` — once — so add entries
  unconditionally and gate them with `visible`. Entries `{label (i18n key, localised by the menu), icon (class
  string), visible, onClick(event, target)}`; `name`/`callback`/`condition` are deprecated since v14 (until v16).
  `app.viewed` = the encounter shown. Source: League `foundry-vtt-types` at 14.370 (`combat-tracker.d.mts`,
  `context-menu.d.mts`, 2026-11-17) — not the client source itself.
- **Found on the table 2026-11-17 (1.11.0, user's export):** dnd5e 6.0.6 items carry a leftover `ForcedDeletion`
  OPERATOR in their source (`flags.dnd5e.riders`, 290× in one snapshot). `toObject()` returns it as a class instance,
  `JSON.stringify` as `{"__$OPERATOR$__": "ForcedDeletion"}` → every item showed two phantom rows. Fix: `normalizeData()`
  (JSON round trip dropping operator markers) on live data AND snapshots. **v14 data operators** (League types 14.370,
  `common/data/operators.d.mts`): `foundry.data.operators.ForcedDeletion` / `ForcedReplacement` (`.create()`),
  serialised with the key `__$OPERATOR$__`; the `-=key` / `==key` syntax is deprecated ("legacy deletion keys") — we
  delete with `ForcedDeletion.create()` and fall back to `-=` only when the class is missing.
- **Don't put MB of data in a world setting:** world settings are part of the world data every client receives at login.
  A snapshot with all player characters was 4.3 MB (characters are 100–600 KB each, item descriptions only ~15 %).
  Snapshots live in a world compendium instead (`CompendiumCollection.createCompendium({type, label, name, ownership})`
  — League types 14.370: only `type`/`label` required, `name` slugified from the label, only `flags` and `ownership`
  respected besides; documents via `documentClass.create(data, {pack: pack.collection})`, `pack.getIndex({fields})`,
  `pack.getDocument(id)`, `deleteDocuments(ids, {pack})`). The data is a JSON string in a flag so the database never
  interprets keys with dots or operators inside actor data. Whether `ownership` is honoured on creation is unverified
  (League notes a core issue #13354 around compendium ownership settings).
- **Re-saving noise (table, 2026-11-17, 1.11.1):** items saved again after the snapshot showed `null` for a field the
  snapshot didn't have (new schema field filled on save) and HTML re-formatted by the editor (`Your background…` →
  `<p>Your background…</p>`, a blockquote with different markup). `sameValue()` now treats null ≡ missing and HTML strings
  with the same visible text (`htmlText()`: tags dropped, common entities decoded, whitespace collapsed) as equal. Real
  rows that remain and are legit: dnd5e's `flags.dnd5e.last.<activityId>.*` (remembered attack options), `active` of the
  combat (another combat was activated meanwhile).
- **dnd5e 6 DELETES expired effects out of combat** (verified 6.0.6 `ActiveEffect5e#_onUpdate`): on the active GM, when an
  update sets `duration.expired` and the effect has no `dependentOn`, it is deleted unless the actor has a combatant in
  `start.combat ?? game.combat`; deleting a concentration effect deletes its dependents too (`_onDeleteOperation`,
  `flags.dnd5e.dependents` via `modifyBatch`). Seen on the table 2026-11-17: an extra PC's "Concentrating: Hunter's Mark"
  ran out during the one-shot and was gone (restore re-creates it; the target's dependent effect only comes back if that
  actor is in the snapshot too). So "keep others" can only protect effects that still exist.
- **Unlinked tokens' inherited embedded documents** (table 2026-11-17, 1.11.2): the restore step "keep others" failed with
  `undefined id [x] does not exist in the EmbeddedCollection collection` (from `#preUpdateDocumentArray`) — the id was in
  no snapshot document, so it came from the live "others" scan. Inferred (not traced in the source): a synthetic actor's
  `effects`/`items` include what it inherits from the base actor, but `updateEmbeddedDocuments` on it goes to the token's
  ActorDelta, which doesn't hold those. Fix: for `actor.isToken`, shift only what `actor.token.delta.effects/items` holds
  (`has(id)`); inherited ones are shifted through the base world actor. Every document is its own restore step now, and
  failures carry the row labels (notification + console).
- "All player characters" = `hasPlayerOwner && type === "character"` or a user's assigned character — the user's world had
  40 player-owned actors, half of them NPCs (hirelings, bastion defenders).
- **Unverified against the v14 source** (no install in the cloud session — check on the dev machine): `keepId` for
  `createEmbeddedDocuments` on an unlinked token's synthetic actor (should route into the ActorDelta); that embedded
  `_id`s in `Combat.create(data, {keepId: true})` are kept; `game.time.advance()` with a negative value; that `Combat#update({round, turn})`
  without `advanceTime` leaves the world time alone; whether core un-expires an effect (`duration.expired`) when the
  clock goes back — the restore writes `duration.expired` itself for the snapshot's effects; whether dnd5e 6's pseudo
  expiries ("out of combat any world-time advance expires them") also fire on a NEGATIVE time change, which would end
  such effects of other actors at the rewind; the v14 `duration.units` names (we don't filter by unit: shifting
  `start.time` of a round-based effect is assumed harmless).

## Current features (keep this list current)

| Feature | id | File | System | Scope | Settings / keybindings (default) |
|---|---|---|---|---|---|
| Ability Score Prominence | `abilityScoreProminence` | `features/ability-score-prominence.js` | dnd5e | user | `abilitySwapScoreAndMod` (off — default dnd5e sheet + Tidy 5e non-classic sheet), `abilityExpandedRollTargets` (off — default sheet only) |
| Spell Effect Auto-Apply | `spellEffectAutoApply` | `features/spell-effect-autoapply.js` (+ `lib/autoapply-list.js`) | dnd5e 5.x/6.x | world | `spellAutoApplyEnabled` (off), `spellAutoApplyAskChoice` (off — several effects → dialog), `spellAutoApplyWhitelist` (curated `CURATED_DEFAULTS` of `lib/autoapply-list.js`; one comma-separated String, edited with a chip widget in the settings window); any item type, never from attack/save/damage/enchant activities; GM quick add `.dt-sea-quickadd` on usage cards + `dnd5e.getItemContextOptions` entry; message flag `autoApplied` |
| Find My Token | `findMyToken` | `features/find-my-token.js` | any | user | `findTokenButton` (off, reload), `findTokenZoom` (1.5; 0 = keep zoom), `findTokenPing` (off); keybinding `findMyToken` (unbound) |
| Movement History reset | `movementHistoryReset` | `features/movement-history-reset.js` | any | world | `movementHistoryResetEachRound` (off) |
| Defeated Tokens | `defeatedTokens` | `features/defeated-tokens.js` | any | world | `defeatedOverlay` (off), `defeatedSendToBack` (off) |
| Dropping to 0 Hit Points | `zeroHitPoints` | `features/zero-hit-points.js` | dnd5e 6.x (5.3 same shapes) | world | `zeroHpEnabled` (off); effect flag `zeroHp` `{mode: "auto" \| "knockedOut"}` on dnd5e's static Unconscious status effect; GM card flag `zeroHp` `{entries: [{actor, token, name, img, massive: {remaining, max} \| null, origin}], origin}`; update options `[MODULE_ID].zeroHp` = `{amount, origin}` (damage, set in `preUpdateActor`) or `{own: true}` (our writes, ignored) |
| Pause Control | `pauseControl` | `features/pause-control.js` | any | world | `pauseUnpauseOnLoad`, `pauseUnpauseOnCombatStart`, `pauseDuringNpcTurns`, `pauseRestoreAfterCombat` (all off) |
| Live Token Drag | `liveTokenDrag` | `features/live-token-drag.js` | any | world | `liveDragEnabled` (off), `liveDragShiftOnly` (off) |
| Stacked Tokens Fan Out | `tokenStackFan` | `features/token-stack-fan.js` (+ `lib/stack-fan-layout.js`) | any | world (computed locally per client) | `stackFanEnabled` (off — the only one in the settings tab; "Configure…" button below it opens the tuning window), in the window (`config: false`): `stackFanTrigger` (`approach` / `rest`, default `approach`), `stackFanDelay` (600 ms, 200–2000, rest only), `stackFanRange` (100 %, 25–300, approach only), `stackFanCurve` (3, 1–6, approach only), `stackFanDistance` (50 %, 50–100 = minimum spacing), `stackFanDuration` (150 ms, 0–1000), `stackFanCount` (off — count badges in `canvas.controls`) — display only, no socket, no writes; layout in `lib/stack-fan-layout.js` |
| File Browser Preview | `filePickerPreview` | `features/file-picker-preview.js` | any | user + world | `filePreviewHover` (off, user), `filePreviewSize` (384, user), `filePreviewTileNames` (off, user), `filePreviewThumbCache` (off, world), `filePreviewThumbMinKB` (250, world) — thumbnails in `modules/<id>/storage/thumbs/` (`persistentStorage: true`) |
| Savage Attacker | `savageAttacker` | `features/savage-attacker.js` | dnd5e | world | `savageAttackerMode` (`off` / `auto` / `button`, default `off`); roll option `[MODULE_ID].savage`; actor flag `savageAttackerTurn` (`<combat>:<round>:<turn>`) |
| Weapon Mastery | `weaponMastery` | `features/weapon-mastery.js` (+ `lib/attack-roll.js`, `lib/rsr-sections.js`, `lib/socket.js`) | dnd5e 5.3/6.x | world | `weaponMasteryEnabled` (off), `weaponMasteryMacro<Mastery>` × 8 (`""` = no macro); effect flag `weaponMastery` `{mastery, source, message, target?}`; attack-message flag `weaponMastery.done.<row>.<mastery>` (true / "requested" / false = undone) + `weaponMastery.undo.<row>.<mastery>` (revert data; row = `t#` or the flag-safe token UUID of a selected token) — once per row, GM Undo in the tray; save-request flag `weaponMasterySave`; attack roll option `[MODULE_ID].weaponMasteryConsume`; socket `{action: "use", messageId}` player → active GM |
| Chat Export by Time Range | `chatExport` | `features/chat-export.js` (+ `lib/attack-roll.js`) | any (dnd5e 5.3/6.x details) | world | `chatExportEnabled` (off), `chatExportPlayers` (off); button `.dt-chat-export` in `#chat-controls .control-buttons` (created for players); dialog: range (hours / days / from–to / all) + format (detailed default / foundry); API `api.exportChat({hours} \| {days} \| {from, to} \| {all: true}, {format})` |
| Token Art Picker (Too Many Tokens) | `tokenArtPicker` | `features/token-art-picker.js` (+ `lib/too-many-tokens.js`, `lib/token-tools.js`) | any (needs TMT Online installed) | world + user | `tokenArtEnabled` (off, world), `tokenArtHudButton` (off, user); keybinding `tokenArtPicker` (unbound); actor flag `tokenArtPool` `{base, files}`; API `api.openTokenArtPicker({tokens, actor})` |
| Token Status Icons | `tokenStatusIcons` | `features/token-status-icons.js` | any | world | `statusOverlayEnabled` (off), `statusOverlayList` (`"dead, unconscious"`, sortable widget in the settings window), `statusIconsDynamicSize` (off), `statusIconsMaxScale` (2), `statusIconsIgnored` (`""`), `statusIconsIgnoredMode` (`small` / `hide`, default `small`) — display only, `refreshToken` hook |
| Token Formations | `tokenFormation` | `features/token-formation.js` (+ `lib/formations.js`, `lib/token-tools.js`) | any | world + user | `formationEnabled` (off, world), `formationHudButton` (off, user), hidden `formationLastOptions` (client; `order` ∈ nearest / largeFirst / largeLast / defenders / attackers — the last two offered only in dnd5e, fallback size); keybinding `tokenFormation` (unbound); API `api.openFormation({tokens})`; `HUD_TOOL.available(tokens)` / `.open(tokens)` for other entry points (Token Action HUD); in-window SVG preview + canvas ghosts 0.8 / arrows / real tokens dimmed to 0.2 (display only) |
| Template Auto-Targeting | `templateTargeting` | `features/template-targeting.js` (+ `lib/area-coverage.js`) | any (dnd5e 6 card targets) | world | `templateTargetEnabled` (off), `templateTargetGridRule` (`half` / `any` / `center`, default `half`), `templateTargetGridlessRule` (same, default `half`), `templateTargetHidden` (off), `templateTargetDefeated` (off); Region marker `flags.<MODULE_ID>.template` via `CONFIG.Region.templateModeConfig.flags` (14.370+, only while on) |
| Emanations in Token Size | `emanationTokenSize` | `features/emanation-token-size.js` | any (caster: dnd5e 6) | world | `emanationTokenSize` (off — 1×1 emanation bases on a token take its size + attachment, `preCreateRegion` / `dnd5e.createMeasuredTemplate`), `emanationSelfOnCaster` (off — dnd5e 6 self-range emanations snap to the caster) |
| Attack Targets on RSReforged Cards | `rsrAttackTargets` | `features/rsr-attack-targets.js` (+ `lib/rsr-sections.js`) | dnd5e 6.x + RSReforged 6 | world | `rsrAttackTargetsEnabled` (off) |
| Token Action HUD Layer | `tahLayer` | `features/tah-layer.js` | any (Token Action HUD Core 2.1.2) | world | `tahLayerFix` (off), `tahLayerZIndex` (50) |
| Token Tools in Token Action HUD | `tahTokenTools` | `features/tah-token-tools.js` (+ `lib/token-tools.js` `registeredTools`, tool `available`/`open`) | any (Token Action HUD Core 2.1.2) | world | `tahTokenTools` (`off` / `gm` / `all`, default `off`); actions `dt-tool-<toolId>` in TAH group `{id: "token", type: "system"}` (Utility → Token); no group of our own |
| Token Action HUD Position | `tahPosition` | `features/tah-position.js` | any (Token Action HUD Core 2.1.2) | world + user | `tahPositionAnchor` (off, world), hidden `tahPositionAnchorData` (user: `{top, left, h, v, dx, dy, vw, vh}`) — display only, TAH's position flag is never written |
| Combat Snapshots | `combatSnapshot` | `features/combat-snapshot.js` (+ `lib/snapshot-diff.js`) | any (friendly labels for dnd5e paths) | world | `combatSnapshotEnabled` (off — entries *Save combat snapshot* / *Combat snapshots…* in the Combat Tracker's encounter menu ⋮, GM only, no reload); storage: world compendium `world.dt-combat-snapshots` (JournalEntry, one entry per snapshot, `flags.<id>.meta` + `flags.<id>.snapshot` = JSON string); hidden `combatSnapshotData` (world) = 1.11.0 storage, migrated into the pack and emptied; API `api.saveCombatSnapshot(combat, {name, includePCs = true})`, `api.openCombatSnapshots()` |
