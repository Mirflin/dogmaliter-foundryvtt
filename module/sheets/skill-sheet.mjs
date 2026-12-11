/**
 * A skill's sheet: what the skill is and does, in full and in order - the
 * window a skill's name opens (the sheet's Skills page, the compendium, the
 * sidebar). It only shows: skills are made and changed in the skill editor
 * (module/apps/skill-editor.mjs) - the Edit button, for the GM, opens it on
 * the compendium's skill, whose changes reach every character's copy.
 *
 * A character's copy shows its state for that character too: whether it can
 * be used now and why not, the cooldown left, what they have of each cost,
 * their value of each requirement and of the stat checked, their targets.
 * It follows the character: it redraws when they or their targets change.
 */

import { copyLevel, levelChoices } from '../rules/skill-levels.mjs';
import { aimLabel, aimOf } from '../rules/aim.mjs';
import { fxLabel } from '../rules/fx.mjs';
import {
  check,
  costDuration,
  costLabel,
  costs,
  isActive,
  requirementLabel,
  requirements,
  statOf,
  useSkill,
} from '../rules/skills.mjs';
import {
  conditions,
  consumedStacks,
  findStatus,
  isInstant,
  maxTargets,
  modsLabel,
  outcomeEffectName,
  outcomes,
  stacking,
  targetActors,
  usesTargets,
} from '../rules/outcomes.mjs';
import { openSkillEditor } from '../apps/skill-editor.mjs';
import { passiveBonuses, passiveLabel, passives } from '../rules/passives.mjs';

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;
const fromUuidImpl = foundry.utils.fromUuid ?? globalThis.fromUuid;
const TextEditorImpl = () => foundry.applications?.ux?.TextEditor?.implementation ?? TextEditor;

const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

export class DogmaLiterSkillSheet extends HandlebarsApplicationMixin(ItemSheetV2) {
  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ['dogmaliter', 'dl-panel', 'dl-skill-view'],
    window: { icon: 'fa-solid fa-book', resizable: true },
    position: { width: 560, height: 700 },
    actions: {
      use: DogmaLiterSkillSheet.#onUse,
      edit: DogmaLiterSkillSheet.#onEdit,
    },
  };

  /** @override */
  static PARTS = {
    body: { template: 'systems/dogmaliter/templates/item/skill-view.hbs', scrollable: ['.dl-sv-scroll'] },
  };

  /** Redraw when the user's targets change: conditions and limits look at them. */
  #onTarget = (user) => {
    if (user === game.user && this.actor && this.rendered) this.render();
  };

  /** @override */
  get title() {
    return this.item.name;
  }

  /** @override */
  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    // A copy follows its character: their resources, effects, cooldowns.
    if (this.actor) this.actor.apps[this.id] = this;
    Hooks.on('targetToken', this.#onTarget);
  }

  /** @override */
  _onClose(options) {
    super._onClose(options);
    if (this.actor) delete this.actor.apps[this.id];
    Hooks.off('targetToken', this.#onTarget);
  }

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const item = this.item;
    const actor = this.actor;
    const system = item.system;
    const active = isActive(item);
    const kind = active ? 'active' : 'passive';
    const state = actor ? check(actor, item) : null;

    // Where it is: a character's copy, or the library's skill (and its folder).
    const folder = item.folder?.name ?? null;
    const where = actor ? t('DOGMALITER.SkillView.Copy', { name: actor.name }) : item.pack ? t('DOGMALITER.SkillView.InLibrary') : '';

    return Object.assign(context, {
      skill: {
        name: item.name,
        img: item.img,
        kind,
        kindLabel: CONFIG.DOGMALITER.skillKinds[kind].label,
        kindIcon: CONFIG.DOGMALITER.skillKinds[kind].icon,
        tags: system.tags ?? [],
        where,
        folder,
        // A skill with levels: all of them, the one this is at marked.
        levels: copyLevel(item) ? levelChoices(item).map((level) => ({ ...level, current: level.index === copyLevel(item).index })) : [],
      },
      status: actor ? this.#status(state, active) : null,
      description: system.description
        ? await TextEditorImpl().enrichHTML(system.description, { secrets: item.isOwner, rollData: item.getRollData?.() ?? {}, relativeTo: item })
        : '',
      sections: [
        this.#useSection(item, state, active),
        active ? null : this.#passiveSection(item),
        active ? this.#costSection(item, state) : null,
        active ? this.#requirementSection(item, state) : null,
        active ? this.#conditionSection(item, state) : null,
        active ? this.#outcomeSection(item) : null,
      ].filter(Boolean),
      canUse: !!actor && active && actor.isOwner,
      usable: !!state?.canUse,
      canEdit: game.user.isGM,
    });
  }

  /** Can it be used now - and if not, why: for a character's copy. */
  #status(state, active) {
    if (!active) return { kind: 'passive', icon: 'fa-solid fa-feather', title: t('DOGMALITER.SkillView.StatePassive'), reasons: [] };
    const reasons = [];
    if (state.cooldown) reasons.push(t('DOGMALITER.SkillView.ReasonCooldown', { turns: state.cooldown }));
    for (const requirement of state.requirements.filter((r) => !r.met)) reasons.push(t('DOGMALITER.SkillView.ReasonRequirement', { label: requirement.label }));
    for (const cost of state.costs.filter((c) => !c.ok)) reasons.push(t('DOGMALITER.SkillView.ReasonCost', { label: cost.label, have: cost.have }));
    for (const condition of state.conditions.filter((c) => !c.met)) reasons.push(condition.detail ? `${condition.label} (${condition.detail})` : condition.label);
    if (state.stat && !state.stat.ok) reasons.push(t('DOGMALITER.SkillView.ReasonStat', { name: state.stat.name }));
    if (state.targets && !state.targets.ok) reasons.push(state.targets.label);
    if (!reasons.length) return { kind: 'ready', icon: 'fa-solid fa-circle-check', title: t('DOGMALITER.SkillView.StateReady'), reasons };
    return { kind: 'blocked', icon: 'fa-solid fa-ban', title: t('DOGMALITER.SkillView.StateBlocked'), reasons };
  }

  /** Kind, roll, stat check, cooldown, targets, sound. */
  #useSection(item, state, active) {
    const system = item.system;
    const rows = [
      {
        icon: CONFIG.DOGMALITER.skillKinds[active ? 'active' : 'passive'].icon,
        label: t('DOGMALITER.SkillView.Kind'),
        lines: [t(active ? 'DOGMALITER.SkillView.KindActiveText' : 'DOGMALITER.SkillView.KindPassiveText')],
      },
    ];
    if (active) {
      const formula = String(system.roll ?? '').trim();
      rows.push({
        icon: 'fa-solid fa-dice-d20',
        label: t('DOGMALITER.SkillView.Roll'),
        lines: formula
          ? [t('DOGMALITER.SkillView.RollText', { formula }), t(system.askMultiplier ? 'DOGMALITER.SkillView.RollAsk' : 'DOGMALITER.SkillView.RollNoAsk')]
          : [t('DOGMALITER.SkillView.RollNone')],
        muted: !formula,
      });
      const stat = statOf(item);
      const statLines = stat
        ? [t('DOGMALITER.SkillView.StatText', { name: stat }), t(system.statAskMultiplier !== false ? 'DOGMALITER.SkillView.StatAsk' : 'DOGMALITER.SkillView.StatNoAsk')]
        : [t('DOGMALITER.SkillView.StatNone')];
      let statState = null;
      if (stat && state?.stat) {
        statLines.push(state.stat.ok ? t('DOGMALITER.SkillView.StatHave', { value: state.stat.value }) : t('DOGMALITER.SkillView.StatMissing'));
        statState = state.stat.ok ? 'ok' : 'bad';
      }
      rows.push({ icon: 'fa-solid fa-chart-simple', label: t('DOGMALITER.SkillView.Stat'), lines: statLines, muted: !stat, state: statState });
      const cooldown = Number(system.cooldown) || 0;
      const cooldownLines = cooldown ? [t('DOGMALITER.SkillView.CooldownText', { turns: cooldown })] : [t('DOGMALITER.SkillView.CooldownNone')];
      if (state?.cooldown) cooldownLines.push(t('DOGMALITER.SkillView.CooldownLeft', { turns: state.cooldown }));
      rows.push({ icon: 'fa-solid fa-hourglass-half', label: t('DOGMALITER.SkillView.Cooldown'), lines: cooldownLines, muted: !cooldown, state: state?.cooldown ? 'bad' : null });
      // Aimed on the canvas (experimental): how, and that whoever it hits are the targets.
      const aim = aimLabel(item);
      if (aim) {
        rows.push({
          icon: CONFIG.DOGMALITER.aimModes[aimOf(item).mode]?.icon ?? 'fa-solid fa-crosshairs',
          label: t('DOGMALITER.SkillView.Aim'),
          lines: [aim, t('DOGMALITER.SkillView.AimText')],
        });
      }
      const look = fxLabel(item);
      if (look) rows.push({ icon: 'fa-solid fa-wand-magic-sparkles', label: t('DOGMALITER.SkillView.Fx'), lines: [look] });
      if (usesTargets(item) && !aim) {
        const max = maxTargets(item);
        const lines = [max ? t('DOGMALITER.SkillView.TargetsMax', { max }) : t('DOGMALITER.SkillView.TargetsNoLimit')];
        let targetState = null;
        if (this.actor) {
          const names = targetActors().map((target) => target.name);
          lines.push(names.length ? t('DOGMALITER.SkillView.TargetsNow', { count: names.length, list: names.join(', ') }) : t('DOGMALITER.SkillView.TargetsNone'));
          if (state?.targets) targetState = state.targets.ok ? 'ok' : 'bad';
        }
        rows.push({ icon: 'fa-solid fa-crosshairs', label: t('DOGMALITER.SkillView.Targets'), lines, state: targetState });
      }
    }
    // On a character's active skill: what their passive skills add to it.
    if (active && this.actor) {
      for (const bonus of passiveBonuses(this.actor, item)) {
        rows.push({
          icon: CONFIG.DOGMALITER.passiveTypes[bonus.type]?.icon ?? 'fa-solid fa-feather',
          label: t('DOGMALITER.SkillView.FromPassive', { label: bonus.label }),
          lines: [t('DOGMALITER.SkillView.FromPassiveSources', { list: bonus.from })],
        });
      }
    }
    if (system.sound) {
      rows.push({
        icon: 'fa-solid fa-volume-high',
        label: t('DOGMALITER.SkillView.Sound'),
        lines: [t('DOGMALITER.SkillView.SoundText', { volume: Math.round((Number(system.soundVolume ?? 0.8) || 0) * 100) })],
      });
    }
    return { key: 'use', icon: 'fa-solid fa-dice-d20', title: t('DOGMALITER.SkillView.SectionUse'), rows };
  }

  /** What a passive skill does, entry by entry. */
  #passiveSection(item) {
    const rows = passives(item).map((entry) => ({
      icon: CONFIG.DOGMALITER.passiveTypes[entry.type]?.icon,
      label: passiveLabel(entry),
      lines: [t(`DOGMALITER.Passive.TypeHint.${entry.type}`)],
    }));
    return {
      key: 'passives',
      icon: 'fa-solid fa-feather',
      title: t('DOGMALITER.SkillView.SectionPassives'),
      rows,
      empty: t('DOGMALITER.SkillView.PassivesNone'),
      hint: rows.length ? t('DOGMALITER.SkillView.PassivesHint') : '',
    };
  }

  /** What it costs - and, on a copy, what the character has. */
  #costSection(item, state) {
    const list = state?.costs ?? costs(item).map((cost) => ({ ...cost, label: costLabel(cost) }));
    const rows = list.map((cost) => {
      const lines = [];
      if (cost.key === 'attribute') lines.push(t(costDuration(cost) === 'permanent' ? 'DOGMALITER.SkillView.CostPermanent' : 'DOGMALITER.SkillView.CostCombat'));
      if (state) lines.push(t('DOGMALITER.SkillView.Have', { have: cost.have }));
      return { icon: 'fa-solid fa-coins', label: cost.label, lines, state: state ? (cost.ok ? 'ok' : 'bad') : null };
    });
    return { key: 'cost', icon: 'fa-solid fa-coins', title: t('DOGMALITER.SkillView.SectionCost'), rows, empty: t('DOGMALITER.SkillView.CostNone') };
  }

  /** Attributes the user must have. */
  #requirementSection(item, state) {
    const list = state?.requirements ?? requirements(item).map((requirement) => ({ label: requirementLabel(requirement) }));
    const rows = list.map((requirement) => ({
      icon: 'fa-solid fa-lock',
      label: requirement.label,
      lines: state ? [requirement.value === null ? t('DOGMALITER.SkillView.NoValue') : t('DOGMALITER.SkillView.Now', { value: requirement.value })] : [],
      state: state ? (requirement.met ? 'ok' : 'bad') : null,
    }));
    return { key: 'requirements', icon: 'fa-solid fa-lock', title: t('DOGMALITER.SkillView.SectionRequirements'), rows, empty: t('DOGMALITER.SkillView.RequirementsNone') };
  }

  /** Effects that must (not) be on the user or their targets - in full sentences. */
  #conditionSection(item, state) {
    const measured = state?.conditions ?? [];
    const rows = conditions(item).map((condition, index) => {
      const onTargets = condition.who === 'targets';
      const key = condition.op === 'lacks'
        ? (onTargets ? 'DOGMALITER.SkillView.ConditionTargetsLack' : 'DOGMALITER.SkillView.ConditionSelfLack')
        : (onTargets ? 'DOGMALITER.SkillView.ConditionTargetsHave' : 'DOGMALITER.SkillView.ConditionSelfHave');
      const stacks = condition.op !== 'lacks' && condition.stacks > 1 ? t('DOGMALITER.SkillView.ConditionStacks', { stacks: condition.stacks }) : '';
      const result = measured[index];
      const lines = result && (!result.met || result.later) && result.detail ? [result.detail] : [];
      if (condition.consume === 'all') lines.push(t('DOGMALITER.SkillView.ConsumeAll'));
      if (condition.consume === 'stacks' || condition.consume === 'count') lines.push(t('DOGMALITER.SkillView.ConsumeStacks', { stacks: consumedStacks(condition) }));
      return {
        icon: onTargets ? 'fa-solid fa-crosshairs' : 'fa-solid fa-user',
        label: t(key, { name: condition.effect, stacks }),
        lines,
        state: result ? (result.met ? 'ok' : 'bad') : null,
      };
    });
    return {
      key: 'conditions',
      icon: 'fa-solid fa-link',
      title: t('DOGMALITER.SkillView.SectionConditions'),
      rows,
      empty: t('DOGMALITER.SkillView.ConditionsNone'),
      hint: rows.length ? t('DOGMALITER.SkillView.ConditionsHint') : '',
    };
  }

  /** What it does in combat - each outcome in full. */
  #outcomeSection(item) {
    const rows = outcomes(item).map((outcome) => {
      const config = CONFIG.DOGMALITER.outcomeTypes[outcome.type];
      const who = t(CONFIG.DOGMALITER.outcomeTargets[outcome.target] ?? CONFIG.DOGMALITER.outcomeTargets.self);
      const facts = [{ label: t('DOGMALITER.SkillView.Who'), value: who }];
      let title;
      let img = null;
      if (isInstant(outcome)) {
        // A value changed at once, for good.
        title = modsLabel([{ name: outcome.name, amount: Number(outcome.amount) }]);
        facts.push({ label: t('DOGMALITER.SkillView.What'), value: t('DOGMALITER.SkillView.InstantText') });
        facts.push({ label: t('DOGMALITER.SkillView.Duration'), value: t('DOGMALITER.Outcome.TimingInstant') });
      } else if (outcome.type === 'resetCooldown') {
        title = t('DOGMALITER.Outcome.TypeResetCooldown');
        const which = outcome.scope === 'tag'
          ? t('DOGMALITER.SkillView.ResetTag', { value: outcome.value })
          : outcome.scope === 'name'
            ? t('DOGMALITER.SkillView.ResetName', { value: outcome.value })
            : t('DOGMALITER.SkillView.ResetAll');
        facts.push({ label: t('DOGMALITER.SkillView.Which'), value: which });
        const reduce = Number(outcome.reduce) || 0;
        facts.push({ label: t('DOGMALITER.SkillView.Cooldown'), value: reduce > 0 ? t('DOGMALITER.SkillView.ResetReduce', { turns: reduce }) : t('DOGMALITER.SkillView.ResetFull') });
      } else {
        title = outcomeEffectName(outcome, item);
        const status = outcome.type === 'effect' ? findStatus(outcome.status) : null;
        img = status?.img || (outcome.type === 'effect' ? outcome.img : '') || item.img;
        facts.push({ label: t('DOGMALITER.SkillView.What'), value: status ? t('DOGMALITER.SkillView.WhatStatus', { name: status.name }) : t(config.label) });
        facts.push({ label: t('DOGMALITER.SkillView.Duration'), value: t('DOGMALITER.SkillView.Turns', { turns: Number(outcome.turns) }) });
        const changes = outcome.type === 'attribute'
          ? modsLabel([{ name: outcome.name, amount: Number(outcome.amount) }])
          : modsLabel(outcome.mods ?? []);
        if (changes) facts.push({ label: t('DOGMALITER.SkillView.Changes'), value: changes });
        const stack = stacking(outcome);
        if (stack.stack) {
          facts.push({
            label: t('DOGMALITER.SkillView.Stacks'),
            value: stack.maxStacks ? t('DOGMALITER.SkillView.StacksMax', { max: stack.maxStacks }) : t('DOGMALITER.SkillView.StacksNoMax'),
          });
          facts.push({
            label: t('DOGMALITER.SkillView.Repeat'),
            value: [
              t('DOGMALITER.SkillView.RepeatStack'),
              t(stack.extend === 'add' ? 'DOGMALITER.SkillView.RepeatAdd' : 'DOGMALITER.SkillView.RepeatReset', { turns: Number(outcome.turns) }),
              changes ? t('DOGMALITER.SkillView.RepeatMods') : '',
            ].filter(Boolean).join(' '),
          });
          if (stack.showStacks) facts.push({ label: '', value: t('DOGMALITER.SkillView.StacksShown') });
        } else {
          facts.push({ label: t('DOGMALITER.SkillView.Repeat'), value: t('DOGMALITER.SkillView.RepeatNoStack') });
        }
      }
      return { icon: config?.icon, img, title, facts };
    });
    return {
      key: 'outcomes',
      icon: 'fa-solid fa-wand-sparkles',
      title: t('DOGMALITER.SkillView.SectionOutcomes'),
      outcomes: rows,
      empty: t('DOGMALITER.SkillView.OutcomesNone'),
      hint: rows.length ? t('DOGMALITER.SkillView.OutcomesHint') : '',
    };
  }

  /* -------------------------------------------- */

  static async #onUse() {
    if (this.actor) await useSkill(this.actor, this.item);
  }

  /** Open the editor on the library's skill (a copy's source). */
  static async #onEdit() {
    const uuid = this.item.pack ? this.item.uuid : this.item.getFlag('dogmaliter', 'sourceUuid');
    const source = uuid ? await fromUuidImpl(uuid) : null;
    if (!source) return ui.notifications.warn(t('DOGMALITER.SkillView.NoSource'));
    openSkillEditor({ uuid: source.uuid });
  }
}
