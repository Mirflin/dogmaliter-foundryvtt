/**
 * Loot tables: what a chest or a body may hold, rolled by the GM
 * (module/rules/containers.mjs: Generate - they see what came out, keep it
 * or roll again). Edited in the loot table editor (module/apps/loot-tables.mjs).
 *
 * Kept in the world setting `lootTables`: [table], a table being
 *   {id, name, mode: 'chance' | 'pick', rolls (a number: '2', '1d3', '2-4'),
 *    rarities: {<rarity>: {multiplier, color}},
 *    groups: {<group's name>: {rarity}}, entries: [entry]}
 * and an entry
 *   {id, uuid (the item's), name, img, data (the item's data, for when the
 *    item is gone), rarity, chance (%), weight, quantity (a number: '1',
 *    dice '1d4' / '2d6+1', or a range '2-5'), group, unique,
 *    excludes: [entry ids, or 'group:<name>' for a whole group], enabled}
 *
 * A number is a whole number, dice (any Foundry formula) or a range of
 * whole numbers ('2-5': 2, 3, 4 or 5, each as likely). A group's `rarity`,
 * when set, is the rarity of every entry in it (its colour and multiplier),
 * in place of their own.
 *
 * Two ways to roll a table:
 * - `chance`: every entry is rolled on its own, `chance` % (× its rarity's
 *   multiplier, up to 100) - anything from nothing to everything can come
 *   out. The entries go in a random order, so a group or an exclusion does
 *   not always favour the first.
 * - `pick`: `rolls` times, one entry is picked by `weight` (× its rarity's
 *   multiplier). The same entry may come out again and its numbers add up,
 *   unless it is `unique`.
 * Either way: entries with the same `group` exclude each other (one entry
 * of the group at most comes out - in `pick` mode it may come out again),
 * and an entry that came out keeps out the entries in its `excludes` - and
 * every entry of a group listed there - and the entries that list it (or
 * its group). How many of the item: `quantity` rolled for each time it
 * comes out; 0 or less - nothing.
 *
 * Rarity: the site's (the DL_shop import keeps it in
 * `flags.dlshop.dogmaliter.rarity`) when the item is added, changeable; each
 * table gives each rarity a colour and a multiplier.
 */

import { SYSTEM_ID } from '../helpers/settings.mjs';

const SETTING = 'lootTables';

/**
 * The site's rarities, rarest last, with their default colour - the site's
 * own, its items' frames (github.com/Mirflin/DogmaLiter,
 * SessionInventoryDraggableItem.vue) - and multiplier.
 */
export const RARITIES = {
  common: { color: '#e2e8f0', multiplier: 1 },
  uncommon: { color: '#facc15', multiplier: 0.8 },
  rare: { color: '#60a5fa', multiplier: 0.5 },
  epic: { color: '#c084fc', multiplier: 0.3 },
  masterwork: { color: '#fb923c', multiplier: 0.2 },
  legendary: { color: '#4ade80', multiplier: 0.1 },
  unique: { color: '#f77676', multiplier: 0.05 },
};

/** The colours rarities had before they were the site's: a table still on them gets the site's. */
const OLD_COLORS = {
  common: '#b5b3a4',
  uncommon: '#5cc98a',
  rare: '#4f9de0',
  epic: '#a77be0',
  masterwork: '#e0a03a',
  legendary: '#e0673c',
  unique: '#d9534f',
};

/** Call at `init`. `onChange`: redraw what shows the tables. */
export function registerLootTables(onChange) {
  game.settings.register(SYSTEM_ID, SETTING, {
    scope: 'world',
    config: false,
    type: Array,
    default: [],
    onChange: () => onChange?.(),
  });
}

/** Every table, a copy. */
export function getTables() {
  try {
    return foundry.utils.deepClone(game.settings.get(SYSTEM_ID, SETTING) ?? []).map(normalizeTable);
  } catch {
    return [];
  }
}

export function getTable(id) {
  return getTables().find((table) => table.id === id) ?? null;
}

/** GM: store every table. */
export function setTables(tables) {
  return game.settings.set(SYSTEM_ID, SETTING, tables);
}

/** GM: change one table: `change(table)` edits the copy it is given (returning false leaves it). */
export async function updateTable(id, change) {
  const tables = getTables();
  const table = tables.find((entry) => entry.id === id);
  if (!table || change(table) === false) return;
  await setTables(tables);
}

/** A table with every field there, from older or partial data. */
export function normalizeTable(table = {}) {
  const rarities = {};
  for (const [key, defaults] of Object.entries(RARITIES)) {
    const own = table.rarities?.[key] ?? {};
    rarities[key] = {
      color: own.color && own.color !== OLD_COLORS[key] ? own.color : defaults.color,
      multiplier: Number.isFinite(Number(own.multiplier)) ? Math.max(0, Number(own.multiplier)) : defaults.multiplier,
    };
  }
  const groups = {};
  for (const [name, settings] of Object.entries(table.groups ?? {})) {
    groups[name] = { rarity: settings?.rarity in RARITIES ? settings.rarity : '' };
  }
  return {
    id: table.id ?? foundry.utils.randomID(),
    name: table.name ?? '',
    mode: table.mode === 'pick' ? 'pick' : 'chance',
    rolls: String(table.rolls ?? '1') || '1',
    rarities,
    groups,
    entries: (table.entries ?? []).map(normalizeEntry),
  };
}

export function normalizeEntry(entry = {}) {
  return {
    id: entry.id ?? foundry.utils.randomID(),
    uuid: entry.uuid ?? '',
    name: entry.name ?? '',
    img: entry.img ?? 'icons/svg/item-bag.svg',
    data: entry.data ?? null,
    rarity: entry.rarity in RARITIES ? entry.rarity : '',
    chance: Math.min(100, Math.max(0, Number(entry.chance ?? 50) || 0)),
    weight: Math.max(0, Number(entry.weight ?? 1) || 0),
    quantity: String(entry.quantity ?? '1') || '1',
    group: String(entry.group ?? '').trim(),
    unique: !!entry.unique,
    excludes: Array.isArray(entry.excludes) ? entry.excludes : [],
    enabled: entry.enabled !== false,
  };
}

/** A new table. */
export function newTable(name) {
  return normalizeTable({ name });
}

/** An entry for an item (a document): its name, picture, data, and the site's rarity. */
export function entryFor(item) {
  const data = item.toObject();
  delete data._id;
  delete data.folder;
  delete data.sort;
  delete data.ownership;
  return normalizeEntry({ uuid: item.uuid, name: item.name, img: item.img, data, rarity: itemRarity(data) });
}

/** An entry's rarity in its table: its group's, if the group has one, else its own. */
export function rarityOf(table, entry) {
  return (entry.group && table.groups?.[entry.group]?.rarity) || entry.rarity;
}

/** The groups the table's entries are in, sorted: [name]. */
export function groupsOf(table) {
  return [...new Set(table.entries.map((entry) => entry.group).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

/** How an excludes list names a whole group. */
export const groupRef = (name) => `group:${name}`;

/** The entries an excludes reference stands for: one entry, or a whole group. */
function excludedBy(table, ref) {
  if (ref.startsWith('group:')) {
    const name = ref.slice(6);
    return table.entries.filter((entry) => entry.group === name);
  }
  return table.entries.filter((entry) => entry.id === ref);
}

/** Does `entry`'s excludes list name `other` (itself or its group)? */
function names(entry, other) {
  return entry.excludes.includes(other.id) || (!!other.group && entry.excludes.includes(groupRef(other.group)));
}

/** The rarity's multiplier in this table (1 for none). */
export function multiplierOf(table, entry) {
  const rarity = rarityOf(table, entry);
  return rarity ? (table.rarities[rarity]?.multiplier ?? 1) : 1;
}

/** An entry's chance in `chance` mode, % after its rarity: 0 - 100. */
export function effectiveChance(table, entry) {
  return Math.min(100, entry.chance * multiplierOf(table, entry));
}

/** An entry's share of one pick in `pick` mode, %, among the enabled entries (no exclusions counted). */
export function pickShare(table, entry) {
  if (!entry.enabled) return 0;
  const total = table.entries.filter((e) => e.enabled).reduce((sum, e) => sum + e.weight * multiplierOf(table, e), 0);
  return total > 0 ? (100 * entry.weight * multiplierOf(table, entry)) / total : 0;
}

/** Is the formula one Foundry can roll? */
export function validFormula(formula) {
  try {
    return !!formula && Roll.validate(String(formula));
  } catch {
    return false;
  }
}

/** A range of whole numbers - '2-5', '2 – 5' - as [low, high]; or null. */
function rangeOf(text) {
  const match = String(text ?? '').match(/^\s*(\d+)\s*[-–—]\s*(\d+)\s*$/);
  if (!match) return null;
  const [a, b] = [Number(match[1]), Number(match[2])];
  return [Math.min(a, b), Math.max(a, b)];
}

/** Is it a number a table can roll: a whole number, a range ('2-5') or dice? */
export function validNumber(text) {
  return /^\s*\d+\s*$/.test(String(text ?? '')) || !!rangeOf(text) || validFormula(text);
}

/** Roll a number to a whole one (0 when it does not roll): a range evenly, dice by Foundry. */
async function rollNumber(text) {
  const range = rangeOf(text);
  if (range) return range[0] + Math.floor(Math.random() * (range[1] - range[0] + 1));
  if (!validFormula(text)) return Math.floor(Number(text)) || 0;
  const roll = await new Roll(String(text)).evaluate();
  return Math.floor(roll.total ?? 0);
}

/**
 * Roll a table: [{entry, quantity}], each entry once (its numbers added up).
 * See the header for the rules.
 */
export async function rollTable(tableOrId) {
  const table = typeof tableOrId === 'string' ? getTable(tableOrId) : normalizeTable(tableOrId);
  if (!table) return [];
  const results = new Map();
  /** group -> the entry that came out of it. */
  const groups = new Map();
  const blocked = new Set();

  const allowed = (entry) => {
    if (!entry.enabled || blocked.has(entry.id)) return false;
    if (entry.group && groups.has(entry.group) && groups.get(entry.group) !== entry.id) return false;
    return !(entry.unique && results.has(entry.id));
  };
  const add = async (entry) => {
    const quantity = await rollNumber(entry.quantity);
    // None of it: as if it had not come out.
    if (quantity <= 0) return;
    if (entry.group) groups.set(entry.group, entry.id);
    for (const ref of entry.excludes) for (const other of excludedBy(table, ref)) if (other.id !== entry.id) blocked.add(other.id);
    for (const other of table.entries) if (other.id !== entry.id && names(other, entry)) blocked.add(other.id);
    const before = results.get(entry.id);
    results.set(entry.id, { entry, quantity: (before?.quantity ?? 0) + quantity, rarity: rarityOf(table, entry) });
  };

  if (table.mode === 'chance') {
    // Fisher-Yates: every order as likely.
    const order = [...table.entries];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (const entry of order) {
      if (allowed(entry) && Math.random() * 100 < effectiveChance(table, entry)) await add(entry);
    }
  } else {
    const rolls = Math.max(0, await rollNumber(table.rolls));
    for (let i = 0; i < rolls; i++) {
      const candidates = table.entries.filter(allowed);
      const weights = candidates.map((entry) => entry.weight * multiplierOf(table, entry));
      const total = weights.reduce((sum, weight) => sum + weight, 0);
      if (total <= 0) break;
      let pick = Math.random() * total;
      const index = weights.findIndex((weight) => (pick -= weight) < 0);
      await add(candidates[index === -1 ? candidates.length - 1 : index]);
    }
  }
  return [...results.values()];
}

/**
 * What came out, as items: [{data, quantity, rarity}] - the item's current
 * data from its document, or the copy kept in the entry if it is gone.
 */
export async function resultItems(results) {
  const items = [];
  for (const { entry, quantity, rarity } of results) {
    let data = null;
    const item = entry.uuid ? await fromUuid(entry.uuid).catch(() => null) : null;
    if (item instanceof Item) {
      data = item.toObject();
      delete data._id;
      delete data.folder;
      delete data.sort;
      delete data.ownership;
      if (item.uuid.startsWith('Compendium.')) foundry.utils.setProperty(data, '_stats.compendiumSource', item.uuid);
    } else if (entry.data) data = foundry.utils.deepClone(entry.data);
    if (!data) continue;
    items.push({ data, quantity, rarity: rarity ?? entry.rarity });
  }
  return items;
}

/** A rarity's colour in a table (or the default one). */
export function rarityColor(rarity, table = null) {
  if (!rarity) return '';
  return table?.rarities?.[rarity]?.color ?? RARITIES[rarity]?.color ?? '';
}

/** An item's rarity from the site, if it has one. */
export function itemRarity(data) {
  const rarity = String(foundry.utils.getProperty(data, 'flags.dlshop.dogmaliter.rarity') ?? '').toLowerCase();
  return rarity in RARITIES ? rarity : '';
}
