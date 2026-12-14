/**
 * Skills: Items of type `skill`.
 *
 *   system.description    HTML
 *   system.kind           'active' (the default) - used, from the bar of skills
 *                         bottom left and from the sheet - or 'passive': only
 *                         shown on the sheet's Skills page, never used
 *                         (CONFIG.DOGMALITER.skillKinds)
 *   system.cost           [{key, name, amount, duration}] - what using it
 *                         costs: a resource (health, mana, ap), a charge
 *                         (attack, block, dodge) or an attribute by name (key
 *                         `attribute`, `name`) - CONFIG.DOGMALITER.skillCosts.
 *                         An attribute's `duration`: 'combat' (the default) -
 *                         spent until the combat ends, then given back; out
 *                         of combat it is not spent (the actor still needs
 *                         to have it) - or 'permanent'. What an attribute
 *                         cost took is kept in `flags.dogmaliter.spends`
 *                         [{id, attribute, name, skill, amount, combat}]
 *                         (combat: its id, or null for good) - the sheet's
 *                         hover breakdown shows it (module/rules/stat-breakdown.mjs).
 *   system.requirements   [{name, op, min}] - attributes compared with a
 *                         number: `op` one of CONFIG.DOGMALITER.requirementOps
 *                         (>=, >, <=, <, =, !=; >= when missing), `min` the number
 *   system.conditions     [{who, effect, op, stacks}] - effects the user or
 *                         their targets must have (or not have) to use it:
 *                         module/rules/outcomes.mjs
 *   system.tags           [string]
 *   system.roll           a roll formula ("1d20", "2d6 + @Strength"), or empty
 *   system.askMultiplier  ask for a multiplier, added to the roll, on use
 *   system.stat           an attribute (by name) checked along with the use,
 *                         the way the stat check does it: ⌊(multiplier + d20)
 *                         / 10 × value⌋ - or empty. The user must have it.
 *   system.statAskMultiplier  ask for that check's multiplier on use (else 0)
 *   system.maxTargets     how many targets it may have at once (0: no limit) -
 *                         for a skill that acts on targets or looks at them
 *   system.sound          a sound file played for everyone on use, or empty
 *   system.soundVolume    its volume, 0-1
 *   system.cooldown       turns before it can be used again - in combat only:
 *                         used in a started combat, the copy counts down
 *                         `flags.dogmaliter.cooldown` at the start of each of
 *                         the character's turns; the combat's end clears it.
 *                         Out of combat skills have no cooldown, and cost no
 *                         charges (module/rules/charges.mjs).
 *   system.outcomes       [{type, target, ...}] - what else it does, in a
 *                         started combat only: an effect for some turns, or
 *                         skills out of their cooldown (module/rules/outcomes.mjs)
 *   system.variants       [{id, name, img, description, data}] - ways of using
 *                         it, picked each time it is used, each with its own
 *                         cost, roll, effects, aiming, look...
 *                         (module/rules/skill-variants.mjs)
 *
 * The GM makes them on the GM panel's Skills page; they are kept in a world
 * compendium, "Навыки" (`world.dogmaliter-skills`, created the first time).
 * A character gets one by having it dropped on their sheet, or by the panel's
 * "give" button: a copy, which remembers where it came from. Using it (the
 * sheet's Skills page) checks the requirements, asks for the multiplier if
 * it should, takes the cost, rolls, does its outcomes (in combat), posts a
 * chat card and fires the `skill` sound trigger.
 *
 * Changing a skill in the compendium changes every copy characters have
 * (same source; one with no source, by its old name) - its cooldown stays.
 *
 * The bar of skills bottom left (module/apps/token-resources.mjs) shows a
 * character's active skills - the ones its owner has not taken off it
 * (`flags.dogmaliter.hudHidden` of the copy), in the order they put them in
 * (`flags.dogmaliter.hudOrder`, then by name). Both are the copy's own and
 * stay when the compendium skill changes.
 *
 * A skill aimed on the canvas (`system.aim`, module/rules/aim.mjs - a
 * projectile, an area): using it, the user first points where it goes
 * (module/canvas/skill-aim.mjs; Esc cancels, nothing paid); whoever it hits
 * are its targets for that use.
 *
 * A skill with variants asks which one first (module/apps/skill-variant-picker.mjs);
 * the one picked is used as if it were the skill.
 *
 * `game.dogmaliter.skills` - `pack()`, `useSkill(actor, item, {variant})`, `giveSkill(actor, skill)`.
 */

import * as charges from './charges.mjs';
import { fireTrigger, playSound } from '../audio/triggers.mjs';
import { note as logNote } from './action-log.mjs';
import { applyOutcomes, canApply, checkConditions, conditionLabel, conditions, consumeConditions, maxTargets, meetsTargetConditions, targetActors, usesTargets } from './outcomes.mjs';
import { isAimed } from './aim.mjs';
import { aimSkill, casterToken } from '../canvas/skill-aim.mjs';
import { flightDuration, playSkillFx, skillFxData } from '../canvas/skill-fx.mjs';
import { fxOf } from './fx.mjs';
import { inRussian } from '../helpers/chat-language.mjs';
import { passiveBonus } from './passives.mjs';
import * as dialogs from '../helpers/dialogs.mjs';
import { levelIndex, nameWithLevel } from './skill-levels.mjs';
import { findVariant, hasVariants, isVariantView, variantLabel, variantView, variantViews, viewVariant } from './skill-variants.mjs';
import { chooseVariant } from '../apps/skill-variant-picker.mjs';

export const PACK_NAME = 'dogmaliter-skills';
const PACK_ID = `world.${PACK_NAME}`;
export const SKILL_IMG = 'icons/svg/book.svg';

const CollectionImpl = foundry.documents?.collections?.CompendiumCollection ?? CompendiumCollection;
const RollImpl = foundry.dice?.Roll ?? Roll;

/** The skills compendium, or null if the world has none yet. */
export function pack() {
  return game.packs.get(PACK_ID) ?? null;
}

/** The skills compendium, created if the world has none yet (GM only). */
export async function ensurePack() {
  const existing = pack();
  if (existing || !game.user.isGM) return existing;
  return CollectionImpl.createCompendium({ name: PACK_NAME, label: game.i18n.localize('DOGMALITER.Skills.PackLabel'), type: 'Item' });
}

/** Every skill of the compendium, by name. */
export async function allSkills() {
  const skillPack = pack();
  if (!skillPack) return [];
  const documents = await skillPack.getDocuments();
  return documents.filter((item) => item.type === 'skill').sort((a, b) => a.name.localeCompare(b.name));
}

/* -------------------------------------------- */
/*  Describing                                  */
/* -------------------------------------------- */

/** Is the skill used (active), or only shown (passive)? */
export function isActive(skill) {
  return skill?.system?.kind !== 'passive';
}

/** 'active' or 'passive'. */
export function kindOf(skill) {
  return isActive(skill) ? 'active' : 'passive';
}

/** The attribute the skill checks along with its use, or ''. */
export function statOf(skill) {
  return String(skill?.system?.stat ?? '').trim();
}

/** "Сила (проверка)" - or '' with no stat. */
export function statLabel(skill) {
  const stat = statOf(skill);
  return stat ? game.i18n.format('DOGMALITER.Skills.StatLabel', { name: stat }) : '';
}

/** The labels of the skill's conditions. */
export function conditionLabels(skill) {
  return conditions(skill).map(conditionLabel);
}

/** 'combat' or 'permanent': how long an attribute cost stays spent. */
export function costDuration(cost) {
  return cost?.duration === 'permanent' ? 'permanent' : 'combat';
}

/** "Мана 2", "Заряд атаки 1", "Сила 3 (до конца боя)". */
export function costLabel(cost) {
  const config = CONFIG.DOGMALITER.skillCosts[cost.key];
  const name = cost.key === 'attribute' ? cost.name : game.i18n.localize(config?.label ?? cost.key);
  if (cost.key !== 'attribute') return `${name} ${cost.amount}`;
  return `${name} ${cost.amount} (${game.i18n.localize(CONFIG.DOGMALITER.costDurations[costDuration(cost)])})`;
}

/** The started combat the actor is in, or null. */
export function combatOf(actor) {
  return game.combats.find((combat) => combat.started && combat.combatants.some((c) => c.actor?.uuid === actor.uuid)) ?? null;
}

/** What the actor's skills have taken from its attributes (see the top of this file). */
export function spendsOf(actor) {
  const list = actor?.getFlag?.('dogmaliter', 'spends');
  return Array.isArray(list) ? list.filter((spend) => spend && Number(spend.amount)) : [];
}

/** The cost entries that mean something (a known key, an amount, a name for attributes). */
export function costs(skill) {
  return (skill.system?.cost ?? []).filter(
    (cost) => cost && cost.key in CONFIG.DOGMALITER.skillCosts && Number(cost.amount) > 0 && (cost.key !== 'attribute' || String(cost.name ?? '').trim())
  );
}

/** Does `value` meet `op` `number`? */
export function compare(value, op, number) {
  switch (op) {
    case '>': return value > number;
    case '<=': return value <= number;
    case '<': return value < number;
    case '=': return value === number;
    case '!=': return value !== number;
    default: return value >= number;
  }
}

/** "Интеллект ≥ 2". */
export function requirementLabel(requirement) {
  const op = requirement.op in CONFIG.DOGMALITER.requirementOps ? requirement.op : '>=';
  return `${requirement.name} ${CONFIG.DOGMALITER.requirementOps[op]} ${Number(requirement.min) || 0}`;
}

/** "1d20", "1d8 + мультипликатор", or '' with no roll. */
export function rollLabel(skill) {
  const formula = String(skill.system?.roll ?? '').trim();
  if (!formula) return '';
  return skill.system.askMultiplier ? `${formula} + ${game.i18n.localize('DOGMALITER.Skills.MultiplierShort')}` : formula;
}

/** The requirement entries that mean something. */
export function requirements(skill) {
  return (skill.system?.requirements ?? []).filter((requirement) => requirement && String(requirement.name ?? '').trim());
}

/** What the actor has of what a cost takes. */
function available(actor, cost) {
  if (cost.key in CONFIG.DOGMALITER.resources) return Number(actor.system[cost.key]?.value) || 0;
  if (cost.key in CONFIG.DOGMALITER.charges) {
    const charge = charges.get(actor, cost.key);
    // Out of combat charges are not spent: as good as endless.
    return charge.limited && charges.inCombat(actor) ? charge.value : Infinity;
  }
  // What is stored: an effect's bonus is not there to be spent.
  return Number(actor.findAttribute(cost.name)?.base) || 0;
}

/**
 * The skill's requirements and costs measured against an actor. A skill with
 * variants (not one variant's view): the first variant's, but it can be used
 * when any of them can - `variants` has each one's.
 * @returns {{requirements: object[], costs: object[], canUse: boolean, variants?: object[]}}
 */
export function check(actor, skill) {
  if (!isVariantView(skill) && hasVariants(skill)) {
    const each = variantViews(skill).map((view) => ({ ...checkOne(actor, view), variant: viewVariant(view) }));
    return { ...each[0], canUse: each.some((result) => result.canUse), variants: each };
  }
  return checkOne(actor, skill);
}

/** `check` for one way of using the skill. */
function checkOne(actor, skill) {
  const reqs = requirements(skill).map((requirement) => {
    const value = Number(actor?.findAttribute(requirement.name)?.value);
    const min = Number(requirement.min) || 0;
    const op = requirement.op in CONFIG.DOGMALITER.requirementOps ? requirement.op : '>=';
    return {
      name: requirement.name,
      op,
      min,
      label: requirementLabel(requirement),
      value: Number.isFinite(value) ? value : null,
      met: Number.isFinite(value) && compare(value, op, min),
    };
  });
  const costList = costs(skill).map((cost) => {
    const have = actor ? available(actor, cost) : 0;
    const amount = Number(cost.amount);
    return { ...cost, amount, label: costLabel(cost), have, ok: have >= amount };
  });
  const cooldown = cooldownLeft(actor, skill);
  const conditionList = actor ? checkConditions(actor, skill) : [];
  // The stat checked along with the use: the user must have it, with a number.
  const statName = statOf(skill);
  const statAttribute = statName && actor ? actor.findAttribute(statName) : null;
  const statValue = Number(statAttribute?.value);
  const stat = statName
    ? { name: statName, value: Number.isFinite(statValue) && statAttribute?.value !== '' ? statValue : null }
    : null;
  if (stat) stat.ok = stat.value !== null;
  // Too many targets for a skill that has a limit.
  const max = maxTargets(skill);
  // An aimed skill's targets are whoever it hits - "max targets" takes the nearest of them then.
  const targets = max && usesTargets(skill) && !isAimed(skill) ? { count: targetActors().length, max } : null;
  if (targets) {
    targets.ok = targets.count <= max;
    targets.label = game.i18n.format('DOGMALITER.Skills.TooManyTargets', targets);
  }
  const active = isActive(skill);
  return {
    active,
    requirements: reqs,
    costs: costList,
    conditions: conditionList,
    stat,
    targets,
    cooldown,
    canUse: active && !cooldown && reqs.every((r) => r.met) && costList.every((c) => c.ok) && conditionList.every((c) => c.met) && (!stat || stat.ok) && (!targets || targets.ok),
  };
}

/** Turns left before the actor's copy can be used again - 0 out of combat. */
export function cooldownLeft(actor, item) {
  if (!actor || !charges.inCombat(actor)) return 0;
  return Math.max(0, Number(item.getFlag?.('dogmaliter', 'cooldown')) || 0);
}

/** "Цели: не больше 2" - the skill's limit of targets, or '' with none (or no use for targets). */
export function targetsLabel(skill) {
  const max = maxTargets(skill);
  return max && usesTargets(skill) ? game.i18n.format('DOGMALITER.Skills.MaxTargetsLabel', { max }) : '';
}

/** "3 х." - the skill's cooldown, or '' with none. */
export function cooldownLabel(skill) {
  const turns = Number(skill.system?.cooldown) || 0;
  return turns > 0 ? game.i18n.format('DOGMALITER.Skills.CooldownTurns', { turns }) : '';
}

/* -------------------------------------------- */
/*  Using and giving                            */
/* -------------------------------------------- */

/**
 * Use a skill: check, pay, post to chat, fire the `skill` trigger. A skill
 * with variants asks which one first (closing the window: nothing happens).
 * @param {Actor} actor
 * @param {Item} item   the actor's skill
 * @param {object} [options]
 * @param {string} [options.variant]   the variant to use (its id or name), without asking
 * @returns {Promise<boolean>} whether it was used
 */
export async function useSkill(actor, item, { variant = null } = {}) {
  if (!isVariantView(item) && hasVariants(item)) {
    // What every variant shares first: a passive skill or one cooling down has nothing to pick.
    if (!isActive(item)) {
      ui.notifications.warn(game.i18n.format('DOGMALITER.Skills.PassiveCannotUse', { name: item.name }));
      return false;
    }
    const cooling = cooldownLeft(actor, item);
    if (cooling) {
      ui.notifications.warn(game.i18n.format('DOGMALITER.Skills.OnCooldown', { name: item.name, turns: cooling }));
      return false;
    }
    if (variant !== null && findVariant(item, variant) < 0) {
      ui.notifications.warn(game.i18n.format('DOGMALITER.SkillVariants.NoSuch', { name: item.name, variant }));
      return false;
    }
    const picked = variant ?? await chooseVariant(actor, item);
    if (picked === null || picked === undefined) return false;
    item = variantView(item, picked);
  }
  const result = check(actor, item);
  if (!result.active) {
    ui.notifications.warn(game.i18n.format('DOGMALITER.Skills.PassiveCannotUse', { name: item.name }));
    return false;
  }
  if (result.cooldown) {
    ui.notifications.warn(game.i18n.format('DOGMALITER.Skills.OnCooldown', { name: item.name, turns: result.cooldown }));
    return false;
  }
  const missingReq = result.requirements.filter((r) => !r.met);
  if (missingReq.length) {
    ui.notifications.warn(game.i18n.format('DOGMALITER.Skills.RequirementsNotMet', {
      name: item.name,
      list: missingReq.map((r) => r.label).join(', '),
    }));
    return false;
  }
  const short = result.costs.filter((c) => !c.ok);
  if (short.length) {
    ui.notifications.warn(game.i18n.format('DOGMALITER.Skills.CannotPay', { name: item.name, list: short.map((c) => c.label).join(', ') }));
    return false;
  }
  const unmet = result.conditions.filter((c) => !c.met);
  if (unmet.length) {
    ui.notifications.warn(game.i18n.format('DOGMALITER.Condition.NotMet', {
      name: item.name,
      list: unmet.map((c) => (c.detail ? `${c.label} (${c.detail})` : c.label)).join('; '),
    }));
    return false;
  }
  if (result.stat && !result.stat.ok) {
    ui.notifications.warn(game.i18n.format('DOGMALITER.Skills.NoStat', { name: item.name, stat: result.stat.name }));
    return false;
  }
  if (result.targets && !result.targets.ok) {
    ui.notifications.warn(game.i18n.format('DOGMALITER.Skills.TooManyTargetsWarn', { name: item.name, ...result.targets }));
    return false;
  }
  if (!canApply(actor, item)) return false;
  const aimed = isAimed(item);

  // The roll: the skill's formula, with the actor's roll data (@Attribute), and
  // the multiplier asked for when the skill says so; the stat checked along
  // with it, with its own multiplier. Asked before paying, so closing the
  // window costs nothing.
  const escape = (text) => foundry.utils.escapeHTML(String(text ?? ''));
  const formula = String(item.system.roll ?? '').trim();
  if (formula && !RollImpl.validate(formula)) {
    ui.notifications.error(game.i18n.format('DOGMALITER.Skills.BadFormula', { name: item.name, formula }));
    return false;
  }
  // Aimed: point where it goes first (Esc: nothing happens). Whoever it hits
  // are the targets; one who does not meet the conditions on targets is left out.
  let targets = targetActors();
  let shot = null;
  if (aimed) {
    shot = await aimSkill(actor, item);
    if (!shot) return false;
    const hit = shot.tokens.map((token) => token.actor).filter(Boolean);
    targets = hit.filter((target) => meetsTargetConditions(item, target));
  }
  const askRoll = !!formula && !!item.system.askMultiplier;
  const askStat = !!result.stat && item.system.statAskMultiplier !== false;
  let multiplier = 0;
  let statMultiplier = 0;
  if (askRoll || askStat) {
    // In Russian, as the card: a field and what it is for - no formulas.
    const t = (key, data) => inRussian(() => (data ? game.i18n.format(key, data) : game.i18n.localize(key)));
    const field = (name, label, hint, autofocus) => `
      <div class="form-group">
        <label>${escape(label)}</label>
        <input type="number" name="${name}" value="0" step="any" ${autofocus ? 'autofocus' : ''}>
        <p class="hint">${escape(hint)}</p>
      </div>`;
    const answer = await dialogs.wait({
      window: { title: t('DOGMALITER.SkillCard.DialogTitle', { name: variantLabel(item) ? `${item.name} — ${variantLabel(item)}` : item.name }), icon: 'fa-solid fa-dice-d20' },
      classes: ['dogmaliter', 'dl-stat-roll-dialog', 'dl-skill-roll-dialog'],
      position: { width: 520 },
      content: `<div class="dl-stat-roll">
        ${askRoll ? field('multiplier', t('DOGMALITER.SkillCard.SkillMultiplier'), t('DOGMALITER.SkillCard.SkillMultiplierHint'), true) : ''}
        ${askStat ? field('statMultiplier', t('DOGMALITER.SkillCard.StatMultiplier', { name: result.stat.name }), t('DOGMALITER.SkillCard.StatMultiplierHint'), !askRoll) : ''}
        </div>`,
      buttons: [
        {
          action: 'roll',
          label: t('DOGMALITER.SkillCard.Use'),
          icon: 'fa-solid fa-dice-d20',
          default: true,
          callback: (e, button) => ({
            multiplier: Number(button.form.elements.multiplier?.value ?? 0),
            statMultiplier: Number(button.form.elements.statMultiplier?.value ?? 0),
          }),
        },
        { action: 'cancel', label: t('DOGMALITER.SkillCard.Cancel'), icon: 'fa-solid fa-xmark' },
      ],
      rejectClose: false,
    });
    if (!answer || typeof answer !== 'object') return false;
    if (!Number.isFinite(answer.multiplier) || !Number.isFinite(answer.statMultiplier)) {
      ui.notifications.error(game.i18n.localize('DOGMALITER.Skills.BadMultiplier'));
      return false;
    }
    multiplier = answer.multiplier;
    statMultiplier = answer.statMultiplier;
  }
  // The user's passive skills: added to the roll and to the stat check's multiplier.
  const rollBonus = passiveBonus(actor, item, 'roll');
  const statBonus = passiveBonus(actor, item, 'statCheck');
  let roll = null;
  if (formula) {
    const extra = multiplier + rollBonus.amount;
    const full = extra ? `${formula} + ${extra}` : formula;
    roll = await new RollImpl(full, actor.getRollData()).evaluate();
  }
  statMultiplier += statBonus.amount;
  // The stat check, as the stat check macro does it.
  let statCheck = null;
  if (result.stat) {
    const statRoll = await new RollImpl('1d20').evaluate();
    const die = statRoll.total;
    statCheck = {
      roll: statRoll,
      name: result.stat.name,
      value: result.stat.value,
      die,
      multiplier: statMultiplier,
      result: Math.floor(((statMultiplier + die) / 10) * result.stat.value),
    };
  }

  // Pay: resources and attributes in one update, charges through the charge rules.
  // An attribute spent until the combat's end is remembered, to give it back;
  // out of combat such a cost is not spent at all.
  const variantName = variantLabel(item);
  const reason = game.i18n.format('DOGMALITER.Skills.LogReason', { name: variantName ? `${item.name} (${variantName})` : item.name });
  const update = {};
  const combat = combatOf(actor);
  const spends = spendsOf(actor);
  const paidLabels = [];
  for (const cost of result.costs) {
    if (cost.key in CONFIG.DOGMALITER.resources) {
      update[`system.${cost.key}.value`] = (Number(actor.system[cost.key]?.value) || 0) - cost.amount;
    } else if (cost.key === 'attribute') {
      const duration = costDuration(cost);
      if (duration === 'combat' && !combat) {
        // The card's words: in Russian, as the card.
        paidLabels.push(inRussian(() => `${costLabel(cost)} — ${game.i18n.localize('DOGMALITER.Skills.NotSpentOutOfCombat')}`));
        continue;
      }
      const attribute = actor.findAttribute(cost.name);
      const path = `system.attributes.${attribute.id}.value`;
      // What is stored: an effect's bonus is not there to be spent.
      const current = path in update ? update[path] : attribute.base;
      update[path] = String((Number(current) || 0) - cost.amount);
      spends.push({
        id: foundry.utils.randomID(),
        attribute: attribute.id,
        name: attribute.name,
        skill: item.name,
        amount: cost.amount,
        combat: duration === 'combat' ? combat.id : null,
      });
    }
    paidLabels.push(inRussian(() => costLabel(cost)));
  }
  if (spends.length !== spendsOf(actor).length) update['flags.dogmaliter.spends'] = spends;
  if (!foundry.utils.isEmpty(update)) await actor.update(update, { dogmaliterReason: reason });
  for (const cost of result.costs) {
    if (cost.key in CONFIG.DOGMALITER.charges && charges.get(actor, cost.key).limited && charges.inCombat(actor)) {
      await charges.setValue(actor, cost.key, charges.get(actor, cost.key).value - cost.amount, reason);
    }
  }

  // The cooldown starts - in combat only; the user's passives may shorten it.
  const cooldown = Math.max(0, (Number(item.system.cooldown) || 0) - passiveBonus(actor, item, 'cooldown').amount);
  if (cooldown > 0 && charges.inCombat(actor)) {
    await item.setFlag('dogmaliter', 'cooldown', cooldown);
    logNote(actor, game.i18n.format('DOGMALITER.Skills.LogCooldown', { name: item.name, turns: cooldown }));
  }

  // Its look, for everyone to see (module/rules/fx.mjs): an aimed skill flies
  // where it was aimed (and its hits are shown targeted); an ordinary one, to
  // its targets' tokens.
  if (shot) setTargets(shot.tokens);
  // The tokens behind the targets, for the card: the targeted ones, or the ones it hit.
  const wanted = new Set(targets.map((target) => target.uuid));
  const targetTokens = shot
    ? shot.tokens.filter((token) => wanted.has(token.actor?.uuid))
    : [...game.user.targets].filter((token) => wanted.has(token.actor?.uuid));
  const unfitTokens = shot ? shot.tokens.filter((token) => !wanted.has(token.actor?.uuid)) : [];
  try {
    const caster = shot?.caster ?? casterToken(actor);
    playSkillFx(skillFxData(fxOf(item), { caster, shot, targets: shot ? [] : targetTokens }));
  } catch (error) {
    console.warn('DogmaLiter | skill fx', error);
  }
  // A skill that moves the user: their token blinks to where it lands, as the flight gets there.
  if (shot?.landing) blinkCaster(shot, fxOf(item), item);
  // The effects the conditions use up, then the outcomes (in combat only). Their lines are in the card's language.
  const consumedLines = await consumeConditions(actor, item, { text: inRussian, targets });
  const outcomeLines = await applyOutcomes(actor, item, { text: inRussian, targets });

  // The card - in Russian, laid out as the stat check macro's: "<skill> — <actor>",
  // a bold label per line, each roll in Foundry's formula and total boxes.
  const t = (key, data) => inRussian(() => (data ? game.i18n.format(key, data) : game.i18n.localize(key)));
  const tags = item.system.tags ?? [];
  // Each line marked (`skill.<line>`): the GM panel can take it out of the card (module/rolls/chat-lines.mjs).
  const line = (label, text, key) => `<p${key ? ` data-dl-line="skill.${key}"` : ''}><strong>${escape(label)}:</strong> ${text}</p>`;
  // Who it was used on - each token by name, with a button that shows it on the map:
  // the targeted ones (when the skill acts on targets or flies to them), or whom
  // an aimed skill hit (or a miss) and who was hit but did not meet the conditions.
  const chips = (tokens) => tokens.map((token) => tokenChip(token, escape, t)).join(' ');
  const showTargets = !aimed && targetTokens.length && (usesTargets(item) || fxOf(item).preset !== 'none');
  const targetLine = showTargets ? line(t('DOGMALITER.SkillCard.Targets'), chips(targetTokens), 'targets') : '';
  const hitLine = aimed
    ? line(t('DOGMALITER.SkillCard.Hit'), targetTokens.length ? chips(targetTokens) : escape(t('DOGMALITER.SkillCard.Miss')), 'targets')
    : '';
  const unfitLine = unfitTokens.length ? line(t('DOGMALITER.SkillCard.Unfit'), chips(unfitTokens), 'targets') : '';
  // Where the user went (their token, to find it there), or that there was nowhere to go - with whom it hit.
  const moveLine = !shot?.moves
    ? ''
    : shot.landing
      ? line(t('DOGMALITER.SkillCard.Moved'), `${tokenChip(shot.caster, escape, t)} ${escape(t('DOGMALITER.SkillCard.MovedCells', { cells: shot.landing.cells }))}`, 'targets')
      : line(t('DOGMALITER.SkillCard.Moved'), escape(t('DOGMALITER.SkillCard.MovedNowhere')), 'targets');
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    // The rolls go along too: dice sound, and 3D dice where a module shows them.
    rolls: [roll, statCheck?.roll].filter(Boolean),
    content: `
      <div class="dice-roll dogmaliter dl-skill-card">
        <h3><img src="${escape(viewVariant(item)?.img || item.img)}" alt=""/> ${escape(inRussian(() => nameWithLevel(item)))} — ${escape(actor.name)}</h3>
        ${variantName ? line(t('DOGMALITER.SkillCard.Variant'), escape(variantName), 'variant') : ''}
        ${tags.length ? line(t('DOGMALITER.SkillCard.Tags'), tags.map(escape).join(', '), 'tags') : ''}
        ${paidLabels.length ? line(t('DOGMALITER.SkillCard.Paid'), paidLabels.map(escape).join(', '), 'paid') : ''}
        ${targetLine}${hitLine}${unfitLine}${moveLine}
        ${roll ? skillRollCard(roll, formula, multiplier, escape, t, line) : ''}
        ${roll && rollBonus.amount ? line(t('DOGMALITER.SkillCard.PassiveBonus'), passiveNote(rollBonus, escape), 'passive') : ''}
        ${roll && statCheck ? ROLL_SEPARATOR : ''}
        ${statCheck ? statCard(statCheck, escape, t, line) : ''}
        ${statCheck && statBonus.amount ? line(t('DOGMALITER.SkillCard.PassiveBonus'), passiveNote(statBonus, escape), 'statPassive') : ''}
        ${consumedLines.length ? line(t('DOGMALITER.SkillCard.Consumed'), consumedLines.map(escape).join('; '), 'consumed') : ''}
        ${outcomeLines.length ? `
          <div data-dl-line="skill.effects">
            ${line(t('DOGMALITER.SkillCard.Effects'), '')}
            <ul class="dl-skill-card-outcomes">${outcomeLines.map((text) => `<li>${escape(text)}</li>`).join('')}</ul>
          </div>` : ''}
        ${item.system.description ? `<div class="dl-skill-card-text" data-dl-line="skill.description">${item.system.description}</div>` : ''}
      </div>`,
  });
  // The skill's own sound, for everyone.
  if (item.system.sound) playSound({ sound: item.system.sound, volume: item.system.soundVolume ?? 0.8, audience: 'all' });
  await fireTrigger('skill', { values: [item.name, ...tags], actor, data: { skill: item.name, variant: variantName || null, tags, roll: roll?.total ?? null, stat: statCheck?.result ?? null } });
  // The stat check's own sound bindings, as the stat check macro fires them.
  if (statCheck) {
    const data = { abilityName: statCheck.name, statValue: statCheck.value, multiplier: statCheck.multiplier, die: statCheck.die, result: statCheck.result, skill: item.name, variant: variantName || null };
    await fireTrigger('statRoll', { values: [statCheck.name], actor, data });
    if (statCheck.die >= 20) await fireTrigger('nat20', { values: [statCheck.name], actor, data });
    if (statCheck.die <= 1) await fireTrigger('nat1', { values: [statCheck.name], actor, data });
  }
  return true;
}

/**
 * A token in the chat card: its name and a button that shows it on the map
 * (module's chat hook: `registerSkills`). Kept by scene and id.
 */
function tokenChip(token, escape, t) {
  const doc = token.document ?? token;
  const go = t('DOGMALITER.SkillCard.ShowToken');
  return `<span class="dl-token-chip" data-dl-scene="${escape(doc.parent?.id ?? '')}" data-dl-token="${escape(doc.id)}">`
    + `<button type="button" class="dl-token-chip-go" data-tooltip="${escape(go)}" aria-label="${escape(go)}"><i class="fa-solid fa-location-crosshairs" inert></i></button>`
    + `<span class="dl-token-chip-name">${escape(doc.name)}</span></span>`;
}

/** A card's token on the canvas, if it is on the scene shown. */
function chipToken(chip) {
  if (!canvas?.ready || canvas.scene?.id !== chip.dataset.dlScene) return null;
  return canvas.tokens.get(chip.dataset.dlToken) ?? null;
}

/**
 * Show a card's token: pan to it and ping it (for this user only). The GM is
 * taken to its scene first; a player told it is elsewhere, or not seen.
 */
async function showChipToken(chip) {
  const scene = game.scenes.get(chip.dataset.dlScene);
  if (canvas.scene?.id !== chip.dataset.dlScene) {
    if (!scene?.tokens.get(chip.dataset.dlToken)) return ui.notifications.info(game.i18n.localize('DOGMALITER.SkillCard.TokenGone'));
    if (!game.user.isGM) return ui.notifications.info(game.i18n.format('DOGMALITER.SkillCard.TokenElsewhere', { scene: scene.navName || scene.name }));
    await scene.view();
    await new Promise((resolve) => Hooks.once('canvasReady', resolve));
  }
  const token = chipToken(chip);
  if (!token) return ui.notifications.info(game.i18n.localize('DOGMALITER.SkillCard.TokenGone'));
  if (!game.user.isGM && (token.document.hidden || !token.visible)) return ui.notifications.info(game.i18n.localize('DOGMALITER.SkillCard.TokenUnseen'));
  const { x, y } = token.center;
  await canvas.animatePan({ x, y, duration: 350 });
  try {
    canvas.controls?.handlePing?.(game.user, { x, y }, { scene: canvas.scene.id, style: CONFIG.Canvas.pings.types.PULSE, zoom: canvas.stage.scale.x });
  } catch (error) {
    console.debug('DogmaLiter | ping', error);
  }
}

/** The tokens in skill cards: a click shows one; hovering one lights it up on the map. */
function registerTokenChips() {
  Hooks.on('renderChatMessageHTML', (message, html) => {
    for (const chip of html.querySelectorAll?.('[data-dl-token]') ?? []) {
      chip.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        showChipToken(chip);
      });
      chip.addEventListener('pointerenter', (event) => {
        const token = chipToken(chip);
        if (token?.visible && !token._destroyed) token._onHoverIn?.(event, { hoverOutOthers: true });
      });
      chip.addEventListener('pointerleave', (event) => {
        const token = chipToken(chip);
        if (token && !token._destroyed) token._onHoverOut?.(event);
      });
    }
  });
}

/** Make the tokens the user's targets (an aimed skill's hits): everyone sees who was hit. */
/**
 * Blink the user's token to where the shot lands it (module/canvas/skill-aim.mjs):
 * when the flight gets to its end (at once without a look), through walls and
 * at no cost - the aim has already found a free place it may reach.
 */
function blinkCaster(shot, fx, item) {
  const tokenDoc = shot.caster?.document;
  const to = shot.landing;
  if (!tokenDoc || !to) return;
  const end = shot.center ?? shot.end;
  const delay = fx?.preset && fx.preset !== 'none' ? flightDuration(fx, Math.hypot(end.x - shot.origin.x, end.y - shot.origin.y), canvas.grid.size) : 0;
  const failed = (error) => {
    if (error) console.warn('DogmaLiter | blink', error);
    ui.notifications.warn(game.i18n.format('DOGMALITER.Aim.MoveFailed', { name: item.name }));
  };
  setTimeout(async () => {
    try {
      const done = await tokenDoc.move(
        { x: to.x, y: to.y, action: 'blink', snapped: true },
        { constrainOptions: { ignoreWalls: true, ignoreCost: true } },
      );
      if (done === false) failed();
    } catch (error) {
      failed(error);
    }
  }, delay);
}

function setTargets(tokens) {
  const ids = tokens.map((token) => token.id);
  try {
    if (canvas.tokens?.setTargets) canvas.tokens.setTargets(ids, { mode: 'replace' });
    else game.user.updateTokenTargets?.(ids);
  } catch (error) {
    console.warn('DogmaLiter | could not set the targets', error);
  }
}

/** "+1 (Сосредоточенность)" - a passive bonus and where it comes from, for the card. */
function passiveNote(bonus, escape) {
  const amount = bonus.amount > 0 ? `+${bonus.amount}` : String(bonus.amount);
  return `${amount} (${bonus.sources.map((source) => escape(source.name)).join(', ')})`;
}

/** A die's value coloured as the stat check macro does: its top face green, 1 red. */
function dieSpan(value, faces) {
  const color = value >= faces ? 'color: green;' : value <= 1 ? 'color: red;' : '';
  return `<span style="${color}">${value}</span>`;
}

/** The skill's roll in the card: its formula with the dice that came up, the total, then the details. */
function skillRollCard(roll, formula, multiplier, escape, t, line) {
  const DiceTerm = foundry.dice?.terms?.DiceTerm;
  const parts = roll.terms.map((term) => {
    if (DiceTerm && term instanceof DiceTerm) {
      const values = term.results.filter((r) => r.active !== false).map((r) => dieSpan(r.result, term.faces));
      return values.length > 1 ? `(${values.join(' + ')})` : values.join('');
    }
    return escape(term.formula ?? term.expression ?? '');
  });
  const dice = roll.dice.flatMap((term) => term.results.filter((r) => r.active !== false).map((r) => dieSpan(r.result, term.faces)));
  return `
    ${line(t('DOGMALITER.SkillCard.SkillCheck'), escape(formula), 'check')}
    <div class="dice-result">
      <div class="dice-formula" data-dl-line="skill.formula">${parts.join(' ')}</div>
      <h4 class="dice-total">${roll.total}</h4>
    </div>
    ${dice.length ? line(t('DOGMALITER.SkillCard.SkillDice'), dice.join(', '), 'dice') : ''}
    ${line(t('DOGMALITER.SkillCard.SkillMultiplierLine'), multiplier, 'mult')}`;
}

/** The line between the skill's own roll and its stat check on the chat card. */
const ROLL_SEPARATOR = '<div class="dl-roll-sep" aria-hidden="true"><span class="dl-roll-sep-mark"></span></div>';

/** The stat check's part of the chat card, as the stat check macro shows it. */
function statCard(check, escape, t, line) {
  const color = check.die >= 20 ? 'color: green;' : check.die <= 1 ? 'color: red;' : 'color: black;';
  return `
    ${line(t('DOGMALITER.SkillCard.StatCheck'), `${escape(check.name)} (${check.value})`, 'statCheck')}
    <div class="dice-result">
      <div class="dice-formula" data-dl-line="skill.statFormula">( (<span style="${color}"> ${check.die} </span> + ${check.multiplier} ) / 10 ) × ${check.value}</div>
      <h4 class="dice-total"><span style="${color}">${check.result}</span></h4>
    </div>
    ${line(t('DOGMALITER.SkillCard.StatDie'), check.die, 'statDie')}
    ${line(t('DOGMALITER.SkillCard.StatMultiplierLine'), check.multiplier, 'statMult')}`;
}

/* -------------------------------------------- */
/*  The bar of skills                           */
/* -------------------------------------------- */

/** Is the skill taken off the bar of skills by its owner? */
export function hiddenInBar(item) {
  return !!item.getFlag?.('dogmaliter', 'hudHidden');
}

/** The actor's active skills in the bar's order: the owner's, then by name. */
export function barOrder(actor) {
  const order = (item) => {
    const value = Number(item.getFlag('dogmaliter', 'hudOrder'));
    return Number.isFinite(value) ? value : Infinity;
  };
  return (actor?.items.contents ?? [])
    .filter((item) => item.type === 'skill' && isActive(item))
    .sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
}

/** The skills the bar shows: the active ones not taken off it. */
export function barSkills(actor) {
  return barOrder(actor).filter((item) => !hiddenInBar(item));
}

/** Show a skill on the bar, or take it off. */
export function setShownInBar(item, shown) {
  return item.update({ 'flags.dogmaliter.hudHidden': !shown });
}

/**
 * Put the bar's skills in this order (ids); the others keep theirs after them.
 * @param {Actor} actor
 * @param {string[]} ids
 */
export async function setBarOrder(actor, ids) {
  const rest = barOrder(actor).map((item) => item.id).filter((id) => !ids.includes(id));
  const updates = [...ids, ...rest].map((id, index) => ({ _id: id, 'flags.dogmaliter.hudOrder': index }));
  if (updates.length) await actor.updateEmbeddedDocuments('Item', updates);
}

/**
 * Give an actor a copy of a skill (from the compendium, or anywhere).
 * @param {Actor} actor
 * @param {Item} skill
 * @returns {Promise<Item|null>} the copy, or null if the actor has it already
 */
export async function giveSkill(actor, skill, { level = null } = {}) {
  if (hasSkill(actor, skill)) {
    ui.notifications.warn(game.i18n.format('DOGMALITER.Skills.AlreadyHas', { actor: actor.name, name: skill.name }));
    return null;
  }
  const data = skill.toObject();
  delete data._id;
  // The compendium skill it all comes from - also when copied from another character.
  const source = skill.getFlag?.('dogmaliter', 'sourceUuid') ?? skill.uuid;
  // The giver's own state of it: cooldown, place on the bar.
  if (data.flags?.dogmaliter) for (const key of ['cooldown', 'hudHidden', 'hudOrder', 'level']) delete data.flags.dogmaliter[key];
  // Its level (module/rules/skill-levels.mjs): the one asked for, or the giver's copy's - else the first.
  const levelId = level ?? skill.getFlag?.('dogmaliter', 'level') ?? null;
  if (levelId && levelIndex(skill, levelId) > 0) foundry.utils.setProperty(data, 'flags.dogmaliter.level', levelId);
  foundry.utils.setProperty(data, '_stats.compendiumSource', source);
  foundry.utils.setProperty(data, 'flags.dogmaliter.sourceUuid', source);
  const [created] = await actor.createEmbeddedDocuments('Item', [data]);
  if (created) ui.notifications.info(game.i18n.format('DOGMALITER.Skills.Given', { actor: actor.name, name: skill.name }));
  return created ?? null;
}

/** Does the actor have this skill already (the same source, or the same name)? */
export function hasSkill(actor, skill) {
  return !!findCopy(actor, skill);
}

/** The actor's copy of this skill (the same source, or the same name), or null. */
export function findCopy(actor, skill) {
  const source = skill.getFlag?.('dogmaliter', 'sourceUuid') ?? skill.uuid;
  return actor.items.find(
    (item) => item.type === 'skill' && (item.getFlag('dogmaliter', 'sourceUuid') === source || item.name.trim().toLowerCase() === skill.name.trim().toLowerCase())
  ) ?? null;
}

/* -------------------------------------------- */
/*  Keeping copies and cooldowns                */
/* -------------------------------------------- */

/** Every actor whose skills could be copies: the world's, and unlinked tokens' on any scene. */
function everyActor() {
  const unlinked = game.scenes.contents.flatMap((scene) => scene.tokens.filter((token) => !token.actorLink && token.actor).map((token) => token.actor));
  return [...game.actors.contents, ...unlinked];
}

/**
 * Make every copy of a compendium skill match it: name, picture, all of its
 * data. A copy is one with that source, or - with no source at all - the
 * skill's old name.
 * @param {Item} skill
 * @param {string} [oldName]
 * @returns {Promise<number>} how many copies were changed
 */
export async function syncCopies(skill, oldName = skill.name) {
  const source = skill.uuid;
  const data = skill.toObject();
  let count = 0;
  for (const actor of everyActor()) {
    const updates = actor.items
      .filter((item) => {
        if (item.type !== 'skill') return false;
        const itemSource = item.getFlag('dogmaliter', 'sourceUuid') ?? item._stats?.compendiumSource ?? null;
        if (itemSource) return itemSource === source;
        return item.name.trim().toLowerCase() === String(oldName).trim().toLowerCase();
      })
      .map((item) => ({ _id: item.id, name: data.name, img: data.img, system: data.system, 'flags.dogmaliter.sourceUuid': source }));
    if (!updates.length) continue;
    // A merge, not a replacement: the copy's own flags (its cooldown) stay; arrays replace whole.
    await actor.updateEmbeddedDocuments('Item', updates);
    count += updates.length;
  }
  return count;
}

/** Clear the cooldowns of an actor's skills. */
async function clearCooldowns(actor) {
  const updates = actor.items
    .filter((item) => item.type === 'skill' && item.getFlag('dogmaliter', 'cooldown'))
    .map((item) => ({ _id: item.id, ...actor.constructor.deletion('flags.dogmaliter.cooldown') }));
  if (updates.length) await actor.updateEmbeddedDocuments('Item', updates);
}

/**
 * Give back what skills took from an actor's attributes until the end of a
 * combat: that combat's (`combatId`), or - with none given - every combat
 * that is gone (the world was closed while one ended, say).
 * @param {Actor} actor
 * @param {string|null} [combatId]
 * @returns {Promise<number>} how many spends were given back
 */
export async function restoreSpends(actor, combatId = null) {
  const spends = spendsOf(actor);
  const due = spends.filter((spend) => spend.combat && (combatId ? spend.combat === combatId : !game.combats.has(spend.combat)));
  if (!due.length) return 0;
  const update = { 'flags.dogmaliter.spends': spends.filter((spend) => !due.includes(spend)) };
  for (const spend of due) {
    // By id, or by name if it was made anew; gone: nothing to give back to.
    const found = actor.attributeList.find((a) => a.id === spend.attribute) ?? actor.findAttribute(spend.name);
    // Gone (or only a skill effect's temporary one): nothing to give back to.
    const attribute = found?.temporary ? null : found;
    if (!attribute) continue;
    const path = `system.attributes.${attribute.id}.value`;
    // As stored (`base`): a skill effect's bonus must not be written in.
    const current = path in update ? update[path] : attribute.base;
    update[path] = String((Number(current) || 0) + Number(spend.amount));
  }
  await actor.update(update, { dogmaliterReason: game.i18n.localize('DOGMALITER.Skills.LogRestored') });
  return due.length;
}

/** Call at `ready`. */
export function registerSkills() {
  registerTokenChips();
  // Foundry v14 sends every client the changes to a compendium document, and a
  // client that has not loaded that document fails on them (an error in the
  // console). The skills are few: have them loaded from the start.
  if (pack()?.visible) pack().getDocuments().catch(() => {});

  // A compendium skill changed: its copies follow (the client that changed it).
  Hooks.on('preUpdateItem', (item, changes, options) => {
    if (item.pack === PACK_ID) options.dogmaliterOldName = item.name;
  });
  Hooks.on('updateItem', async (item, changes, options, userId) => {
    if (item.pack !== PACK_ID || userId !== game.user.id || item.type !== 'skill') return;
    const count = await syncCopies(item, options.dogmaliterOldName);
    if (count) ui.notifications.info(game.i18n.format('DOGMALITER.Skills.CopiesUpdated', { name: item.name, count }));
  });

  // The start of a character's turn: their skills' cooldowns count down by one.
  Hooks.on('updateCombat', async (combat, changes, options) => {
    if (!game.users.activeGM?.isSelf || !combat.started) return;
    if (!('turn' in changes) && !('round' in changes)) return;
    if ((options?.direction ?? 1) < 0) return;
    const actor = combat.combatant?.actor;
    if (!actor) return;
    const updates = actor.items
      .filter((item) => item.type === 'skill' && Number(item.getFlag('dogmaliter', 'cooldown')) > 0)
      .map((item) => {
        const left = Number(item.getFlag('dogmaliter', 'cooldown')) - 1;
        return left > 0
          ? { _id: item.id, 'flags.dogmaliter.cooldown': left }
          : { _id: item.id, ...actor.constructor.deletion('flags.dogmaliter.cooldown') };
      });
    if (updates.length) await actor.updateEmbeddedDocuments('Item', updates);
  });

  // The combat is over: no cooldowns outside it, and what skills spent of
  // attributes until its end comes back.
  Hooks.on('deleteCombat', async (combat) => {
    if (!game.users.activeGM?.isSelf) return;
    for (const combatant of combat.combatants) {
      // An actor deleted before the combat ended: nothing to clear.
      const actor = combatant.actor;
      if (!actor || (!actor.isToken && !game.actors.has(actor.id))) continue;
      await clearCooldowns(actor);
      await restoreSpends(actor, combat.id);
    }
  });
  // Spends of combats that ended while no GM was here.
  if (game.users.activeGM?.isSelf) {
    for (const actor of everyActor()) restoreSpends(actor).catch((error) => console.error('dogmaliter | restoring spends', error));
  }
}
