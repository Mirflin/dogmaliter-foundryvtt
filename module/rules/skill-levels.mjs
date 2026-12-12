/**
 * Skill levels. A skill (module/rules/skills.mjs) may have levels - each
 * named as the GM likes: a number ("1", "2", "3") or a letter ("E", "A",
 * "S") - in order, lowest first. Each level can work differently: its own
 * cost, roll, stat, cooldown, effects, passives, variants... (LEVEL_FIELDS).
 *
 *   system.levels   [{ id, name, data }] - none: the skill has no levels.
 *                   The first level is the skill's own fields (its `data`
 *                   is null); every other one keeps a full set of
 *                   LEVEL_FIELDS in `data`.
 *
 * A character's copy knows its level by id: `flags.dogmaliter.level` (none,
 * or a level that is gone: the first). The copy keeps the compendium skill's
 * fields and levels as they are; the Item class (module/documents/item.mjs)
 * puts the level's fields into `system` when it prepares its data - so
 * using it, its card, the bar of skills, passives and effects all go by the
 * copy's level, and the compendium's changes still reach every copy.
 *
 * A talent can give a skill at a level; learning it raises a lower level
 * the character has (module/rules/talents.mjs).
 */

export const SYSTEM_ID = 'dogmaliter';

/** What a level can change: everything about how the skill works. Its name, picture, tags and folder are the skill's. */
export const LEVEL_FIELDS = [
  'kind',
  'description',
  'cost',
  'requirements',
  'conditions',
  'roll',
  'askMultiplier',
  'stat',
  'statAskMultiplier',
  'maxTargets',
  'cooldown',
  'outcomes',
  'passives',
  'sound',
  'soundVolume',
  'aim',
  'fx',
  'variants',
];

/** The skill's levels as stored ({id, name, data}), lowest first; [] with none. Reads the stored data, not the prepared. */
export function levelsOf(skill) {
  const list = skill?._source?.system?.levels ?? skill?.system?.levels;
  return Array.isArray(list) ? list.filter((level) => level && typeof level.id === 'string' && level.id) : [];
}

/** Does the skill have levels (two or more)? */
export function hasLevels(skill) {
  return levelsOf(skill).length > 1;
}

/** Where a level id stands among the skill's levels: 0 for the first, for none, or for a level that is gone. */
export function levelIndex(skill, id) {
  const index = levelsOf(skill).findIndex((level) => level.id === id);
  return Math.max(0, index);
}

/** The level a character's copy is at: its index, id and name - or null for a skill without levels. */
export function copyLevel(item) {
  const levels = levelsOf(item);
  if (levels.length < 2) return null;
  const index = levelIndex(item, item.getFlag?.(SYSTEM_ID, 'level') ?? item.flags?.[SYSTEM_ID]?.level);
  const level = levels[index];
  return { index, id: level.id, name: levelName(level, index), count: levels.length };
}

/** A level's name, or its number when it has none. */
export function levelName(level, index) {
  return String(level?.name ?? '').trim() || String(index + 1);
}

/** The level choices of a skill: [{id, name, index, passive}], lowest first. */
export function levelChoices(skill) {
  return levelsOf(skill).map((level, index) => ({ id: level.id, name: levelName(level, index), index, passive: levelKind(skill, level.id) === 'passive' }));
}

/**
 * A level's kind (by id): 'active' or 'passive'. The kind is one of the
 * level's fields - a skill whose level is passive leaves the bar of skills
 * and can't be used at that level.
 */
export function levelKind(skill, levelId) {
  const index = levelIndex(skill, levelId);
  const data = index > 0 ? levelsOf(skill)[index]?.data : null;
  const kind = data && 'kind' in data ? data.kind : (skill?._source?.system ?? skill?.system ?? {}).kind;
  return kind === 'passive' ? 'passive' : 'active';
}

/**
 * Put the copy's level into its prepared `system` (called by the Item class
 * after preparing its data). Every LEVEL_FIELD comes from the level (or, for
 * the first level, from the skill's own stored fields), so preparing again
 * gives the same result whatever level it was at before.
 * @param {Item} item
 */
export function applyLevel(item) {
  if (item.type !== 'skill') return;
  const levels = levelsOf(item);
  const level = levels.length > 1 ? copyLevel(item) : null;
  const source = item._source?.system ?? {};
  const data = level && level.index > 0 ? levels[level.index].data ?? {} : null;
  if (!data && !level) return;
  for (const key of LEVEL_FIELDS) {
    const value = data && key in data ? data[key] : source[key];
    item.system[key] = foundry.utils.deepClone(value);
  }
}

/**
 * The level a talent gives (its id) measured against the copy the character
 * has: should the copy go up to it?
 * @param {Item} copy
 * @param {string} levelId
 */
export function isHigher(copy, levelId) {
  if (!levelId || !hasLevels(copy)) return false;
  const target = levelsOf(copy).findIndex((level) => level.id === levelId);
  return target > (copyLevel(copy)?.index ?? 0);
}

/** "Огненный шар (ур. 2)" - a skill's name with its level, or the name alone. */
export function nameWithLevel(item) {
  const level = copyLevel(item);
  return level ? game.i18n.format('DOGMALITER.SkillLevels.NameWithLevel', { name: item.name, level: level.name }) : item.name;
}

/** Set a copy's level (by id); the first level clears the mark. */
export function setLevel(item, levelId) {
  const levels = levelsOf(item);
  const index = levels.findIndex((level) => level.id === levelId);
  if (index <= 0) return item.unsetFlag(SYSTEM_ID, 'level');
  return item.setFlag(SYSTEM_ID, 'level', levelId);
}
