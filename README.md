# Darkviruzz Tweaks & QoL

A personal collection of quality-of-life tweaks for our gaming table, packaged as one
[Foundry VTT](https://foundryvtt.com/) module. Every feature is **individually
toggleable** and **off by default** — the module changes nothing until you opt in.

| | |
|---|---|
| **Foundry VTT** | v14+ |
| **System** | dnd5e 5.x / 6.x (D&D 2024) for system-specific features; the other features are system-agnostic |

All settings live under **Game Settings → Configure Settings → Darkviruzz Tweaks & QoL**,
grouped by feature.

## Installation (manifest URL)

In Foundry: **Add-on Modules → Install Module**, then paste:

```
https://github.com/darkviruzz/darkviruzz-tweaks/releases/latest/download/module.json
```

This always points to the latest release, so Foundry also offers updates automatically.

---

## Features

### 1. Ability Score Prominence  ·  *dnd5e · per-user*

Changes how ability scores are shown on dnd5e actor sheets. By default the sheet shows the
**modifier** large and the **score** as a small pill; this feature can flip that.

**How it works:** the prominence swap is purely presentational — on each actor-sheet render
it toggles a `.dt-asp-swap` class on the sheet root and CSS does the rest (it cascades
whenever the abilities mount, so it doesn't depend on render timing). The click-to-roll
setting attaches handlers to the score and modifier; it only applies to the static
(non-editable) display, so it never interferes with editing a value or opening the ability
config. Rolls use `actor.rollAbilityCheck({ ability })`.

**Supported sheets:** the **default dnd5e** actor sheet, and the **Tidy 5e Character Sheet**
(the non-classic / "Quadrone" sheet from the
[tidy5e-sheet](https://github.com/kgar/foundry-vtt-tidy-5e-sheets) module). On the default
sheet the score is reordered directly under the ability name; on the Tidy sheet the score is
enlarged and the modifier shrunk in place (keeping Tidy's badge layout). The Tidy **classic**
sheet uses a different DOM and is not affected. Click-to-roll only applies to the default
sheet (Tidy already makes the modifier a roll button).

| Setting | Default | Effect |
|---|---|---|
| **Show Ability Score Large** | off | Makes the score the large, prominent number and the modifier small. On the default sheet the score also moves directly under the ability name. Works on the default dnd5e sheet and the Tidy 5e Character Sheet. |
| **Click Score / Modifier to Roll** | off | Lets you roll an ability check by clicking the score or modifier (in addition to the ability name). Default dnd5e sheet only. |

> Sizes are conservative (the tiles use fixed-size shield / badge backgrounds) — adjust
> `styles/ability-score-prominence.css` if your theme needs different sizing. Other alternate
> sheet modules use a different DOM and may not be affected.


### 2. Spell Effect Auto-Apply  ·  *dnd5e · world (GM)*

Applies the Active Effect of a spell, feature or item you use **on yourself** automatically,
so nobody has to press **apply** on the chat card. Typical cases: *Mage Armor*, *Rage*, a
*Potion of Flying*.

**Why the click exists in the first place:** the chat card's effect tray is a GM tool. In
dnd5e 5.x only the GM sees it for spell effects; in dnd5e 6.x players see it only if the GM
enables dnd5e's player effects-tray setting (`allowPlayerEffectsTray`, off by default) — and
even then someone still has to click **apply**. That's why the GM ends up clicking apply for
someone else's Mage Armor.

**How it works:** the module listens to dnd5e's `dnd5e.postUseActivity` hook, which fires on
the acting user's own client. When all of the conditions below hold, it hands the effect to
**dnd5e's own chat-tray code** — the same code the apply button runs, in whichever dnd5e
version (5.x or 6.x) is installed — so the result is identical: same origin, same
concentration link, and using it again **refreshes** the existing effect instead of stacking a
second copy.

**The chat card** is adjusted to match. Using a Self/Touch activity without targeting anything
normally leaves dnd5e's target list empty, so the card's effect tray falls back to reading
your canvas selection and shows *"No Tokens Selected"*. This feature records your actor as the
target, so the card lists it properly, and adds an **"Automatically applied to …"** banner
(above the tray, or at the end of the card when the tray isn't shown to you). The banner is
re-checked against the actor's live effects every time the card renders, so it disappears on
its own if the effect is later removed — it never claims something is applied when it isn't.

An effect is auto-applied only when **all** of these are true:

1. the feature is enabled,
2. the item's name is on the list (case-insensitive) — spells, features (e.g. *Rage*) and
   items (e.g. potions) alike,
3. the activity is **not** an attack, save, damage or enchant activity. Their effects are meant
   for the creature that is hit (*Color Spray* → Blinded, the Smites, *Shocking Grasp* …) or
   for an item, even when the range says Self — so they are never put on the user,
4. the activity's **range is Self or Touch**,
5. **you are the target** — implicit for Self; for Touch this means either nothing was
   targeted, or your own token was the only target,
6. the acting user **owns** the actor (dnd5e refuses effect application otherwise, and this
   feature does not try to work around that),
7. the activity offers **exactly one** effect — or several and **Ask When Several Effects** is
   on: then a small dialog asks which one to apply (*Apply nothing* / closing it applies
   nothing). Without that setting, items offering a choice (*Guidance*: one effect per skill)
   are left to the chat card as before.

Anything else — a Touch spell aimed at an ally, a ranged spell, an item not on the list —
behaves exactly as before and still waits for a manual apply.

**The list in the settings window** shows every entry as a chip, grouped into *Spells* (sorted
by level), *Features*, *Items* and *Not found in this world*. The group and a status come from
the items on the world's actors with that name; hover a chip for details:

- **ok** (check mark) — a Self/Touch activity offers exactly one effect.
- **choice of N** — the activities offer several effects; works only with *Ask When Several
  Effects* (otherwise shown as a warning).
- **never fires** (red), with the reason: no Self or Touch activity offers an effect (e.g.
  *Hunter's Mark*: range 90 ft — its effect marks the enemy, so it doesn't belong on the list);
  only attack/save/damage activities carry the effects; or no activity references an effect at
  all. Such entries are kept until you remove them — the feature simply never fires for them.
- **unknown** (question mark, dashed) — no actor in this world has an item of that name (still allowed, e.g. for later).

× removes an entry. The add field suggests names of items on the world's actors (player
characters first) that can auto-apply and aren't listed yet; Enter or **Add** adds it, and a
comma-separated paste adds several. **Suggestions** lists the curated defaults below that are
not on the list yet — click one, or **Add all suggestions**. Saving still goes through the
normal **Save Changes** button; the setting itself stays one comma-separated text, so lists
from older versions keep working.

**Quick add for the GM:** when a spell, feature or item that isn't on the list is used through a
Self/Touch activity that offers an effect, its chat card shows a small **Auto-apply "…" in
future** button (GM only, while the feature is on). One click puts the name on the list. On
dnd5e's own actor sheets the item context menu (right-click) also has **Auto-apply on self-use:
add / remove** for items with such an activity.

**Curated defaults** — the default list for worlds that never saved the setting, and the
content of **Suggestions** (each checked against the dnd5e 6.0.6 SRD and the PHB/DMG modules:
a Self/Touch activity offering exactly one effect, except the choices):

- **Spells:** Mage Armor, Shield, Longstrider, Jump, Darkvision, See Invisibility,
  Invisibility, Greater Invisibility, Fly, Gaseous Form, Spider Climb, Barkskin, Stoneskin,
  Tongues, Comprehend Languages, Speak with Animals, Detect Magic, Detect Evil and Good,
  Detect Poison and Disease, Disguise Self, Alter Self, Divine Favor, Heroism, Protection from
  Evil and Good, Protection from Poison, Pass without Trace, Death Ward, Freedom of Movement,
  Nondetection, True Seeing, Mind Blank, Foresight, Glibness, Etherealness, Fount of Moonlight
- **Choices** (need *Ask When Several Effects*): Guidance, Resistance, Enhance Ability,
  Protection from Energy
- **Features:** Rage, Draconic Flight, Innate Sorcery, Monk's Focus, Large Form, Stonecunning,
  Nature's Veil, Dragon Wings, Superior Defense, Cunning Action, Defensive Duelist, Peerless
  Athlete
- **Items:** Potion of Flying, Potion of Invisibility, Potion of Greater Invisibility, Potion of
  Invulnerability, Potion of Water Breathing, Potion of Climbing, Winged Boots, Wings of
  Flying, Cloak of the Bat

| Setting | Default | Effect |
|---|---|---|
| **Auto-Apply Self-Use Effects** | off | Master switch for the feature (also for the quick-add button and the context-menu entry). |
| **Ask When Several Effects** | off | Items offering several effects ask the user which one to apply instead of being skipped. |
| **Auto-Apply List** | the curated defaults above | The names allowed to auto-apply, edited with the list widget (stored as one comma-separated text). |

> Names are matched against the item's name **as it appears on the character sheet**, so if
> your world uses translated compendium items, put the translated name in the list. The range
> check is deliberately based on *range*, not target type: the 2024 *Mage Armor* is
> `range: touch` with target type `willing`, so a target-type check would never match it.


### 3. Find My Token  ·  *any system · per-user*

Jump to your own token on big maps — pan **and zoom** to it, select it, and optionally ping
it so the whole table sees where it is.

**How it works:** for players the target is their assigned character's token on the viewed
scene (else a selected token, else the first token they own; hidden tokens are skipped); for
the GM it is the selected token. The view pans and zooms there (`canvas.animatePan`), the
token gets selected, and with the ping option a normal Foundry ping is placed on it. Use it
via a keybinding or a toolbar button:

| Setting / control | Default | Effect |
|---|---|---|
| **Find My Token** (keybinding) | unbound | Assign a key under **Configure Controls → Darkviruzz Tweaks & QoL**. |
| **Show "Find My Token" Button** | off | Adds a crosshair button to the Token controls toolbar (requires a reload). |
| **Find My Token: Zoom Level** | 1.5 | Zoom applied when jumping; `0` keeps your current zoom and only pans. |
| **Find My Token: Ping** | off | Also ping the token after jumping (pings are visible to everyone). |

> Foundry's own **Tab** key also helps: its first press pans to your selected token or your
> character's token and selects it — but it doesn't zoom or ping, and further presses cycle
> through every token you can see.

### 4. Movement History  ·  *any system · world (GM)*

A safety net that clears the combat movement history (what the ruler's movement measurement
counts) at the start of every round.

**How it works:** Foundry records movement for combatants while a combat is running, and
normally clears it itself from its turn events — since v14 at **every turn start for all
combatants**. Those turn events only run while a GM is connected, only when the combat moves
forward, and not when a module advances the combat without them. If you see movement from
earlier rounds still counted, enable this option: whenever a combat's round advances
(not when rewinding), the connected GM's client clears the movement history of all
combatants (`Combat#clearMovementHistories`).

| Setting | Default | Effect |
|---|---|---|
| **Reset Movement History Each Round** | off | Clear all combatants' movement history whenever a round advances. Needs a GM to be connected. |

> Manual alternative built into Foundry: the Combat Tracker's **Clear Movement Histories**
> button and the per-combatant context-menu entry.

### 5. Defeated Tokens  ·  *any system · world (GM)*

Make dead tokens obvious and keep them out of the way.

**How it works:** Foundry only draws the defeated status ("Dead") as a big full-token overlay
when it is created that way — marking a combatant defeated in the Combat Tracker does, a plain
click on "Dead" in the Token HUD doesn't. When a defeated-status effect appears, the GM's
client (a) turns it into a full-token overlay and/or (b) moves the token's stacking order
behind every other token on the scene at the same elevation — so it no longer covers living
tokens or catches clicks meant for them. The previous order is remembered and restored when
the defeated status is removed (e.g. the creature is revived).

| Setting | Default | Effect |
|---|---|---|
| **Show Defeated as Full-Token Overlay** | off | Always show the defeated status as a full-token overlay. |
| **Send Defeated Tokens to the Back** | off | Move defeated tokens behind all other tokens (restored when revived). |

> dnd5e 6 has its own option to apply *Unconscious*/*Dead* automatically at 0 HP during
> combat (system setting `autoApplyDowned` in dnd5e's combat settings, off by default); its
> "Dead" effect already uses the overlay and works together with this feature.

### 6. Dropping to 0 Hit Points  ·  *dnd5e · world (GM)*

The D&D 2024 rules for 0 HP, with the decision left to the GM: a creature at 0 HP is
Unconscious; a monster usually dies; massive damage kills outright; and an attacker may instead
knock a creature out (1 HP, Unconscious, wakes after a Short Rest).

**How it works:** when a character or NPC drops from above 0 to 0 HP — by any means: damage
from a chat card, the token's HP bar, the sheet — the GM's client gives it the **Unconscious**
condition (dnd5e's own status effect), in and out of combat. Then the GM gets a chat card,
whispered to GMs only, with every creature that just dropped (all creatures dropped by the
same damage application — e.g. one Fireball — share one card). Each line shows the creature,
its current state (read live from the actor, so it stays correct after healing or manual
changes) and buttons:

- **Dead** — removes the automatic Unconscious, keeps the HP at 0, applies the **Dead** status
  as a full-token overlay and marks the creature **defeated** in every encounter of the Combat
  Tracker it is part of (like the tracker's own skull toggle).
- **Knocked out** — removes Dead (and the defeated mark) if set, sets the HP to **1** (dnd5e
  resets the death saves) and keeps it **Unconscious for 1 hour** of world time — the Short Rest
  the rules prescribe. It ends early as soon as the creature regains any HP. By the rules only a
  melee attack can knock out; the button is always offered — your call.
- **Reset** (small) — back to undecided: 0 HP, Unconscious, not dead. For a misclick.
- **All dead** — with two or more undecided creatures on one card.

**Massive damage:** when the damage was applied through dnd5e (chat card damage buttons, the
token HP bar), the card knows the amount. If the damage left after reaching 0 HP (after
temporary HP) equals or exceeds the creature's HP maximum, the line says *"Massive damage: …
dead by the rules"* and highlights **Dead**. HP edited directly on the sheet carry no damage
amount — then the card says nothing about it.

**Unconscious ends by itself:** the automatic Unconscious is removed as soon as the HP rise
above 0; a knocked-out creature's when it regains any HP or after the hour. Unconscious effects
that this feature did not create (a Sleep spell, one set by hand) are never removed by it.
Players see only the condition on the token; the card is GM-only.

| Setting | Default | Effect |
|---|---|---|
| **Unconscious at 0 HP + GM Decision Card** | off | Unconscious at 0 HP, the GM card with Dead / Knocked out / Reset, massive-damage note. |

> **dnd5e's own option:** dnd5e 6 can apply Unconscious/Dead in combat itself (*Configure
> Combat → Auto-Apply Downed*, default *Never*). It can stay on *Never* — this feature covers
> in and out of combat. If it is switched on, dnd5e applies its status in combat as before
> (minions straight to Dead) and this feature only adds the card; *Knocked out* takes over
> dnd5e's Unconscious so it doesn't vanish at 1 HP.
>
> **With *Defeated Tokens* (5.):** the Dead status set by the card already has the overlay; *Send
> Defeated Tokens to the Back* reacts to it as to any other Dead status.

### 7. Token Status Icons  ·  *any system · world (GM)*

Clearer condition icons on tokens: the conditions that matter most as the big overlay, and
larger icons when a token only has a few.

**How it works:** purely visual — every client lays out the icons Foundry has just drawn, no
effect or token is changed.

- **Overlay by priority:** the conditions in your list (by default *Dead*, then *Unconscious*)
  are shown as the big picture across the token, even when they were set from the Token HUD
  without the overlay option. If several are active, the first one in the list wins — a dead
  creature shows *Dead*, not *Unconscious*. Effects someone marked as overlay by hand (right-click
  in the Token HUD) come after the list. The overlay is not shown a second time as a small icon.
  The list is edited right in the settings window: drag the entries (or use the arrows) to set
  the order, remove them with ×, add more from the selection below the list (all conditions of
  your system).
- **Larger icons when there are few:** icon size = token height ÷ number of icons, never smaller
  than Foundry's normal size and never larger than the maximum (default 2×). On a Medium token:
  one or two icons at double size, three at 33 px, four at 25 px, from five on the normal 20 px.
  Larger tokens fit more large icons.
- **Ignored effects** (e.g. `bloodied, concentrating` — status ids or effect names): they don't
  make the other icons smaller. Either they stay at normal size behind the others, or they are
  not drawn on the token at all (they remain on the sheet and in the Token HUD).

| Setting | Default | Effect |
|---|---|---|
| **Large Overlay by Priority** | off | Show the conditions of the list as the big overlay, the first active one wins. |
| **Overlay Conditions (Priority Order)** | Dead, Unconscious | The list and its order (sortable in the settings window). |
| **Larger Status Icons When There Are Few** | off | Icon size = token height ÷ number of icons, between normal and the maximum. |
| **Status Icons: Maximum Size** | 2× | Largest icon size as a multiple of the normal size. |
| **Status Icons: Ignored Effects** | — | Effects that don't count (status ids or names, comma-separated). |
| **Status Icons: Ignored Effects Are …** | shown small, not counted | … or hidden on the token. |

> *Defeated Tokens → Show Defeated as Full-Token Overlay* writes the overlay into the effect
> itself (every module sees it); *Token Status Icons* only changes how tokens are drawn. Both
> work together.

### 8. Pause Control  ·  *any system · world (GM)*

Automatic pausing and unpausing — a replacement for the unmaintained
*Koboldworks – Pause Control* module (last release 2024, made for Foundry 12). **Disable
Koboldworks Pause Control** when you switch these on, otherwise both act at the same time.

**How it works:** the connected GM's client changes the pause state for everyone
(`game.togglePause(…, { broadcast: true })`):

- *on world load* — Foundry always starts a world paused; the GM's client unpauses it when
  the world is ready;
- *on combat start* — when **Begin Combat** is pressed (round 0 → 1);
- *during NPC turns* — on every turn change of a running combat: paused when the current
  combatant has no player owner, unpaused on player turns (works even if that combatant's
  token is on another scene);
- *after combat* — the pause state at the moment the combat was created is remembered and
  restored when the combat is ended/deleted.

| Setting | Default | Effect |
|---|---|---|
| **Unpause When World Loads** | off | Unpause when the GM loads the world. Also unpauses if a GM reloads the page while the game is paused. |
| **Unpause When Combat Starts** | off | Unpause when a combat begins. While *Pause During NPC Turns* is on, that option decides instead. |
| **Pause During NPC Turns** | off | Pause on turns of combatants without a player owner, unpause on player turns. |
| **Restore Pause State After Combat** | off | Restore the pause state from before the combat when it ends. |

> Differences from Koboldworks: its *pause on NPC turns* option has been broken since
> Foundry v13 (it read `combat.data`, which no longer exists); its *unpause on combat*
> unpaused again on every turn change. Both behave as described above here.

### 9. Live Token Drag  ·  *any system · world (GM)*

While someone drags a token, everyone else sees the token itself follow the mouse in real
time — on its own, Foundry only shows them the planned path (the ruler). A replacement for
the unmaintained **Live Drag** module (see *Credits*); **disable Live Drag** when you switch
this on, otherwise both modules send positions.

**How it works:** while you drag, Foundry draws a preview copy of the token under your mouse.
Your client sends the preview's position to the others — at most about 30 times per second,
always the latest one — and their clients glide the token's picture there (with its border,
bars, name and status icons), so it moves smoothly. Only the picture moves: the token's
vision and light stay where the token really is until it is dropped, so nobody can peek
around a corner — or uncover fog of war — through someone else's drag. Players only see the
dragged token where they could see it anyway. Your own view while dragging stays exactly as
in Foundry.

- **Drop:** the token is already in place for everyone. The others skip Foundry's movement
  animation so it doesn't walk its path a second time (you, the one dragging, see the normal
  animation).
- **Any other end** — cancelled with a right-click (which first removes waypoints you placed
  with Ctrl+click), dropped on the same spot, or the move was refused: an end signal makes the
  token glide back to where it really is. If the person dragging disconnects mid-drag, the
  token glides back as well.
- **Hidden tokens** are only sent to GMs — Foundry's server delivers those messages to the GMs
  only, players' clients never receive them.
- **Private drags:** hold **Alt** when you *start* dragging and that drag is not shown live —
  the same key Foundry uses to keep your ruler private.
- **Shift-only mode** (optional): a drag only goes live once you press Shift during it, then
  stays live until you drop the token, so you can let go of Shift right away. Mind that Shift is
  also Foundry's "don't snap to the grid" key: while you hold it, the token moves freely between
  grid spaces; once you release it, the token snaps to the grid again.

| Setting | Default | Effect |
|---|---|---|
| **Show Token Drags Live** | off | Everyone sees dragged tokens move in real time. |
| **Live Drag Only With Shift** | off | Only show a drag live after Shift was pressed during it (see above). |

> Pairs well with Foundry's own world setting **Token Drag Vision** (core settings, off by
> default): the person dragging sees vision and light from the preview position in real
> time. On its own that invites peeking around corners; with live dragging, everyone sees the
> token being moved.
>
> The feature uses the module's own message channel, which Foundry sets up when a world is
> launched. If live drags don't show up right after installing or updating the module,
> return to setup and launch the world again.

### 10. Stacked Tokens Fan Out  ·  *any system · world (GM)*

Tokens lying (almost) on top of each other are hard to pick. With this on, such a stack
spreads out a little **on your own screen only**, so every token of it can be clicked — for the
GM and for players alike — and folds back with the same smooth movement afterwards.

**How it works:** a *stack* is a token plus every token whose centre is closer to it than half
the smaller token's width/height (and so on: A over B over C is one stack). A smaller token lying
under a bigger one counts whenever it doesn't stick out of the bigger one's square far enough — e.g.
Medium creatures in the squares of a Large or Huge creature that stands on top of them. Which token is on
top follows Foundry: higher elevation, then the higher sort value (*Bring to Front* / *Send to Back*); when
both are equal, Foundry draws the token you hovered or selected last on top, so either one may hide the
other and they count as a stack. A big creature mostly hidden under several smaller tokens in front of it
(e.g. three or four Medium tokens in the squares of a Large one) forms a stack with them, too. Only tokens you can
see and select or target count — hidden tokens you can't see, secret tokens and tokens on
another layer or with a non-selecting tool are left out.

**When it fans out** (setting *Fan out when*):

- **the mouse approaches** (default) — the closer the mouse comes, the further the stack opens,
  fully once the mouse is over it; no delay, a bit like the magnification of the macOS Dock. The
  **approach range** sets where it starts, measured from the tokens where they really are
  (default: one token width away). As soon as the mouse touches one of the stack's tokens (where it
  is shown), the stack opens completely and stays open while the mouse is anywhere within the
  fanned-out stack's outline (also between its tokens) — so a token never slides back from under the
  mouse; moving away folds it again. The **approach curve** sets how it opens: 1 = evenly over the whole range, higher = the
  stack stays closed longer and opens late and quickly close to it (default 3). The token drawn
  on top stays where it is. Only the stack nearest to the mouse opens; the others fold back.
- **the mouse rests on the stack**: after the **delay** the stack opens around the token under
  the mouse, which **never moves** — waiting and then clicking always selects the token that was
  under the mouse. While it is open you can move the mouse onto any of its tokens and click,
  select or target it; the layout stays put. When the mouse has left the stack (its real place
  and its fanned-out place) for a moment, it folds back; move the mouse back in while it folds
  and it opens again at once.

**Where the tokens go:** every token moves away from the token that stays **in the direction in
which it already lies** — a token lying up-left goes further up-left, a column of tokens fans out
along the column, in order — just far enough that every two tokens of the stack are at least the
**distance** apart (default 50 % of their width/height; tokens that already lie that far apart stay
where they are). Tokens lying exactly on top of each other go into free directions (the first one
up and to the right), away from the other tokens; many of them form compact rings around the token
that stays (6 on the first ring, 12 on the second …), so even a crowd of 40 stays within reach. Nearby tokens that are **not** part of the stack
are avoided where possible — but only tokens you can see, so the layout never gives a hidden token
away. A smaller token under a bigger one comes out of its square far enough to be clicked — also
diagonally, at the corners of a 3×3 creature — and in a stack of different sizes every token keeps at
least half of itself visible (a buried big creature comes out from under the small ones). The
layout is always the same for the same situation. Opening and folding take the **animation
duration** (default 150 ms, 0 = at once; they start fast and slow down at the end).

While you drag on the canvas — a selection or target rectangle, the ruler, panning with the right
mouse button — or drag a token, every stack stays as it is: a fanned-out stack stays fanned out, a
closed one stays closed, and none opens or folds until you let go. The rectangle selects the tokens
where you see them, so you can select fanned-out tokens with it.

A stack snaps back at once (without animation) when you start dragging one of its tokens, a token of
the stack moves, changes size, is hidden, deleted or animated, the Token HUD opens for one of them
(it sits at the real position), you switch tool, layer or scene, or the GM changes a setting.

**Number of stacked tokens** (optional): a small round badge with the number of tokens sits on
the top-right corner of the top token of every stack and fades out while that stack is fanned
out. Only tokens you can see are counted (a hidden token never shows up in the number), and the
badges are shown while the token layer is active with a selecting tool.

Only the tokens' pictures (with border, bars, name, status icons and the clickable area) move:
nothing is changed for real, nothing is sent to other players, and vision, light and the
tokens' real positions stay where they are.

**Settings:** only the switch is in the module settings. Below it, **Configure…** opens a small
window with all other settings: **Apply** saves them and keeps the window open, so you can try
them on the canvas right away (**Save and close**, **Defaults** resets the fields). Settings the
chosen trigger doesn't use are greyed out.

| Setting | Default | Effect |
|---|---|---|
| **Fan out stacked tokens** | off | Stacks of tokens spread apart (each person sees it only on their own screen). In the module settings. |
| **Fan out when** | the mouse approaches | Or *the mouse rests on the stack (delay)*. In the *Configure…* window, like all settings below. |
| **Delay (ms)** | 600 | Resting trigger only: how long the mouse has to rest on the stack (200–2000). |
| **Approach range (% of token size)** | 100 | Approach trigger only: how far from the stack it starts to open (25–300 % of the token's width/height). |
| **Approach curve** | 3 | Approach trigger only: 1 = opens evenly over the range, up to 6 = opens late and quickly near the stack. |
| **Distance (% of token size)** | 50 | How far apart the tokens are at least once fanned out (50–100 %; 100 = side by side). |
| **Animation duration (ms)** | 150 | How long fanning out and folding back take (0–1000; 0 = at once). |
| **Show the number of stacked tokens** | off | A badge with the number of tokens on every stack; fades out while fanned out. |

### 11. File Browser Preview  ·  *any system · per-user (cache: world / GM)*

See images in Foundry's File Browser without clicking them — and without downloading big
maps over and over. Covers what the *Asset Preview* module does (which needs a click), so
**disable Asset Preview** when you switch these on (both draw file names on the tiles).

**How it works:**

- *Preview on hover* — rest the mouse on an image in the **List** or **Thumbnails** view and a
  preview appears beside the browser: the picture, its **size in pixels**, its **file size** and,
  in the Tile Browser, how many **grid squares** it covers at the browser's *Asset Grid Size*
  (pixel width ÷ Asset Grid Size, the same ratio Foundry uses when you drop the tile; shown in
  orange when it isn't a whole number — usually a sign that the Asset Grid Size doesn't match
  the asset pack). Sweeping the mouse over the list loads nothing: the first preview appears
  after resting on an image for about a second. While a preview is showing, moving on from
  image to image brings the next one almost at once (the picture stays until the next is
  ready). Resting off the images (another file, the header) or leaving the browser window starts
  over with the longer wait.
  The preview size (256, 384 or 512 px on the long side) is a per-user choice; small images
  are enlarged to it, but at most to twice their own size.
- *Thumbnail cache* — without it, the preview loads the full image, like every other view of
  the File Browser. With it, the first preview of an image larger than the threshold saves a
  thumbnail (max. 512 px, webp, typically 20–60 KB) in
  `Data/modules/darkviruzz-tweaks/storage/thumbs/`, and every later preview — for everyone,
  in later sessions too — shows that thumbnail instead of downloading the original again. If
  the original is replaced by a different file, its thumbnail is made again automatically.
  Thumbnails are made by users who may upload files (GMs, and players with Foundry's *Upload
  New Files* permission); everyone else uses the existing thumbnails and otherwise sees the
  original. The folder survives module updates and can be deleted at any time (thumbnails are
  simply made again). Only files of the normal user-data source are cached, not Foundry's own
  core icons or S3. Images up to 512 px or up to the threshold never get a thumbnail — for them
  the original is already small.
- *File names in the Tiles view* — each tile shows its file name (the full name while you
  hover the tile).

**Drag-and-drop is not affected:** the preview is a separate overlay, nothing in the file list
is changed, and the Tiles/Thumbnails views keep loading their own images — Foundry sizes a
dropped tile from that image, so swapping in a 512 px thumbnail would shrink it.

| Setting | Default | Effect |
|---|---|---|
| **File Browser: Preview on Hover** | off | Show a preview, pixel size, file size and grid squares when resting the mouse on an image in the List or Thumbnails view. Per user. |
| **File Browser: Preview Size** | Medium (384 px) | Size of the hover preview: Small (256 px), Medium (384 px) or Large (512 px). Per user. |
| **File Browser: File Names in Tiles View** | off | Show the file name on every tile in the Tiles view. Per user. |
| **File Browser: Cache Thumbnails of Large Images** | off | Save small thumbnails of large images in this module's storage folder and use them for previews. World setting (GM). |
| **File Browser: Thumbnail Threshold (KB)** | 250 | Images up to this file size are previewed directly; larger ones get a cached thumbnail. `0` = every image larger than 512 px. World setting (GM). |
### 12. Token Art Picker (Too Many Tokens)  ·  *any system · world (GM) + per-user button*

Choose token art from the ~16,000 D&D and ~7,700 Pathfinder images of *Too Many Tokens –
Online* in a gallery with preview — a replacement for that module's macro *"DND/PF – Get Too
Many Tokens For Selected Tokens"*. **The module *Too Many Tokens – Online* must be
installed**; it may stay deactivated — the picker only reads its image lists, and the images
are loaded from GitHub exactly as before.

**How it works:**

- **Open it** for the selected tokens with the Token HUD button (option below), from Token
  Action HUD (see *Token Tools in Token Action HUD*) or a
  keybinding; for an actor's prototype token via **right-click on the actor in the Actors
  sidebar → Token Art (Too Many Tokens)**; or from a macro:
  `game.modules.get("darkviruzz-tweaks").api.openTokenArtPicker();`
- **Creature:** guessed from the current Too Many Tokens image, the token/actor name and the
  compendium the actor came from (D&D 2024 names such as *Tough* → *Thug*, *Warrior Veteran*
  → *Veteran* are mapped). Suggestions appear as buttons; the search field offers every
  creature (Enter takes the best match). Switch between the D&D and Pathfinder collections.
- **Gallery:** filter chips built from the file names (*Human*, *Female*, *Melee*, *Forest* …,
  combined with AND, counts update live) and a text filter. Hover shows a large preview.
  Click picks one image, **Ctrl-click** adds/removes, **Shift-click** adds a range;
  *Select all matching* and *Show only selected* help with larger selections.
- **Apply** to the selected tokens (several images are spread randomly — no repeats until
  each was used once), the prototype token and/or the actor portrait.
- **Wildcard:** with the prototype option and at least two images, the selection is stored
  on the actor and every newly placed token of it gets a random image from it (never the same
  one twice in a row). Tokens placed with a different image (e.g. copy & paste) keep it.
  Reopening the picker for that actor shows the stored images; applying without *Wildcard*
  removes them.
- **Old Too Many Tokens wildcards** (prototype path `tmtopptmtopptmtopp_…`) are recognised:
  their images are preselected, and applying with *Wildcard* converts them so they no longer
  need the Too Many Tokens module to be active.
- Only tokens and actors you own are changed.

| Setting / control | Default | Effect |
|---|---|---|
| **Enable Token Art Picker** | off | World switch (GM): the picker (sidebar entry, keybinding, macro API, HUD button) and the wildcard on token placement. |
| **Token Art Picker: Token HUD Button** | off | Per user: adds the picker to the Token HUD (right column) for the selected tokens — its own button, or an entry of the **Token Tools** menu when another tool (e.g. *Token Formations*) applies too. |
| **Open Token Art Picker** (keybinding) | unbound | Opens the picker for the selected tokens. Assign it under **Configure Controls → Darkviruzz Tweaks & QoL**. |

> Differences from the Too Many Tokens macro: it showed no images at all; its checkbox
> columns assumed the attribute words stand at fixed positions in the file names (they
> don't, so variants were missed); and its wildcard is resolved by a `createToken` hook that
> runs on every connected client, changes the token after it was created and — in v2.0.1 —
> throws a console error for every other token placed. Here the image is chosen before the
> token is created, on the placing client only. Tokens already on your scenes are plain image
> links and keep working with Too Many Tokens deactivated; actors with an old Too Many Tokens
> wildcard need converting once (see above).

### 13. Token Formations  ·  *any system · world (GM) + per-user HUD entry*

Arrange a group of tokens in one go — made for gridless maps.

**How it works:** select several tokens and open **Formation** (Token HUD, a keybinding or
`game.modules.get("darkviruzz-tweaks").api.openFormation()`). A small window offers four
formations and shows a **preview picture** of the result right in the window: a faint dashed
circle where each token stands now, a solid circle (with the token's image or initial) at its new
place, an arrow in between, an orange arrow for the front, red for places a wall blocks. The canvas
shows the same as "where on the map": while the window is open the real tokens are dimmed to
20 % (only on your screen — nothing is saved), ghosts of the new places are drawn at 80 % and thin
arrows (with a dark outline, readable on bright and dark maps) lead from each token to its place:

- **Block** — rows and columns, as square as possible and rather wider than deep (7 tokens →
  3 + 3 + 1); *Width (columns)* makes it a broad line (all in one rank) or a column (1).
- **Hex** — a honeycomb around the centre, the most compact arrangement.
- **Ring** — one ring around the centre, e.g. to surround something.
- **Crowd** — random places without overlap; *Reshuffle* until you like it.

*Spacing* sets how close they stand: **1 = touching** (5 ft between Medium creatures), 0.5 =
crowded (half overlapping), up to 5 = far apart — and larger creatures automatically keep a
larger distance. *Facing* turns the formation (the front row of a block faces up at 0°).
*Who goes where*: **least movement** (default — every token takes a place close to where it
stands, tokens of the same size swap until the total way is shortest), **larger creatures in
the middle / front** or **outside / behind**, and in dnd5e worlds also:

- **Defenders in front** — highest AC first (ties: more max HP first);
- **Attackers in front** — melee attackers first, ordered by the attack bonus of their primary
  attack (first equipped weapon, else a natural attack / feature, else a spell attack); creatures
  whose primary attack has **reach** (over 5 ft) form the second line, **ranged** attackers go to
  the back, creatures without an attack last.

"First" means the front row of a block, the centre of a hex, the first places on a ring. Creatures
that rank equally and have the same size (e.g. four identical goblins) settle among themselves by
least movement — they never cross each other's paths. If no selected creature has the data (no AC /
no attacks), these orders fall back to "larger creatures first". On maps with a grid, *Snap to
grid* is offered.

Places behind walls are skipped: a place counts only if the straight line from the formation's
centre to it isn't blocked by a wall, and it lies on the canvas — the map **or the padding around
it** (Foundry's own limit for token movement), so tokens parked next to the map stay there instead
of being pulled onto it. *Apply* moves all tokens
together as a normal movement, so Foundry still stops a token at a wall on its own way there
(the previews mark those in red). The formation is centred where the group stands; afterwards
the tokens stay selected, so you can drag the whole formation somewhere else. Players can
arrange the tokens they own.

**Token HUD — Token Tools:** the Token HUD shows only the tools that apply right now. If one
applies (e.g. *Formation* with several tokens selected), it gets its own button; if several apply
(e.g. *Formation* and the *Token Art Picker*), one **Token Tools** button opens a small menu with
both — so the HUD doesn't fill up.

| Setting / control | Default | Effect |
|---|---|---|
| **Token Formations** | off | World switch (GM): allows the formation window. |
| **Token Formations: Token HUD Entry** | off | Per user: *Formation* in the Token HUD when several tokens are selected. |
| **Token Formation** (keybinding) | unbound | Opens the formation window for the selected tokens. Assign it under **Configure Controls → Darkviruzz Tweaks & QoL**. |

---

### 14. Template Auto-Targeting  ·  *any system (chat cards: dnd5e 6) · world (GM)*

Place a template — every creature in it is targeted.

**How it works:** when you place a template (a spell's area from the chat card, or one drawn with
the Region tool's *Measured Template Mode* — the latter needs Foundry 14.370 or newer), your
targets are replaced by the creatures in its area. Only the person who places it gets the targets; nothing else in the world changes. With
**D&D 5e 6** the spell's chat card gets the same targets (dnd5e records them before the template
is placed), so the GM's *Roll Save* button and the damage roll use them.

Which creatures count follows the D&D rules for areas of effect:

- **On square and hex grids** (DMG 2024, p. 44): *"If an area of effect covers at least half a
  square or hex, the entire square or hex is affected."* A creature is in the area if one of the
  squares it occupies is affected — a Large creature has 4 squares, a Huge one 9, so bigger
  creatures are caught more easily, as on the table.
- **On gridless maps** there is no official rule except Xanathar's (*"any part of the miniature's
  base is overlapped by the template"*), which hits big creatures at the slightest touch. The
  default therefore carries the grid rule over: the creature's base is split into **5-foot
  sections** (Large 2×2, Huge 3×3, Medium or smaller one section), and the creature is in the area
  if the template covers **at least half of one section**. A Medium creature must be half
  covered; a Huge one is hit once half of any one of its nine sections is covered (e.g. 2½ ft
  deep along one of its edges) — not by a graze, and not only when its centre is inside.
  Xanathar's rule and a centre rule are selectable.
- **Emanations** (e.g. *Spirit Guardians*) leave out the creature they come from (rules glossary:
  *"An Emanation's origin … isn't included in the area of effect unless its creator decides
  otherwise"*); untarget allies yourself. Cones, cubes, lines, spheres and cylinders are pure
  geometry — a caster inside their own *Fireball* is targeted.
- **Walls** count as Foundry draws the template (dnd5e cuts template areas off at walls).
  **Elevation** only counts if the template itself has an elevation range — a creature flying
  above a *Fireball* is targeted too; untarget it.
- Players target only creatures they can see; hidden tokens are left out (for the GM too, unless
  switched on — their names would show up on the chat card); defeated creatures are left out.

| Setting | Default | Effect |
|---|---|---|
| **Target Creatures in Placed Templates** | off | World switch (GM): placing a template replaces your targets with the creatures in it. |
| **Rule on Square and Hex Grids** | at least half of the square (DMG 2024) | Or *any part of the square* (Xanathar's templates) or *the square's centre* (exactly the squares Foundry highlights). |
| **Rule on Gridless Maps** | at least half of a 5-foot section of the base | Or *any part of the base* (Xanathar's) or *the centre of a 5-foot section*. |
| **GM Also Targets Hidden Tokens** | off | Hidden tokens in the area are targeted for the GM too. |
| **Also Target Defeated Creatures** | off | Creatures with the *Defeated* / *Dead* status are targeted too. |

---

### 15. Emanations in Token Size  ·  *any system (caster: dnd5e 6) · world (GM)*

Emanations (auras such as *Spirit Guardians*) get the size of the token they come from.

**How it works:** in Foundry every emanation starts from a 1×1 base. Foundry gives it a token's
size — and lets it follow that token — only if the mouse happened to highlight the token at the
moment of the click while placing a spell's template; the Region tool's emanation never does.
So the aura of a Large creature often comes out one size too small, and doesn't move with it.

- **Emanations Take the Token's Size:** when an emanation is created with its base still 1×1 and
  the centre of that base lies on a token, the base becomes that token's size, shape and position.
  If the Region consists of just that emanation and isn't attached yet, it is also **attached** to
  the token (it follows the token's moves and size changes), exactly as Foundry does when the
  highlight worked — including the token's level, its hidden state and its elevation. This also
  works for tokens you don't own (as in Foundry itself), but only for tokens you can see; secret
  tokens count only for their owners and the GM. If several tokens overlap, the top one counts.
  It applies to emanations drawn with the Region tool and to D&D 5e 6 spell templates.
  **Stationary** D&D templates (*target.template.stationary*) get the size and position but are
  not attached. Undo, paste and Regions that are already attached are left alone; a Region with
  several shapes gets the sizes but no attachment.
- **Self-Range Emanations on the Caster (D&D 5e 6):** an emanation of an activity with range
  *Self* always goes onto the caster's token, in its size and attached to it (unless stationary),
  **wherever you click** — you no longer have to hit your own token. Clicking on another token
  keeps it there. The caster is the token dnd5e uses for the activity (your controlled token,
  else the first one on the scene). Works independently of the first setting.

The corrected base also changes what *Template Auto-Targeting* sees: the area now starts at the
token's edge, and the token the emanation comes from is left out.

| Setting | Default | Effect |
|---|---|---|
| **Emanations Take the Token's Size** | off | World switch (GM): a 1×1 emanation drawn or placed on a token takes that token's size and follows it. |
| **Self-Range Emanations on the Caster (D&D 5e 6)** | off | Emanations of *Self*-range activities snap to the caster's token wherever the click was. |

---

### 16. Savage Attacker  ·  *dnd5e · world (GM)*

Automates the 2024 feat **Savage Attacker** (*once per turn when you hit a target with a weapon,
roll the weapon's damage dice twice and use either roll*). In Foundry the feat is only text, and
dnd5e 6's new rule effects can't express it (they cover d20 rolls and attack/check/save bonuses,
not damage).

**How it works** (for every creature that has the feat — player characters, sidekicks, NPCs):

- *Automatic* — the **first weapon damage roll of a turn** rolls the weapon dice twice and keeps
  the higher total. Dice So Nice shows both sets; the card shows "Savage Attacker: 4 / 7 → 7" — hover a
  total to see its dice (e.g. "8 + 6" on a critical hit or a two-dice weapon).
  "Once per turn" counts every creature's turn of the running combat: an **opportunity attack**
  on someone else's turn qualifies again, the second attack of your own turn (Extra Attack) does
  not. If the attack was a **known miss** (exactly one target with a known AC), the chance is not
  used up and the next hit gets it; with several or no targets the hit is unknown and the roll
  counts. Outside combat every weapon damage roll qualifies. On a critical hit the doubled
  weapon dice are rolled twice, as the rules say.
- *Button* — every other weapon damage card of a creature with the feat gets a **Savage Attacker**
  button (for the GM and the creature's owners). It rolls the weapon dice of that card again and
  keeps the higher result; the card's damage — and dnd5e's damage tray — then uses the new total.
  The button stays usable after the turn's use and only notes "already used this turn": which hit
  was really the first is the GM's call. Changing a card needs the GM or the card's author.
- Only real weapons count — not an Unarmed Strike (not a weapon in the 2024 rules), not spells.
  Extra damage dice (Hex, Sneak Attack, a second damage part) are not re-rolled, only the
  weapon's own dice.

| Setting | Default | Effect |
|---|---|---|
| **Savage Attacker** | Off | *Automatic (first hit per turn) + button*, *Button only* or *Off*. World setting (GM). |

---

### 17. Weapon Mastery  ·  *dnd5e · world (GM)*

Makes the 2024 **weapon masteries** usable from the attack card. dnd5e (5.3 and 6) lets you pick
a weapon's mastery when you attack and remembers it, but automates none of them. With this
feature every **attack card** that carries a mastery gets one line:

> **Weapon Mastery:** *Sap* &nbsp; `[Sap]`

The mastery's name is dnd5e's rule link (hover: the rule, click: the rule page). The button
**carries the mastery out**. Masteries are optional, so nothing ever happens without a click —
the button is a reminder that you may use it. Cleave and Nick have nothing to automate and show
only the line with the link. The line appears only on attack cards (never on the usage or damage
card) and only when dnd5e recorded a mastery, i.e. the attacker has that weapon's mastery
(characters; NPCs have no weapon masteries in dnd5e).

**How it works**

- **Players see only the line.** Clicking the button:
  - runs the mastery right away if the player may change everything it touches — in practice
    **Vex**, which goes on their own character;
  - otherwise **asks the GM**: the GM's client applies it to every target that was **hit** (Graze:
    missed) according to the card, and tells the GM about targets whose hit is unknown, so the GM
    decides those on the card. A GM must be connected.
- **The GM additionally gets a tray** below the line, built like dnd5e's damage and effect trays:
  the targets of the attack with **hit ✓ / miss ✗ / unknown ?** and an **Apply** button per target.
  Click a ✓/✗ to correct it (e.g. after a *Shield* spell). Like dnd5e's *Targeted / Selected*
  switch, a button switches the list to the **selected tokens** (automatically when the attack
  recorded no target). The GM's mastery button applies it to every target in the list it applies
  to. After applying, the tray **folds up** like dnd5e's trays (unless dnd5e's *Collapse Chat Card
  Trays* is set to *Manual*; with *Always* it starts folded).
- **Once per target.** A mastery is applied to each target of an attack only once: clicking again —
  also a player clicking several times, even quickly — does nothing (the button shows a ✓, a
  player gets a short note). The GM is told when a player's click was applied. In the GM's tray,
  every target it was applied to shows **Undo** instead of *Apply*: it takes the mastery back
  (removes the Sap/Slow/Vex effect or the Prone the GM's roll set, gives back the Graze damage incl.
  temporary HP, moves a pushed token back, deletes a save request) — after that it can be applied
  again, e.g. after correcting hit or miss. A Prone that a player's own save set after a request
  is removed on the token as usual.
- **Hit or miss** comes from dnd5e's own data: the attack total against each target's AC as it
  was when you attacked (a natural 20 always hits, a natural 1 always misses). No AC (or a
  selected token) means unknown.
- What each mastery does:

  | Mastery | When | Effect |
  |---|---|---|
  | **Graze** | miss | Damage equal to the attack's ability modifier, of the weapon's damage type, applied to the target (resistances count). Nothing if the modifier is 0 or less. |
  | **Topple** | hit | Constitution save, DC 8 + ability modifier + proficiency bonus; **Prone** on a failure. The GM rolls for creatures without a player owner. For a player's creature a chat card asks its player to roll (save button for the owners); Prone follows automatically on a failure. |
  | **Push** | hit | The target token is pushed up to **10 ft straight away** from the attacker (3 m on metric scenes), as far as the grid allows (equidistant diagonals: 2 diagonal squares), stopping before walls. Only Large or smaller creatures. The push doesn't count against the target's movement. |
  | **Sap** | hit | Effect on the target: **Disadvantage on its next attack roll**, until the start of the attacker's next turn. Removed once the target has made that attack. |
  | **Slow** | hit (with damage) | Effect on the target: **Speed −10 ft** (all speeds) until the start of the attacker's next turn. Doesn't stack: a new Slow replaces the old one. |
  | **Vex** | hit (with damage) | Effect on the attacker: **Advantage on the next attack roll against that creature**, until the end of the attacker's next turn. Applies when that creature is the only target of the attack, then it's removed. |
  | **Cleave**, **Nick** | — | Nothing to automate — only the line with the rule link. |

- **Effects end on their own** at the start (Sap, Slow) or end (Vex) of the attacker's next turn,
  also when the attack was an opportunity attack on someone else's turn. On dnd5e 6 they use
  dnd5e's "start/end of the source's next turn" durations and Sap uses dnd5e's own
  *disadvantage* rule; on dnd5e 5.3 Foundry's turn durations and this module apply them. Outside
  combat they end as soon as game time advances.
- **Macros (optional):** for each mastery the GM can name a macro (name or UUID). The line then
  shows a **Macro** button (for the GM and the attacker's owner). A script macro receives
  `actor`, `token` (attacker), `item`, `activity`, `mastery`, `targets` (list of `{actor, token,
  name, ac, hit}`), `message` (the attack message) and `hit` (`true` if every target was hit,
  `false` if every one was missed, otherwise `null`). Use it for anything the built-in buttons
  don't do — e.g. rolling Cleave's extra attack.
- Works with **RSReforged** one-click attacks: the line appears in the attack section of
  RSReforged's combined card (RSReforged 6 doesn't show dnd5e's own mastery line there).

| Setting | Default | Effect |
|---|---|---|
| **Weapon Mastery Panel on Attack Cards** | Off | Shows the line and the GM's tray and enables the buttons, effects and macros. World setting (GM). |
| **Weapon Mastery Macro: Cleave** | *(empty)* | Optional macro (name or UUID) for Cleave. Empty = no macro button. |
| **Weapon Mastery Macro: Graze** | *(empty)* | … for Graze. |
| **Weapon Mastery Macro: Nick** | *(empty)* | … for Nick. |
| **Weapon Mastery Macro: Push** | *(empty)* | … for Push. |
| **Weapon Mastery Macro: Sap** | *(empty)* | … for Sap. |
| **Weapon Mastery Macro: Slow** | *(empty)* | … for Slow. |
| **Weapon Mastery Macro: Topple** | *(empty)* | … for Topple. |
| **Weapon Mastery Macro: Vex** | *(empty)* | … for Vex. |

### 18. Attack Targets on RSReforged Cards  ·  *dnd5e 6 · world (GM)*

See whom an attack was rolled against when you use **RSReforged**.

**How it works:** dnd5e 6 shows the targets of an *attack* only on its attack card (name, and
for the GM AC and hit/miss) — unlike saves, whose usage card lists the targets. RSReforged hides
that attack card and shows only the roll in its own card, so nobody saw the target any more
(e.g. an *Unarmed Strike* card showed no target while the *Stunning Strike* card after it did).
This puts dnd5e's own targets row back into the attack part of RSReforged's card: the same
clickable target pills, sorted hits first. Who sees AC and hit/miss follows dnd5e's setting
*Attack Roll Visibility* (the GM always).

| Setting | Default | Effect |
|---|---|---|
| **Show Attack Targets on RSReforged Cards** | off | Adds the targets row to RSReforged's attack section (RSReforged on dnd5e 6). |

### 19. Chat Export by Time Range  ·  *any system · world (GM)*

Export only the chat of a time range — e.g. the last session for your notes — instead of the whole
chat log, which is all Foundry's own export button (floppy disk, GM only) can do.

**How it works:** a second button with a clock icon sits next to Foundry's chat export. It opens a
small dialog: **last hours** (e.g. 5), **last days** (24 h each, counted back from now), **from day …
to day …** (whole days, local time) or the **whole chat log**. The dialog shows how many messages the
range holds; *Export* saves them as a text file (`fvtt-log-<from>--<to>.txt`), oldest first, with one
header line naming the world and the range. Nothing in the world is changed. Two formats:

- **Detailed** (default) — readable without Foundry. For dnd5e: the item and activity of every card
  (*Unarmed Strike — Attack*, *Stunning Strike — Save*), every roll with its d20s (advantage /
  disadvantage, critical, natural 1), damage per type and in total, the targets with AC and hit or
  miss, save DCs with success or failure, the effects a card offers, and whispers / blind rolls.
  Plain chat messages keep their text. (Foundry's own export leaves dnd5e 6 cards empty — their text
  is not stored in the message.) Players see AC and hit/miss only as far as dnd5e's *Attack Roll
  Visibility* shows them.
- **Foundry's format** (compact) — exactly what Foundry's own export writes: time and speaker, the
  text of the message, one line per roll with formula and total.

Example (detailed):

```
[03.11.26, 19:55:35] Shortsighted Hobgoblin Warrior: Longbow — Attack
    Attack roll: 1d20 + 1 + 2 = 4 + 1 + 2 = 7
    vs. Rhogar Tonitruvales (AC 17): miss
```

Players can get the button too (second setting). They export only what they can see: whispers to
others and blind rolls are left out. The GM always exports everything, like Foundry's export.

For macros: `game.modules.get("darkviruzz-tweaks").api.exportChat({ hours: 5 })`, `({ days: 2 })`,
`({ from: "2026-10-28", to: "2026-10-29" })` or `({ all: true })` (`from`/`to` may also be dates or
timestamps); a second argument `{ format: "foundry" }` writes Foundry's format.

| Setting | Default | Effect |
|---|---|---|
| **Chat Export by Time Range** | off | The button next to Foundry's chat export (GMs). World setting (GM). |
| **Chat Export: Also for Players** | off | Players get the button too and export only the messages they can see. |

### 20. Token Action HUD Layer  ·  *any system · world (GM)*

Keeps **Token Action HUD** visible above the interface.

**How it works:** Token Action HUD moves itself behind the interface whenever one of its groups
is right-clicked (it sets its layer to 20) and doesn't come back until a reload — then e.g. the
docked *Carousel* combat tracker (layer 30) covers it. With this option the HUD stays on one
layer (default 50: above docked interface parts, below windows, which start at 100). Off, the
HUD behaves as the module made it.

| Setting | Default | Effect |
|---|---|---|
| **Keep Token Action HUD Above the Interface** | off | Pin the HUD to the layer below. |
| **Token Action HUD: Layer (z-index)** | 50 | 31–99; 50 = above the Carousel (30), below windows (100+). |

### 21. Token Tools in Token Action HUD  ·  *any system · world (GM)*

Puts this module's token tools — **Token Art Picker** and **Token Formations** — into
**Token Action HUD** as actions, so you don't have to right-click the token for them.

**How to get them into the HUD (GM / Assistant GM):**

1. Switch on the tool itself (*Enable Token Art Picker*, *Token Formations*) and set
   **Token Tools in Token Action HUD** below to *GMs and Assistant GMs* (or *Everyone*).
2. Select one or more tokens. The tools appear in Token Action HUD on the **Utility** tab
   (German: *Nützliches*) in the **Token** group — next to *Make Invisible* and *Add to
   Combat*. A tool only shows where it can be used: the art picker for tokens you own (and only
   when *Too Many Tokens – Online* is installed), Formations when several tokens are selected.
   Clicking one opens it for the currently selected tokens.
3. **Not there?** Your HUD layout may no longer have the Token group, or you want the tools
   somewhere else. With suitable tokens selected (the list only offers tools usable right now),
   click the **padlock** on the HUD to unlock it, click the **+** in the group you want, and pick
   the action (*Token art (Too Many Tokens)*, *Formation*) from the list —
   then lock the HUD again. Token Action HUD remembers it in your layout. (World macros can be
   added to the HUD the same way.)

The per-user *Token HUD Button* options of the tools are independent of this: they only
control the right-click Token HUD. Without Token Action HUD installed, this option does nothing.

| Setting | Default | Effect |
|---|---|---|
| **Token Tools in Token Action HUD** | Off | *Off* · *GMs and Assistant GMs* · *Everyone* (players get the tools only for tokens they own, as the tools themselves allow). |

### 22. Token Action HUD Position  ·  *any system · world (GM), position per user*

Keeps **Token Action HUD** where you put it on every screen size.

**How it works:** Token Action HUD stores its position counted from the top-left corner of the
window. Placed at the top that works everywhere — placed at the bottom (e.g. above the macro
bar) it lands below the visible area on a smaller window or another monitor, and Token Action
HUD then even jumps back to its default spot. With this option:

- When you **finish dragging** the HUD, the module remembers the nearest edges (e.g. *bottom
  left*) and the distance to them. This is stored per user, so it follows you to other
  computers.
- After every HUD refresh and whenever the window size changes, the HUD is shown at that
  distance from its edges. A bottom-placed HUD stays above the macro bar at any resolution;
  one at the right edge stays at the right.
- If the window is too small, the HUD is pushed into the visible area — **only for the
  moment**: make the window larger again and it returns to its place at the edge. Nothing about
  the pushed position is saved; only your own drags change the remembered place.
- A position you saved before switching this on is taken over once (if it is inside the current
  window). Docked HUD styles are left alone. Switched off, Token Action HUD positions itself as
  before.

| Setting | Default | Effect |
|---|---|---|
| **Anchor Token Action HUD to the Nearest Screen Edge** | off | Remember the HUD's place relative to the nearest screen edges and keep it inside the window. |

### 23. Combat Snapshots  ·  *any system · world (GM)*

Pause a fight between sessions, use the same world for something else (a one-shot), and afterwards
check — and if needed restore — the fight exactly as you left it.

**Why:** the combat itself survives (bind it to its scene with *Link to Scene* in the Combat
Tracker's ⋮ menu, so it isn't shown, or ended, on other scenes). Its surroundings don't: every
round of another fight moves the world clock by 6 seconds (and the GM may set the clock), so
time-based effects of the paused combatants run out — also on characters who aren't on that
scene — and anybody may touch an actor, a token or an item in between.

**How it works:** two entries in the Combat Tracker's encounter menu (⋮), GM only:

- **Save combat snapshot** stores the encounter the tracker shows: the combat (round, turn,
  initiative, combatants), the token of every combatant (position, hidden …), the actor of every
  combatant with all its items and effects (for monsters with unlinked tokens: that token's own
  state), every player character (type *character* or assigned to a player — not NPCs that merely
  belong to a player, like hirelings), and the world time. Saving only reads — nothing in the world
  changes and Foundry keeps running as usual (effects keep counting down).
- **Combat snapshots…** opens the window: save with a name, list, export / import as JSON, delete,
  and **Compare**. Compare lists every difference between now and the snapshot, grouped by world
  time, combat, tokens and actor, each with a checkbox (all ticked): HP 5 → 20, *Potion* missing,
  effect *Poisoned* new, *Bless* expired, combatant missing, token moved …
  Changes that are only re-saving — the same description text with different formatting, empty
  fields Foundry adds when a document is saved again — are not listed.
- **Restore selected** writes the ticked differences back, in this order:
  1. **World time** back to the time of the snapshot.
  2. **Other actors keep their effect durations:** running timed effects of every actor and token
     that is not in the snapshot (e.g. the one-shot's characters) move along with the clock, so
     the rewind neither extends nor shortens them. Only together with step 1.
  3. **The fight:** missing items, effects, combatants, tokens, actors or the whole combat are
     re-created **with their old IDs**, so everything that pointed at them (concentration, effect
     origins, combatant → token) works again; things that are new since the snapshot are deleted;
     tokens are put back without walls in the way; round and turn are set without triggering
     start-of-turn effects. This comes last, so the clock change can't alter what is restored.

  Afterwards the list is shown again — what remains is what couldn't be restored.
- Snapshots are stored in a world compendium **Combat Snapshots** (created on the first save, one
  entry per snapshot, players have no access). It is loaded only when you open it — a snapshot with
  all player characters easily has several MB, which must not be sent to every player at login —
  and it belongs to the world, so a world backup contains it. Deleting a snapshot in the window
  deletes its entry.

For macros: `game.modules.get("darkviruzz-tweaks").api.saveCombatSnapshot(combat, { name,
includePCs })` and `.openCombatSnapshots()`.

| Setting | Default | Effect |
|---|---|---|
| **Combat Snapshots** | off | The two entries in the Combat Tracker's encounter menu (GMs only). World setting (GM). |

## Already built in (no tweak needed)

- **GM: move tokens through walls and other tokens** — the GM's *unconstrained movement*
  toggle in the Token controls toolbar.
- **Cycle / find tokens** — **Tab** (see *Find My Token* above).
- **Send to back / bring to front** — the **[** and **]** keys for the selected tokens.
- **Clear movement history** — Combat Tracker button and combatant context menu.
- **See where others are moving** — while a token is dragged, Foundry shows everyone its
  planned path (ruler); hold **Alt** when you start dragging to keep it private. *Live Token
  Drag* adds the token itself.


## Credits

- **Live Token Drag** is based on the idea of
  [Live Drag](https://github.com/Anyndol/FoundryVTT-LiveDrag) by **Anyndel** (MIT License,
  © 2024 Anyndol), which is no longer maintained (last release 1.0.4, made for Foundry 12).
  This module re-implements it for Foundry v14 — without copying its code — and fixes its
  known problems, most visibly that a token turned invisible for the person dragging it when
  it was dropped on its own square or the drag was cancelled.


## Development

This repo is built to grow feature-by-feature. See **[CLAUDE.md](CLAUDE.md)** for the
architecture, the feature contract, and the conventions (target v14+ / dnd5e or
system-agnostic, defaults always off, one feature per file, settings grouped by feature,
README documents every feature).

`npm run validate` (Node 20+, no dependencies) checks those conventions mechanically and
`npm test` runs behaviour tests of the features against stubbed Foundry/dnd5e objects; both
run on every pull request and before every release. Releases are published by the
**Release Module** workflow from `module.json` and [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
