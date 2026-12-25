# DogmaLiter System

Foundry VTT v12-v14. The actor sheet is a Roll20-style character sheet (see below); the rest is the Foundry boilerplate this project started from.

## Install

1. Copy this folder into your Foundry data folder as `Data/systems/dogmaliter` (the folder name must match the `id` in `system.json`). Foundry shows the data folder under **Configuration -> User Data Path**; on Windows it is `%localappdata%\FoundryVTT\Data` by default.
2. Restart Foundry, open **Game Systems**: "DogmaLiter" is listed. Create a world with it.

`css/dogmaliter.css` is already built. To change styles, edit `src/scss/` and rebuild: `npm install` once, then `npm run build`.

## Actor sheet (Roll20 style)

Used for both actor types (character, NPC). Black edges and dark brown grounds with an old-brass accent; the name and the fields look like old paper, and the skills are paper notes pinned to a board. Laid out like the GM panel and the skill editor: on the **left**, the portrait (click to change) and the name, who plays it, health / mana / AP at a glance (the ones switched on; a click opens the Resources page), the pages with their counts, and the **Roll** / **Reaction** buttons; on the right, the page shown, with its heading. A narrow sheet shows the left side as icons. Plain fields save themselves when you leave them - there is no save button.

- **Main**
  - Portrait and token image: click either to pick a file; "Use portrait" copies the portrait onto the token. The token image is the actor's *prototype* token: tokens placed from now on use it, tokens already on a scene keep theirs.
  - Description in a Word-like editor (Foundry's ProseMirror), always open: fonts, font size and colour, bold/italic/underline, alignment, headings, lists, **tables** (insert, add/remove rows and columns, merge cells) and **images** (the image button opens the file picker; images can also be dragged in).
  - Saving the description: **Ctrl+S** or the disk button in the editor's toolbar. It is also saved whenever any other field on the sheet saves, and when the sheet is closed. While it has unsaved text, the sheet does not redraw itself from outside changes, so typing is never lost.
- **Resources** - health, mana, AP, each a card: on / off, value and max (hovering the numbers shows what the max is made of), its bar, who sees its bar and its number above the token.
- **Name**: the name typed at the top of the sheet goes on the character's token too - the prototype token, and its tokens already on scenes that still have the old name (one renamed by hand keeps its own name). Renaming the actor anywhere else (the Actors sidebar) does the same.
- **Attributes** - "Add attribute" adds a row: name, current value, max (max may stay empty); the bin deletes it.
  In rolls: `@Name` is the current value, `@Name_max` the max - `1d20 + @Strength`, `@Hit_Points_max` (Roll20's `@{Hit Points|max}`). Spaces become `_`. Foundry only reads Latin letters, digits, `_` and `-` after `@`, so a name in another alphabet has no `@` shortcut (shown as "-").
  - The rows are in groups, top to bottom: **Main characteristics**, **Attack types**, **Combat**, then the rest. The group is picked by name on the GM panel, Macros -> "Attributes of new actors", the "Group on the sheet" column. Out of the box: Сила, Ловкость, Интеллект, Выносливость are main; Ударная сила, Фехтование, Владение, Меткость, Рукопашный бой (the stat check's attack types) are attack types; the charges Атака, Блок, Уворот are combat. The groups are `CONFIG.DOGMALITER.attributeGroups` (label, icon, colour). The stat check macro keeps its own list of attack types (`ATTACK_NAMES`), so a new attack type goes into both places.
  - Rows move by dragging their **grip** (left edge), within their group. Only the look changes (`flags.dogmaliter.attributeOrder`); rolls, macros and the GM panel are not affected. A new row goes to the end.
  - **Hovering** an attribute's row shows what its value is made of: the **base**, each learnt talent's bonus (its ranks added up, with the tree's name), what skills spent of it (until combat ends / for good - see Skills), skill effects adding to it (each with the turns left - see Outcomes), other active effects, and the total. The base is the stored value minus the talents' bonuses and skills' spends, so a value the GM edits by hand moves the base. Health, Mana and AP: hovering their numbers shows the current value and what the max is made of the same way. Their switches and visibility selects have no tooltip.

### Pictures

Each slot shows the picture - click it to change it, the x in its corner removes it - or, with no picture yet, a dashed empty slot with a "+" that opens the file picker. "Removed" puts back Foundry's default silhouette, which the sheet shows as the empty slot.

### Attributes in macros

In a **Script** macro Foundry already provides `actor` (the selected token's actor, or your assigned character) and `character` (your assigned character). Attributes are found by the name shown on the sheet - any alphabet, not case-sensitive:

```js
// Show the selected token's HP in chat.
if (!actor) return ui.notifications.warn('Select a token first.');
const hp = actor.findAttribute('Hit Points');          // {name, value, max, ...} or null
if (!hp) return ui.notifications.warn(`${actor.name} has no "Hit Points".`);
ChatMessage.create({
  speaker: ChatMessage.getSpeaker({ actor }),
  content: `HP: ${hp.value} / ${hp.max}`,
});
```

```js
// Roll with attributes: @Name is the current value, @Name_max the max.
await new Roll('1d20 + @Strength', actor.getRollData())
  .toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: 'Strength check' });
```

```js
// Take 5 damage, not below 0. Only the fields you pass change.
const hp = actor.findAttribute('Hit Points');
await actor.updateAttribute('Hit Points', { value: Math.max(0, Number(hp.value) - 5) });
```

```js
// Every selected token at once, and every attribute of each.
for (const token of canvas.tokens.controlled) {
  const lines = token.actor.attributeList.map((a) => `${a.name}: ${a.value}${a.max !== '' ? ' / ' + a.max : ''}`);
  console.log(token.name, lines);
}
```

- `actor.findAttribute(name)` - one attribute `{id, name, value, max, key}`, or `null`.
- `actor.updateAttribute(name, { value, max, name })` - change the given fields; creates the attribute if it does not exist.
- `actor.attributeList` - all attributes, in sheet order.
- `actor.getRollData()` - what `@...` in a roll formula reads.

Values typed on the sheet are text: wrap them in `Number(...)` before doing arithmetic, as above.

### Fonts (Russian + English)

The editor's Font menu offers 15 families that all have both Cyrillic and Latin: Roboto, Open Sans, PT Sans, Montserrat, Inter, PT Serif, Lora, Merriweather, Playfair Display, Oswald, Russo One, Roboto Mono, JetBrains Mono, Caveat, Marck Script - plus the system fonts Arial, Courier, Times. Foundry's own Latin-only fonts (Amiri, Bruno Ace, Modesto Condensed, Signika) are taken out of that menu.

They load from **Google Fonts** at world start, so they need internet; offline they fall back to the default font. The list is in `module/helpers/fonts.mjs` - add a line there to add a font (pick one that lists Cyrillic on fonts.google.com).

## Health, Mana, AP and token bars

Every actor has three resources besides its attributes: **Health**, **Mana** and **AP** (action points) - numbers with a max, in `system.health`, `system.mana`, `system.ap`. They sit under the sheet's header on every page.

- The checkbox by a resource's name switches it on or off for this actor (no mana for a warrior, say). Switched off, it leaves the sheet, the GM panel and the token.
- Every resource that is on gets its own bar **above the token**, stacked: health, mana, AP. Foundry's own two bars are not drawn, and the token's "display bars" setting is not used.
- Under each resource, two selects - per character: who sees the bar (nobody / owner and GM / everyone) and who sees the number "current / max" on it (the same three). New actors: owner and GM for both. Players never see anything of a token the GM has hidden.
- The token HUD still edits the resources on the token's bar 1 / bar 2 (health and mana for new actors; change them in the token configuration).
- In rolls: `@health.value`, `@mana.max`, `@ap.value`.

Worlds from before this had `system.power`: the GM's client moves it into `system.mana` once, and every token bar that showed `power` shows `mana`.

## Attributes of new actors

A new character or NPC starts with the attributes of a list the GM edits on the panel - out of the box: Сила, Ловкость, Интеллект, Выносливость, Заметность, the attack types, Класс брони, Очки движения, Время путешествия, Регенерация, Шанс крита (20) (GM panel -> Macros -> "Attributes of new actors"). "Add the missing ones to everyone" gives every existing actor those it lacks, by name, without changing the ones it has. A copied or imported actor keeps its own attributes. The list the system starts with is in `CONFIG.DOGMALITER.defaultAttributes` (`module/helpers/config.mjs`).

## Stat check and reaction

Two **macros of the world the GM can edit in Foundry**, in the Macro Directory, their text, comments and messages in Russian:

- **"Бросок характеристики"** (`macros/stat-roll.js`) - the sheet's **Roll** button, `game.dogmaliter.rollStat()`:
  - pick a stat and its multiplier: `floor(((multiplier + d20) / 10) * stat)`;
  - tick **Attack** for an attack: the attack type (Ударная сила, Фехтование, Владение, Меткость, Рукопашный бой) and the hit multiplier; a second d20 + the hit multiplier sets the distance: 13+ middle, 10+ near, below that a miss. An attack that does not miss spends an **Атака** charge (below) - a miss spends none; with none left "Attack" is greyed out;
  - **With advantage** (attacks only): two throws - each its own hit die (distance) and stat die, both shown on the card, each under a divider line labelled «Бросок 1» / «Бросок 2» (a plain one, with a small diamond, closes them); the better one (farther distance, then the higher result) counts and is marked «(лучший)». If either hits, **one** charge is spent; a crit on either resets the crit threshold;
  - **Фехтование** crits when the stat d20 reaches **Шанс крита**: the result doubles and the threshold goes back to 20; every fencing attack that does not crit lowers it by 1, down to 13; any other attack puts it back to 20.
- **"Реакция (блок / уворот)"** (`macros/reaction.js`) - the sheet's **Reaction** button, `game.dogmaliter.rollReaction()`: pick block or dodge and a multiplier; block rolls `1d8 + multiplier`, dodge `1d7 + multiplier` (the dice are in `REACTIONS` at the top of the macro); spends a **Блок** or **Уворот** charge (one with none left can't be picked).

  From a macro of your own: `game.dogmaliter.rollReaction();` (the selected token, or your character), `game.dogmaliter.rollReaction({ reaction: 'block' })` or `{ reaction: 'dodge' }` to have it picked at once. Or drag the world's "Реакция (блок / уворот)" macro onto the hotbar.

The lists of names (attack types, attributes left out of the stat list) and the numbers are constants at the top of each macro. Players may run them (Limited permission), not change them.

**The stat check without code** - GM panel -> **Macros** -> *Stat check settings*. A switch, **Take the settings from the panel** (on by default): on, the macro takes the values from there instead of its constants (they stay in the code as they are); off, the constants written in the macro work. The settings start as the constants, so the check rolls the same until something is changed; **As in the code** puts them back.
  - *Attributes*: every name the template and the actors have, each **Stat** (in the stat list), **Attack** (in "Attack type") or **Hidden** (not in the dialog) - three buttons per row; case is ignored, a name not listed is a stat. A name nobody has yet can be added (as an attack or hidden), and taken out again (×).
  - *Formulas*: as many as wanted, each with a name, its die (d2-d100, rolled as `@die`) and a formula in Foundry's roll syntax over `@die`, `@mult` (the stat multiplier), `@stat`, `@attack` (the attack type's value), `@attackMult` - with `floor`, `ceil`, `round`, `min`, `max`, `abs` and dice (`1d4`). The original is `floor((@mult + @die) / 10 * @stat)`. Each card shows what it gives at the die's lowest and highest (or the error); up / down, copy, delete. A formula may list the stats it is for; the roll dialog then has a **Formula** choice - "Auto" takes the formula listing the stat, else the first one without a list (marked "main"). The chat card shows the formula with the roll's numbers.
  - *Attack*: the hit die (`@hit`) and its formula (`@hit + @attackMult`), from what total the distance is mid and near, whether attacks may be rolled with advantage.
  - *Crits*: rules, each on / off, checked on every roll they are for, top to bottom: **when** - on an attack (which types), a stat (in any roll) or any roll, which die is compared (the stat's or the hit's) with what threshold (an attribute's value or a number); **what it does** - result × N + N, the chat text; with the threshold in an attribute, **after** - what it becomes after a crit, how much each roll of the rule without one moves it and how far, and which other rolls put it back (none / attacks / any). The original rule is fencing's: Шанс крита, ×2, back to 20, -1 down to 13, other attacks reset it.
  - One world setting (`statRollConfig`, `module/rolls/stat-roll-config.mjs`); the macro reads it with `game.dogmaliter.statRollConfig()` (null: switched off). A world macro edited by hand before this does not read it - the panel says so; **Restore the original** fixes that (the edits are lost).

The active GM's client creates a missing one, and brings an **unedited** one up to date with the system's file when the system changes (the macro remembers a hash of the text it was given); an edited one stays as it is. GM panel -> **Macros**: each with its state (as in the system / edited by you - not updated / outdated / missing), **Run**, **Open**, **Restore the original**. With no macro in the world (deleted), the file's text runs as it is.

### Chat lines

GM panel -> **Macros** -> **Chat lines**: which lines the chat cards show - the stat check's (attack, its multiplier, advantage, charges, distance, crit, the formula with its numbers, the die rolled, the stat, its multiplier, the formula's name), the reaction's (formula, die, multiplier, charges) and the skill card's (variant, tags, paid, targets, skill check, its roll with numbers, its dice, its multiplier, passive bonus, the stat check and its formula, die, multiplier, passive bonus, conditions removed, effects, description). Two columns: **Players** (an actor a player owns) and **NPCs** (any other actor; a message with none: by who posts it). The eye in a column's head shows or hides a whole card's lines.

- A line switched off is taken out of the card before it is posted (the `preCreateChatMessage` hook, on the client that posts it): nobody sees it, the GM neither. The roll's total stays; the dice sound and 3D dice too.
- The cards mark their lines with `data-dl-line="<card>.<line>"`. A world macro edited by hand before the marks keeps showing everything until **Restore the original** (an unedited one is brought up to date by itself).
- One world setting, `chatLines` (`{players: [hidden lines], npcs: [hidden lines]}`). In code: `module/rolls/chat-lines.mjs`, `game.dogmaliter.chatLines` (`setLineShown(group, key, shown)`, `stripLines(html, group)`).

## Charges: Атака, Блок, Уворот

Ordinary attributes with a value and a max (new actors: 2 / 2; the list of new actors' attributes has them). **Charges are spent only while the character is in a started combat** - out of combat attacks, reactions and skills cost no charge. An attack that hits spends an Атака charge (a miss does not), a block a Блок one, a dodge an Уворот one; with none left the action is refused.

Once a charge runs out (value 0), it recovers: **+1 at the start of each of the character's combat turns**, until it has been +1 as many times as its max - charges spent meanwhile do not stop it; if it ends with none left, it starts over. Stepping the tracker back is not a new turn. A charge that has not run out does not recover. An actor without the attribute, or without its max, has no limit. In code: `game.dogmaliter.charges` (`get`, `canSpend`, `spend`, `recover`).

## Skills

Items of type **skill**: **kind** - **active** (used: from the bar of skills bottom left and from the sheet) or **passive** (only shown on the sheet's Skills page, never used; skills made before count as active), name, **picture** (the GM picks it - the picture button in the form, or one of the system's 16 icons under it: `assets/skills/`), description, **cost** (any of Health, Mana, AP, an Атака / Блок / Уворот charge, or an attribute by name - each with an amount), **requirements** (an attribute compared with a number: ≥, >, ≤, <, =, ≠), **tags**, a **cooldown** (turns), a **sound** played for everyone on use (file, volume; ▶ in the form plays it only for the GM), and an optional **roll**: a formula (`1d20`, `1d8`, `2d6 + @Strength` - attributes with Latin names), with **"Ask for a multiplier"** a window asks for one before the roll, as the attack does, and adds it. A **stat check** - an attribute by name rolled along with the use the way the stat check does it, ⌊(multiplier + d20) / 10 × value⌋ (with "Ask for its multiplier" the same window asks for that one too; else 0); the result is in the skill's chat card and fires the stat check's sound triggers (statRoll, nat20, nat1); a character without that attribute (or with no number in it) cannot use the skill. **Conditions** - effects that must (or must not) be on the user or on **each of their targets**: `Targets: has effect Метка, stacks ≥ 2` makes a skill work only on someone carrying two marks; an effect is found by its name (a token status's or a skill effect's; a stackless one counts 1), checked in and out of combat. A condition that the effect must be there can also **take it off on use** (the row's "On use"): *take it off* - whole, *take the stacks off* - as many stacks as it asks for (`Targets: Метка ×2` takes two marks off each target, a stackless effect counts 1), *take N stacks off* - a number of its own, set beside the choice, more or fewer than the condition asks for (asks for 1, takes 3; one with fewer loses all it has); on the user or on every target, in and out of combat; the chat card says what was taken off and from whom. **Max targets** (0 = no limit): how many targets the skill may have at once - with more targeted, a skill that acts on targets or has a condition on them is refused (the bar and the sheet show why).

Using a skill posts a **chat card in Russian** whatever the client's language, laid out as the stat roll macro's card: «Навык — персонаж» as the heading, then lines «**Label:** value» - tags, what was paid, the targets; «Проверка навыка» with its roll box, «Выпавшие кубики навыка», «Мультипликатор навыка», «Бонус пассивок»; then, when the skill has both its own roll and a stat check, a divider line (`.dl-roll-sep`); «Проверка характеристики» (the stat and its value) with its roll box, «Выпавший кубик характеристики», «Мультипликатор характеристики», «Бонус пассивок»; «Эффекты». Each roll box stays under its own lines (Foundry v14 would move them all to the bottom). The multiplier window asks only for the numbers, each with a line on what it is added to - no formulas. The targets (a targeted skill that acts on them or has a look) and, for an aimed skill, who was **hit** («Попадание», or «промах») and who was caught but does not fit its target conditions («Задеты, но не подходят») are shown as **token chips**: the token's name with a button that pans the map to it and pings it (for the one clicking only); hovering a chip highlights the token. A GM is taken to the token's scene when it is on another one; a player is told the token is on another scene, gone, or not visible to them.

**Passive skills** have a section of their own in the editor, **Passive effects** - any number of rows, each one thing the skill does all the time while the character has it (several passives add up; an active skill's rows do nothing):
- **Attribute bonus** - an attribute by name `+N` (as a skill effect's bonus: on top of the stored value, shown in the hover breakdown as "passive skill"; a character without it gets a temporary one);
- for the character's **other skills** - every one, the ones with a **tag** (several: comma-separated), or the ones **named** - **effect duration** (+N turns to the effects and attribute changes they put on; negative shortens, never under 1), **stack limit** (+N to their stacking effects' max; no limit stays no limit), **shorter cooldown** (−N turns, not below 0), **skill roll bonus** (+N to their roll), **stat check bonus** (+N to their stat check's multiplier).

The skill's sheet lists them; an active skill's sheet shows what the character's passives add to it and from which; the chat card notes it («+1 х. от: Мастер огня»). In code: `module/rules/passives.mjs` (`passiveBonus(actor, skill, type)`).

A skill's **name** (on the sheet, in the sidebar or the compendium) opens its own sheet, in the style of the system's windows: everything about it in full, by section - description; use (kind, skill check, stat check, cooldown, targets, sound); cost; requirements; conditions (in sentences); effects (on whom, what, how long, what changes, stacks and what putting it on again does). A character's copy also shows whether it can be used now and why not, and what the character has of each cost, requirement and stat; the **Use** button uses it. For the GM, **Edit in the library** opens the skill editor on the compendium's skill.

- **The skill library** - its own window, the book button in the Token controls (GM only; a key can be set under Configure Controls -> DogmaLiter). Left: **Create skill**, **Create folder**, and the folders - all skills, each folder (rename, delete: its skills move to "No folder", they are not deleted), skills in no folder; a skill card dragged onto a folder moves there. Top: search (name, tag, description), filter by tag and by what the skill costs. Main: the skills as cards - **Give** (pick the actor - players' characters first, with their players' names), **Edit**, **Delete**; a card drags onto a character sheet.
- **Create / Edit** open the skill in an editor window of its own, in three columns: the **sections** on the left (Main - kind, picture, name, tags, folder, description; Use - roll, stat check, cooldown, sound; Cost & requirements; Conditions; Effects), each with how many rows it has and a mark when something in it is wrong; the section's fields in the middle; and on the right **what comes out**, as it is typed - the skill's card, its square on the bar, and what using it does step by step. At the bottom: what is wrong (no name, a bad formula - saving shows that section) or will be dropped (empty rows, an unknown stat or effect), Cancel, Save. For a passive skill the sections about using it are greyed (their data is kept). A narrow window shows the sections as icons. A new skill made while a folder is shown goes into that folder.
- **Give** (the skill library, a skill's card): pick the character (each says if they have it already, and at which level) and, for a skill with levels, the **level** to give it at. One who has the skill already is set to that level instead.
- They are kept in the world compendium **"Навыки"** (`world.dogmaliter-skills`, created with the first skill or folder); it can also be opened in the Compendium sidebar and dragged from there.
- **Players' characters first**: every list and search of the system (the effect manager, the GM panel's talents, "Give", the talent editor's "Assigned to") puts the actors a player owns above the rest; so does Foundry's Actors sidebar, within each folder, with a person mark (`module/helpers/players-first.mjs`).
- A character gets a copy; one they already have (same source or name) is not added twice. **Editing a skill in the compendium changes every copy characters have** (by its source; a copy with no source, by the skill's old name) - a running cooldown stays.
- **Cooldown** works in combat only: a skill used by a character in a started combat can't be used again for that many of their turns (counted down at the start of each of their turns); the combat's end clears it. Out of combat skills have no cooldown - and charges in their cost are not spent.
- **An attribute in the cost** has a choice next to it in the editor: **until combat ends** (the default; skills made before had none and count as this) or **for good**. *Until combat ends*: used in a started combat, the attribute goes down and comes back when that combat ends (the GM's client does it; a combat that ended while no GM was in the world is settled when one logs in); used out of combat it is not spent at all, though the character still needs to have that much. *For good*: spent for good, in or out of combat. What skills took is kept on the actor (`flags.dogmaliter.spends`) and the attribute's hover breakdown on the sheet shows it, one line per skill: "Рывок −4 · until combat ends". The chat card says which costs were not spent out of combat.
- **Outcomes** - what else a skill does, **in a started combat only** (out of combat the skill works as before), on **self**, on the **targets** (the user's targeted tokens that are in the combat; with none targeted the skill is refused) or on **self and targets** (both, each once - targets needed too):
  - **status effect for N turns** - one of the token's statuses (the token HUD's list: Stunned, Burning...), set as the HUD sets it - the HUD shows it on and can take it off; or an effect of its own (name and picture, empty: the skill's). Optionally, any number of attribute changes (`Сила +2`, `Ловкость -1`). A status the token already has from a skill keeps the longer duration; one set by hand is left alone. The bonus is added on top of the stored value - in checks, requirements, rolls, the stat check; the fields on the sheet and the GM panel still show (and edit) the stored value, the bonus beside it. Turns count down at the start of each turn of **the one who used the skill** ("1 turn" lasts until their next turn - on themselves or on an enemy); if they have left the combat, at the bearer's own turns. The same effect again from the same skill starts its turns over - or, with **stacks** ticked, adds a stack (up to the **max**, 0 = no limit) and either **restarts the duration** or **adds the full duration** to what is left; its attribute changes count once per stack, and with **"show the number"** the count is written on the token's icon, the sheet and the effect manager. An effect belongs to the combat it was put on in: that combat's end (or the bearer leaving it) ends it. The sheet's Skills page lists the active effects with the turns left and the stacks (× ends one early).
  - **attribute** - *at once (for good)*: the stored value itself changes by the amount - **Health / Mana / AP** (by their name in Russian or English, kept within 0 and their max) or an attribute by name (a bearer without it: nothing); `Здоровье -3 → цели` is plain damage. Or *for N turns*: an attribute (by name) changes by an amount (`Ярость +1`, `Сила -2`) for that many turns: a skill effect named after the change, counted down and ended like the others, shown in the attribute's hover breakdown with the turns left. A target that has **no such attribute gets it for as long as the effect lasts** (value = the amount): a *temporary* attribute, in the prepared data only - the sheet shows it as a dashed read-only row ("temporary"), the GM panel's field is locked, and it is gone when the effect ends. Nothing about it is stored; a macro's `updateAttribute`, a talent or a skill cost that writes to it creates a real attribute instead.
  - **reset cooldown** - the target's skills on cooldown (all of them, the ones with a tag, or one by name; never the skill being used) lose that many turns of it, or (0) become usable at once.
- **The effect and skill manager** (GM) - the wand button in the Token controls (a key: GM panel -> Hotkeys): a window for a token's actor. On the left, every token of the scene in two tabs - **Players** (actors a player owns; below them, under "Not on this scene", the players' characters with no token here) and **NPCs** - each with its health bar, the player's online dot, combat and hidden marks and the number of effects; the **search** looks through both tabs at once, players first. A click shows that token (and selects it on the map), the crosshairs show it on the map. Selecting a token on the map shows it too. The header: show / hide the token, show it on the map, open the sheet. *Character* (once the GM panel's Players page): **who plays it** - each owning player, online or not, the scene they look at ("pull here"), whether it is their main character; **make it a player's character** (they become its owner and it their character); its **resources** and **every attribute**, by the sheet's groups, with a search - value and max edited in place (`12` sets, `-3` / `+5` changes; a skill effect's bonus in purple beside it). *Effects*: every effect on it - skill effects with their turns, stacks, from which skill, who put them on, what they change, whether they end with the combat; turns and stacks are changed right there (0 turns ends one; a status set by hand given turns starts running out), × takes one off. *Put on an effect*: any token status or any effect / attribute change of the compendium's skills, with turns and stacks; searchable. One put on out of combat belongs to no combat: it stays until taken off or until its turns run out in a combat (counted at the bearer's turns). *Skills & cooldowns*: the actor's skills (active / passive) with their cooldowns - change the turns left, make one or all ready (cooldowns only count in combat).
- **The bar of skills** (bottom left) shows the character's **active** skills only. Its owner arranges it with the **pencil** in its head: every active skill shows, a click hides one from the bar or shows it again, dragging moves it; on the sheet the **eye** beside Use does the same. Kept on the character's copies (`flags.dogmaliter.hudHidden`, `hudOrder`), so it stays when the compendium skill changes.
- **Character sheet -> Skills**: a search (name, tag, description), a tag filter and a kind filter; each skill with its kind, tags, roll, (red: not enough) and requirements (green met, red not, with the current value); **Use** checks them, asks for the multiplier if the skill says so (closing that window costs nothing), pays the cost, rolls (the roll is in the chat card, with dice sound / 3D dice), (charges through the charge rules: reaching 0 starts recovery), posts a chat card and fires the sound trigger "Skill used" (narrowed by the skill's name or a tag). Every payment is in the action log as "skill: <name>". The skill's own sheet shows the cost, requirements and tags (they are edited on the GM panel) and has the description editor.
- In code: `game.dogmaliter.skills` (`pack`, `allSkills`, `check`, `useSkill`, `giveSkill`).

### Aiming (experimental)

The skill editor's **Aiming** section: instead of the tokens the player targeted, the skill finds its own targets when used.
- **Projectile** - the player points at a place; it flies there in a line from their token and hits the **first token it touches** (width in cells; a range in cells, 0 = any; it stops at walls unless that is unticked). Ticked **Beam**, it goes all the way and hits **everyone its width touches** on the way.
- **Area around self** - everyone within the radius (cells) of the user's token (the user too, if ticked).
- **Area at a point** - the player points at a place (within the range): everyone within the radius around it; ticked "bursts at the first token", it flies there and bursts on the first token in the way.
- **Cone** - the player points a direction: everyone in a cone from their token, its **length** (cells) and **angle** (degrees) set in the editor (a 4-cell cone, 60°, to start with). It spreads out as a wave in the look's colours, bursting on each one hit as it gets to them.
- **Swing** - cuts in front of the token, towards the cursor: everyone within its **reach** (cells) along an arc of its **angle** (1.5 cells, 120° to start with; 360° - all around). **Swings** (1-5): how many cuts are seen - back and forth, each a little askew, each bursting on whoever it hits; the skill's outcomes still apply once.
- **The aim's preview** at the top of the section: a little board scaled to the aim, with the user, enemies (red) and allies (blue); the aim is drawn just as on the map, following a cursor that moves by itself, ringing whom it would hit and saying how many; at each stop the skill goes - the look plays, a blink moves the user. It follows every change of the fields at once. In code: `module/canvas/aim-preview.mjs` (the hits are worked out by the same `solveShot` as on the map).
- In the editor every size (range, radius / length / reach, width, angle, swings) has a **slider** beside its number - they follow each other, and the number may go past the slider's end; the angle also shows a little picture of the sector as it changes.
- A cone and a swing, with "does not reach behind walls", leave out anyone with a wall between them and the user.
- **Whom it hits**: everyone, only **enemies** (tokens of another disposition than the user's - friendly / hostile / neutral) or only **allies** (the same one) - a fireball that spares the party.
- **Move the character to the end (blink)** (a projectile, a beam or an area at a point): the user's token is moved at once to where the skill ended - the end of the beam, up to the token a projectile hit, the middle of the area - into the nearest place on the line, snapped to the grid, where it fits: no other token there and, unless walls are unticked, no wall in between; with none, it stays. It arrives as the look's flight gets there (Foundry's *blink* movement: no path, no cost). Hits count as usual, so a blink beam damages the enemies it passes through. While aiming, the landing place is outlined (a cross: nowhere to go) and the hint says how far; the card has a line «Перемещение» with the token (a button to show it) and the distance. A skill that only moves needs nothing on its targets.
- Using it: the canvas shows the line, the area (and the range as a faint ring) following the cursor, rings the tokens it would hit and says how many; **left click** (or Enter) lets it go, **Esc** (or right click) gives up - nothing is spent. It flies and bursts for everyone on the scene (its colour is set in the editor); whoever it hit become the user's targets.
- Whoever it hits **are the targets** for that use: outcomes "on targets", conditions on targets (checked on each one hit; one who does not meet them is left out - the card lists them), "max targets" (the nearest that many). Hitting nobody is a miss: the skill is still used and paid for. The character needs a token on the current scene (the controlled one is used).
- Stored in `system.aim` (`{mode: target|projectile|self|point, range, radius, width, pierce, stopOnHit, includeSelf, affects, walls, move, angle, swings, color}`, mode also `cone|slash`) - per level too. In code: `module/rules/aim.mjs`, `module/canvas/skill-aim.mjs` (`aimSkill(actor, item)`; the landing place: `shot.landing`).

### Look (the skill's visual effect)

The skill editor's **Look** section: what using the skill looks like, for everyone on the scene - what flies from the token, the trail it leaves, what bursts where it lands. An aimed skill flies where it was aimed (a beam bursts on everyone it went through, an area fills its radius); an ordinary one flies to each targeted token, and with no targets bursts on the character.
- **Ready looks** (fantasy): Plain, Fireball, Ice shard, Lightning, Arcane star, Arrow, Poison, Holy light, Shadow, Healing, Blade flurry (a dash of sparks, then cuts across each one hit) - or none. A ready look changed by hand becomes the skill's own.
- **Own look**: two colours (main and glow), glowing (light adds up) or not (paint - for shadow and smoke); **what flies** - orb, shard, arrow, lightning from the character, star, nothing - its size and speed; the **trail** - glowing tail, sparks, embers and smoke, smoke, snowflakes, none; the **impact** - flash, ring, explosion, spikes, cloud, sparkles, radiance, **slashes** (five quick bowed blades across the one hit, one after another from all sides, sparks flying off each), nothing - its size and how long it lasts.
- **Pictures**: a picture, **GIF** or video (webm / mp4) can stand for what flies (turned along the flight), be left along the trail, or play where it lands (the size of the area). A GIF plays where the browser can decode it (Chrome, the Foundry app, Firefox 133+; elsewhere its first frame); videos loop, muted.
- A **preview** above the looks plays the look over and over, laid out as the aim works (a beam through three dummies, an area, around the character).
- The aim on the map takes the look's colour when it has none of its own.
- Stored in `system.fx` (`{preset, color, glow, additive, head, headImg, headSize, speed, trail, trailImg, burst, burstImg, burstSize, duration}`) - per level too. In code: `module/rules/fx.mjs` (presets, cleaning), `module/canvas/skill-fx.mjs` (`runFx`, `skillFxData`, `playSkillFx`, `FxPreview`).

### Skill levels

A skill can have **levels**, each named freely - a number or a letter (`1`, `2`, `3` or `A`, `B`, `S`), lowest first - and **each level works its own way**: its own kind (active / passive), description, roll, stat check, cost, requirements, conditions, targets, cooldown, sound, effects, passive effects, aiming and look. Name, picture, tags and folder are the skill's, the same at every level.

- **The editor**: above the fields, **Add levels** turns the skill into levels `1` (what it is now) and `2` (a copy). Then the level buttons switch which level the fields show; **+** adds a level after the last, a copy of the one shown (named the next number or letter); the shown level's name, ←/→ to move it, the bin to remove it (down to one level, the skill has no levels any more). Every level's formula is checked on Save; the preview shows the shown level.
- **Kind per level**: the kind (active / passive) is a level's own too - set in Main while that level is shown. A character at a passive level has the skill on the sheet (Skills, as passive) but not on the bar of skills, and can't use it. The editor marks passive levels with a feather and notes it when levels differ; the talent editor's, the give dialog's and the sheet's level selects say "(passive)"; a talent raising a skill to a passive level says so in its chat card and the log.
- **A character's copy** is at one level - the first unless set otherwise. On the sheet's Skills page the **GM** picks it from a select beside the name; players see it as a badge. The bar's tooltip, the skill's sheet (every level, the current one marked) and the chat card's heading («Огненный шар (ур. B)») show it. Editing the compendium skill keeps every copy at its level (a removed level: back to the first).
- **Talents**: in the talent editor, a skill with levels in a rank or option has a select - **the level that rank gives**. A character without the skill gets it at that level; one who has it **at a lower level goes up** to it (one at the same or a higher level is left alone). The chat card and the log say so («Огненный шар: уровень ↑ 3»). Taking that rank back lowers the skill again to where it was - unless its level has been changed since.
- Stored: the compendium skill's `system.levels` (`[{id, name, data}]`; the first level's `data` is null - it is the skill's own fields; the others hold the level's fields); the copy's `flags.dogmaliter.level` (a level's id; none: the first); a rank's `skillLevels: {uuid: levelId}`; a learnt rank's record `raised: [{item, source, from, to}]`. The copy's `system` is the level's fields at preparation (`prepareDerivedData`), so every rule reads the level without knowing about levels. In code: `module/rules/skill-levels.mjs` (`levelChoices`, `copyLevel`, `setLevel`, `nameWithLevel`); `giveSkill(actor, skill, {level})`.

### Variants

An active skill can have **variants** - ways of using it the player picks from each time: a Fireball thrown as one ball or as a volley, a strike to the head or to the legs. **Each variant works its own way**: its own cost, requirements, conditions, roll, stat check, targets, cooldown, sound, effects, aiming and look. The skill's kind, description, passive effects, name, picture, tags and folder are shared.

- **The editor**: the **Variants** section - **Add variants** turns the skill into two variants: the first (what it is now) and a copy. Each variant is a card: its **name**, its **picture** (empty: the skill's), a short **description** (shown when picking), what it costs and does in short, ↑/↓ to move it, the bin to remove it (down to one, the skill has no variants any more), **Configure** - shows its fields. In the sections a variant changes (Use, Cost & requirements, Conditions, Effects, Aiming, Look) a bar above the fields says whose they are and switches between the variants (**+** adds one, a copy of the one shown). The preview on the right shows the variant shown; its steps start with "the user picks how to use it".
- **Using it** (the bar of skills, the sheet's Use, a macro): a window opens before anything is checked or paid. First **compact**: every variant as a card side by side - its picture, name, key (1-9), description, and a line each for what matters: **cost** (red when there is not enough), **roll**, **check**, **aiming** (or **targets**), **cooldown**, **effects** - the same lines on every card ("none" where a variant has none), the ones that differ between the variants lit up; a card that can't be used now is red, with the reasons. **Details** (or D) opens the big view: on the left the variants in short, on the right the variant picked in full, as the skill's sheet shows it, measured against the character - can they use it, what each cost takes and what they have, the roll, the aim, every effect - and its look, playing; **Back to variants** (or D) returns. A click picks, a double click or Enter (or **Use "…"**) uses it; 1-9 and the arrows pick; Esc or closing it uses nothing. The variant used last is picked first next time (this client, until reload). The window follows the character and their targets while open.
- The chosen variant is used exactly as a skill would be: its aiming, its cost, its effects. The chat card has a line «Вариант: …»; the action log says which. The **cooldown is the skill's**: whichever variant was used, the skill waits (each variant may set its own length).
- **The bar of skills** marks a skill with variants (a branch icon in the corner); its tooltip lists them (⛔ the ones that can't be used now). The square is blocked only when no variant can be used. **The character sheet** shows a chip with the variants' names (the other chips are the first variant's). **The skill's sheet** has a tab per variant: the sections below are the one picked, and **Use "…"** uses that one without asking.
- **Levels**: variants belong to a level - every level has its own set. In the editor the Variants section and the bar show the level shown's; a new level copies the variants of the one shown. A level can add a variant, drop one or make one stronger; a character's copy uses its level's variants.
- **Macros**: `game.dogmaliter.skills.useSkill(actor, item, { variant: 'Залп' })` - a variant's id or name (not case-sensitive) - uses it without asking. The `skill` sound trigger's data has `variant` (its name, or null).
- Stored in `system.variants` (`[{id, name, img, description, data}]`; the first variant's `data` is null - it is the skill's (level's) own fields; the others hold their own set of the variant fields); in a level's `data` too. In code: `module/rules/skill-variants.mjs` (`variantsOf`, `hasVariants`, `variantView(item, idOrName)` - the copy as that variant, `findVariant`), `module/apps/skill-variant-picker.mjs` (`chooseVariant(actor, item)`).

## Talent trees

Trees of talents the GM draws, gives to characters, and players spend talent points on. Each rank of a talent can raise an attribute or a resource and give skills from the skills compendium.

- **GM panel -> Talents**:
  - *Talent trees* - each with how many characters have it, how many talents it has, and the **points spent in it by all characters** (hover: by whom); **Create tree**, **Import** (a `.json` exported from this or another world); each tree: edit, copy, export, delete (optionally resetting everyone's progress in it first).
  - *Characters' talent points* - every player's character (and any actor that has a tree), each a **folded card**: one line with its name, how many trees it has (hover: which), the points spent in all of them and its shared points; the arrow (or the trees count) unfolds it, **Unfold all / Fold all** does every card. What is unfolded stays so while the panel is open. Unfolded: its **shared** points and, by each of its trees, **that tree's own points** (`5` sets, `+2` / `-1` changes; the -/+ buttons, Shift: by 5) - a tree spends its own first, then the shared ones (unless it is set to its own only), a tick per tree to give / take it (taking away a tree they learnt in asks: reset it, or leave what was learnt), what they spent, open their tree, **reset** a tree (points back, bonuses and skills taken back). **Give everyone** adds points to the shared pool of everyone with a tree.
- **The editor** (a window per tree): a canvas you pan (drag) and zoom (wheel).
  - Double-click empty space: a new talent. Drag a talent to move it (snaps to a 20-unit grid while "Grid" is on; Alt: free). Del deletes the selected talent or connection, Ctrl+D copies a talent, Ctrl+S saves.
  - Connections: right-click a talent (or "Connect", then click one), then click the next - a connection; again on the same pair removes it; it chains on from the last talent, and a double-click on empty space adds a new talent already connected. Esc ends it. A click on a connection selects it: straight, curved or **elbow**, **the parent's rank it needs** (shown on the connection as "≥2"), its **look** - colour (or the tree's), solid / dashed / dotted line, thickness, a direction arrow, a label in the middle - its **requirements** (attribute conditions, as a talent's: the connection counts for the next talent only while the character meets them; marked "!" on the line, closed ones drawn grey and dotted for the player), reverse, delete.
  - The inspector on the right (drag its left edge to make it wider; double-click the edge: default width, remembered per browser): with nothing selected, the **tree's settings** - name, description, background picture and **background colour** (under the picture, or alone), colours (what can be learnt now; connections and what is learnt), where its points come from (**the tree's own points + shared** - its own spent first - or **the tree's own points only**), who has it. With a talent selected: picture (a file, or Font Awesome classes such as `fa-solid fa-fire`), name, description, kind (minor / notable / keystone - size and default shape), shape, size, colour, **seen by players**: always; *hidden until the talent before it is learnt* (then it appears by itself); *hidden until requirements are met* (appears by itself once the character meets the talent's attribute requirements); or *hidden until the GM reveals it* - to each character apart: in that character's tree **Ctrl+click** (or Alt+click) the talent, again to hide it (works in both hidden modes; the actor's `flags.dogmaliter.talents.revealed`); **ranks**, **cost per rank**, **points spent in the tree first**, a **choice group** (only one talent of a group can be learnt), **which parents are needed** - any one, every one, or **the ticked ones** (each incoming connection with a tick "required" and the **rank** its talent needs, `≥ 1` = learnt at all), **closes talents** - the talents this one closes and that close it (both ways: once one side is learnt the other cannot be; drawn in the editor as a dashed red line; the player sees a closed talent greyed with a ⛔), **attribute requirements** (as a skill's); **what each rank gives** - bonuses (an attribute by name - added to its value; or Health / Mana / AP - their current value, max, or both; any amount, negative too) and skills (the **Skill** button opens a picker: every skill as a card, search by name, tag or description, a tag filter, a click adds it; or drag a card from the picker or the skill library onto the rank; "Same as previous" copies the rank before); **options to choose** - a rank can have several options (each a name, bonuses and skills): learning the rank, the player picks one of them in a window of cards - each option's bonuses and skills, a skill's name opens its description in place, the book its sheet - on top of what the rank always gives (one option alone is just given); a sound played for everyone on learning it.
  - The tree is a draft until **Save**; closing with unsaved changes asks.
- **Rules**: a talent with no incoming connections is open from the start; one with some opens once its parents are learnt as it says (any one, every one, or the ticked ones), each to the rank its connection asks for and with the connection's requirements met. Learning a rank needs its cost in points, the attribute requirements, the points spent in the tree, no other talent of its choice group learnt, and no learnt talent that closes it. Taking a rank back is refused (for the player) while another learnt talent depends on it - on that rank too.
- **The GM resets**: in a character's tree (GM panel -> Talents -> the eye) **right-click** a talent: a menu - **take back the last rank**, **take back the whole talent** (both whatever stands on it: those stay learnt), **reset the branch** (asks first), show / hide it to that character. **Shift + right-click** resets the **branch** at once - that talent and every learnt talent that would no longer be open without it (a talent another learnt path still holds stays) - and the **reset** button in the window's header the whole tree, at any time; on the GM panel the same button by each tree. A reset also takes away the skills the tree's talents gave, even ones whose records were lost. Points always come back to the pool they were paid from; bonuses, created attributes and skills are taken back.
- **The player**: character sheet -> **Talents** - their points (in the tree's window: the total, and how much is the tree's own and how much shared), each tree with what is learnt and spent, **Open tree**. In the tree: click a talent to learn its next rank, right-click to take back its last rank; the tooltip shows the description, cost, what each rank gives (and the options to choose from, or the one chosen) and why it cannot be learnt yet. Hidden talents (and their connections) are not shown to players; the GM sees them dimmed with an eye mark.
- **What learning does**: the bonuses change the stored values themselves (the action log shows them as "talent: <name>"), so every roll, macro and panel sees them; an attribute the character lacks is created (and removed again when that rank is taken back). Skills are copies from the compendium as the skill library gives them (so editing the skill reaches them), marked with the talent and rank that gave them: **taking that rank back (or resetting the talent, branch or tree) removes them**; one the character already had is left alone (and stays). A chat card says what was learnt (its skills are links: a click opens them), the talent's sound plays, and the sound trigger **"Talent learnt"** fires (narrowed by the talent's or the tree's name). Every rank remembers what it cost and gave, so taking it back returns exactly that, even after the GM has changed the tree. **The action log** (GM panel -> Log, kind "Talents") keeps every talent learnt (tree, rank, option chosen, points spent by pool, what it gave), every rank taken back and every reset of a talent, branch or tree (what came back, which skills were taken away), the talent points the GM gives or takes, the trees given or taken away and the hidden talents revealed.
- Players need **Observer** on the "Навыки" compendium to learn talents that give skills (the default for a new world compendium); without it nothing is spent and they are told so.
- Stored in the world setting `talentTrees` (the trees) and each actor's `flags.dogmaliter.talents` (`points`: unspent per pool - `shared` and each tree's id; each rank's record keeps `paid: {pool: n}`; `trees.<id>.nodes.<id>`: one record per learnt rank). In code: `game.dogmaliter.talents` - `open(actor)`, `edit(treeId)`, `getTrees()`, `learn(actor, treeId, nodeId)`, `refund(...)`, `resetTree(actor, treeId)`, `resetBranch(actor, treeId, nodeId)`, `learn(..., {choice: index})`, `setPoints(actor, pool, value, {relative})`, `pointsIn(actor, pool)`, `assign(treeId, actorId, on)`; hooks `dogmaliter.talentLearned` / `dogmaliter.talentRefunded` `(actor, tree, node, rank)`.

## Selected token's quick bars

While you have a token selected that you own:

- **above the macro hotbar** - its health, mana and AP (those switched on): -/+ change by 1 (Shift: 5), the number field takes `12` or `-3` / `+5` (within 0 and the max), the second field is the max;
- **bottom left, above the charges** - its active skills (as its owner arranged them: the pencil) as square pictures, two to a row, in a tall panel of a fixed height (twelve rows, at most half the screen; there even with no skills), scrolling when there are many: the name (and cost) on hover, the turns of cooldown on the picture, greyed when it can't be used now; a click uses it;
- **bottom left, above the players list** - its charges Атака, Блок, Уворот: -/+ by 1 (reaching 0 starts recovery), "↻ 1 / 2" while recovering (+1 so far / as many as the max). The GM also gets **↻ +1**: one recovery step, for a fight without the combat tracker.

With several tokens selected they show the first and how many more there are.

**Moving them**: each panel is dragged by its head (the name) and stays where it is dropped, floating over the screen; the skills panel is also **resized** by its bottom-right corner (the squares fill it, as many to a row as fit). A **double click** on the head puts a panel back in its place and size. Kept per user (the `hudLayout` setting), so it follows the player to another browser; `game.dogmaliter.resetHudLayout()` puts them all back.

## Dialogs

Every window that asks something - confirmations, the stat check and reaction, a skill's multiplier, giving a skill, importing a tree, a talent's options - is in the panels' dark colours and wider than Foundry's (520px): `module/helpers/dialogs.mjs` (`wait`, `confirm`, `prompt`, same options as Foundry's DialogV2), styles in `src/scss/components/_dialogs.scss`.

## GM panel

The sliders button in the Token controls (GM only), or a key (the panel's **Hotkeys** page). Laid out as the skill editor: the pages listed on the left, each with how many things it has (the Scene page's sections under it); at the bottom of that list the pause (a click toggles it), the scene and how many players are online (a click opens the effect manager's Character page). A narrow panel shows the list as icons.

- **Scene** - its sections, picked in the list on the left:
  - *Scenes* - every scene, with a search: view it or activate it.
  - *Controls* - the viewed scene: pause, pull every player here; global illumination, token vision, darkness (slider and Day / Dusk / Night), fog reset, weather.
  - *Lights*, *Doors*, *Sounds* - every light source, door and ambient sound of the scene, with a search by name or by the region it stands in, "show on map", and on/off (open / close / lock for doors) one by one or all at once. Doors have no names: they are numbered and labelled with the regions they are in. "Open all" leaves locked doors locked.
- **Groups** - groups of characters: a party, a squad, the passengers of a carriage. "New group" (or "From selected": the characters of the tokens selected on the map); the name is edited in place; members are added from a list (players' characters first, marked @) or "Add selected", and taken out one by one; deleting a group leaves the characters. Each group shows how many members it has, how many of its players are online, how many are on this scene, who is out of health, and its **health / mana / AP added up**; each member: picture (opens the sheet), who plays it and whether they are online, on the scene or not, its effects, its resource bars, the crosshairs to show its token. **Select on the map** selects the group's tokens. **Put on the map**: every window steps aside and the group's formation follows the mouse over the map; a click puts it there - a block of cells around the one clicked, one token per member. A player's character (or a linked actor) already on the scene moves there instead of getting a second token; the others get new tokens. Alt + click: the new tokens are hidden. Esc or a right click cancels. Then the windows come back. Kept in the `actorGroups` world setting (`game.dogmaliter.groups`).
- **Regions** - draw a new region (rectangle, ellipse, polygon: the buttons switch the map to that tool); every region of the scene: rename, recolour, show it on the map (selects it for editing), switch it off, configure, delete, see which tokens are inside. Each region's behaviors: add one of any type (anything but footsteps opens its configuration), switch on/off, configure, delete. Footsteps are set up right in the list: sound, volume, step interval, range.
- **Sounds** - quick-sound buttons, sound bindings, footstep regions (below).
- **Talents** - the talent trees and the characters' talent points: see "Talent trees" above.
- **Macros** - the system's macros (stat check, reaction; above), the **stat check's settings** (which attributes roll and how; above) and the **attributes new actors start with**.
- **Hotkeys** - which key opens which window, or straight one of its pages: the GM panel (and each of its pages, Groups, Music and Settings too), the effect manager (and Effects / Skills / Character), the skill library, **the talent trees** of the selected token's character or your own (works for players too), Foundry's character sheet. **Set a key** waits for the next key (Ctrl / Shift / Alt with it; Esc cancels); a key used by something else is marked; × takes a key off; an action may have several. Pressing a page's key while that page is open closes the window. They are Foundry's own keybindings (the same as Configure Controls -> DogmaLiter), kept per browser.
- **Settings** - the system's world settings in one place; each applies at once, for everyone:
  - *Cursors*: whose mouse cursor is shown on the map - players' cursors are seen by **everyone / the GM only / nobody**, and whether players see **the GM's cursor** (other GMs always do). Foundry's own "Show cursor" permission only stops a user sending theirs; this hides them on every client (`module/helpers/cursors.mjs` wraps the ControlsLayer's cursors). Settings `cursorsPlayers`, `cursorGm`.
  - *Players' token panels*: which of the three quick panels (resources, skills, charges) players get - the GM always has all three (`hudPanels`); "Put back" returns this GM's own panels to their places.
  - *Action log*: how many entries it keeps, 50-5000 (`logLimit`, 500 by default).
  - *Lists, sound, groups*: players' characters first in Foundry's Actors sidebar (`playersFirstSidebar`; the system's own lists always sort so); the footsteps master switch; groups put down hidden (`groupPlaceHidden`; Alt + click does the opposite).
  - Buttons to Foundry's own settings and Configure Controls.
- **Music** - Foundry's playlists, managed better than in the Playlists sidebar:
  - *Now playing*: every track playing in any playlist, with its time and a progress bar (and how many play at once); pause, stop, stop everything.
  - *Several at once*: any number of tracks from different playlists and folders play together - starting one never stops another playlist. Inside an "in order" / "shuffle" playlist Play swaps its track; **Layer** (the layers button next to a track while another of that playlist plays) or **Shift+Play** puts it on top instead. When one of several layered tracks of such a playlist ends, only it stops (Foundry would go to the next track and cut the rest); the last one goes on to the next as usual.
  - *Library*: playlist folders (as deep as Foundry allows) and playlists - new folder / subfolder / playlist (in the folder clicked), rename in place, delete (a folder's contents move up a level), collapse; drag a playlist onto a folder, or onto the library's head to take it out of folders; import a server folder as a new playlist; a search through folders, playlists and tracks.
  - *The playlist picked*: name, mode (in order / shuffle / all at once / soundboard), channel, order (by name / by hand), fade, folder; play / stop it all; delete it. Adding tracks: **Upload files** from the computer (or drop audio files onto the page) - they are uploaded to `worlds/<world>/music/<playlist id>`; a file or a whole folder from the server. Each track: play / pause (it goes on from there), stop, loop, volume, listen alone (only the GM hears it), rename, take out; drag it to reorder (the playlist turns to "by hand"), or onto another playlist in the library to move it there.
  - It is all Foundry's own Playlist / Folder documents: the Playlists sidebar shows the same, players hear the same. `module/apps/music.mjs`, `templates/apps/gm-panel/music.hbs`.
- **Log** - every change to attributes, health / mana / AP and charges, and every **talent** learnt, taken back or reset (what it cost and gave, which skills were taken away), talent points given, trees given / taken away, hidden talents revealed - newest first: when, whose, who made it, before -> after (+/- for numbers), and why when the system knows (a charge spent on an attack, recovery at a turn start or by the GM's button, changed by hand on the quick bars); plus lines the macros add ("miss - no charge spent"). Search, a filter by kind, "Clear". The last 500 entries are kept - or as many as the Settings page says (the `actionLog` world setting, written by the active GM's client). Macros can add a line: `game.dogmaliter.actionLog.note(actor, 'текст')`.

## Sound bindings

On the panel's Sounds page: "when this happens, play this sound and/or run this macro".

| Event | Narrowed by |
|---|---|
| Panel button - a button under "Quick sounds" | its name |
| Stat check, Rolled a 20, Rolled a 1 | stat |
| Attack, Attack: missed / near / middle distance, Crit | attack type |
| Block, Dodge (the reaction macro) | character |
| Combat starts, Combat ends | - |
| Turn starts | character |
| Talent learnt | talent or tree |
| Custom event | its name |

Leave the second field empty for "any". **Who hears**: everyone, only the one who triggered it, or only the GM. The macro gets `trigger`, `values`, `actor`, `token`, `data` (the roll's numbers) and `binding` as variables. If the player who triggered it may not run the macro, the GM's client runs it. The stat check and reaction macros can't be bound (a roll inside a roll).

Fire a custom event from any macro:

```js
game.dogmaliter.fireTrigger('custom', { values: ['Взрыв'] });
```

Every event also calls the hook `dogmaliter.trigger` with `(trigger, {values, actor, token, data})`.

## Footsteps by region

A Region Behavior: draw a region, open its configuration -> **Behaviors** -> "+" -> **Footsteps**.

- **Sound**: one file, or a pattern with `*` (`sounds/steps/grass-*.ogg`) - each step plays a random matching file, never the same twice in a row. Players may not browse files, so the GM's client looks the pattern up when the behavior is saved; after adding files to the folder, press the refresh button next to the region on the panel.
- **One step every (spaces)**, **volume**, **heard up to** (scene units; 0 = everywhere), **who hears** (everyone nearby / those who see the token / the owner and the GM), **priority** (where regions overlap).
- Every client plays the steps itself, following the token's animation, on the Environment volume channel. The volume falls off with the distance to the listener: your selected tokens, else your own tokens; a GM with nothing selected hears every step. Flying, burrowing and teleporting tokens make no sound; players never hear tokens the GM has hidden.
- The panel's Sounds page lists the scene's footstep regions (on/off each, open the configuration) and has a switch for all of them.

## Loot on the ground

Items lying on a scene, that players walk up to and pick up.

- **Putting it down (GM)**: drag an item onto the map - from the DL_shop module's "DogmaLiter" compendium (the items imported from the site), the Items sidebar or a sheet. A window asks for the **quantity** (items with a quantity), the **pick-up distance** in cells (1 - the next cell, 0 - only standing on it), **hidden from players**, **who sees it** - players ticked (none ticked: everyone) - and its **look on the map**: the item's picture, one of the system's drawings (sack, pouch, crate, scroll, a glint - `assets/loot/`) or a picture of your own (a path, or the file browser). The item lies as a tile, one cell in size; Inspect still shows the item's own picture. The Tile HUD's bag button opens the window again.
- **Moving it (GM)**: on the Tokens layer drag it with the mouse - it snaps to the cells' centres (Shift: anywhere; Esc: put it back); a double click opens its settings. On the Tiles layer it is a tile like any other: move, resize, delete.
- **Who sees it**: the GM always (a hidden one half see-through); a player when it is not hidden and they are among those ticked (or none are) - and only where their tokens see, as anything on the map.
- **Right click** on it (Tokens layer; a token standing on it covers it): **Inspect** - the item's picture in a window; **Pick up** - for one of your tokens (the selected ones, else your character's) within the distance, with no wall between; greyed out with the reason otherwise. The GM's menu also has **Settings** and **Remove**.
- Picking up runs on the GM's client, one at a time - two players cannot both take it: the item goes into the token's actor's inventory (added to a stack of the same name), the tile is removed, and the GM gets a whisper in the chat («Торвальд подбирает: Меч ×2»). Needs a GM in the game.
- `game.dogmaliter.loot`: `placeLoot(dropData)`, `configureLoot(tile)`, `inspectLoot(tile)`, `pickUpLoot(tile)`, `lootOf(tile)`, `canSee(tile, user)`.

## Chests and the dead

Places that hold items: a token walks up, opens them and takes what is inside.

- **A chest as a picture**: put down any tile, then the Tile HUD's **chest** button - its name and reach (cells). On the Tokens layer the GM drags it about like loot; a double click opens it.
- **A chest as an area**: draw a region -> **Behaviors** -> "+" -> **Chest (loot)** - its name is the behavior's (or the region's), the reach counts from the region's edge (0: only standing inside). Players never see the region; a right click inside it opens the chest. Disabled: closed to players.
- **A dead body**: a token whose actor no player owns, with the **Dead** status. Players right-click it -> **Search**. It holds its actor's inventory (items of type item; an unlinked token - its own copy). The GM fills it beforehand: the Token HUD's **bag** button opens the token's loot window at any time. Or gives the actor a **loot table** (the GM's select at the top of the sheet's Inventory page): each time one of its tokens is put on the map - dragged, pasted, placed with a group - the table is rolled for that token and the GM sees what came out (**Add** to its inventory, **Replace**, **Roll again**, **Cancel**), one token at a time. An unlinked token gets its own; a linked one adds to the actor itself.
- **The window**: what is inside, with the rarity's colour; **Take** (the stack), **1** (one of it), **Take all** - for your token in reach (the selected one, else your character's), with no wall between for tiles and bodies. Taking runs on the GM's client, checked again: the item moves into the token's actor's inventory (on a stack of the same name) and the GM gets a whisper («Торвальд забирает из «Сундук»: Меч, Зелье ×2»). The window follows what changes for everyone.
- **The GM's window**: drag items in (or onto the chest on the map), change numbers, × to remove, **Empty**; pick a **loot table** and **Generate** - see what came out, then **Add**, **Replace** what is there, or **Roll again**.
- **Locked chests**: the GM locks a chest (the lock in its window, its right-click menu, the Tile HUD, the GM panel) and may name a **key** - an item: a player whose token's actor carries an item of that name opens it; with no key, nobody but the GM. A locked chest says so in the menu, the window and the prompt; taking from it is checked on the GM's client too.
- **The prompt**: with one of your tokens in reach of a chest, a button under the nearest one says **Open** with its key (**E**, changed in Foundry's Configure Controls - "Open the chest nearby"), or that it is locked; a click or the key opens it. Each chest has its own switch (on unless turned off): its settings, the lock window, its right-click menu, the GM panel's **Chests** page (also all at once). A chest without it - a secret stash - gives no sign: no button, and the key does not open it.
- **GM panel - Chests**: the scene's chests - picture and kind, locked, the table, what they hold - with open, generate, lock, the prompt, key, settings, show on the map, and seen by players or not (a tile's hidden / a behavior's disabled); the prompt on or off for all of them.

## Loot tables

The Token controls' **dice** button (GM) - or `game.dogmaliter.lootTables.open()`.

- Tables on the left; on the right the one picked. Drag items (or a folder of items from a compendium - the DL_shop "DogmaLiter" one) in: each becomes an entry, with the site's rarity if the item has one.
- **How it rolls**: **Chances** - every entry on its own with its chance %: anything from nothing to everything; **Picks by weight** - as many rolls as **Rolls** says, each picking one entry by its weight. **Rolls** - a number, dice (`1d3`) or a range (`2-4`).
- **An entry**: **rarity**, **chance** % or **weight**, **how many** (a number `1`, dice `1d4` / `2d6+1`, or a range `2-5` - each number in it as likely; 0 or less - nothing), **group** (entries of one group exclude each other: one of them at most), **once** (picks: comes out once at most), **keeps out** (other entries, or whole groups: if this one came out, they do not - and the other way round), on / off; a click on its picture opens the item. **Overall** shows its chance after rarity (for picks, its share of one pick).
- **Groups**: once entries have a group, the table lists its groups - each with a **rarity** that, when set, replaces the rarity of all its entries (their colour and multiplier); «as the entries» leaves each its own.
- **Rarities**: each table gives each rarity (common ... unique, as on the site) a colour and a **multiplier** of the chance or weight - ×0.1: ten times rarer.
- **Try a roll** shows one roll; **×1000** rolls a thousand times: how often each entry came out, how many on average, how many rolls came out empty.
- Kept in the world setting `lootTables`; `game.dogmaliter.lootTables.rollTable(id)` rolls one: `[{entry, quantity}]`.

## Where it lives

| File | What |
|---|---|
| `module/canvas/token.mjs` | the stacked resource bars above tokens |
| `module/documents/token.mjs` | no HUD bar for a switched-off resource |
| `module/helpers/migration.mjs` | one-time data changes (`power` -> `mana`; the new stats in the list of new actors' attributes) |
| `macros/stat-roll.js`, `macros/reaction.js` | the stat check and reaction macros' original texts |
| `module/rolls/stat-roll-config.mjs` | the stat check's settings from the GM panel (attribute kinds, formulas, the hit roll, crit rules) and the switch |
| `module/rolls/system-macros.mjs` | the world's system macros: create, keep up to date while unedited, run, restore |
| `module/rolls/chat-lines.mjs` | which lines the chat cards show, for players' characters and NPCs; the filter that takes the others out |
| `module/rules/charges.mjs` | charges: spend, recover at the start of a turn |
| `module/rules/action-log.mjs` | the action log; `templates/apps/gm-panel/log.hbs` |
| `module/rules/skills.mjs` | skills: the compendium, check, use, give, copies, cooldowns |
| `module/rules/skill-levels.mjs` | skill levels: a copy's level, applying its fields, setting it |
| `module/rules/skill-variants.mjs` | skill variants: a level's variants, a variant's view of a copy |
| `module/apps/skill-variant-picker.mjs` | the window that asks which variant to use; `templates/apps/skill-variants.hbs` |
| `module/helpers/skill-sections.mjs` | a skill described section by section (the skill's sheet, the variant picker) |
| `module/rules/aim.mjs` | aiming a skill (experimental): modes, range, radius, labels |
| `module/canvas/skill-aim.mjs` | aiming on the canvas: the preview, the hits |
| `module/canvas/aim-preview.mjs` | the skill editor's aim preview: the aim on a little board, a cursor of its own, the look at each stop |
| `module/rules/fx.mjs` | a skill's look: the ready looks, cleaning |
| `module/canvas/skill-fx.mjs` | drawing a skill's look: flights, trails, bursts, pictures / GIFs / videos, the editor's preview |
| `module/sheets/skill-sheet.mjs` | a skill's sheet - it in full, and its state for a character; `templates/item/skill-view.hbs` |
| `module/helpers/chat-language.mjs` | the skill's chat card and multiplier window in Russian whatever the client's language |
| `module/rules/passives.mjs` | passive skills: attribute bonuses and boosts to other skills (effect turns, stack limit, cooldown, roll, stat check) |
| `module/rules/outcomes.mjs` | skill outcomes: effects for N turns (their stacks, countdown and end), cooldown resets - in combat only; conditions; the catalog of effects |
| `module/apps/skill-library.mjs`, `module/apps/skill-editor.mjs` | the skill library window and the skill editor; `templates/apps/skill-library/`, `templates/apps/skill-editor/` |
| `module/apps/effect-manager.mjs` | the GM's effect and skill manager; `templates/apps/effect-manager.hbs` |
| `module/apps/token-resources.mjs` | the selected token's quick bars, moving and resizing them; `templates/hud/token-resources.hbs`, `templates/hud/token-charges.hbs`, `templates/hud/token-skills.hbs` |
| `module/apps/gm-panel.mjs` | the GM panel; `templates/apps/gm-panel/` |
| `module/apps/music.mjs` | the GM panel's Music page: playlists, folders, uploads, now playing |
| `module/rules/groups.mjs` | groups of characters: storage, putting a group on the map; `templates/apps/gm-panel/groups.hbs` |
| `module/rules/loot.mjs` | loot on the ground: putting items down as tiles, who sees them, picking up; what the other loot shares - reach, giving items, the right-click menu, dragging tiles; `src/scss/components/_loot.scss` |
| `module/rules/containers.mjs` | chests (tiles, the region behavior "Chest (loot)") and dead bodies: what they hold, taking, filling, generating |
| `module/rules/loot-tables.mjs` | loot tables: storage, rarities, rolling (chances / picks, groups, exclusions, dice) |
| `module/apps/loot-window.mjs` | a chest's or a body's window; `templates/apps/loot-window.hbs` |
| `templates/apps/gm-panel/chests.hbs` | the GM panel's Chests page (module/apps/gm-panel.mjs) |
| `module/apps/loot-tables.mjs` | the loot table editor; `templates/apps/loot-tables.hbs` |
| `module/helpers/gm-requests.mjs` | players' requests run on the active GM's client, one at a time, with an answer |
| `module/helpers/dialogs.mjs` | the system's dialogs, themed and wider; `src/scss/components/_dialogs.scss` |
| `module/rules/talents.mjs` | talent trees: storage, rules, learning / refunding / resetting, points |
| `module/apps/talent-canvas.mjs` | the canvas the editor and the viewer draw a tree on (pan, zoom, drag, tooltip) |
| `module/apps/talent-editor.mjs`, `module/apps/talent-viewer.mjs`, `module/apps/talent-pickers.mjs` | the tree editor (GM), an actor's trees, the skill picker and the option choice; `templates/apps/talents/`, `templates/apps/gm-panel/talents.hbs` |
| `module/rules/stat-breakdown.mjs` | the sheet's hover breakdown of attributes: base, talent bonuses, effects; styles in `src/scss/components/_stat-breakdown.scss` |
| `src/scss/components/_attribute-order.scss` | the Attributes page's groups and drag grip (plain CSS, appended as is to `css/dogmaliter.css`) |
| `src/scss/components/_talents.scss` | their styles (plain CSS, appended as is to `css/dogmaliter.css`) |
| `module/audio/triggers.mjs` | sound bindings and the events that fire them |
| `module/audio/footsteps.mjs` | the Footsteps region behavior |
| `module/helpers/settings.mjs` | world settings and the panel's keybinding |
| `module/helpers/hotkeys.mjs` | the keys that open windows and pages; the GM panel's Hotkeys page sets them |
| `module/helpers/cursors.mjs` | whose cursors are shown (the Settings page) |
| `module/helpers/players-first.mjs` | players' characters above the rest in lists and in the Actors sidebar |
| `src/scss/components/_gm-panel.scss` | the panel's and the roll dialog's styles |
| `module/sheets/actor-sheet.mjs` | the sheet class: tabs, add/delete attribute, "Use portrait", the always-open description editor |
| `templates/actor/actor-sheet.hbs` | the markup: the left side and the pages |
| `module/documents/actor.mjs` | attribute storage (`attributeList`, `addAttribute`, `removeAttribute`), roll data, the name going on the tokens |
| `module/helpers/fonts.mjs` | the editor's fonts |
| `src/scss/components/_r20-sheet.scss` | the sheet's styles and colours (variables at the top) |
| `lang/en.json` | all sheet labels (`DOGMALITER.Sheet.*`) |

Attributes are stored in `system.attributes`, keyed by a random id so a rename never moves the data: `{ "k3Jd9...": { "name": "Hit Points", "value": "22", "max": "30" } }`. Values are stored as text; a numeric one becomes a number in roll data. The description is HTML in `system.biography`.

---

# Original boilerplate notes

This system is a dogmaliter system that you can use as a starting point for building your own custom systems. It's similar to Simple World-building, but has examples of creating attributes in code rather than dynamically through the UI.

## Usage

There are two ways to get started: using the DogmaLiter system generator command or manually renaming and updating files.

Regardless of which method you choose, think carefully about your system's name. Your system's package name when submitted to Foundry must be formatted like `alphanumeric-lowercase`, and it must be unique. Check the Foundry systems package list for conflicts before committing to a name!

> **Data Models**
>
> If you would like to use DataModel classes instead of the older template.json configuration, you'll need to use the `npm run generate` command described below and choose to enable them when asked. DataModels are currently an optional feature, and are only availabe in the generator CLI due to that.

### Generator

This system includes a generator CLI in `package.json`. To use it, you must have [node.js](https://nodejs.org) installed, and it's recommended that you install node 20 or later.

> **Python Generator**
> 
> If you would rather use Python than node, there’s an excellent Python-based generator created by Cussa at https://github.com/Cussa/fvtt-dogmaliter-initializator. Give it a shot!

Once you have npm installed, you can run the following in your terminal or command prompt:

```bash
npm install
npm run generate
```

Your terminal should prompt you to name your system. Read the instructions carefully, the letter case and special characters in each question matter for correct system generation.

Once the generator completes, it will output your system to `build/<your-system-name>`, where `<your-system-name>` is the package name you supplied during the prompt.

Copy this directory over to your Foundry systems directory and start coding!

### Manual Replacement

Before installing this system, you should rename any files that have `dogmaliter` in their filename to use whatever machine-safe name your system needs, such as `adnd2e` if you were building a system for 2nd edition Advanced Dungeons & Dragons. In addition, you should search through the files for `dogmaliter` and `DogmaLiter` and do the same for those, replacing them with appropriate names for your system.

The `name` property in your `system.json` file is your system's package name. This need to be formatted `alphanumeric-lowercase`, and it must also match the foldername you use for your system.

### Vue 3 DogmaLiter

**NOTE: The Vue 3 version is currently outdated and considered an advanced usage of Foundry due to it being a custom renderer. Only try it out if you _really_ like Vue and are feeling dangerous!**

Alternatively, there's another build of this system that supports using Vue 3 components (ES module build target) for character sheet templates.

Head over to the [Vue3DogmaLiter System](https://gitlab.com/asacolips-projects/foundry-mods/vue3dogmaliter) repo if you're interested in using Vue!

### Getting Help

Check out the [Official Foundry VTT Discord](https://discord.gg/foundryvtt)! The #system-development channel has helpful pins and is a good place to ask questions about any part of the foundry application.

For more static references, the [Knowledge Base](https://foundryvtt.com/kb/) and [API Documentation](https://foundryvtt.com/api/) provide different levels of detail. For the most detail, you can find the client side code in your foundry installation location. Classes are documented in individual files under `resources/app/client` and `resources/app/common`, and the code is collated into a single file at `resources/app/public/scripts/foundry.js`.

#### Tutorial

For much more information on how to use this system as a starting point for making your own, see the [full tutorial on the Foundry Wiki](https://foundryvtt.wiki/en/development/guides/SD-tutorial)!

Note: Tutorial may be out of date, so look out for the Foundry compatibility badge at the top of each page.

## Sheet Layout

This system includes a handful of helper CSS classes to help you lay out your sheets if you're not comfortable diving into CSS fully. Those are:

- `flexcol`: Included by Foundry itself, this lays out the child elements of whatever element you place this on vertically.
- `flexrow`: Included by Foundry itself, this lays out the child elements of whatever element you place this on horizontally.
- `flex-center`: When used on something that's using flexrow or flexcol, this will center the items and text.
- `flex-between`: When used on something that's using flexrow or flexcol, this will attempt to place space between the items. Similar to "justify" in word processors.
- `flex-group-center`: Add a border, padding, and center all items.
- `flex-group-left`: Add a border, padding, and left align all items.
- `flex-group-right`: Add a border, padding, and right align all items.
- `grid`: When combined with the `grid-Ncol` classes, this will lay out child elements in a grid.
- `grid-Ncol`: Replace `N` with any number from 1-12, such as `grid-3col`. When combined with `grid`, this will layout child elements in a grid with a number of columns equal to the number specified.

## Compiling the CSS

This repo includes both CSS for the theme and SCSS source files. If you're new to CSS, it's probably easier to just work in those files directly and delete the SCSS directory. If you're interested in using a CSS preprocessor to add support for nesting, variables, and more, you can run `npm install` in this directory to install the dependencies for the scss compiler. After that, just run `npm run build` to compile the SCSS and start a process that watches for new changes.

![image](http://mattsmith.in/images/dogmaliter.png)
