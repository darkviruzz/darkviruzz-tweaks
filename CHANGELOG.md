# Changelog

All notable changes to **Darkviruzz Tweaks & QoL**. The release workflow publishes the
section of the released version as the GitHub release notes, so write entries for players
and GMs, not for developers.

## [1.14.4] — 2026-12-04

### Changed
- **Stacked Tokens Fan Out: stacks stay put while you drag.** While you drag a selection or target
  rectangle, measure with the ruler, pan with the right mouse button or drag a token, every stack stays
  as it is — fanned-out stacks stay fanned out, closed ones stay closed — until you let go. The rectangle
  selects the tokens where you see them, so fanned-out tokens can be selected with it. Dragging a token
  no longer folds the other stacks; only the stack the dragged token belongs to still snaps back.

## [1.14.3] — 2026-12-04

### Fixed
- **Stacked Tokens Fan Out: Medium tokens under a Large or Huge creature, every time.** When both tokens
  had the same sort value (copied tokens, tokens created by modules or macros), whether they counted as a
  stack was a coin toss — so a Large creature on top of a Medium one sometimes didn't fan out and the Medium
  one couldn't be selected. Foundry draws the token hovered or selected last on top in that case, so they now
  always count as a stack, and the token that stays in place is the one you actually see on top.
- **Stacked Tokens Fan Out: big creatures hidden under several small ones.** A Large or Huge creature
  mostly covered by Medium tokens in front of it now forms a stack with them and comes out from under them.
  In stacks of different sizes every token keeps at least half of itself visible after fanning out (before,
  e.g. the middle one of nine Medium tokens behind a Huge creature was mostly covered by its neighbours).
  Stacks of equal tokens keep their compact rings.

## [1.14.2] — 2026-12-04

### Fixed
- **Stacked Tokens Fan Out: big piles of tokens are reachable again.** Many tokens lying exactly on
  top of each other used to spread into one huge ring with an empty space in the middle; crossing that
  space folded the stack back before the mouse reached the ring. They now form compact rings around the
  top token (6 on the first ring, 12 on the second …), and an open stack stays open while the mouse is
  anywhere within its outline, also between its tokens.
- **Stacked Tokens Fan Out: tokens under Huge creatures.** A token under a 3×3 (or bigger) creature
  could stay hidden in its corners, because the distance was measured from the centre. It now comes out
  of the big creature's square far enough to be clicked, also diagonally.

## [1.14.1] — 2026-12-04

### Fixed
- **Stacked Tokens Fan Out: Medium tokens under a Large creature.** Tokens lying in the squares of a
  bigger creature that stands on top of them weren't recognised as a stack (their centres are too far
  from the big one's centre), so nothing fanned out even though they were completely hidden. A smaller
  token now counts as stacked whenever it is mostly hidden under a bigger one, and fans out from under
  it, each towards its own side.

### Changed
- **Stacked Tokens Fan Out: the approach range starts at the tokens you see.** It used to be measured
  from where the tokens would be once fanned out, so on that side the stack started opening too early.
  Now it is measured from the tokens' real places. As soon as the mouse touches one of the stack's
  tokens, the stack opens completely and stays open while the mouse is over the stack or its fanned-out
  tokens, so a token never slides back from under the mouse.

## [1.14.0] — 2026-12-04

### Changed
- **Stacked Tokens Fan Out: tokens move in the direction in which they lie.** A token lying up-left
  of the top token now moves further up-left instead of jumping to the right; a column of tokens
  fans out along the column, in order. Tokens lying exactly on top of each other go into free
  directions. Nearby tokens that aren't part of the stack are avoided where possible (only tokens
  you can see, so hidden tokens are never given away), and a smaller token under a bigger one comes
  out from under it far enough to be clicked.
- **Stacked Tokens Fan Out: *Distance* is now the minimum gap** between the fanned tokens, 50–100 %
  of their size (default 50 %). Tokens that already lie that far apart stay where they are; stored
  values below 50 % act as 50 %.
- **Stacked Tokens Fan Out: "the mouse approaches" is the default trigger.**
- **Stacked Tokens Fan Out: settings in their own window.** Only the switch stays in the module
  settings; *Configure…* below it opens a small window with all other settings. **Apply** saves
  them and keeps the window open, so you can try them on the canvas right away. Settings the chosen
  trigger doesn't use are greyed out.

### Added
- **Stacked Tokens Fan Out: approach curve** (default 3): 1 = the stack opens evenly as the mouse
  comes closer; higher = it stays closed longer and opens late and quickly, close to the stack.

## [1.13.0] — 2026-12-04

### Changed
- **Stacked Tokens Fan Out: folds back smoothly.** A fanned-out stack now slides back together
  with the same movement it opened with instead of jumping back when the mouse leaves it. Move
  the mouse back in while it folds and it opens again at once. (Dragging or moving a token, or
  opening the Token HUD, still puts it back at once.)

### Added
- **Stacked Tokens Fan Out: animation duration** (default 150 ms, 0 = at once) for opening and
  folding.
- **Stacked Tokens Fan Out: "the mouse approaches" trigger** — like the magnification of the macOS
  Dock: the closer the mouse comes to a stack, the further it opens, fully once the mouse is over
  it; no delay. *Approach range* sets where it starts (default one token width). The default stays
  "the mouse rests on the stack".
- **Stacked Tokens Fan Out: number of stacked tokens** (off by default): a small badge on every
  stack shows how many tokens it holds and fades out while the stack is fanned out. Only tokens
  you can see are counted.

## [1.12.0] — 2026-11-22

### Added
- **Spell Effect Auto-Apply: a clear list in the settings.** The comma-separated text field is now a
  list of entries grouped into Spells (by level), Features, Items and "Not found in this world". Each
  entry shows whether it can fire in this world (hover for the reason, e.g. *Hunter's Mark: never
  fires — range 90 ft*); × removes it. An add field suggests matching items from your world's actors,
  and **Suggestions** adds the curated defaults one by one or all at once. The setting is still stored
  as the same text, so existing lists keep working.
- **Spell Effect Auto-Apply: quick add.** When the GM sees a usage card of a spell, feature or item
  that isn't on the list but could auto-apply, the card shows a small "Auto-apply … in future" button.
  dnd5e's item context menu on actor sheets has "Auto-apply on self-use: add / remove" too.
- **Spell Effect Auto-Apply: choices.** New setting *Ask When Several Effects* (off by default): items
  offering several effects (Guidance, Resistance, Enhance Ability, Protection from Energy) ask the
  user which one to apply.
- **Spell Effect Auto-Apply: curated defaults** for new worlds: 35 self-buff spells, 4 choice spells,
  12 features (Rage, Draconic Flight, Innate Sorcery, Monk's Focus …) and 9 items (potions, Winged
  Boots, Wings of Flying, Cloak of the Bat). Existing worlds keep their list and find these under
  Suggestions.
- **Token Tools in Token Action HUD** (off by default): the token tools of this module — Token Art
  Picker and Token Formations — appear as actions in Token Action HUD (Utility tab → Token group, next
  to Make Invisible / Add to Combat) for the selected tokens, only where the tool can be used. Choose
  who gets them: GMs and Assistant GMs, or everyone (players for their own tokens). If your layout has
  no Token group, unlock the HUD and add them with "+".
- **Token Action HUD Position** (off by default): Token Action HUD remembers the nearest screen edges
  instead of the top-left corner. A HUD placed at the bottom (e.g. above the macro bar) stays there at
  any resolution and on other computers; a window that is too small pushes it into view only for the
  moment — enlarge the window and it returns to its place.
- **Stacked Tokens Fan Out** (off by default): when the mouse rests on tokens lying on top of each
  other, the stack spreads apart a little — only on that person's screen — so every token of it can be
  clicked, selected or targeted. The token under the mouse never moves, so waiting and then clicking
  always picks the token you were pointing at; the others move 30 % of their size away (adjustable),
  evenly spread. The stack folds back when the mouse leaves it, a token is dragged or moved, or the
  Token HUD opens. Display only: nothing is moved for real and nothing is sent to other players.
- **Emanations in Token Size** (off by default): an emanation (an aura such as *Spirit Guardians*)
  drawn with the Region tool or placed from a spell on a token now takes that token's size and shape
  and follows it — even if the token wasn't highlighted at the click or isn't yours (only tokens you
  can see count). Fixes too-small auras of Large and bigger creatures. Stationary D&D 5e templates get
  the size but stay where they are.
- **Self-Range Emanations on the Caster** (D&D 5e 6, off by default): emanations of activities with
  range *Self* always go onto the caster's token, in its size, wherever you click — unless you click
  on another token.
- **Token Formations: preview picture in the window.** It shows where every token stands now (faint),
  its new place (with its image or initial), an arrow in between, the front, and in red the places a
  wall blocks.
- **Token Formations: "Defenders in front" and "Attackers in front"** (dnd5e). Defenders: highest AC in
  front. Attackers: melee attackers first, ordered by the attack bonus of their primary attack, then
  reach weapons, then ranged attackers at the back.
- **Dropping to 0 Hit Points** (dnd5e, off by default): a character or NPC that drops to 0 HP is
  automatically Unconscious — in and out of combat — and the GM gets a whispered card to decide:
  **Dead** (Dead status as a full-token overlay, defeated in the Combat Tracker) or **Knocked out**
  (1 HP, Unconscious for 1 hour = a Short Rest, ending early when it regains any HP), plus **Reset**
  for a misclick. Creatures dropped by the same attack (e.g. a Fireball) share one card with an
  **All dead** button, and the card points out massive damage ("dead by the rules"). Unconscious ends
  again by itself when the creature is healed.

### Changed
- **Spell Effect Auto-Apply now works for features and items, not only spells** — Rage, Draconic
  Flight or a Potion of Flying on the list now actually apply.
- **Token Formations: the canvas preview is easier to see.** While the window is open the real tokens
  fade to 20 % (only on your screen), the new places are shown at 80 %, and thin outlined arrows lead
  from each token to its place.
- **Token Formations: identical creatures no longer swap places.** With "larger creatures first /
  last" (and the new orders), creatures of the same rank and size each take the nearest free place in
  their rank, and they never cross each other's paths.

### Fixed
- **Spell Effect Auto-Apply never debuffs the user:** effects of attack, save and damage activities
  (Color Spray, the Smites, Shocking Grasp …) are never auto-applied, even when their range is Self
  and the name is on the list.
- **Token Formations: tokens next to the map stay there.** Tokens standing in the padding around the
  map are no longer pulled onto the map; only places outside the whole canvas are refused, the same
  limit Foundry uses for token movement.

## [1.11.3] — 2026-11-17

### Fixed
- **Combat Snapshots: restoring could fail with "id … does not exist in the EmbeddedCollection".**
  Keeping the other actors' effect durations tried to change effects that unlinked tokens only
  inherit from their actor; those are now adjusted on the actor itself. A failing step no longer
  stops the remaining adjustments, and the error message names what failed.

## [1.11.2] — 2026-11-17

### Fixed
- **Combat Snapshots no longer list changes that are only re-saving:** a description whose text is the
  same but whose formatting changed (Foundry's text editor wraps text in paragraphs, reorders
  markup), and empty fields Foundry adds when an item is saved again. Real text changes still show.

## [1.11.1] — 2026-11-17

### Fixed
- **Combat Snapshots listed hundreds of differences that weren't there** — two lines for almost every
  item (`flags.dnd5e.riders`), caused by a leftover marker D&D 5e keeps in item data. They are gone.
- **Snapshots no longer slow down logging in:** they were stored in a world setting, which every
  player downloads at login (several MB per snapshot). They now live in a world compendium
  *Combat Snapshots*, loaded only when the GM opens it. Snapshots saved with 1.11.0 move there
  automatically.
- *Include all player characters* now means player characters only — not every NPC a player owns
  (hirelings, bastion defenders).

## [1.11.0] — 2026-11-17

### Added
- **Combat Snapshots** (any system): before you use the world for something else, save the running
  fight from the Combat Tracker's ⋮ menu. Later the snapshot shows everything that changed — HP,
  spell slots, used items, effects that ran out, moved tokens, missing combatants, the world time —
  and you tick what to put back. The world time goes back to the fight's time, while everybody
  else's effects keep their remaining duration; missing things come back with their old IDs, so
  concentration and other links keep working. Saving changes nothing. Snapshots can be exported and
  imported as files. GM only, off by default.

## [1.10.1] — 2026-11-12

### Fixed
- **Template Auto-Targeting now also works for templates you draw yourself** with the Region tool's
  *Measured Template Mode*. Until now only templates placed from a spell's or feature's chat card
  were recognised, because Foundry doesn't mark hand-drawn templates as templates. Needs Foundry
  14.370 or newer; on older versions only chat-card templates are recognised, as before.

## [1.10.0] — 2026-11-06

### Added
- **Template Auto-Targeting** (any system; chat cards with D&D 5e 6): place a template and every
  creature in its area becomes your target. On square and hex grids by the DMG 2024 rule (a square
  counts if the area covers at least half of it; a creature is in the area if one of its squares
  counts — Large creatures have 4, Huge ones 9). On gridless maps the creature's base is split into
  5-foot sections and the same rule applies per section, so big creatures are neither hit by a mere
  graze nor only when their centre is inside. Emanations leave out the creature they come from.
  With D&D 5e 6 the spell's chat card gets the targets too, so *Roll Save* and damage use them.
  Xanathar's "any part" rule and a centre rule are selectable. Off by default.

## [1.9.1] — 2026-11-06

### Fixed
- **All texts of the module showed as raw keys** (`DT.Settings.…`, `DT.Categories.…`) — in the
  settings window, dialogs and buttons, in English and German. A few entries of the language files
  (Chat Export, Token Formations) were structured in a way Foundry can't read, and Foundry then
  ignores the whole language file. Affected 1.8.0 and 1.9.0; nothing in your world or settings was
  changed, only the display.

## [1.9.0] — 2026-11-06

### Added
- **Token Status Icons** (any system, GM): clearer condition icons on tokens — only the display
  changes, nothing in the world.
  - **Large Overlay by Priority**: chosen conditions are shown as the big picture across the token,
    even when set from the Token HUD. Default list *Dead*, *Unconscious*; the first active one wins
    (a dead creature shows *Dead*, not *Unconscious*). You sort the list by drag & drop right in the
    settings window and add any condition of your system. The big one isn't repeated as a small icon.
  - **Larger Status Icons When There Are Few**: one or two icons at double size on a Medium token,
    getting smaller with more icons, never below Foundry's normal size (maximum adjustable).
  - **Ignored effects** (e.g. *Bloodied*, *Concentrating*): don't make the other icons smaller —
    either shown at normal size or hidden on the token.
- **Token Formations** (any system): select several tokens and arrange them as a **block**
  (rows, as square as possible, width adjustable — also a line or a column), a **hex** honeycomb,
  a **ring** or a random **crowd** without overlap. Sliders for spacing (0.5 = crowded, 1 =
  touching, up to 5; larger creatures keep more distance) and facing; who goes where (least
  movement, or larger creatures in the middle / outside). A live preview on the canvas shows every
  new place; places behind walls are skipped. Made for gridless maps; on grids optionally snapped.
  Open it from the Token HUD, a keybinding or a macro. Off by default.
- **Token Tools in the Token HUD**: the Token HUD shows only the tools that apply — one tool gets its
  own button, several share one *Token Tools* button with a small menu (Formation, Token Art Picker).
- **Attack Targets on RSReforged Cards** (D&D 5e 6, GM): with RSReforged, attack cards showed no
  target — dnd5e 6 lists the targets of an attack only on its own attack card, which RSReforged
  hides (saves like *Stunning Strike* show them on the usage card, that's why those did). This
  puts dnd5e's target row — name, AC and hit/miss for the GM — back into RSReforged's attack part.
  Off by default.
- **Token Action HUD Layer** (any system, GM): keeps *Token Action HUD* above the docked interface —
  it used to slip behind the Carousel combat tracker after a right-click on one of its groups until
  the next reload. Off by default.

### Changed
- **Chat Export by Time Range** now writes a **detailed** log by default: item and activity of every
  card, every roll with its d20s (advantage, critical, natural 1), damage per type and in total,
  targets with AC and hit/miss, save DCs with success/failure, offered effects, whispers. The old
  export left dnd5e 6 cards empty. Foundry's compact format can still be chosen, and there is a new
  range **whole chat log**.
- **Token Art Picker**: its Token HUD button is now part of the Token Tools (same option).

## [1.8.0] — 2026-10-25

### Added
- **Live Token Drag** (any system, GM): while a token is being dragged, everyone sees it
  follow the mouse in real time, smoothly. Replaces the unmaintained *Live Drag* module by
  Anyndel — **disable Live Drag** when you switch this on. Compared to Live Drag:
  - the token no longer turns **invisible** for the person dragging it when it is dropped on
    its own square or the drag is cancelled;
  - a drag that ends without a move (cancelled with a right-click, dropped on the same spot,
    refused move) **glides back** for everyone instead of staying at its last position;
  - when a token is dropped, the others no longer see it walk its path a second time;
  - **hidden tokens** are only shown to GMs, and holding **Alt** when you start a drag keeps
    that drag private (like Foundry's ruler);
  - optional **Shift-only** mode: a drag is shown live once Shift is pressed during it;
  - doesn't need *socketlib* or *libWrapper*.

  Off by default. If live drags don't show up right after updating, relaunch the world once.
- **File Browser Preview** (any system): see images in Foundry's File Browser without
  clicking them — a replacement for the *Asset Preview* module, which only previews on click
  (**disable Asset Preview** when you switch these on). Three options, all off by default:
  - **File Browser: Preview on Hover** (per player) — rest the mouse on an image in the List or
    Thumbnails view to see it beside the browser, with its size in pixels, its file size and,
    in the Tile Browser, how many grid squares it covers at the Asset Grid Size. The first
    preview appears after about a second; going on from image to image, the next ones follow
    almost at once. Preview size per player: 256, 384 or 512 px (**File Browser: Preview Size**,
    default 384 px).
  - **File Browser: Cache Thumbnails of Large Images** (GM) — the first preview of a large
    image saves a thumbnail (max. 512 px) in the module's storage folder; from then on
    everyone sees that thumbnail instead of downloading the full image again. Made by users
    who may upload files; adjustable size threshold (**File Browser: Thumbnail Threshold (KB)**,
    default 250 KB). Images up to 512 px or up to the threshold are always shown as they are.
  - **File Browser: File Names in Tiles View** (per player).

  Dragging files from the File Browser onto the canvas works exactly as before.
- **Token Art Picker (Too Many Tokens)** (any system): pick token images from the
  *Too Many Tokens – Online* collection in a gallery with a large preview — a replacement for
  that module's "Get Too Many Tokens For Selected Tokens" macro. The creature is guessed from
  the token/actor, variants can be filtered by attributes (Human, Female, Melee, Forest …),
  and the chosen images go to the selected tokens (several images are spread randomly), the
  prototype token and/or the actor portrait. Optional **wildcard**: every newly placed token
  of the actor gets a random image from your selection. Old Too Many Tokens wildcards are
  recognised and can be converted. Open it from the actor's context menu in the Actors
  sidebar, an optional Token HUD button, a keybinding or a macro. *Too Many Tokens – Online*
  must stay installed (it may be deactivated). Off by default.
- **Savage Attacker** (D&D 5e, GM): automates the 2024 feat. *Automatic*: the first weapon
  damage roll of each turn — also on other creatures' turns, so opportunity attacks count —
  rolls the weapon dice twice and keeps the higher result (Dice So Nice shows both, a note on
  the card shows both totals); a known miss doesn't use up the turn. Every other weapon damage
  card gets a **Savage Attacker** button for the GM and the owners, so the GM can decide which
  hit was the first. *Button only* mode is available too. Off by default.
- **Weapon Mastery** (D&D 5e, GM): makes the 2024 weapon masteries usable from the attack card.
  Every attack card with a mastery gets one line — "Weapon Mastery:", the mastery's rule link and
  a button that **carries it out on click** (masteries are optional, nothing happens by itself):
  **Graze** damage on a miss; on a hit **Topple** (Constitution save rolled by the GM for
  monsters and by the players for their own characters, Prone on a failure), **Push** 10 ft away
  from the attacker (grid and walls respected), and **Sap**, **Slow** and **Vex** as effects that
  end on their own at the right turn and are used up by the next attack. **Cleave** and **Nick**
  only show their rule. Players see just that line; their click is applied by the GM's client
  (Vex, on their own character, directly), and targets whose hit is unknown are left to the GM.
  The GM also gets a tray like dnd5e's damage and effect trays: each target's hit or miss (click
  to correct it), the targets of the attack or the selected tokens, Apply per target — and it
  folds up after applying. Each mastery is applied **once per target**: clicking again (also a
  player clicking several times) does nothing, and the GM gets **Undo** per target to take it back
  (effect, Prone, Graze damage, push or save request) and apply it again if needed. Optionally
  every mastery can run a **macro** of your choice. Works with RSReforged one-click attacks. Off
  by default.
- **Chat Export by Time Range** (any system, GM): a second button next to Foundry's chat export
  saves only the messages of the **last hours**, the **last days** or **from day … to day …** —
  e.g. the last session — as a text file in Foundry's own export format. The dialog shows how many
  messages the range holds. Optionally players get the button too and export only what they can
  see. Macros can call it as `api.exportChat({ hours: 5 })`. Off by default.

## [1.7.0] — 2026-10-13

### Added
- **Pause Control** (any system, GM): automatic pausing and unpausing, replacing the
  unmaintained *Koboldworks – Pause Control* module — **disable Koboldworks** when you switch
  these on. Four options, all off by default:
  - **Unpause When World Loads**
  - **Unpause When Combat Starts**
  - **Pause During NPC Turns** — pauses on turns of combatants without a player owner and
    unpauses on player turns. (Koboldworks' version of this has been broken since Foundry v13.)
  - **Restore Pause State After Combat**

## [1.6.0] — 2026-10-13

### Added
- **Find My Token** (any system, per player): jump to your own token — pan **and zoom** to
  it, select it, optionally ping it for the table. Use a keybinding (assign it under
  Configure Controls) and/or a crosshair button in the Token toolbar.
- **Reset Movement History Each Round** (any system, GM): a safety net that clears all
  combatants' movement history whenever a combat round advances, in case Foundry's own
  turn-start clearing didn't run.
- **Defeated Tokens** (any system, GM): show "Dead" as a big full-token overlay even when set
  via the Token HUD, and move defeated tokens behind the others so they don't get selected by
  accident — their order is restored when they're revived.

All new options are **off by default**.

### Fixed
- **Spell Effect Auto-Apply works with dnd5e 6.0.** dnd5e 6 changed where targets are stored
  and how effects are applied; the feature now supports both dnd5e 5.x and 6.x. Most
  importantly, a *Touch* spell cast on an **ally** is no longer mistaken for a self-cast on
  dnd5e 6 (which would have put e.g. Mage Armor on the caster).
- **Spell Effect Auto-Apply no longer applies every variant of a multi-effect spell.** It now
  only acts when the spell offers exactly one effect; spells with several effects to choose
  from are left to the player, just like dnd5e's own tray.
- **Tidy 5e sheet:** the "Mod" label and the modifier tooltip are now translated (the tooltip
  previously always fell back to English).

### Changed
- Spell Effect Auto-Apply now hands the effect to dnd5e's own chat-tray code instead of a
  re-implementation, so the result always matches pressing **apply** in your dnd5e version.
- The "automatically applied" banner also shows when the effect tray itself isn't displayed
  (players on dnd5e 6).

### Under the hood
- One broken feature can no longer stop the other features from loading.
- New automated checks (`npm run validate`) run on every pull request and before every
  release: manifest consistency, translations (en/de keys and placeholders), "every feature
  off by default", documentation of every setting.
- Releases are now cut only by the release workflow from `module.json` + this changelog;
  GitHub Actions updated to Node 24.

## Earlier versions

See the [GitHub releases](https://github.com/darkviruzz/darkviruzz-tweaks/releases) for
1.0.0 – 1.5.1.
