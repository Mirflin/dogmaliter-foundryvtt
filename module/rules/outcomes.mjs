/**
 * Outcomes: what else using a skill does, besides its cost and roll -
 * `system.outcomes` of a skill (module/rules/skills.mjs), a list of:
 *
 *   {type: 'effect', target, status, name, img, turns, mods: [{name, amount}], ...stacking}
 *       a token status for `turns` turns: `status` an id of
 *       CONFIG.statusEffects (the token HUD's list - Оглушён, Горит...), set
 *       on the token as the HUD sets it, so the HUD shows it on and can take
 *       it off. `status` empty = an effect of the skill's own: `name` (empty:
 *       the skill's) and `img` (empty: its picture). `mods`, optional, add to
 *       attributes (by name) while it lasts.
 *   {type: 'attribute', target, name, amount, timing, turns, ...stacking}
 *       `timing` 'turns' (the default): an attribute (by name) changed by
 *       `amount` for `turns` turns - a skill effect called "<name> +2" with
 *       that one modifier. A bearer that has no such attribute has it while
 *       the effect lasts (with the value `amount`): module/documents/actor.mjs,
 *       `prepareDerivedData`. `timing` 'instant': the stored value itself
 *       changes, for good - an attribute by name, or Health / Mana / AP by
 *       their name or key (kept within 0 and their max); a bearer without
 *       it is left alone.
 *   {type: 'resetCooldown', target, scope, value, reduce}
 *       the target's skills on cooldown: every one (`all`), the ones with the
 *       tag `value` (`tag`), or the one named `value` (`name`) - their
 *       cooldown goes down by `reduce` turns, or (0) ends. Never the skill
 *       being used.
 *
 * Stacking (effects and attributes): `stack` true - the same effect put on
 * again adds a stack, up to `maxStacks` (0: no limit), and its turns start
 * over (`extend` 'reset') or get the full duration added (`extend` 'add');
 * the modifiers count once per stack. `showStacks`: the number of stacks is
 * written on the token's icon, the sheet and the GM's effect manager. Without
 * `stack` the same effect again just starts its turns over.
 *
 * `target` is `self` (who uses the skill), `targets` (the tokens they
 * target - with none the skill is not used) or `both` (the user and their
 * targets, each once - targets are needed too). `system.maxTargets` of the
 * skill (0: no limit) is how many targets it may have at once: with more
 * targeted, a skill that acts on targets (or has a condition on them) is not
 * used.
 *
 * In a started combat only, like cooldowns and charges: out of combat a skill
 * does what it always did and nothing more, and only targets in that combat
 * are affected. An effect's turns count down at the start of each turn of the
 * one who used the skill (so "1 turn" lasts until their next turn - on
 * themselves or on an enemy alike); if they are no longer in the combat (or
 * there is nobody - the GM put it on), at the start of the bearer's own
 * turns. At 0 it ends. An effect belongs to the combat it was put on in: that
 * combat's end, or the bearer leaving it, ends it. One the GM puts on out of
 * combat (the effect manager, module/apps/effect-manager.mjs) belongs to none
 * and stays until its turns run out in some combat or it is taken off. A
 * status the token has already from a skill keeps the longer of the two
 * durations (or stacks), and one it has from elsewhere (set by hand in the
 * HUD) is left as it is.
 *
 * Conditions (`system.conditions` of a skill): [{who, effect, op, stacks}] -
 * the user (`self`) or every one of their targets (`targets`) must have the
 * effect named `effect` (op `has`, at least `stacks` stacks) or must not
 * have it (op `lacks`). An effect is found by its name or its status's name;
 * one that does not stack counts as 1. Checked in and out of combat.
 * `consume` (with `has`): using the skill takes the effect off - whole
 * (`all`), as many stacks as the condition asks for (`stacks`), or
 * `consumeCount` stacks (`count`: any number, more or fewer than asked for;
 * one with fewer loses what it has); on the user, or on every target that
 * met it. In and out of combat.
 *
 * `targets` everywhere here are the user's targeted tokens - or, for a skill
 * aimed on the canvas (module/rules/aim.mjs), whoever it hit: their target
 * conditions are not checked beforehand; one hit who does not meet them is
 * left out.
 *
 * An effect is kept in `flags.dogmaliter.skillEffect` of the Active Effect:
 *   {key, name, skill, caster (actor UUID or null), turns, duration, mods,
 *    stack, stacks, maxStacks, showStacks, extend, combat (id or null)}
 * The modifiers are applied by the actor itself (module/documents/actor.mjs,
 * `prepareDerivedData`), on top of the stored values: the stored ones never
 * change.
 *
 * A player may not change an actor they do not own: such changes go to the
 * active GM's client through the system socket.
 */

import { inCombat } from './charges.mjs';
import { note as logNote } from './action-log.mjs';
import { SYSTEM_ID } from '../helpers/settings.mjs';
import { passiveBonus } from './passives.mjs';
import { isAimed } from './aim.mjs';

const SOCKET = `system.${SYSTEM_ID}`;
const FLAG = 'skillEffect';
/** Marks the effect for Foundry v12/v13, which put an icon on the token only for effects with a duration or a status. */
const STATUS = 'dogmaliter-skill-effect';

const fromUuidSyncImpl = foundry.utils.fromUuidSync ?? globalThis.fromUuidSync;
const lower = (text) => String(text ?? '').trim().toLowerCase();
const signed = (amount) => (amount > 0 ? `+${amount}` : String(amount));

/** The started combat the actor is in, or null. */
function combatOf(actor) {
  return game.combats.find((combat) => combat.started && combat.combatants.some((c) => c.actor?.uuid === actor?.uuid)) ?? null;
}

/** How many stacks an effect's data counts: 1 for one that does not stack. */
export function stacksOf(data) {
  return data?.stack ? Math.max(1, Math.round(Number(data.stacks) || 1)) : 1;
}

/** An outcome's stacking fields, cleaned (none for one that does not stack). */
export function stacking(outcome) {
  if (!outcome?.stack) return { stack: false };
  return {
    stack: true,
    maxStacks: Math.max(0, Math.round(Number(outcome.maxStacks) || 0)),
    showStacks: outcome.showStacks !== false,
    extend: outcome.extend in CONFIG.DOGMALITER.stackExtend ? outcome.extend : 'reset',
  };
}

/* -------------------------------------------- */
/*  Describing                                  */
/* -------------------------------------------- */

/**
 * The token statuses there are - CONFIG.statusEffects, the token HUD's list
 * (an array before v14, a record by id from v14) - as `[{id, name, img}]`.
 */
export function statusList() {
  const config = CONFIG.statusEffects ?? [];
  const entries = Array.isArray(config) ? config.map((status) => [status.id, status]) : Object.entries(config);
  return entries
    .filter(([, status]) => status)
    .map(([id, status]) => ({ id: status.id ?? id, name: game.i18n.localize(status.name ?? status.label ?? id), img: status.img ?? status.icon ?? '' }))
    .filter((status) => status.id);
}

/** One status by id, or null. */
export function findStatus(id) {
  return id ? statusList().find((status) => status.id === id) ?? null : null;
}

/** The modifiers that mean something: a name and a number other than 0. */
export function mods(list) {
  return (list ?? [])
    .filter((mod) => mod && String(mod.name ?? '').trim() && Number(mod.amount))
    .map((mod) => ({ name: String(mod.name).trim(), amount: Number(mod.amount) }));
}

/** "Сила +2, Ловкость −1". */
export function modsLabel(list) {
  return mods(list).map((mod) => `${mod.name} ${signed(mod.amount)}`).join(', ');
}

/** The skill's outcome entries that mean something. */
export function outcomes(skill) {
  return (skill.system?.outcomes ?? []).filter((outcome) => {
    if (!outcome || !(outcome.type in CONFIG.DOGMALITER.outcomeTypes)) return false;
    if (outcome.type === 'effect') return Number(outcome.turns) > 0;
    if (outcome.type === 'attribute') return (isInstant(outcome) || Number(outcome.turns) > 0) && String(outcome.name ?? '').trim() && Number(outcome.amount);
    if (outcome.type === 'resetCooldown') return outcome.scope === 'all' || String(outcome.value ?? '').trim();
    return false;
  });
}

/** Does the outcome change a value at once, for good (not for some turns)? */
export function isInstant(outcome) {
  return outcome?.type === 'attribute' && outcome.timing === 'instant';
}

/** Does the outcome put on an effect that lasts some turns? */
export function isLasting(outcome) {
  return outcome?.type === 'effect' || (outcome?.type === 'attribute' && !isInstant(outcome));
}

/** Other names Health, Mana and AP go by, in Russian and English, whatever the client's language. */
const RESOURCE_NAMES = {
  health: ['health', 'hp', 'здоровье', 'хп'],
  mana: ['mana', 'mp', 'мана'],
  ap: ['ap', 'action points', 'од', 'очки действия'],
};

/** The resource (health, mana, ap) a name means - its key, its label or another of its names, any case - or null. */
export function resourceKey(name) {
  const wanted = lower(name);
  if (!wanted) return null;
  for (const [key, resource] of Object.entries(CONFIG.DOGMALITER.resources)) {
    const names = [key, lower(game.i18n.localize(resource.label)), ...(RESOURCE_NAMES[key] ?? [])];
    if (names.includes(wanted)) return key;
  }
  return null;
}

/** Is the outcome for the user's targets (alone or with the user)? */
export function onTargets(outcome) {
  return outcome?.target === 'targets' || outcome?.target === 'both';
}

/** Does using the skill (in combat) need targets? */
export function needsTargets(skill) {
  return outcomes(skill).some(onTargets);
}

/** Does the skill act on targets or look at them (outcomes, conditions)? */
export function usesTargets(skill) {
  return needsTargets(skill) || conditions(skill).some((condition) => condition.who === 'targets');
}

/** How many targets the skill may have at once; 0: no limit. */
export function maxTargets(skill) {
  return Math.max(0, Math.round(Number(skill.system?.maxTargets) || 0));
}

/** Who an outcome is put on: the user, their targets, or both - each once. */
export function outcomeBearers(outcome, actor, targets = targetActors()) {
  if (!onTargets(outcome)) return [actor];
  const all = new Map();
  if (outcome.target === 'both') all.set(actor.uuid, actor);
  for (const target of targets) all.set(target.uuid, target);
  return [...all.values()];
}

/** " → цели", " → себе и целям", or '' for the user. */
function targetSuffix(outcome) {
  if (outcome.target === 'targets') return ` → ${game.i18n.localize('DOGMALITER.Outcome.TargetTargetsShort')}`;
  if (outcome.target === 'both') return ` → ${game.i18n.localize('DOGMALITER.Outcome.TargetBothShort')}`;
  return '';
}

/** " (стаки до 3)", " (стаки)" - or '' for an outcome that does not stack. */
export function stackLabel(outcome) {
  const stack = stacking(outcome);
  if (!stack.stack) return '';
  return ` (${stack.maxStacks
    ? game.i18n.format('DOGMALITER.Outcome.StackUpTo', { max: stack.maxStacks })
    : game.i18n.localize('DOGMALITER.Outcome.StackNoLimit')})`;
}

/** The name an effect outcome's effect gets: its status's, its own, or the skill's. */
export function outcomeEffectName(outcome, skill) {
  if (outcome.type === 'attribute') return `${String(outcome.name ?? '').trim()} ${signed(Number(outcome.amount))}`;
  return findStatus(outcome.status)?.name ?? (String(outcome.name ?? '').trim() || skill?.name || '');
}

/** "Ярость 3 х.: Сила +2 → цели", "Откат сброшен: магия". */
export function outcomeLabel(outcome, skill) {
  const target = targetSuffix(outcome);
  if (outcome.type === 'effect') {
    const name = outcomeEffectName(outcome, skill);
    const modText = modsLabel(outcome.mods);
    return `${game.i18n.format('DOGMALITER.Outcome.EffectLabel', { name, turns: Number(outcome.turns) })}${stackLabel(outcome)}${modText ? `: ${modText}` : ''}${target}`;
  }
  if (isInstant(outcome)) {
    return `${game.i18n.format('DOGMALITER.Outcome.InstantLabel', { name: outcomeEffectName(outcome, skill) })}${target}`;
  }
  if (outcome.type === 'attribute') {
    const name = outcomeEffectName(outcome, skill);
    return `${game.i18n.format('DOGMALITER.Outcome.EffectLabel', { name, turns: Number(outcome.turns) })}${stackLabel(outcome)}${target}`;
  }
  const what = outcome.scope === 'all' ? game.i18n.localize('DOGMALITER.Outcome.ScopeAllShort') : String(outcome.value).trim();
  const reduce = Number(outcome.reduce) || 0;
  const text = reduce > 0 ? game.i18n.format('DOGMALITER.Outcome.ReduceLabel', { what, turns: reduce }) : game.i18n.format('DOGMALITER.Outcome.ResetLabel', { what });
  return `${text}${target}`;
}

/** The skill's outcomes as `[{type, icon, label}]`, for chips. */
export function outcomeChips(skill) {
  return outcomes(skill).map((outcome) => ({
    type: outcome.type,
    icon: CONFIG.DOGMALITER.outcomeTypes[outcome.type].icon,
    label: outcomeLabel(outcome, skill),
  }));
}

/** The actor's skill effects (Active Effects made by outcomes). */
export function skillEffects(actor) {
  return (actor?.effects?.contents ?? []).filter((effect) => effect.getFlag('dogmaliter', FLAG));
}

/** The modifiers an effect's data gives with its stacks: each one once per stack. */
export function stackedMods(data) {
  const times = stacksOf(data);
  return mods(data?.mods).map((mod) => ({ name: mod.name, amount: mod.amount * times }));
}

/**
 * An effect as the sheet and the effect manager show it: `{id, name, img,
 * turns, mods, stacks, tooltip, ...}`. Any Active Effect: one with no skill
 * data has no turns (`timed` false).
 */
export function effectInfo(effect) {
  const data = effect.getFlag('dogmaliter', FLAG) ?? null;
  const timed = !!data;
  const modText = modsLabel(stackedMods(data ?? {}));
  const turns = Number(data?.turns) || 0;
  const stacks = stacksOf(data);
  const stack = !!data?.stack;
  const maxStacks = stack ? Math.max(0, Number(data.maxStacks) || 0) : 0;
  const caster = data?.caster ? fromUuidSyncImpl(data.caster, { strict: false }) : null;
  const combat = data?.combat ? game.combats.get(data.combat) : null;
  return {
    id: effect.id,
    name: effect.name,
    img: effect.img,
    timed,
    turns,
    duration: Number(data?.duration) || turns,
    mods: modText,
    skill: data?.skill ?? '',
    caster: caster?.name ?? '',
    stack,
    stacks,
    maxStacks,
    // The count on the sheet and the token, if the effect says so.
    stackBadge: stack && data.showStacks !== false && stacks > 1 ? `×${stacks}` : '',
    combat: combat ? combat.scene?.name || game.i18n.localize('DOGMALITER.Effects.CombatUnnamed') : '',
    disabled: !!effect.disabled,
    statuses: [...(effect.statuses ?? [])],
    tooltip: [
      stack && stacks > 1 ? `${effect.name} ×${stacks}` : effect.name,
      timed ? game.i18n.format('DOGMALITER.Outcome.TurnsLeft', { turns }) : '',
      modText,
      data?.skill ? `(${data.skill})` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  };
}

/* -------------------------------------------- */
/*  Applying                                    */
/* -------------------------------------------- */

/**
 * Run a change on an actor: here if this client may, else on the active GM's.
 * @returns {Promise<boolean>} false if nobody could
 */
async function onActor(actor, kind, data) {
  if (actor.isOwner) {
    await HANDLERS[kind](actor, data);
    return true;
  }
  if (!game.users.activeGM) return false;
  game.socket.emit(SOCKET, { action: 'skillOutcome', kind, actorUuid: actor.uuid, data });
  return true;
}

/**
 * The data an effect has once `incoming` is put on top of the one there
 * (`old`): a stacking one gains a stack (up to its max) and its turns start
 * over or grow by the full duration; one that does not stack starts over -
 * or, for a status (`keepLonger`), keeps the longer of the two.
 */
function merged(old, incoming, { keepLonger = false } = {}) {
  const flag = { ...incoming };
  if (incoming.stack) {
    const max = Math.max(0, Number(incoming.maxStacks) || 0);
    const before = old?.stack ? stacksOf(old) : 1;
    const wanted = before + Math.max(1, Number(incoming.stacks) || 1);
    flag.stacks = max ? Math.min(max, wanted) : wanted;
    flag.turns = incoming.extend === 'add' ? (Number(old?.turns) || 0) + incoming.turns : incoming.turns;
  } else if (keepLonger) {
    flag.turns = Math.max(Number(old?.turns) || 0, incoming.turns);
  }
  return flag;
}

/** The log line for an effect put on: "Эффект «Кровотечение» ×2 на 3 х.". */
function logApplied(actor, name, flag) {
  const stacks = stacksOf(flag);
  logNote(actor, game.i18n.format('DOGMALITER.Outcome.LogApplied', { name: stacks > 1 ? `${name} ×${stacks}` : name, turns: flag.turns }));
}

/**
 * Give an actor a token status for some turns. Already on from a skill: the
 * longer of the two durations stays (or a stack is added). On from
 * elsewhere: left alone.
 */
async function createStatus(actor, data) {
  const ours = skillEffects(actor).find((effect) => effect.statuses.has(data.status));
  if (ours) {
    const flag = merged(ours.getFlag('dogmaliter', FLAG), data.flag, { keepLonger: true });
    await ours.update({ [`flags.dogmaliter.${FLAG}`]: flag });
    logApplied(actor, ours.name, flag);
    return;
  }
  if (actor.effects.some((effect) => effect.statuses.has(data.status))) return;
  // As the token HUD makes it (its name, picture, static id), plus the turns.
  const ActiveEffectImpl = getDocumentClass('ActiveEffect');
  let effectData;
  if (ActiveEffectImpl.fromStatusEffect) {
    effectData = (await ActiveEffectImpl.fromStatusEffect(data.status, { parent: actor })).toObject();
  } else {
    const status = findStatus(data.status);
    if (!status) return;
    effectData = { name: status.name, img: status.img, statuses: [status.id] };
  }
  const flag = { ...data.flag, name: effectData.name, stacks: data.flag.stack ? Math.max(1, Number(data.flag.stacks) || 1) : 1 };
  foundry.utils.mergeObject(effectData, { origin: data.origin, flags: { dogmaliter: { [FLAG]: flag } } });
  await actor.createEmbeddedDocuments('ActiveEffect', [effectData], { keepId: true });
  logApplied(actor, effectData.name, flag);
}

/**
 * Give an actor an effect - or, from the same skill already, add a stack /
 * start its turns over.
 */
async function createEffect(actor, data) {
  if (data.status) return createStatus(actor, data);
  const existing = skillEffects(actor).find((effect) => effect.getFlag('dogmaliter', FLAG).key === data.flag.key);
  if (existing) {
    const flag = merged(existing.getFlag('dogmaliter', FLAG), data.flag);
    await existing.update({ name: data.name, img: data.img, [`flags.dogmaliter.${FLAG}`]: flag });
    logApplied(actor, data.name, flag);
    return;
  }
  const flag = { ...data.flag, stacks: data.flag.stack ? Math.max(1, Number(data.flag.stacks) || 1) : 1 };
  await actor.createEmbeddedDocuments('ActiveEffect', [{
    name: data.name,
    img: data.img,
    origin: data.origin,
    description: data.description,
    statuses: [STATUS],
    // v14: the icon is on the token with no duration too.
    showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON?.ALWAYS,
    flags: { dogmaliter: { [FLAG]: flag } },
  }]);
  logApplied(actor, data.name, flag);
}

/** Take `reduce` turns off an actor's skills' cooldowns - or (0) end them. */
async function resetCooldowns(actor, { scope, value, except, reduce = 0 }) {
  const wanted = lower(value);
  const by = Math.max(0, Math.round(Number(reduce) || 0));
  const updates = actor.items
    .filter((item) => {
      if (item.type !== 'skill' || item.id === except || !Number(item.getFlag('dogmaliter', 'cooldown'))) return false;
      if (scope === 'tag') return (item.system.tags ?? []).some((tag) => lower(tag) === wanted);
      if (scope === 'name') return lower(item.name) === wanted;
      return true;
    })
    .map((item) => {
      const left = by ? Number(item.getFlag('dogmaliter', 'cooldown')) - by : 0;
      return left > 0
        ? { _id: item.id, 'flags.dogmaliter.cooldown': left }
        : { _id: item.id, ...actor.constructor.deletion('flags.dogmaliter.cooldown') };
    });
  if (!updates.length) return;
  await actor.updateEmbeddedDocuments('Item', updates);
  const list = updates.map((update) => actor.items.get(update._id)?.name).filter(Boolean).join(', ');
  logNote(actor, by
    ? game.i18n.format('DOGMALITER.Outcome.LogReduce', { list, turns: by })
    : game.i18n.format('DOGMALITER.Outcome.LogReset', { list }));
}

/** Remove one effect. */
async function deleteEffect(actor, { id }) {
  if (actor.effects.has(id)) await actor.deleteEmbeddedDocuments('ActiveEffect', [id]);
}

/**
 * Change an effect's turns and stacks (the GM's effect manager). `turns`
 * null on an effect with no skill data leaves it as it is; a number gives it
 * turns (it then counts down as a skill effect does, belonging to the
 * bearer's combat). A skill effect at 0 turns ends.
 */
async function setEffectState(actor, { id, turns = null, stacks = null }) {
  const effect = actor.effects.get(id);
  if (!effect) return;
  const data = effect.getFlag('dogmaliter', FLAG);
  if (turns !== null && Math.round(Number(turns)) <= 0) {
    if (data) await endEffects(actor, [effect]);
    return;
  }
  const changes = {};
  if (data) {
    if (turns !== null) changes.turns = Math.round(Number(turns));
    if (stacks !== null && data.stack) {
      const max = Math.max(0, Number(data.maxStacks) || 0);
      const wanted = Math.max(1, Math.round(Number(stacks) || 1));
      changes.stacks = max ? Math.min(max, wanted) : wanted;
    }
    if (foundry.utils.isEmpty(changes)) return;
    await effect.update(Object.fromEntries(Object.entries(changes).map(([key, value]) => [`flags.dogmaliter.${FLAG}.${key}`, value])));
  } else {
    if (turns === null) return;
    const count = Math.round(Number(turns));
    const status = [...(effect.statuses ?? [])][0] ?? '';
    await effect.update({
      [`flags.dogmaliter.${FLAG}`]: {
        key: status ? `status:${status}` : `manual|${effect.id}`,
        name: effect.name,
        skill: '',
        caster: null,
        turns: count,
        duration: count,
        mods: [],
        stack: false,
        stacks: 1,
        combat: combatOf(actor)?.id ?? null,
      },
    });
  }
  logNote(actor, game.i18n.format('DOGMALITER.Effects.LogChanged', { name: effect.name }));
}

/**
 * Change a value at once, for good (an "instant" attribute outcome): Health /
 * Mana / AP by their name or key (kept within 0 and their max), else an
 * attribute by name (its stored value). A bearer without it: nothing.
 */
async function changeValue(actor, { name, amount, skill = '' }) {
  const by = Number(amount) || 0;
  if (!by) return;
  const options = { dogmaliterReason: game.i18n.format('DOGMALITER.Skills.LogReason', { name: skill }) };
  const key = resourceKey(name);
  if (key) {
    const resource = actor.system[key] ?? {};
    const max = Number(resource.max);
    let value = (Number(resource.value) || 0) + by;
    if (Number.isFinite(max) && max > 0) value = Math.min(max, value);
    await actor.update({ [`system.${key}.value`]: Math.max(0, value) }, options);
    return;
  }
  const attribute = actor.findAttribute?.(name);
  // A temporary one (a skill effect's) has nothing stored to change.
  if (!attribute || attribute.temporary) return;
  await actor.update({ [`system.attributes.${attribute.id}.value`]: String((Number(attribute.base) || 0) + by) }, options);
}

/** The actor's effects (skill effects and token statuses) named `name` - by the effect's name or its status's. Disabled ones are left out. */
function effectsNamed(actor, name) {
  const wanted = lower(name);
  if (!wanted || !actor) return [];
  const statusNames = new Map(statusList().map((status) => [status.id, lower(status.name)]));
  return (actor.effects?.contents ?? []).filter((effect) => {
    if (effect.disabled) return false;
    const data = effect.getFlag('dogmaliter', FLAG);
    return [lower(effect.name), lower(data?.name), ...[...(effect.statuses ?? [])].map((id) => statusNames.get(id))].includes(wanted);
  });
}

/**
 * Take an effect off (a condition's `consume`): all of it (`stacks` 0), or
 * that many stacks - from stacking effects first stacks, then whole ones
 * (one that does not stack counts 1).
 */
async function consumeEffect(actor, { name, stacks = 0 }) {
  const found = effectsNamed(actor, name);
  if (!found.length) return;
  let left = Number(stacks) > 0 ? Math.round(Number(stacks)) : Infinity;
  const removed = [];
  const updates = [];
  for (const effect of found) {
    if (left <= 0) break;
    const data = effect.getFlag('dogmaliter', FLAG);
    const have = stacksOf(data);
    if (have > left) {
      updates.push({ _id: effect.id, [`flags.dogmaliter.${FLAG}.stacks`]: have - left });
      left = 0;
    } else {
      removed.push(effect.id);
      left -= have;
    }
  }
  if (updates.length) await actor.updateEmbeddedDocuments('ActiveEffect', updates);
  if (removed.length) await actor.deleteEmbeddedDocuments('ActiveEffect', removed);
  logNote(actor, game.i18n.format('DOGMALITER.Condition.LogConsumed', { name: stacks > 0 ? `${name} ×${stacks}` : name }));
}

const HANDLERS = { effect: createEffect, reset: resetCooldowns, remove: deleteEffect, state: setEffectState, change: changeValue, consume: consumeEffect };

/** Remove an actor's skill effect (the sheet's button). */
export function removeEffect(actor, effectId) {
  return onActor(actor, 'remove', { id: effectId });
}

/** Change an effect's turns or stacks: `{turns, stacks}`, null = leave as it is. */
export function changeEffect(actor, effectId, { turns = null, stacks = null } = {}) {
  return onActor(actor, 'state', { id: effectId, turns, stacks });
}

/** The actors of the user's targets, each once. */
export function targetActors() {
  const actors = new Map();
  for (const token of game.user.targets) if (token.actor) actors.set(token.actor.uuid, token.actor);
  return [...actors.values()];
}

/**
 * Can the skill be used now, as far as its outcomes go? (In combat, one that
 * acts on targets needs some.) Warns when it cannot.
 */
export function canApply(actor, item) {
  if (!inCombat(actor) || !needsTargets(item) || isAimed(item) || targetActors().length) return true;
  ui.notifications.warn(game.i18n.format('DOGMALITER.Outcome.NeedTargets', { name: item.name }));
  return false;
}

/**
 * What an effect or attribute outcome puts on a bearer: the `onActor`
 * 'effect' data.
 * @param {object} outcome
 * @param {Item} item              the skill
 * @param {object} [options]
 * @param {Actor|null} [options.caster]   who used it; null: the GM put it on
 * @param {Actor} [options.target]        who gets it (its combat)
 * @param {number} [options.turns]        instead of the outcome's
 * @param {number} [options.stacks]       stacks at once (1)
 * @param {number} [options.moreStacks]   added to a stack limit (the caster's passives)
 */
export function outcomeEffectData(outcome, item, { caster = null, target = null, turns = null, stacks = 1, moreStacks = 0 } = {}) {
  const source = item.getFlag?.('dogmaliter', 'sourceUuid') ?? item.uuid;
  const count = Math.max(1, Math.round(Number(turns ?? outcome.turns) || 1));
  const stack = stacking(outcome);
  if (stack.stack && stack.maxStacks && moreStacks) stack.maxStacks = Math.max(1, stack.maxStacks + Math.round(moreStacks));
  const common = {
    skill: item.name,
    caster: caster?.uuid ?? null,
    turns: count,
    duration: count,
    ...stack,
    stacks: Math.max(1, Math.round(Number(stacks) || 1)),
    combat: combatOf(target)?.id ?? null,
  };
  if (outcome.type === 'attribute') {
    // A skill effect of its own, named after the change, with that one modifier.
    const mod = { name: String(outcome.name).trim(), amount: Number(outcome.amount) };
    const name = outcomeEffectName(outcome, item);
    return {
      status: '',
      name,
      img: item.img,
      origin: item.uuid,
      description: name,
      flag: { key: `${source}|attribute:${lower(mod.name)}`, name, mods: [mod], ...common },
    };
  }
  // A status that is not there any more (a module that added it is off): the skill's own effect.
  const status = findStatus(outcome.status)?.id ?? '';
  const name = String(outcome.name ?? '').trim() || item.name;
  return {
    status,
    name,
    img: outcome.img || item.img,
    origin: item.uuid,
    description: modsLabel(outcome.mods),
    flag: { key: status ? `status:${status}` : `${source}|${lower(name)}`, name: status ? findStatus(status).name : name, mods: mods(outcome.mods), ...common },
  };
}

/**
 * Do what a skill's outcomes do - in a started combat only.
 * @param {Actor} actor   who used it
 * @param {Item} item     the skill
 * @returns {Promise<string[]>} a line per outcome, for the chat card (none out of combat)
 */
export async function applyOutcomes(actor, item, { text = (fn) => fn(), targets = targetActors() } = {}) {
  const list = outcomes(item);
  if (!list.length || !inCombat(actor)) return [];
  const lines = [];
  // The user's passive skills: effects last longer, stack higher.
  const moreTurns = passiveBonus(actor, item, 'effectTurns');
  const moreStacks = passiveBonus(actor, item, 'maxStacks');
  for (const outcome of list) {
    const affected = outcomeBearers(outcome, actor, targets).filter((target) => inCombat(target));
    const lasting = isLasting(outcome);
    const turns = lasting ? Math.max(1, Math.round(Number(outcome.turns) + moreTurns.amount)) : null;
    // The card's words: in the card's language (`text` runs the labels in it).
    // Shown as it is put on: the passives' turns and stack limit already in.
    const stack = stacking(outcome);
    const stacksBumped = lasting && moreStacks.amount && stack.stack && stack.maxStacks;
    let shown = outcome;
    if (lasting && turns !== Number(outcome.turns)) shown = { ...shown, turns };
    if (stacksBumped) shown = { ...shown, maxStacks: Math.max(1, stack.maxStacks + moreStacks.amount) };
    let label = text(() => outcomeLabel(shown, item));
    // What the passives changed, and which.
    const from = (bonus) => bonus.sources.map((source) => source.name).join(', ');
    const signed = (n) => `${n > 0 ? '+' : ''}${n}`;
    if (lasting && moreTurns.amount) {
      label += text(() => ` (${game.i18n.format('DOGMALITER.Passive.CardTurns', { amount: signed(moreTurns.amount), from: from(moreTurns) })})`);
    }
    if (stacksBumped) {
      label += text(() => ` (${game.i18n.format('DOGMALITER.Passive.CardStacks', { amount: signed(moreStacks.amount), from: from(moreStacks) })})`);
    }
    const names = affected.map((target) => target.name).join(', ');
    if (!affected.length) {
      lines.push(`${label} — ${text(() => game.i18n.localize('DOGMALITER.Outcome.NoneInCombat'))}`);
      continue;
    }
    for (const target of affected) {
      if (isInstant(outcome)) {
        await onActor(target, 'change', { name: String(outcome.name).trim(), amount: Number(outcome.amount), skill: item.name });
      } else if (lasting) {
        await onActor(target, 'effect', outcomeEffectData(outcome, item, { caster: actor, target, turns, moreStacks: moreStacks.amount }));
      } else if (outcome.type === 'resetCooldown') {
        await onActor(target, 'reset', {
          scope: outcome.scope,
          value: outcome.value ?? '',
          reduce: Number(outcome.reduce) || 0,
          except: target === actor ? item.id : null,
        });
      }
    }
    lines.push(onTargets(outcome) ? `${label}: ${names}` : label);
  }
  return lines;
}

/* -------------------------------------------- */
/*  Conditions                                  */
/* -------------------------------------------- */

/** The skill's condition entries that mean something (an effect named). */
export function conditions(skill) {
  return (skill.system?.conditions ?? [])
    .filter((condition) => condition && String(condition.effect ?? '').trim())
    .map((condition) => ({
      who: condition.who in CONFIG.DOGMALITER.conditionWho ? condition.who : 'self',
      effect: String(condition.effect).trim(),
      op: condition.op in CONFIG.DOGMALITER.conditionOps ? condition.op : 'has',
      stacks: Math.max(1, Math.round(Number(condition.stacks) || 1)),
      consume: condition.op !== 'lacks' && condition.consume in CONFIG.DOGMALITER.conditionConsume ? condition.consume : 'none',
      consumeCount: consumeCountOf(condition),
    }));
}

/** How many stacks a `count` condition takes off: its own number, else the stacks it asks for. */
function consumeCountOf(condition) {
  const count = Math.round(Number(condition.consumeCount));
  return count >= 1 ? count : Math.max(1, Math.round(Number(condition.stacks) || 1));
}

/** How many stacks using the skill takes off for a condition: 0 = the whole effect. */
export function consumedStacks(condition) {
  if (condition.consume === 'stacks') return condition.stacks;
  if (condition.consume === 'count') return consumeCountOf(condition);
  return 0;
}

/** Does the skill have conditions on its targets (and so need some)? */
export function needsTargetsFor(skill) {
  return conditions(skill).some((condition) => condition.who === 'targets');
}

/**
 * How many stacks of the effect named `name` the actor has: its skill effects
 * and token statuses, by the effect's name or its status's name (any case).
 * One that does not stack counts 1. Disabled ones do not count.
 */
export function effectStacks(actor, name) {
  return effectsNamed(actor, name).reduce((total, effect) => total + stacksOf(effect.getFlag('dogmaliter', FLAG)), 0);
}

/** "Цель: Кровотечение ×2", "Вы: без «Оглушён»". */
export function conditionLabel(condition) {
  const who = game.i18n.localize(condition.who === 'targets' ? 'DOGMALITER.Condition.WhoTargetsShort' : 'DOGMALITER.Condition.WhoSelfShort');
  if (condition.op === 'lacks') return `${who}: ${game.i18n.format('DOGMALITER.Condition.LacksLabel', { name: condition.effect })}`;
  const times = condition.stacks > 1 ? ` ×${condition.stacks}` : '';
  const consume = condition.consume === 'all'
    ? ` (${game.i18n.localize('DOGMALITER.Condition.ConsumeAllShort')})`
    : condition.consume === 'stacks' || condition.consume === 'count'
      ? ` (${game.i18n.format('DOGMALITER.Condition.ConsumeStacksShort', { stacks: consumedStacks(condition) })})`
      : '';
  return `${who}: ${condition.effect}${times}${consume}`;
}

/** Does one condition hold for one bearer? */
function holds(condition, bearer) {
  const count = effectStacks(bearer, condition.effect);
  return condition.op === 'lacks' ? count === 0 : count >= condition.stacks;
}

/**
 * The skill's conditions measured: `[{label, met, detail, later}]`.
 * Conditions on targets look at the user's targets (`targets`): with none,
 * not met. A skill aimed on the canvas finds its targets only when used:
 * its conditions on targets are `later` (met here; checked on whoever it hits).
 */
export function checkConditions(actor, skill, targets = targetActors()) {
  const aimed = isAimed(skill);
  return conditions(skill).map((condition) => {
    const label = conditionLabel(condition);
    if (condition.who === 'targets' && aimed) return { ...condition, label, met: true, later: true, detail: game.i18n.localize('DOGMALITER.Aim.ConditionLater') };
    const bearers = condition.who === 'targets' ? targets : [actor];
    if (!bearers.length) return { ...condition, label, met: false, detail: game.i18n.localize('DOGMALITER.Condition.NoTargets') };
    const failing = bearers.filter((bearer) => !holds(condition, bearer));
    const detail = condition.who === 'targets' && failing.length ? failing.map((bearer) => bearer.name).join(', ') : '';
    return { ...condition, label, met: !failing.length, detail };
  });
}

/** Does a target meet all the skill's conditions on targets? */
export function meetsTargetConditions(skill, target) {
  return conditions(skill).filter((condition) => condition.who === 'targets').every((condition) => holds(condition, target));
}

/**
 * Take off the effects the skill's conditions use up (`consume`): from the
 * user, or from every target. In and out of combat.
 * @returns {Promise<string[]>} a line per condition, for the chat card
 */
export async function consumeConditions(actor, item, { text = (fn) => fn(), targets = targetActors() } = {}) {
  const lines = [];
  for (const condition of conditions(item)) {
    if (condition.consume === 'none') continue;
    const bearers = condition.who === 'targets' ? targets : [actor];
    if (!bearers.length) continue;
    const stacks = consumedStacks(condition);
    for (const bearer of bearers) await onActor(bearer, 'consume', { name: condition.effect, stacks });
    const name = stacks > 1 ? `${condition.effect} ×${stacks}` : condition.effect;
    lines.push(text(() => game.i18n.format('DOGMALITER.Condition.Consumed', { name, list: bearers.map((bearer) => bearer.name).join(', ') })));
  }
  return lines;
}

/* -------------------------------------------- */
/*  The catalog of effects (the GM's manager)   */
/* -------------------------------------------- */

/**
 * Every effect there is to put on someone: the token statuses, and the
 * effects and attribute changes of every compendium skill's outcomes.
 * @param {Item[]} skills   the compendium's skills
 * @returns {{id, group, name, img, turns, label, stack, kind, status?, uuid?, index?}[]}
 */
export function effectCatalog(skills) {
  const entries = statusList()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((status) => ({ id: `status:${status.id}`, group: 'status', kind: 'status', status: status.id, name: status.name, img: status.img, turns: 1, stack: false, label: status.name }));
  for (const skill of skills) {
    (skill.system?.outcomes ?? []).forEach((outcome, index) => {
      if (!outcomes({ system: { outcomes: [outcome] } }).length) return;
      if (!isLasting(outcome)) return;
      const name = outcomeEffectName(outcome, skill);
      entries.push({
        id: `${skill.uuid}#${index}`,
        group: skill.name,
        kind: 'skill',
        uuid: skill.uuid,
        index,
        name,
        img: (outcome.type === 'effect' && (findStatus(outcome.status)?.img || outcome.img)) || skill.img,
        turns: Math.max(1, Number(outcome.turns) || 1),
        stack: !!outcome.stack,
        label: outcomeLabel({ ...outcome, target: 'self' }, skill),
      });
    });
  }
  return entries;
}

/** Every effect name there is (statuses, skills' effects), for suggestions. */
export function effectNames(skills) {
  return [...new Set(effectCatalog(skills).map((entry) => entry.name).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

/**
 * Put a catalog effect on an actor (the GM): with its turns and stacks, as if
 * nobody had used it - its turns count at the bearer's own turns.
 * @param {Actor} actor
 * @param {object} entry   from effectCatalog
 * @param {object} [options]
 * @param {number} [options.turns]
 * @param {number} [options.stacks]
 */
export async function addCatalogEffect(actor, entry, { turns = null, stacks = 1 } = {}) {
  if (entry.kind === 'status') {
    const count = Math.max(1, Math.round(Number(turns ?? entry.turns) || 1));
    return onActor(actor, 'effect', {
      status: entry.status,
      name: entry.name,
      img: entry.img,
      origin: null,
      flag: { key: `status:${entry.status}`, name: entry.name, skill: '', caster: null, turns: count, duration: count, mods: [], stack: false, stacks: 1, combat: combatOf(actor)?.id ?? null },
    });
  }
  const skill = await (foundry.utils.fromUuid ?? globalThis.fromUuid)(entry.uuid);
  const outcome = skill?.system?.outcomes?.[entry.index];
  if (!outcome) return false;
  return onActor(actor, 'effect', outcomeEffectData(outcome, skill, { caster: null, target: actor, turns, stacks }));
}

/* -------------------------------------------- */
/*  Turns and the end of combat                 */
/* -------------------------------------------- */

/** The actors of a combat, each once. */
function combatActors(combat) {
  const actors = new Map();
  for (const combatant of combat.combatants) {
    const actor = combatant.actor;
    // An actor deleted before the combat ended: nothing to end.
    if (actor && (actor.isToken || game.actors.has(actor.id))) actors.set(actor.uuid, actor);
  }
  return [...actors.values()];
}

/** End effects (all of the actor's skill effects, or the ones given). */
async function endEffects(actor, effects = skillEffects(actor)) {
  if (!effects.length) return;
  await actor.deleteEmbeddedDocuments('ActiveEffect', effects.map((effect) => effect.id));
  for (const effect of effects) logNote(actor, game.i18n.format('DOGMALITER.Outcome.LogEnded', { name: effect.name }));
}

/** Every actor whose effects could be left over: the world's, and unlinked tokens'. */
function everyActor() {
  const unlinked = game.scenes.contents.flatMap((scene) => scene.tokens.filter((token) => !token.actorLink && token.actor).map((token) => token.actor));
  return [...game.actors.contents, ...unlinked];
}

/** Call at `ready`. */
export function registerOutcomes() {
  game.socket.on(SOCKET, async (message) => {
    if (message?.action !== 'skillOutcome' || !game.users.activeGM?.isSelf) return;
    const actor = fromUuidSyncImpl(message.actorUuid);
    if (actor && HANDLERS[message.kind]) await HANDLERS[message.kind](actor, message.data ?? {});
  });

  // A new turn: the effects whose turns count by this combatant go down by one.
  Hooks.on('updateCombat', async (combat, changes, options) => {
    if (!game.users.activeGM?.isSelf || !combat.started) return;
    if (!('turn' in changes) && !('round' in changes)) return;
    if ((options?.direction ?? 1) < 0) return;
    const current = combat.combatant?.actor?.uuid;
    if (!current) return;
    const actors = combatActors(combat);
    const present = new Set(actors.map((actor) => actor.uuid));
    for (const actor of actors) {
      const updates = [];
      const ended = [];
      for (const effect of skillEffects(actor)) {
        const data = effect.getFlag('dogmaliter', FLAG);
        const countedBy = present.has(data.caster) ? data.caster : actor.uuid;
        if (countedBy !== current) continue;
        const left = (Number(data.turns) || 0) - 1;
        if (left > 0) updates.push({ _id: effect.id, [`flags.dogmaliter.${FLAG}.turns`]: left });
        else ended.push(effect);
      }
      if (updates.length) await actor.updateEmbeddedDocuments('ActiveEffect', updates);
      await endEffects(actor, ended);
    }
  });

  // A combat's end, or the bearer leaving it, ends the effects that belong to
  // it. Effects from before effects knew their combat: all of them, unless
  // the actor is still in another combat. Ones with no combat (the GM put
  // them on out of combat) stay.
  const elsewhere = (actor, skip) =>
    game.combats.some((combat) => combat.started && combat.combatants.some((c) => c !== skip && c.parent !== skip && c.actor?.uuid === actor.uuid));
  const belonging = (actor, combatId, skip) =>
    skillEffects(actor).filter((effect) => {
      const owner = effect.getFlag('dogmaliter', FLAG).combat;
      return owner === undefined ? !elsewhere(actor, skip) : owner === combatId;
    });
  Hooks.on('deleteCombat', async (combat) => {
    if (!game.users.activeGM?.isSelf) return;
    for (const actor of combatActors(combat)) await endEffects(actor, belonging(actor, combat.id, combat));
  });
  Hooks.on('deleteCombatant', async (combatant) => {
    if (!game.users.activeGM?.isSelf || !combatant.actor) return;
    if (!combatant.actor.isToken && !game.actors.has(combatant.actor.id)) return;
    // The same actor still in this combat (another of its tokens): its effects stay.
    const combat = combatant.parent;
    if (combat?.combatants.some((c) => c !== combatant && c.actor?.uuid === combatant.actor.uuid)) return;
    await endEffects(combatant.actor, belonging(combatant.actor, combat?.id, combatant));
  });

  // Left over from a combat that ended while no GM was there to clean up.
  if (game.users.activeGM?.isSelf) {
    for (const actor of everyActor()) {
      const left = skillEffects(actor).filter((effect) => {
        const owner = effect.getFlag('dogmaliter', FLAG).combat;
        if (owner === undefined) return !inCombat(actor);
        return owner !== null && !game.combats.get(owner)?.started;
      });
      endEffects(actor, left).catch(() => {});
    }
  }
}
