/**
 * The stat check's settings, edited on the GM panel's Macros page instead of
 * in the macro's code (macros/stat-roll.js):
 *
 *   attacks / hidden   which attributes go to "attack type" and which are
 *                      left out of the dialog; any other is a stat
 *   formulas           how a stat roll is counted - any number of them, each
 *                      {id, name, die, expression, attributes}: the die is
 *                      rolled as @die, the expression is a Foundry roll
 *                      formula over @die, @mult, @stat, @attack, @attackMult
 *                      (floor, ceil, round, min, max, abs; dice like 1d4
 *                      too). `attributes`: the stats it is picked for on its
 *                      own; the first formula without any is for the rest.
 *                      With several, the roll dialog lets the player choose.
 *   hit                the hit roll: {die, expression} over @hit, @attackMult,
 *                      @attack; distanceMid / distanceNear - its distances;
 *                      advantage - whether attacks may roll twice
 *   crits              crit rules, each checked on every roll it is for:
 *                      {id, name, enabled, label, on ('attack' | 'stat' |
 *                      'any'), names (which ones; none - all of them), die
 *                      ('stat' | 'hit': which die is compared), source
 *                      ('attribute' | 'fixed'), attribute / value (the
 *                      threshold: the die at least this crits), multiply / add
 *                      (what a crit does to the result), and with an
 *                      attribute: resetTo (after a crit), step / floor (each
 *                      roll of it without a crit moves the threshold by step,
 *                      not below floor), resetOn ('none' | 'attack' | 'any':
 *                      which other rolls put it back to resetTo)}
 *
 * One world setting, `statRollConfig`. Its `enabled` switch says who wins:
 * on, the macro takes these values over its own constants; off, the
 * constants written in the macro work as they are. The defaults are the
 * macro's constants, so either way it rolls the same until changed.
 * `game.dogmaliter.statRollConfig()` gives the macro the values (null: off).
 */

import { SYSTEM_ID } from '../helpers/settings.mjs';

const KEY = 'statRollConfig';

/** The dice the panel offers. */
export const DIE_FACES = [2, 3, 4, 6, 8, 10, 12, 20, 100];

/** A crit rule with every field: the one the macro has (fencing). */
export function blankCrit(overrides = {}) {
  return {
    id: foundry.utils.randomID(),
    name: 'Крит',
    enabled: true,
    label: 'КРИТ',
    on: 'attack',
    names: [],
    die: 'stat',
    source: 'attribute',
    attribute: 'Шанс крита',
    value: 20,
    multiply: 2,
    add: 0,
    resetTo: 20,
    step: -1,
    floor: 13,
    resetOn: 'attack',
    ...overrides,
  };
}

export function blankFormula(overrides = {}) {
  return {
    id: foundry.utils.randomID(),
    name: 'Формула',
    die: 20,
    expression: 'floor((@mult + @die) / 10 * @stat)',
    attributes: [],
    ...overrides,
  };
}

/** As the macro's own constants are written (macros/stat-roll.js). */
export const STAT_ROLL_DEFAULTS = Object.freeze({
  enabled: true,
  attacks: ['Ударная сила', 'Фехтование', 'Владение', 'Меткость', 'Рукопашный бой'],
  hidden: [
    'Заметность', 'Класс брони', 'Очки движения', 'Время путешествия', 'Регенерация', 'Шанс крита',
    'Атака', 'Блок', 'Уворот',
  ],
  formulas: [{ id: 'main', name: 'Обычная', die: 20, expression: 'floor((@mult + @die) / 10 * @stat)', attributes: [] }],
  hit: { die: 20, expression: '@hit + @attackMult' },
  distanceMid: 13,
  distanceNear: 10,
  advantage: true,
  crits: [{
    id: 'fencing', name: 'Фехтование', enabled: true, label: 'КРИТ',
    on: 'attack', names: ['Фехтование'], die: 'stat',
    source: 'attribute', attribute: 'Шанс крита', value: 20,
    multiply: 2, add: 0,
    resetTo: 20, step: -1, floor: 13, resetOn: 'attack',
  }],
});

const CRIT_ON = ['attack', 'stat', 'any'];
const CRIT_DIE = ['stat', 'hit'];
const CRIT_SOURCE = ['attribute', 'fixed'];
const CRIT_RESET_ON = ['none', 'attack', 'any'];

const lower = (name) => String(name ?? '').trim().toLowerCase();
const number = (value, fallback, min = -1e6, max = 1e6) => {
  const n = Number(value);
  return Number.isFinite(n) && String(value ?? '').trim() !== '' ? Math.clamp(n, min, max) : fallback;
};
const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);
const faces = (value, fallback) => (DIE_FACES.includes(Number(value)) ? Number(value) : fallback);

/** A name list (array or "a, b"): trimmed, no empties, no repeats (case ignored). */
export function cleanNames(list) {
  const items = typeof list === 'string' ? list.split(',') : Array.isArray(list) ? list : [];
  const seen = new Set();
  const out = [];
  for (const raw of items) {
    const name = String(raw ?? '').trim();
    if (!name || seen.has(lower(name))) continue;
    seen.add(lower(name));
    out.push(name);
  }
  return out;
}

function cleanFormula(raw = {}) {
  const base = blankFormula();
  return {
    id: String(raw.id || base.id),
    name: String(raw.name ?? '').trim() || base.name,
    die: faces(raw.die, 20),
    expression: String(raw.expression ?? '').trim() || base.expression,
    attributes: cleanNames(raw.attributes),
  };
}

function cleanCrit(raw = {}) {
  const base = blankCrit();
  return {
    id: String(raw.id || base.id),
    name: String(raw.name ?? '').trim() || base.name,
    enabled: raw.enabled !== false,
    label: String(raw.label ?? '').trim() || base.label,
    on: oneOf(raw.on, CRIT_ON, base.on),
    names: cleanNames(raw.names),
    die: oneOf(raw.die, CRIT_DIE, base.die),
    source: oneOf(raw.source, CRIT_SOURCE, base.source),
    attribute: String(raw.attribute ?? '').trim(),
    value: number(raw.value, base.value, -1000, 1000),
    multiply: number(raw.multiply, base.multiply, -1000, 1000),
    add: number(raw.add, base.add, -1e6, 1e6),
    resetTo: number(raw.resetTo, base.resetTo, -1000, 1000),
    step: number(raw.step, base.step, -1000, 1000),
    floor: number(raw.floor, base.floor, -1000, 1000),
    resetOn: oneOf(raw.resetOn, CRIT_RESET_ON, base.resetOn),
  };
}

/**
 * Settings saved by the first version (one formula as statFaces / divisor,
 * one crit as fencing / crit / critReset / critFloor) in today's shape.
 */
function upgrade(raw) {
  const out = { ...raw };
  if (!('formulas' in raw) && ('statFaces' in raw || 'divisor' in raw)) {
    const divisor = number(raw.divisor, 10, 1, 1000);
    out.formulas = [{ id: 'main', name: 'Обычная', die: faces(raw.statFaces, 20), expression: `floor((@mult + @die) / ${divisor} * @stat)`, attributes: [] }];
  }
  if (!('hit' in raw) && 'hitFaces' in raw) out.hit = { die: faces(raw.hitFaces, 20), expression: '@hit + @attackMult' };
  if (!('crits' in raw) && ('fencing' in raw || 'crit' in raw)) {
    out.crits = raw.fencing
      ? [{ ...STAT_ROLL_DEFAULTS.crits[0], names: [raw.fencing], name: raw.fencing, attribute: raw.crit ?? '', resetTo: number(raw.critReset, 20), value: number(raw.critReset, 20), floor: number(raw.critFloor, 13) }]
      : [];
  }
  for (const key of ['statFaces', 'divisor', 'hitFaces', 'fencing', 'crit', 'critReset', 'critFloor']) delete out[key];
  return out;
}

/** Whatever is stored, made whole and sane. */
export function cleanConfig(stored = {}) {
  const raw = upgrade(stored ?? {});
  const defaults = foundry.utils.deepClone(STAT_ROLL_DEFAULTS);
  const config = { ...defaults, ...raw };
  config.enabled = config.enabled !== false;
  config.attacks = cleanNames(config.attacks);
  // A name is in one list only: an attack wins.
  config.hidden = cleanNames(config.hidden).filter((name) => !config.attacks.some((a) => lower(a) === lower(name)));
  config.formulas = (Array.isArray(config.formulas) ? config.formulas : []).map(cleanFormula);
  if (!config.formulas.length) config.formulas = defaults.formulas;
  config.hit = {
    die: faces(config.hit?.die, 20),
    expression: String(config.hit?.expression ?? '').trim() || defaults.hit.expression,
  };
  config.distanceMid = number(config.distanceMid, defaults.distanceMid, -1000, 1000);
  config.distanceNear = number(config.distanceNear, defaults.distanceNear, -1000, 1000);
  config.advantage = config.advantage !== false;
  config.crits = (Array.isArray(config.crits) ? config.crits : []).map(cleanCrit);
  return config;
}

export function registerStatRollConfig(onChange) {
  game.settings.register(SYSTEM_ID, KEY, {
    scope: 'world',
    config: false,
    type: Object,
    default: foundry.utils.deepClone(STAT_ROLL_DEFAULTS),
    onChange,
  });
}

/** The settings, whole, switched on or not. */
export function getStatRollConfig() {
  return cleanConfig(game.settings.get(SYSTEM_ID, KEY));
}

/** For the macro: the values to use, or null when the macro's own constants work. */
export function statRollConfig() {
  const config = getStatRollConfig();
  return config.enabled ? config : null;
}

/** Change some of the settings (GM). */
export async function saveStatRollConfig(changes) {
  const config = cleanConfig({ ...getStatRollConfig(), ...changes });
  await game.settings.set(SYSTEM_ID, KEY, config);
  return config;
}

/** Back to the macro's constants; the switch stays as it is. */
export function resetStatRollConfig() {
  return saveStatRollConfig({ ...foundry.utils.deepClone(STAT_ROLL_DEFAULTS), enabled: getStatRollConfig().enabled });
}

/** 'stat' | 'attack' | 'hidden' - what the stat check does with an attribute. */
export function kindOf(config, name) {
  if (config.attacks.some((a) => lower(a) === lower(name))) return 'attack';
  if (config.hidden.some((h) => lower(h) === lower(name))) return 'hidden';
  return 'stat';
}

/** Put a name in a list (or in none: a stat). */
export function setKind(name, kind) {
  const config = getStatRollConfig();
  const trimmed = String(name ?? '').trim();
  if (!trimmed) return config;
  const without = (list) => list.filter((n) => lower(n) !== lower(trimmed));
  const attacks = without(config.attacks);
  const hidden = without(config.hidden);
  if (kind === 'attack') attacks.push(trimmed);
  if (kind === 'hidden') hidden.push(trimmed);
  return saveStatRollConfig({ attacks, hidden });
}

/* -------------------------------------------- */
/*  Lists: formulas and crits                   */
/* -------------------------------------------- */

const LISTS = { formulas: blankFormula, crits: blankCrit };

/** Change one field of one formula / crit (by id). `hit.<field>` for the hit roll. */
export function setItemField(list, id, field, value) {
  const config = getStatRollConfig();
  if (list === 'hit') return saveStatRollConfig({ hit: { ...config.hit, [field]: value } });
  if (!(list in LISTS)) return config;
  return saveStatRollConfig({ [list]: config[list].map((item) => (item.id === id ? { ...item, [field]: value } : item)) });
}

/** A new formula / crit at the end; a copy of `fromId` if given. */
export function addItem(list, fromId = null) {
  const config = getStatRollConfig();
  if (!(list in LISTS)) return config;
  const from = config[list].find((item) => item.id === fromId);
  const item = from
    ? { ...foundry.utils.deepClone(from), id: foundry.utils.randomID(), name: `${from.name} (2)` }
    : LISTS[list]({ name: list === 'formulas' ? `Формула ${config.formulas.length + 1}` : `Крит ${config.crits.length + 1}` });
  return saveStatRollConfig({ [list]: [...config[list], item] });
}

/** Out of the list (a formula: not the last one). */
export function deleteItem(list, id) {
  const config = getStatRollConfig();
  if (!(list in LISTS) || (list === 'formulas' && config.formulas.length < 2)) return config;
  return saveStatRollConfig({ [list]: config[list].filter((item) => item.id !== id) });
}

/** One place up (-1) or down (+1). The first formula is the default one. */
export function moveItem(list, id, by) {
  const config = getStatRollConfig();
  if (!(list in LISTS)) return config;
  const items = [...config[list]];
  const from = items.findIndex((item) => item.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= items.length) return config;
  [items[from], items[to]] = [items[to], items[from]];
  return saveStatRollConfig({ [list]: items });
}

/* -------------------------------------------- */
/*  Formulas: worked out                        */
/* -------------------------------------------- */

/** The formula's variables as numbers in brackets (a negative one stays whole). */
function formulaText(expression, data) {
  const values = Object.fromEntries(Object.entries(data).map(([key, value]) => [key, `(${Number(value) || 0})`]));
  return Roll.replaceFormulaData(expression, values, { missing: '0' });
}

/**
 * Work a formula out with these values, synchronously - dice in it at their
 * least (`minimize`) or most. Throws on a broken formula.
 */
export function evaluateFormula(expression, data, { maximize = false } = {}) {
  const roll = new Roll(formulaText(expression, data));
  return roll.evaluateSync({ minimize: !maximize, maximize, strict: false }).total;
}

/**
 * For the panel: what a formula gives at the die's lowest and highest
 * (multiplier 0, stat / attack 5), or the error.
 */
export function previewFormula(expression, dieFaces, kind = 'stat') {
  const sample = (die) => (kind === 'hit'
    ? { hit: die, attackMult: 0, attack: 5 }
    : { die, mult: 0, stat: 5, attack: 0, attackMult: 0 });
  try {
    const low = evaluateFormula(expression, sample(1));
    const high = evaluateFormula(expression, sample(dieFaces), { maximize: true });
    if (!Number.isFinite(low) || !Number.isFinite(high)) throw new Error('not a number');
    return { ok: true, low, high };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

/**
 * Every attribute name to show on the panel: the new actors' template, the
 * actors' own, and the names the settings know - each once, in that order.
 */
export function knownAttributeNames(config = getStatRollConfig()) {
  const names = [
    ...game.settings.get(SYSTEM_ID, 'defaultAttributes').map((a) => a.name),
    ...game.actors.contents.flatMap((actor) => (actor.attributeList ?? []).map((a) => a.name)),
    ...config.attacks,
    ...config.hidden,
  ];
  return cleanNames(names);
}
