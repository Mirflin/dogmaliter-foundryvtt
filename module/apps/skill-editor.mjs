/**
 * One skill being made or edited (module/rules/skills.mjs), in a window of
 * its own - opened from the skill library (module/apps/skill-library.mjs).
 *
 *   left     the sections, one shown at a time: Main (kind, picture, name,
 *            description, tags, folder), Use (roll, the stat it checks,
 *            cooldown, sound), Cost & requirements, Conditions
 *            (module/rules/outcomes.mjs), Effects (outcomes, with
 *            stacking). Each with how many rows it has and a mark when
 *            something in it is wrong. A passive skill is never used: the
 *            sections about using it are greyed and say so.
 *   middle   the section's fields.
 *   right    what comes out, as it is typed: the skill's card, its square
 *            on the bar of skills, and what using it does, step by step.
 *   bottom   what is wrong or will be dropped, "Save", "Cancel".
 *
 * "Save" writes it to the skills compendium (making the compendium the first
 * time) and closes; the copies characters have follow by themselves.
 *
 * The fields carry `data-draft` - the path of their value in the draft - and
 * the draft follows them as they are typed in; then only the preview, the
 * sections and the bottom are redrawn. The fields themselves are redrawn
 * when rows come or go, the section changes, or a kind / type / scope /
 * status / stacking changes what a row needs.
 */

import { SKILL_IMG, allSkills, costDuration, costLabel, ensurePack, pack, requirementLabel, rollLabel } from '../rules/skills.mjs';
import { playSound } from '../audio/triggers.mjs';
import { conditionLabel, effectNames, findStatus, outcomeLabel, statusList, usesTargets } from '../rules/outcomes.mjs';
import { cleanPassives, passiveLabel } from '../rules/passives.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const TEMPLATES = 'systems/dogmaliter/templates/apps/skill-editor';
const fromUuidImpl = foundry.utils.fromUuid ?? globalThis.fromUuid;
const Picker = () => foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;
const RollImpl = () => foundry.dice?.Roll ?? Roll;
const lower = (text) => String(text ?? '').trim().toLowerCase();

/**
 * The sections, top to bottom; `active`: only means something for an active
 * skill, `passive`: only for a passive one.
 */
const SECTIONS = {
  main: { label: 'DOGMALITER.SkillEditor.SectionMain', icon: 'fa-solid fa-id-card' },
  passives: { label: 'DOGMALITER.SkillEditor.SectionPassives', icon: 'fa-solid fa-feather', passive: true },
  use: { label: 'DOGMALITER.SkillEditor.SectionUse', icon: 'fa-solid fa-dice-d20', active: true },
  cost: { label: 'DOGMALITER.SkillEditor.SectionCost', icon: 'fa-solid fa-coins', active: true },
  conditions: { label: 'DOGMALITER.SkillEditor.SectionConditions', icon: 'fa-solid fa-link', active: true },
  outcomes: { label: 'DOGMALITER.SkillEditor.SectionOutcomes', icon: 'fa-solid fa-wand-sparkles', active: true },
};

/** A new skill's fields. */
const blankDraft = (folder = '') => ({
  kind: 'active', name: '', img: SKILL_IMG, description: '', tags: '', folder, cost: [], requirements: [], conditions: [],
  roll: '', askMultiplier: false, stat: '', statAskMultiplier: true, maxTargets: 0, cooldown: 0, sound: '', soundVolume: 0.8, outcomes: [],
  passives: [],
});

/** A passive row: the fields of every type, so changing the type loses nothing. */
const blankPassive = (entry = {}) => ({
  type: entry.type in CONFIG.DOGMALITER.passiveTypes ? entry.type : 'effectTurns',
  scope: entry.scope in CONFIG.DOGMALITER.passiveScopes ? entry.scope : 'all',
  value: entry.value ?? '',
  name: entry.name ?? '',
  amount: Number(entry.amount) || 1,
});

/** An outcome row: the fields of every kind, so changing the kind loses nothing. */
const blankOutcome = (outcome = {}) => ({
  type: outcome.type in CONFIG.DOGMALITER.outcomeTypes ? outcome.type : 'effect',
  target: outcome.target in CONFIG.DOGMALITER.outcomeTargets ? outcome.target : 'self',
  status: outcome.status ?? '',
  name: outcome.name ?? '',
  img: outcome.img ?? '',
  turns: Number(outcome.turns) || 1,
  amount: Number(outcome.amount) || 1,
  mods: (outcome.mods ?? []).map((mod) => ({ name: mod.name ?? '', amount: Number(mod.amount) || 0 })),
  scope: outcome.scope in CONFIG.DOGMALITER.outcomeScopes ? outcome.scope : 'all',
  value: outcome.value ?? '',
  reduce: Math.max(0, Number(outcome.reduce) || 0),
  stack: !!outcome.stack,
  maxStacks: Math.max(0, Number(outcome.maxStacks ?? 3) || 0),
  showStacks: outcome.showStacks !== false,
  extend: outcome.extend in CONFIG.DOGMALITER.stackExtend ? outcome.extend : 'reset',
});

/** A condition row. */
const blankCondition = (condition = {}) => ({
  who: condition.who in CONFIG.DOGMALITER.conditionWho ? condition.who : 'targets',
  effect: condition.effect ?? '',
  op: condition.op in CONFIG.DOGMALITER.conditionOps ? condition.op : 'has',
  stacks: Math.max(1, Number(condition.stacks) || 1),
});

/** Plain text (the draft's description) as HTML paragraphs, and back. */
export function textToHtml(text) {
  return String(text ?? '')
    .split(/\n\s*\n/)
    .map((para) => para.trim())
    .filter(Boolean)
    .map((para) => `<p>${foundry.utils.escapeHTML(para).replace(/\n/g, '<br>')}</p>`)
    .join('');
}
export function htmlToText(html) {
  const marked = String(html ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*/gi, '\n\n').replace(/<[^>]+>/g, '');
  const decoder = document.createElement('textarea');
  decoder.innerHTML = marked;
  return decoder.value.trim();
}

/** The names of every attribute the world's actors have, for suggestions. */
export function attributeNames() {
  const names = new Map();
  for (const attribute of game.settings.get('dogmaliter', 'defaultAttributes') ?? []) names.set(attribute.name.trim().toLowerCase(), attribute.name.trim());
  for (const actor of game.actors) {
    for (const attribute of actor.attributeList ?? []) names.set(attribute.name.trim().toLowerCase(), attribute.name.trim());
  }
  return [...names.values()].filter(Boolean);
}

/** The draft's fields as the skill keeps them (`system`), the empty rows left out. */
function systemData(draft) {
  const roll = draft.roll.trim();
  const turns = (value) => Math.max(1, Math.round(Number(value) || 1));
  const stackFields = (outcome) =>
    outcome.stack
      ? {
          stack: true,
          maxStacks: Math.max(0, Math.round(Number(outcome.maxStacks) || 0)),
          showStacks: !!outcome.showStacks,
          extend: outcome.extend in CONFIG.DOGMALITER.stackExtend ? outcome.extend : 'reset',
        }
      : { stack: false };
  return {
    kind: draft.kind === 'passive' ? 'passive' : 'active',
    description: textToHtml(draft.description),
    cost: draft.cost
      .filter((cost) => cost.key in CONFIG.DOGMALITER.skillCosts && Number(cost.amount) > 0 && (cost.key !== 'attribute' || cost.name.trim()))
      .map((cost) => ({
        key: cost.key,
        name: cost.key === 'attribute' ? cost.name.trim() : '',
        amount: Number(cost.amount),
        ...(cost.key === 'attribute' ? { duration: costDuration(cost) } : {}),
      })),
    requirements: draft.requirements
      .filter((requirement) => requirement.name.trim())
      .map((requirement) => ({
        name: requirement.name.trim(),
        op: requirement.op in CONFIG.DOGMALITER.requirementOps ? requirement.op : '>=',
        min: Number(requirement.min) || 0,
      })),
    conditions: draft.conditions
      .filter((condition) => condition.effect.trim())
      .map((condition) => ({
        who: condition.who in CONFIG.DOGMALITER.conditionWho ? condition.who : 'self',
        effect: condition.effect.trim(),
        op: condition.op in CONFIG.DOGMALITER.conditionOps ? condition.op : 'has',
        stacks: Math.max(1, Math.round(Number(condition.stacks) || 1)),
      })),
    outcomes: draft.outcomes
      .map((outcome) => {
        const base = { type: outcome.type, target: outcome.target in CONFIG.DOGMALITER.outcomeTargets ? outcome.target : 'self' };
        if (outcome.type === 'effect') {
          const status = findStatus(outcome.status)?.id ?? '';
          return {
            ...base,
            status,
            name: status ? '' : outcome.name.trim(),
            img: status ? '' : outcome.img.trim(),
            turns: turns(outcome.turns),
            mods: outcome.mods
              .filter((mod) => mod.name.trim() && Number(mod.amount))
              .map((mod) => ({ name: mod.name.trim(), amount: Number(mod.amount) })),
            ...stackFields(outcome),
          };
        }
        if (outcome.type === 'attribute') {
          const name = outcome.name.trim();
          const amount = Number(outcome.amount) || 0;
          return name && amount ? { ...base, name, amount, turns: turns(outcome.turns), ...stackFields(outcome) } : null;
        }
        if (outcome.type === 'resetCooldown') {
          const scope = outcome.scope in CONFIG.DOGMALITER.outcomeScopes ? outcome.scope : 'all';
          const value = scope === 'all' ? '' : outcome.value.trim();
          const reduce = Math.max(0, Math.round(Number(outcome.reduce) || 0));
          return scope === 'all' || value ? { ...base, scope, value, reduce } : null;
        }
        return null;
      })
      .filter(Boolean),
    passives: cleanPassives(draft.passives),
    tags: [...new Set(draft.tags.split(',').map((tag) => tag.trim()).filter(Boolean))],
    roll,
    askMultiplier: !!roll && !!draft.askMultiplier,
    stat: draft.stat.trim(),
    statAskMultiplier: !!draft.statAskMultiplier,
    maxTargets: Math.max(0, Math.round(Number(draft.maxTargets) || 0)),
    cooldown: Math.max(0, Math.round(Number(draft.cooldown) || 0)),
    sound: draft.sound.trim(),
    soundVolume: Math.clamp(Number(draft.soundVolume) || 0, 0, 1),
  };
}

export class DogmaLiterSkillEditor extends HandlebarsApplicationMixin(ApplicationV2) {
  /**
   * @param {object} [options]
   * @param {string} [options.uuid]     the compendium skill to edit; none: a new one
   * @param {string} [options.folder]   a new skill's folder
   */
  constructor(options = {}) {
    super({ ...options, id: `dogmaliter-skill-editor-${(options.uuid ?? 'new').replace(/\./g, '-')}` });
    this.uuid = options.uuid ?? null;
    this.#draft = this.uuid ? null : blankDraft(options.folder ?? '');
  }

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ['dogmaliter', 'dl-panel', 'dl-skill-editor'],
    window: { title: 'DOGMALITER.Skills.NewTitle', icon: 'fa-solid fa-book', resizable: true },
    position: { width: 1100, height: 760 },
    actions: {
      section: DogmaLiterSkillEditor.#onSection,
      kind: DogmaLiterSkillEditor.#onKind,
      costAdd: DogmaLiterSkillEditor.#onCostAdd,
      reqAdd: DogmaLiterSkillEditor.#onReqAdd,
      conditionAdd: DogmaLiterSkillEditor.#onConditionAdd,
      passiveAdd: DogmaLiterSkillEditor.#onPassiveAdd,
      outcomeAdd: DogmaLiterSkillEditor.#onOutcomeAdd,
      modAdd: DogmaLiterSkillEditor.#onModAdd,
      outcomeImgPick: DogmaLiterSkillEditor.#onOutcomeImgPick,
      rowRemove: DogmaLiterSkillEditor.#onRowRemove,
      rowMove: DogmaLiterSkillEditor.#onRowMove,
      imgPick: DogmaLiterSkillEditor.#onImgPick,
      soundPick: DogmaLiterSkillEditor.#onSoundPick,
      soundTest: DogmaLiterSkillEditor.#onSoundTest,
      save: DogmaLiterSkillEditor.#onSave,
      cancel: DogmaLiterSkillEditor.#onCancel,
    },
  };

  /** @override */
  static PARTS = {
    nav: { template: `${TEMPLATES}/nav.hbs` },
    form: { template: `${TEMPLATES}/form.hbs`, scrollable: [''] },
    preview: { template: `${TEMPLATES}/preview.hbs`, scrollable: [''] },
    footer: { template: `${TEMPLATES}/footer.hbs` },
  };

  /** The skill's fields as they are being edited; null until loaded. */
  #draft = null;

  /** The section shown. */
  #section = 'main';

  /** Every effect name there is (statuses, the compendium's skills), for the conditions' suggestions. */
  #effectNames = null;

  /** The compendium's skill names and tags, for the passives' suggestions. */
  #skillNames = null;

  /** Redraw what follows the fields: the preview, the sections, the bottom. */
  #refreshPreview = foundry.utils.debounce(() => {
    if (this.rendered) this.render({ parts: ['nav', 'preview', 'footer'] });
  }, 120);

  /** @override */
  get title() {
    return game.i18n.localize(this.uuid ? 'DOGMALITER.Skills.EditTitle' : 'DOGMALITER.Skills.NewTitle');
  }

  /** The edited skill's fields, read once from the compendium. */
  async #loadDraft() {
    const item = await fromUuidImpl(this.uuid);
    if (!item) return blankDraft();
    return {
      kind: item.system.kind === 'passive' ? 'passive' : 'active',
      name: item.name,
      img: item.img || SKILL_IMG,
      description: htmlToText(item.system.description),
      tags: (item.system.tags ?? []).join(', '),
      folder: item.folder?.id ?? item._source.folder ?? '',
      roll: item.system.roll ?? '',
      askMultiplier: !!item.system.askMultiplier,
      stat: item.system.stat ?? '',
      statAskMultiplier: item.system.statAskMultiplier !== false,
      maxTargets: Math.max(0, Number(item.system.maxTargets) || 0),
      cooldown: Number(item.system.cooldown) || 0,
      sound: item.system.sound ?? '',
      soundVolume: Number(item.system.soundVolume ?? 0.8),
      cost: foundry.utils.deepClone(item.system.cost ?? []).map((cost) => ({ key: cost.key, name: cost.name ?? '', amount: Number(cost.amount) || 1, duration: costDuration(cost) })),
      requirements: foundry.utils.deepClone(item.system.requirements ?? []).map((r) => ({ name: r.name ?? '', op: r.op || '>=', min: Number(r.min) || 0 })),
      conditions: foundry.utils.deepClone(item.system.conditions ?? []).map(blankCondition),
      outcomes: foundry.utils.deepClone(item.system.outcomes ?? []).map(blankOutcome),
      passives: foundry.utils.deepClone(item.system.passives ?? []).map(blankPassive),
    };
  }

  /**
   * What is wrong with the draft, by section: `errors` stop it being saved,
   * `notes` say what saving will drop or may not work.
   */
  #problems() {
    const draft = this.#draft;
    const found = Object.fromEntries(Object.keys(SECTIONS).map((key) => [key, { errors: [], notes: [] }]));
    const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
    if (!draft.name.trim()) found.main.errors.push(t('DOGMALITER.SkillEditor.NeedName'));
    const roll = draft.roll.trim();
    if (roll && !RollImpl().validate(roll)) found.use.errors.push(t('DOGMALITER.SkillEditor.BadFormula', { formula: roll }));
    if (draft.stat.trim() && !attributeNames().some((name) => lower(name) === lower(draft.stat))) {
      found.use.notes.push(t('DOGMALITER.SkillEditor.UnknownStat', { name: draft.stat.trim() }));
    }
    const emptyCosts = draft.cost.filter((cost) => !(Number(cost.amount) > 0) || (cost.key === 'attribute' && !cost.name.trim())).length;
    const emptyReqs = draft.requirements.filter((requirement) => !requirement.name.trim()).length;
    if (emptyCosts + emptyReqs) found.cost.notes.push(t('DOGMALITER.SkillEditor.EmptyRows', { count: emptyCosts + emptyReqs }));
    const emptyConditions = draft.conditions.filter((condition) => !condition.effect.trim()).length;
    if (emptyConditions) found.conditions.notes.push(t('DOGMALITER.SkillEditor.EmptyRows', { count: emptyConditions }));
    const known = new Set([...(this.#effectNames ?? []), ...this.#ownEffectNames()].map(lower));
    for (const condition of draft.conditions) {
      if (condition.effect.trim() && !known.has(lower(condition.effect))) {
        found.conditions.notes.push(t('DOGMALITER.SkillEditor.UnknownEffect', { name: condition.effect.trim() }));
      }
    }
    const dropped = draft.outcomes.filter((outcome) =>
      (outcome.type === 'attribute' && !(outcome.name.trim() && Number(outcome.amount))) ||
      (outcome.type === 'resetCooldown' && outcome.scope !== 'all' && !outcome.value.trim())).length;
    if (dropped) found.outcomes.notes.push(t('DOGMALITER.SkillEditor.EmptyRows', { count: dropped }));
    const targeted = draft.outcomes.some((outcome) => outcome.target === 'targets' || outcome.target === 'both') ||
      draft.conditions.some((condition) => condition.who === 'targets' && condition.effect.trim());
    if (Number(draft.maxTargets) > 0 && !targeted) found.use.notes.push(t('DOGMALITER.SkillEditor.MaxTargetsUnused'));
    if (draft.kind === 'passive') {
      const used = ['use', 'cost', 'conditions', 'outcomes'].filter((key) => this.#count(key) > 0);
      if (used.length) found.main.notes.push(t('DOGMALITER.SkillEditor.PassiveIgnores'));
    } else if (draft.passives.length) {
      found.passives.notes.push(t('DOGMALITER.SkillEditor.ActiveIgnoresPassives'));
    }
    const kept = cleanPassives(draft.passives).length;
    if (draft.passives.length > kept) found.passives.notes.push(t('DOGMALITER.SkillEditor.EmptyRows', { count: draft.passives.length - kept }));
    return found;
  }

  /** The effect names this skill's own outcomes make. */
  #ownEffectNames() {
    const name = this.#draft.name.trim();
    return this.#draft.outcomes
      .filter((outcome) => outcome.type === 'effect' || outcome.type === 'attribute')
      .map((outcome) => {
        if (outcome.type === 'attribute') return outcome.name.trim() ? `${outcome.name.trim()} ${Number(outcome.amount) > 0 ? '+' : ''}${Number(outcome.amount)}` : '';
        return findStatus(outcome.status)?.name ?? (outcome.name.trim() || name);
      })
      .filter(Boolean);
  }

  /** How many rows (or settings) a section has, for its badge. */
  #count(section) {
    const draft = this.#draft;
    switch (section) {
      case 'use': return [draft.roll.trim(), draft.stat.trim(), Number(draft.maxTargets) > 0, Number(draft.cooldown) > 0, draft.sound.trim()].filter(Boolean).length;
      case 'cost': return draft.cost.length + draft.requirements.length;
      case 'conditions': return draft.conditions.length;
      case 'outcomes': return draft.outcomes.length;
      case 'passives': return draft.passives.length;
      default: return 0;
    }
  }

  /** The skill as the rules would read it: name, picture, cleaned `system`. */
  #asSkill() {
    return { name: this.#draft.name.trim() || game.i18n.localize('DOGMALITER.SkillEditor.Unnamed'), img: this.#draft.img || SKILL_IMG, system: systemData(this.#draft) };
  }

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    this.#draft ??= await this.#loadDraft();
    if (!this.#effectNames || !this.#skillNames) {
      const skills = await allSkills().catch(() => []);
      this.#effectNames ??= effectNames(skills);
      this.#skillNames ??= {
        names: [...new Set(skills.map((skill) => skill.name))].sort((a, b) => a.localeCompare(b)),
        tags: [...new Set(skills.flatMap((skill) => skill.system.tags ?? []))].sort((a, b) => a.localeCompare(b)),
      };
    }
    const draft = this.#draft;
    const passive = draft.kind === 'passive';
    const problems = this.#problems();
    const folders = (pack()?.folders?.contents ?? []).sort((a, b) => a.name.localeCompare(b.name));
    const skill = this.#asSkill();
    const system = skill.system;
    return Object.assign(context, {
      section: this.#section,
      passive,
      sections: Object.entries(SECTIONS).map(([key, section]) => ({
        key,
        ...section,
        current: key === this.#section,
        count: this.#count(key),
        unused: (passive && section.active) || (!passive && section.passive),
        errors: problems[key].errors.length,
        notes: problems[key].notes.length,
      })),
      sectionUnused: passive && SECTIONS[this.#section].active,
      sectionPassiveOnly: !passive && SECTIONS[this.#section].passive,
      errors: Object.values(problems).flatMap((p) => p.errors),
      notes: Object.values(problems).flatMap((p) => p.notes),
      draft: {
        ...draft,
        editing: !!this.uuid,
        cost: draft.cost.map((cost, index) => ({ ...cost, index, isAttribute: cost.key === 'attribute' })),
        requirements: draft.requirements.map((requirement, index) => ({ ...requirement, index })),
        passives: draft.passives.map((entry, index) => ({ ...entry, index, isAttribute: entry.type === 'attribute', needsValue: entry.type !== 'attribute' && entry.scope !== 'all', valueList: entry.scope === 'tag' ? 'dl-skill-tags' : 'dl-skill-names' })),
        conditions: draft.conditions.map((condition, index) => ({ ...condition, index, needsStacks: condition.op === 'has' })),
        outcomes: draft.outcomes.map((outcome, index) => ({
          ...outcome,
          index,
          number: index + 1,
          first: index === 0,
          last: index === draft.outcomes.length - 1,
          isEffect: outcome.type === 'effect',
          isAttribute: outcome.type === 'attribute',
          canStack: outcome.type === 'effect' || outcome.type === 'attribute',
          isCustom: !findStatus(outcome.status),
          needsValue: outcome.scope !== 'all',
          shownImg: findStatus(outcome.status)?.img || outcome.img || draft.img || SKILL_IMG,
          mods: outcome.mods.map((mod, modIndex) => ({ ...mod, index: modIndex })),
        })),
      },
      // What comes out: the card, the square, the steps of using it.
      preview: {
        name: skill.name,
        img: skill.img,
        kind: system.kind,
        kindLabel: CONFIG.DOGMALITER.skillKinds[system.kind].label,
        kindIcon: CONFIG.DOGMALITER.skillKinds[system.kind].icon,
        tags: system.tags,
        roll: rollLabel(skill),
        stat: system.stat,
        targets: system.maxTargets && usesTargets(skill) ? game.i18n.format('DOGMALITER.Skills.MaxTargetsLabel', { max: system.maxTargets }) : '',
        cooldown: system.cooldown,
        sound: system.sound,
        costs: system.cost.map(costLabel),
        requirements: system.requirements.map(requirementLabel),
        conditions: system.conditions.map(conditionLabel),
        outcomes: system.outcomes.map((outcome) => ({ icon: CONFIG.DOGMALITER.outcomeTypes[outcome.type]?.icon, label: outcomeLabel(outcome, skill) })),
        passives: system.kind === 'passive' ? system.passives.map((entry) => ({ icon: CONFIG.DOGMALITER.passiveTypes[entry.type]?.icon, label: passiveLabel(entry) })) : [],
        description: system.description,
        steps: this.#steps(skill),
      },
      folderChoices: Object.fromEntries(folders.map((folder) => [folder.id, folder.name])),
      kindChoices: Object.entries(CONFIG.DOGMALITER.skillKinds).map(([key, kind]) => ({ key, ...kind, selected: key === draft.kind })),
      opChoices: CONFIG.DOGMALITER.requirementOps,
      durationChoices: CONFIG.DOGMALITER.costDurations,
      costChoices: Object.fromEntries(Object.entries(CONFIG.DOGMALITER.skillCosts).map(([key, { label }]) => [key, label])),
      outcomeTypeChoices: Object.fromEntries(Object.entries(CONFIG.DOGMALITER.outcomeTypes).map(([key, { label }]) => [key, label])),
      outcomeTargetChoices: CONFIG.DOGMALITER.outcomeTargets,
      outcomeScopeChoices: CONFIG.DOGMALITER.outcomeScopes,
      conditionWhoChoices: CONFIG.DOGMALITER.conditionWho,
      conditionOpChoices: CONFIG.DOGMALITER.conditionOps,
      extendChoices: CONFIG.DOGMALITER.stackExtend,
      passiveTypeChoices: Object.fromEntries(Object.entries(CONFIG.DOGMALITER.passiveTypes).map(([key, { label }]) => [key, label])),
      passiveScopeChoices: CONFIG.DOGMALITER.passiveScopes,
      passiveTypeIcons: CONFIG.DOGMALITER.passiveTypes,
      // Suggestions for a passive's skills: every tag and name of the compendium's skills.
      skillTags: this.#skillNames?.tags ?? [],
      skillNames: this.#skillNames?.names ?? [],
      // The token HUD's statuses, by name.
      statusChoices: Object.fromEntries(statusList().sort((a, b) => a.name.localeCompare(b.name)).map((status) => [status.id, status.name])),
      attributeNames: attributeNames(),
      effectNameChoices: [...new Set([...this.#ownEffectNames(), ...this.#effectNames])],
    });
  }

  /** Using the skill, step by step, in words - for the preview. */
  #steps(skill) {
    const system = skill.system;
    const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
    if (system.kind === 'passive') {
      return [
        { icon: 'fa-solid fa-feather', text: t('DOGMALITER.SkillEditor.StepPassive') },
        ...system.passives.map((entry) => ({ icon: CONFIG.DOGMALITER.passiveTypes[entry.type]?.icon, text: passiveLabel(entry), nested: true })),
      ];
    }
    const steps = [];
    const checks = [...system.requirements.map(requirementLabel), ...system.conditions.map(conditionLabel)];
    if (checks.length) steps.push({ icon: 'fa-solid fa-lock', text: t('DOGMALITER.SkillEditor.StepChecks', { list: checks.join('; ') }) });
    if (system.maxTargets && usesTargets(skill)) steps.push({ icon: 'fa-solid fa-crosshairs', text: t('DOGMALITER.SkillEditor.StepMaxTargets', { max: system.maxTargets }) });
    if (system.cost.length) steps.push({ icon: 'fa-solid fa-coins', text: t('DOGMALITER.SkillEditor.StepCost', { list: system.cost.map(costLabel).join(', ') }) });
    if (system.roll) steps.push({ icon: 'fa-solid fa-dice-d20', text: t('DOGMALITER.SkillEditor.StepRoll', { roll: rollLabel(skill) }) });
    if (system.stat) {
      steps.push({
        icon: 'fa-solid fa-chart-simple',
        text: t(system.statAskMultiplier ? 'DOGMALITER.SkillEditor.StepStatAsk' : 'DOGMALITER.SkillEditor.StepStat', { name: system.stat }),
      });
    }
    for (const outcome of system.outcomes) {
      steps.push({ icon: CONFIG.DOGMALITER.outcomeTypes[outcome.type]?.icon, text: `${t('DOGMALITER.SkillEditor.StepInCombat')}: ${outcomeLabel(outcome, skill)}` });
      if (outcome.stack) {
        const max = outcome.maxStacks ? outcome.maxStacks : t('DOGMALITER.SkillEditor.NoLimit');
        steps.push({
          icon: 'fa-solid fa-layer-group',
          text: t(outcome.extend === 'add' ? 'DOGMALITER.SkillEditor.StepStackAdd' : 'DOGMALITER.SkillEditor.StepStackReset', { max, turns: outcome.turns }),
          nested: true,
        });
      }
    }
    if (system.cooldown) steps.push({ icon: 'fa-solid fa-hourglass-half', text: t('DOGMALITER.SkillEditor.StepCooldown', { turns: system.cooldown }) });
    if (system.sound) steps.push({ icon: 'fa-solid fa-volume-high', text: t('DOGMALITER.SkillEditor.StepSound') });
    if (!steps.length) steps.push({ icon: 'fa-solid fa-comment', text: t('DOGMALITER.SkillEditor.StepNothing') });
    return steps;
  }

  /** @override - the draft follows its fields as they are typed in. */
  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    const follow = (event) => {
      const path = event.target.dataset.draft;
      // A field just replaced by a redraw still sends its "change": not the draft's any more.
      if (!path || !this.element.contains(event.target)) return;
      const { type } = event.target;
      const value = type === 'checkbox' ? event.target.checked : type === 'number' ? Number(event.target.value) || 0 : event.target.value;
      foundry.utils.setProperty(this.#draft, path, value);
      // A row's kind decides what fields it needs: redraw the fields then.
      if (event.type === 'change' && /\.(key|type|scope|status|stack|op)$/.test(path)) this.render({ parts: ['nav', 'form', 'preview', 'footer'] });
      else this.#refreshPreview();
    };
    this.element.addEventListener('input', follow);
    this.element.addEventListener('change', follow);
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  /** Redraw everything but keep the cursor's field's last change. */
  #redraw() {
    return this.render();
  }

  static #onSection(event, target) {
    document.activeElement?.blur?.();
    this.#section = target.dataset.section in SECTIONS ? target.dataset.section : 'main';
    this.render({ parts: ['nav', 'form'] });
  }

  /** Active or passive (data-kind). */
  static #onKind(event, target) {
    this.#draft.kind = target.dataset.kind === 'passive' ? 'passive' : 'active';
    this.#redraw();
  }

  static #onCostAdd() {
    this.#draft.cost.push({ key: 'mana', name: '', amount: 1, duration: 'combat' });
    this.#redraw();
  }

  static #onReqAdd() {
    this.#draft.requirements.push({ name: '', op: '>=', min: 1 });
    this.#redraw();
  }

  static #onConditionAdd() {
    this.#draft.conditions.push(blankCondition());
    this.#redraw();
  }

  static #onPassiveAdd() {
    this.#draft.passives.push(blankPassive());
    this.#redraw();
  }

  /** A new outcome: an effect with the first of the token's statuses. */
  static #onOutcomeAdd() {
    this.#draft.outcomes.push(blankOutcome({ status: statusList()[0]?.id ?? '' }));
    this.#redraw();
  }

  /** A modifier for an effect outcome (data-index: the outcome). */
  static #onModAdd(event, target) {
    this.#draft.outcomes[Number(target.dataset.index)]?.mods.push({ name: '', amount: 1 });
    this.#redraw();
  }

  /** An effect outcome's own picture (data-index: the outcome). */
  static #onOutcomeImgPick(event, target) {
    const outcome = this.#draft.outcomes[Number(target.dataset.index)];
    if (!outcome) return;
    new (Picker())({
      type: 'image',
      current: outcome.img || this.#draft.img,
      callback: (path) => {
        outcome.img = path;
        this.#redraw();
      },
    }).render(true);
  }

  /**
   * Remove a row (data-list: the path of its list in the draft - cost,
   * requirements, conditions, outcomes, outcomes.0.mods; data-index).
   */
  static #onRowRemove(event, target) {
    foundry.utils.getProperty(this.#draft, target.dataset.list)?.splice(Number(target.dataset.index), 1);
    this.#redraw();
  }

  /** Move a row up or down its list (data-list, data-index, data-step: -1 / 1). */
  static #onRowMove(event, target) {
    const list = foundry.utils.getProperty(this.#draft, target.dataset.list);
    const from = Number(target.dataset.index);
    const to = from + Number(target.dataset.step);
    if (!list || to < 0 || to >= list.length) return;
    [list[from], list[to]] = [list[to], list[from]];
    this.#redraw();
  }

  static #onImgPick() {
    new (Picker())({
      type: 'image',
      current: this.#draft.img,
      callback: (path) => {
        this.#draft.img = path;
        this.#redraw();
      },
    }).render(true);
  }

  static #onSoundPick() {
    new (Picker())({
      type: 'audio',
      current: this.#draft.sound,
      callback: (path) => {
        this.#draft.sound = path;
        this.#redraw();
      },
    }).render(true);
  }

  /** Hear the skill's sound - only here, not for the players. */
  static #onSoundTest() {
    const { sound, soundVolume } = this.#draft;
    if (sound) playSound({ sound, volume: soundVolume, audience: 'self' });
  }

  static #onCancel() {
    this.close();
  }

  /** Make the skill, or save the one edited, in the compendium - and close. */
  static async #onSave() {
    // The field being typed in gives its last change to the draft first.
    document.activeElement?.blur?.();
    const draft = this.#draft;
    const errors = Object.entries(this.#problems()).filter(([, p]) => p.errors.length);
    if (errors.length) {
      // Show the first section that has something to fix.
      this.#section = errors[0][0];
      this.render();
      return ui.notifications.warn(errors.flatMap(([, p]) => p.errors).join(' '));
    }
    const name = draft.name.trim();
    const data = { name, img: draft.img || SKILL_IMG, folder: draft.folder || null, system: systemData(draft) };
    if (this.uuid) {
      const item = await fromUuidImpl(this.uuid);
      await item?.update(data);
    } else {
      const skillPack = await ensurePack();
      if (!skillPack) return;
      await getDocumentClass('Item').create({ ...data, type: 'skill' }, { pack: skillPack.collection });
    }
    ui.notifications.info(game.i18n.format(this.uuid ? 'DOGMALITER.Skills.Saved' : 'DOGMALITER.Skills.Created', { name }));
    this.close();
  }
}

/**
 * Open the editor for a compendium skill (its window again if it is open
 * already), or for a new one.
 * @param {object} [options]   as the constructor
 */
export function openSkillEditor(options = {}) {
  const id = `dogmaliter-skill-editor-${(options.uuid ?? 'new').replace(/\./g, '-')}`;
  const open = foundry.applications.instances.get(id);
  if (open) return open.render({ force: true });
  return new DogmaLiterSkillEditor(options).render({ force: true });
}
