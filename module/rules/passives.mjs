/**
 * What a passive skill does - `system.passives` of a skill whose kind is
 * passive (module/rules/skills.mjs), a list of:
 *
 *   {type: 'attribute', name, amount}
 *       an attribute (by name) raised by `amount` while the character has
 *       the skill - on top of the stored value, as a skill effect's bonus
 *       (module/documents/actor.mjs, `prepareDerivedData`); a character
 *       without that attribute has it, with the value `amount`.
 *   {type: 'effectTurns' | 'maxStacks' | 'cooldown' | 'roll' | 'statCheck',
 *    scope, value, amount}
 *       the character's other skills - every one (`all`), the ones with one
 *       of the tags in `value` (`tag`), or the ones named in `value`
 *       (`name`; several: comma-separated) - get:
 *         effectTurns  the effects (and attribute changes) they put on last
 *                      `amount` turns longer (fewer with a negative one;
 *                      never under 1)
 *         maxStacks    their stacking effects stack `amount` higher (one
 *                      with no limit stays so)
 *         cooldown     their cooldown `amount` turns shorter (not below 0)
 *         roll         `amount` added to their roll
 *         statCheck    `amount` added to their stat check's multiplier
 *
 * A passive never changes itself; several passives add up. Active skills'
 * passives (left from when they were passive) do nothing.
 */

import { kindOf } from './skills.mjs';

const lower = (text) => String(text ?? '').trim().toLowerCase();
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const signed = (amount) => (amount > 0 ? `+${amount}` : String(amount));

/** Every value of `scope` 'tag' or 'name', lower-cased: "Огонь, лёд" -> ['огонь', 'лёд']. */
export function scopeValues(value) {
  return String(value ?? '')
    .split(/[,;]/)
    .map(lower)
    .filter(Boolean);
}

/** The skill's passive entries that mean something (none for an active skill). */
export function passives(skill) {
  if (kindOf(skill) !== 'passive') return [];
  return cleanPassives(skill.system?.passives);
}

/** Passive entries cleaned - for the editor's saving and for the rules. */
export function cleanPassives(list) {
  return (Array.isArray(list) ? list : [])
    .filter((entry) => entry && entry.type in CONFIG.DOGMALITER.passiveTypes)
    .map((entry) => {
      const amount = num(entry.amount);
      if (entry.type === 'attribute') return { type: 'attribute', name: String(entry.name ?? '').trim(), amount };
      const scope = entry.scope in CONFIG.DOGMALITER.passiveScopes ? entry.scope : 'all';
      return { type: entry.type, scope, value: scope === 'all' ? '' : String(entry.value ?? '').trim(), amount };
    })
    .filter((entry) => entry.amount && (entry.type === 'attribute' ? entry.name : entry.scope === 'all' || scopeValues(entry.value).length));
}

/** The character's passive skills' entries: [{entry, item}]. */
export function actorPassives(actor) {
  const out = [];
  for (const item of actor?.items ?? []) {
    if (item.type !== 'skill') continue;
    for (const entry of passives(item)) out.push({ entry, item });
  }
  return out;
}

/** Does a passive entry reach this skill? (Never the passive itself.) */
export function reaches(entry, skill, source = null) {
  if (source && (source === skill || (source.id && source.id === skill.id && source.parent === skill.parent))) return false;
  if (entry.scope === 'all') return true;
  const wanted = scopeValues(entry.value);
  if (entry.scope === 'tag') return (skill.system?.tags ?? []).some((tag) => wanted.includes(lower(tag)));
  return wanted.includes(lower(skill.name));
}

/**
 * What the character's passives add to one of their skills, of one type:
 * `{amount, sources: [{name, amount}]}`.
 */
export function passiveBonus(actor, skill, type) {
  const sources = [];
  for (const { entry, item } of actorPassives(actor)) {
    if (entry.type !== type || !reaches(entry, skill, item)) continue;
    sources.push({ name: item.name, amount: entry.amount });
  }
  return { amount: sources.reduce((sum, s) => sum + s.amount, 0), sources };
}

/** Every bonus the character's passives give one skill: [{type, amount, label, sources}]. */
export function passiveBonuses(actor, skill) {
  return Object.keys(CONFIG.DOGMALITER.passiveTypes)
    .filter((type) => type !== 'attribute')
    .map((type) => ({ type, ...passiveBonus(actor, skill, type) }))
    .filter((bonus) => bonus.amount)
    .map((bonus) => ({ ...bonus, label: bonusLabel(bonus.type, bonus.amount), from: bonus.sources.map((s) => s.name).join(', ') }));
}

/** The attribute bonuses of the character's passives: [{name, amount, source}]. */
export function passiveAttributeMods(actor) {
  return actorPassives(actor)
    .filter(({ entry }) => entry.type === 'attribute')
    .map(({ entry, item }) => ({ name: entry.name, amount: entry.amount, source: item.name }));
}

/** "+1 х. к эффектам", "−1 х. отката" - what one type of bonus does, with its amount. */
export function bonusLabel(type, amount) {
  return game.i18n.format(`DOGMALITER.Passive.Bonus.${type}`, { amount: signed(amount), turns: Math.abs(amount), less: amount > 0 ? '−' : '+' });
}

/** "навыки с тегом «свет»" - who an entry reaches. */
export function scopeLabel(entry) {
  if (entry.scope === 'all') return game.i18n.localize('DOGMALITER.Passive.ScopeAllText');
  const list = String(entry.value ?? '').split(/[,;]/).map((v) => v.trim()).filter(Boolean).map((v) => `«${v}»`).join(', ');
  return game.i18n.format(entry.scope === 'tag' ? 'DOGMALITER.Passive.ScopeTagText' : 'DOGMALITER.Passive.ScopeNameText', { list });
}

/** One entry in words: "Сила +2", "Навыки с тегом «свет»: эффекты +1 х.". */
export function passiveLabel(entry) {
  if (entry.type === 'attribute') return `${entry.name} ${signed(entry.amount)}`;
  return `${scopeLabel(entry)}: ${bonusLabel(entry.type, entry.amount)}`;
}

/** The skill's passive entries in words. */
export function passiveLabels(skill) {
  return passives(skill).map(passiveLabel);
}
