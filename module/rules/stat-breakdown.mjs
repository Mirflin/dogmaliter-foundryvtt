/**
 * What a resource or an attribute is made of - the hover tooltip of the
 * sheet's resource numbers (their max) and attribute rows (their value),
 * module/sheets/actor-sheet.mjs:
 *
 *   base       what is left without the additions
 *   talents    every learnt talent rank's bonus to it (the records in
 *              `flags.dogmaliter.talents`, module/rules/talents.mjs), one
 *              line per talent, its ranks added up
 *   skills     what skills spent of it (`flags.dogmaliter.spends`,
 *              module/rules/skills.mjs), one line per skill and duration:
 *              until the combat ends, or for good
 *   effects    skill effects adding to it while they last (module/rules/
 *              outcomes.mjs - one line each, with the turns left), and any
 *              other active effect (the rest of the difference between the
 *              stored value and the prepared one)
 *   total      what the sheet shows
 *
 * Talent bonuses and skill spends are written into the stored value itself,
 * so the base is the stored value minus them: a value the GM edits by hand
 * moves the base, their share stays what it is.
 */

import { getTree, progress } from './talents.mjs';
import { spendsOf } from './skills.mjs';
import { skillEffects, stacksOf } from './outcomes.mjs';
import { passiveAttributeMods } from './passives.mjs';

const lower = (text) => String(text ?? '').trim().toLowerCase();
const isNumber = (value) => value !== '' && value !== null && value !== undefined && Number.isFinite(Number(value));
const num = (value) => (isNumber(value) ? Number(value) : 0);
const escape = (text) => foundry.utils.escapeHTML?.(String(text ?? '')) ?? String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(Math.round(n * 1000) / 1000)}`;
const round = (n) => Math.round(n * 1000) / 1000;

/**
 * The talents' and skills' share of every value they touched:
 * Map<path, [{kind: 'talent'|'skill', label, sub, amount}]>, path as
 * `system.health.max`, `system.attributes.<id>.value`.
 * @param {Actor} actor
 * @returns {Map<string, object[]>}
 */
export function valueShares(actor) {
  const shares = new Map();
  const add = (path, label, sub, amount, kind = 'talent') => {
    const list = shares.get(path) ?? [];
    const same = list.find((entry) => entry.kind === kind && entry.label === label && entry.sub === sub);
    if (same) same.amount += amount;
    else list.push({ kind, label, sub, amount });
    shares.set(path, list);
  };
  const attributeIds = new Map(actor.attributeList.map((attribute) => [lower(attribute.name), attribute.id]));
  for (const [treeId, data] of Object.entries(progress(actor).trees)) {
    const tree = getTree(treeId);
    const treeName = tree?.name ?? game.i18n.localize('DOGMALITER.Talents.DeletedTree');
    for (const [nodeId, records] of Object.entries(data.nodes)) {
      if (!records.length) continue;
      const node = tree?.nodes.find((n) => n.id === nodeId);
      const name = node?.name ?? '?';
      const label = node && node.maxRank > 1 ? game.i18n.format('DOGMALITER.Sheet.BreakdownRank', { name, rank: records.length }) : name;
      for (const record of records) {
        for (const bonus of record?.bonuses ?? []) {
          const amount = num(bonus.amount);
          if (!amount) continue;
          let base;
          if (bonus.key in CONFIG.DOGMALITER.resources) base = `system.${bonus.key}`;
          else if (bonus.key === 'attribute' && attributeIds.has(lower(bonus.name))) base = `system.attributes.${attributeIds.get(lower(bonus.name))}`;
          else continue;
          if (bonus.field !== 'max') add(`${base}.value`, label, treeName, amount);
          if (bonus.field !== 'value') add(`${base}.max`, label, treeName, amount);
        }
      }
    }
  }
  // Skills: what their attribute costs took, by skill and duration.
  for (const spend of spendsOf(actor)) {
    const id = actor.system.attributes?.[spend.attribute] ? spend.attribute : attributeIds.get(lower(spend.name));
    if (!id) continue;
    const duration = game.i18n.localize(CONFIG.DOGMALITER.costDurations[spend.combat ? 'combat' : 'permanent']);
    add(`system.attributes.${id}.value`, spend.skill, duration, -num(spend.amount), 'skill');
  }
  return shares;
}

/**
 * The skill effects adding to an attribute's value:
 * [{kind: 'effect', label, sub, amount}].
 */
function skillEffectShares(actor, path) {
  const id = /^system\.attributes\.([^.]+)\.value$/.exec(path)?.[1];
  const name = lower(actor.system.attributes?.[id]?.name);
  if (!name) return [];
  const rows = [];
  for (const effect of skillEffects(actor)) {
    if (effect.disabled) continue;
    const data = effect.getFlag('dogmaliter', 'skillEffect') ?? {};
    const stacks = stacksOf(data);
    const amount = (data.mods ?? []).filter((mod) => lower(mod?.name) === name).reduce((sum, mod) => sum + num(mod.amount), 0) * stacks;
    if (!amount) continue;
    const turns = num(data.turns);
    rows.push({ kind: 'effect', label: stacks > 1 ? `${effect.name} ×${stacks}` : effect.name, sub: game.i18n.format('DOGMALITER.Outcome.TurnsLeft', { turns }), amount });
  }
  // Passive skills' bonuses, while the skill is had.
  for (const mod of passiveAttributeMods(actor)) {
    if (lower(mod.name) !== name) continue;
    rows.push({ kind: 'effect', label: mod.source, sub: game.i18n.localize('DOGMALITER.Passive.Source'), amount: mod.amount });
  }
  return rows;
}

/** The active effects that change `path` on this actor. */
function effectsOn(actor, path) {
  return (actor.appliedEffects ?? []).filter((effect) => (effect.system?.changes ?? effect.changes ?? []).some((change) => change?.key === path)).map((effect) => effect.name);
}

/**
 * One value's breakdown.
 * @param {Actor} actor
 * @param {string} path      `system.mana.max`, `system.attributes.<id>.value`
 * @param {Map} [shares]     valueShares(actor), when doing many
 * @returns {{numeric: boolean, base, total, sources: object[], effects: {names: string[], amount: number}}}
 */
export function breakdown(actor, path, shares = valueShares(actor)) {
  const stored = foundry.utils.getProperty(actor._source, path);
  const total = foundry.utils.getProperty(actor, path);
  const sources = (shares.get(path) ?? []).filter((entry) => entry.amount);
  const numeric = isNumber(stored) || stored === '' || stored === undefined;
  const fromSkills = skillEffectShares(actor, path);
  // Whatever else is between the stored value and the prepared one: other active effects.
  // Nothing stored (a skill effect's temporary attribute) counts as 0.
  const storedNumber = isNumber(stored) ? Number(stored) : stored === '' || stored === undefined ? 0 : null;
  const difference = isNumber(total) && storedNumber !== null ? Number(total) - storedNumber : 0;
  const effectAmount = round(difference - fromSkills.reduce((sum, entry) => sum + entry.amount, 0));
  const effectNames = effectsOn(actor, path);
  return {
    numeric,
    base: numeric ? round(num(stored) - sources.reduce((sum, entry) => sum + entry.amount, 0)) : stored,
    total: total ?? '',
    sources: [...sources, ...fromSkills],
    effects: { names: effectNames, amount: effectAmount, shown: !!effectAmount || effectNames.length > 0 },
  };
}

/** The tooltip's lines for one value. */
function section(title, data) {
  const rows = [];
  if (title) rows.push(`<h4>${escape(title)}</h4>`);
  if (!data.numeric) {
    rows.push(row('DOGMALITER.Sheet.BreakdownValue', escape(data.total)));
  } else {
    rows.push(row('DOGMALITER.Sheet.BreakdownBase', data.base, 'is-base'));
    for (const entry of data.sources) {
      const icon = { skill: 'fa-book', effect: 'fa-wand-sparkles' }[entry.kind] ?? 'fa-sitemap';
      rows.push(
        `<div class="dl-stat-tip-row is-${entry.kind}"><span><i class="fa-solid ${icon}" inert></i> ${escape(entry.label)}<small>${escape(entry.sub)}</small></span><b>${signed(entry.amount)}</b></div>`
      );
    }
    if (data.effects.shown) {
      const names = data.effects.names.join(', ') || game.i18n.localize('DOGMALITER.Sheet.BreakdownEffects');
      rows.push(`<div class="dl-stat-tip-row is-effect"><span><i class="fa-solid fa-bolt" inert></i> ${escape(names)}</span><b>${signed(data.effects.amount)}</b></div>`);
    }
    if (!data.sources.length && !data.effects.shown) rows.push(`<p class="dl-stat-tip-none">${escape(game.i18n.localize('DOGMALITER.Sheet.BreakdownNone'))}</p>`);
    rows.push(row('DOGMALITER.Sheet.BreakdownTotal', escape(data.total === '' ? 0 : data.total), 'is-total'));
  }
  return rows.join('');
}

function row(labelKey, value, cls = '') {
  return `<div class="dl-stat-tip-row ${cls}"><span>${escape(game.i18n.localize(labelKey))}</span><b>${value}</b></div>`;
}

/**
 * The tooltip of a resource: its current value, then what its max is made
 * of (the current value goes up and down in play).
 * @returns {string} HTML
 */
export function resourceTooltip(actor, key, shares = valueShares(actor)) {
  const label = game.i18n.localize(CONFIG.DOGMALITER.resources[key]?.label ?? key);
  const current = foundry.utils.getProperty(actor, `system.${key}.value`) ?? 0;
  return [
    `<div class="dl-stat-tip"><header>${escape(label)}</header>`,
    row('DOGMALITER.Sheet.BreakdownCurrent', escape(current)),
    section(game.i18n.localize('DOGMALITER.Sheet.AttributeMax'), breakdown(actor, `system.${key}.max`, shares)),
    '</div>',
  ].join('');
}

/**
 * The tooltip of an attribute: what its value is made of, and its max's when
 * something adds to that too (otherwise the max is a plain line).
 * @returns {string} HTML
 */
export function attributeTooltip(actor, attribute, shares = valueShares(actor)) {
  const path = `system.attributes.${attribute.id}`;
  const max = breakdown(actor, `${path}.max`, shares);
  const maxAdded = max.sources.length || max.effects.shown;
  return [
    `<div class="dl-stat-tip"><header>${escape(attribute.name || '—')}</header>`,
    section(maxAdded ? game.i18n.localize('DOGMALITER.Sheet.AttributeCurrent') : '', breakdown(actor, `${path}.value`, shares)),
    maxAdded ? section(game.i18n.localize('DOGMALITER.Sheet.AttributeMax'), max) : attribute.max !== '' ? row('DOGMALITER.Sheet.AttributeMax', escape(attribute.max)) : '',
    '</div>',
  ].join('');
}
