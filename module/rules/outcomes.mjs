/**
 * Outcomes: what else using a skill does, besides its cost and roll -
 * `system.outcomes` of a skill (module/rules/skills.mjs), a list of:
 *
 *   {type: 'effect', target, status, name, img, turns, mods: [{name, amount}]}
 *       a token status for `turns` turns: `status` an id of
 *       CONFIG.statusEffects (the token HUD's list - Оглушён, Горит...), set
 *       on the token as the HUD sets it, so the HUD shows it on and can take
 *       it off. `status` empty = an effect of the skill's own: `name` (empty:
 *       the skill's) and `img` (empty: its picture). `mods`, optional, add to
 *       attributes (by name) while it lasts.
 *   {type: 'attribute', target, name, amount, turns}
 *       an attribute (by name) changed by `amount` for `turns` turns - a
 *       skill effect called "<name> +2" with that one modifier. A bearer
 *       that has no such attribute has it while the effect lasts (with the
 *       value `amount`): module/documents/actor.mjs, `prepareDerivedData`.
 *   {type: 'resetCooldown', target, scope, value, reduce}
 *       the target's skills on cooldown: every one (`all`), the ones with the
 *       tag `value` (`tag`), or the one named `value` (`name`) - their
 *       cooldown goes down by `reduce` turns, or (0) ends. Never the skill
 *       being used.
 *
 * `target` is `self` (who uses the skill) or `targets` (the tokens they
 * target - with none the skill is not used).
 *
 * In a started combat only, like cooldowns and charges: out of combat a skill
 * does what it always did and nothing more, and only targets in that combat
 * are affected. An effect's turns count down at the start of each turn of the
 * one who used the skill (so "1 turn" lasts until their next turn - on
 * themselves or on an enemy alike); if they are no longer in the combat, at
 * the start of the bearer's own turns. At 0 it ends. The combat's end, or the
 * bearer leaving it, ends every effect. The same effect again from the same
 * skill starts its turns over instead of stacking; a status the token has
 * already from a skill keeps the longer of the two durations, and one it has
 * from elsewhere (set by hand in the HUD) is left as it is.
 *
 * An effect is kept in `flags.dogmaliter.skillEffect` of the Active Effect:
 *   {key, skill, caster (actor UUID), turns, mods}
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

const SOCKET = `system.${SYSTEM_ID}`;
const FLAG = 'skillEffect';
/** Marks the effect for Foundry v12/v13, which put an icon on the token only for effects with a duration or a status. */
const STATUS = 'dogmaliter-skill-effect';

const fromUuidSyncImpl = foundry.utils.fromUuidSync ?? globalThis.fromUuidSync;
const lower = (text) => String(text ?? '').trim().toLowerCase();
const signed = (amount) => (amount > 0 ? `+${amount}` : String(amount));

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
    if (outcome.type === 'attribute') return Number(outcome.turns) > 0 && String(outcome.name ?? '').trim() && Number(outcome.amount);
    if (outcome.type === 'resetCooldown') return outcome.scope === 'all' || String(outcome.value ?? '').trim();
    return false;
  });
}

/** Does using the skill (in combat) need targets? */
export function needsTargets(skill) {
  return outcomes(skill).some((outcome) => outcome.target === 'targets');
}

/** "Ярость 3 х.: Сила +2 → цели", "Откат сброшен: магия". */
export function outcomeLabel(outcome, skill) {
  const target = outcome.target === 'targets' ? ` → ${game.i18n.localize('DOGMALITER.Outcome.TargetTargetsShort')}` : '';
  if (outcome.type === 'effect') {
    const name = findStatus(outcome.status)?.name ?? (String(outcome.name ?? '').trim() || skill?.name || '');
    const modText = modsLabel(outcome.mods);
    return `${game.i18n.format('DOGMALITER.Outcome.EffectLabel', { name, turns: Number(outcome.turns) })}${modText ? `: ${modText}` : ''}${target}`;
  }
  if (outcome.type === 'attribute') {
    const name = `${String(outcome.name).trim()} ${signed(Number(outcome.amount))}`;
    return `${game.i18n.format('DOGMALITER.Outcome.EffectLabel', { name, turns: Number(outcome.turns) })}${target}`;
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

/** An effect as the sheet shows it: `{id, name, img, turns, mods, tooltip}`. */
export function effectInfo(effect) {
  const data = effect.getFlag('dogmaliter', FLAG) ?? {};
  const modText = modsLabel(data.mods);
  const turns = Number(data.turns) || 0;
  return {
    id: effect.id,
    name: effect.name,
    img: effect.img,
    turns,
    mods: modText,
    tooltip: [effect.name, game.i18n.format('DOGMALITER.Outcome.TurnsLeft', { turns }), modText, data.skill ? `(${data.skill})` : '']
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
 * Give an actor a token status for some turns. Already on from a skill: the
 * longer of the two durations stays. On from elsewhere: left alone.
 */
async function createStatus(actor, data) {
  const ours = skillEffects(actor).find((effect) => effect.statuses.has(data.status));
  if (ours) {
    const old = Number(ours.getFlag('dogmaliter', FLAG).turns) || 0;
    if (data.flag.turns >= old) await ours.update({ [`flags.dogmaliter.${FLAG}`]: data.flag });
    logNote(actor, game.i18n.format('DOGMALITER.Outcome.LogApplied', { name: ours.name, turns: Math.max(old, data.flag.turns) }));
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
  foundry.utils.mergeObject(effectData, { origin: data.origin, flags: { dogmaliter: { [FLAG]: data.flag } } });
  await actor.createEmbeddedDocuments('ActiveEffect', [effectData], { keepId: true });
  logNote(actor, game.i18n.format('DOGMALITER.Outcome.LogApplied', { name: effectData.name, turns: data.flag.turns }));
}

/** Give an actor an effect - or, from the same skill already, start its turns over. */
async function createEffect(actor, data) {
  if (data.status) return createStatus(actor, data);
  const existing = skillEffects(actor).find((effect) => effect.getFlag('dogmaliter', FLAG).key === data.flag.key);
  if (existing) {
    await existing.update({ name: data.name, img: data.img, [`flags.dogmaliter.${FLAG}`]: data.flag });
  } else {
    await actor.createEmbeddedDocuments('ActiveEffect', [{
      name: data.name,
      img: data.img,
      origin: data.origin,
      description: data.description,
      statuses: [STATUS],
      // v14: the icon is on the token with no duration too.
      showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON?.ALWAYS,
      flags: { dogmaliter: { [FLAG]: data.flag } },
    }]);
  }
  logNote(actor, game.i18n.format('DOGMALITER.Outcome.LogApplied', { name: data.name, turns: data.flag.turns }));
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

const HANDLERS = { effect: createEffect, reset: resetCooldowns, remove: deleteEffect };

/** Remove an actor's skill effect (the sheet's button). */
export function removeEffect(actor, effectId) {
  return onActor(actor, 'remove', { id: effectId });
}

/** The actors of the user's targets, each once. */
function targetActors() {
  const actors = new Map();
  for (const token of game.user.targets) if (token.actor) actors.set(token.actor.uuid, token.actor);
  return [...actors.values()];
}

/**
 * Can the skill be used now, as far as its outcomes go? (In combat, one that
 * acts on targets needs some.) Warns when it cannot.
 */
export function canApply(actor, item) {
  if (!inCombat(actor) || !needsTargets(item) || targetActors().length) return true;
  ui.notifications.warn(game.i18n.format('DOGMALITER.Outcome.NeedTargets', { name: item.name }));
  return false;
}

/**
 * Do what a skill's outcomes do - in a started combat only.
 * @param {Actor} actor   who used it
 * @param {Item} item     the skill
 * @returns {Promise<string[]>} a line per outcome, for the chat card (none out of combat)
 */
export async function applyOutcomes(actor, item) {
  const list = outcomes(item);
  if (!list.length || !inCombat(actor)) return [];
  const source = item.getFlag('dogmaliter', 'sourceUuid') ?? item.uuid;
  const lines = [];
  for (const outcome of list) {
    const all = outcome.target === 'targets' ? targetActors() : [actor];
    const affected = all.filter((target) => inCombat(target));
    const label = outcomeLabel(outcome, item);
    const names = affected.map((target) => target.name).join(', ');
    if (!affected.length) {
      lines.push(`${label} — ${game.i18n.localize('DOGMALITER.Outcome.NoneInCombat')}`);
      continue;
    }
    for (const target of affected) {
      if (outcome.type === 'effect') {
        // A status that is not there any more (a module that added it is off): the skill's own effect.
        const status = findStatus(outcome.status)?.id ?? '';
        const name = String(outcome.name ?? '').trim() || item.name;
        await onActor(target, 'effect', {
          status,
          name,
          img: outcome.img || item.img,
          origin: item.uuid,
          description: modsLabel(outcome.mods),
          flag: {
            key: status ? `status:${status}` : `${source}|${lower(name)}`,
            skill: item.name,
            caster: actor.uuid,
            turns: Math.max(1, Math.round(Number(outcome.turns))),
            mods: mods(outcome.mods),
          },
        });
      } else if (outcome.type === 'attribute') {
        // A skill effect of its own, named after the change, with that one modifier.
        const mod = { name: String(outcome.name).trim(), amount: Number(outcome.amount) };
        const name = `${mod.name} ${signed(mod.amount)}`;
        await onActor(target, 'effect', {
          status: '',
          name,
          img: item.img,
          origin: item.uuid,
          description: name,
          flag: {
            key: `${source}|attribute:${lower(mod.name)}`,
            skill: item.name,
            caster: actor.uuid,
            turns: Math.max(1, Math.round(Number(outcome.turns))),
            mods: [mod],
          },
        });
      } else if (outcome.type === 'resetCooldown') {
        await onActor(target, 'reset', {
          scope: outcome.scope,
          value: outcome.value ?? '',
          reduce: Number(outcome.reduce) || 0,
          except: target === actor ? item.id : null,
        });
      }
    }
    lines.push(outcome.target === 'targets' ? `${label}: ${names}` : label);
  }
  return lines;
}

/* -------------------------------------------- */
/*  Turns and the end of combat                 */
/* -------------------------------------------- */

/** The actors of a combat, each once. */
function combatActors(combat) {
  const actors = new Map();
  for (const combatant of combat.combatants) if (combatant.actor) actors.set(combatant.actor.uuid, combatant.actor);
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

  // No effects outside combat - unless the actor is still in another one.
  const elsewhere = (actor, skip) =>
    game.combats.some((combat) => combat.started && combat.combatants.some((c) => c !== skip && c.parent !== skip && c.actor?.uuid === actor.uuid));
  Hooks.on('deleteCombat', async (combat) => {
    if (!game.users.activeGM?.isSelf) return;
    for (const actor of combatActors(combat)) if (!elsewhere(actor, combat)) await endEffects(actor);
  });
  Hooks.on('deleteCombatant', async (combatant) => {
    if (!game.users.activeGM?.isSelf || !combatant.actor || elsewhere(combatant.actor, combatant)) return;
    await endEffects(combatant.actor);
  });

  // Left over from a combat that ended while no GM was there to clean up.
  if (game.users.activeGM?.isSelf) {
    for (const actor of everyActor()) if (!inCombat(actor)) endEffects(actor).catch(() => {});
  }
}
