/**
 * One skill being made or edited (module/rules/skills.mjs), in a window of
 * its own - opened from the skill library (module/apps/skill-library.mjs).
 *
 *   left     the sections, one shown at a time: Main (kind, picture, name,
 *            description, tags, folder), Use (roll, the stat it checks,
 *            cooldown, sound), Cost & requirements, Conditions
 *            (module/rules/outcomes.mjs), Effects (outcomes, with
 *            stacking), Aiming (experimental: a projectile or an area
 *            instead of the targeted tokens), Look (the flight and the
 *            burst: ready fantasy looks, or one's own - styles, colours,
 *            pictures / GIFs / videos - played in a little preview).
 *            Each with how many rows it has and a mark when
 *            something in it is wrong. A passive skill is never used: the
 *            sections about using it are greyed and say so.
 *   middle   the section's fields.
 *   right    what comes out, as it is typed: the skill's card, its square
 *            on the bar of skills, and what using it does, step by step.
 *   bottom   what is wrong or will be dropped, "Save", "Cancel".
 *
 * Levels (module/rules/skill-levels.mjs): above the fields, the skill's
 * levels - each named freely (1, 2, A, B...) and each with its own kind,
 * description, use, cost, conditions, effects, passives. The draft's fields
 * are always the level shown; the others wait in `draft.levels[i].fields`
 * and change places with them when another level is shown. Name, picture,
 * tags and folder are the skill's own, the same at every level.
 *
 * Variants (module/rules/skill-variants.mjs): ways of using the skill, picked
 * each time it is used - each with its own use, cost, conditions, effects,
 * aiming and look. They belong to the level shown (each level has its own
 * set). The Variants section lists them (name, picture, description); the
 * sections a variant changes show which variant their fields are, with a
 * button for each above them. As with levels, the draft's fields are the
 * variant shown; the others wait in `draft.variants[i].fields`.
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
import { LEVEL_FIELDS, levelName } from '../rules/skill-levels.mjs';
import { VARIANT_FIELDS, variantName } from '../rules/skill-variants.mjs';
import { AIM_COLOR, AIM_DEFAULTS, SECTOR_DEFAULTS, aimLabel, cleanAim, flies, hasArea, isSector, moves } from '../rules/aim.mjs';
import { FX_BURSTS, FX_HEADS, FX_TRAILS, cleanFx, presetFx } from '../rules/fx.mjs';
import { FxPreview } from '../canvas/skill-fx.mjs';
import { AimPreview } from '../canvas/aim-preview.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const TEMPLATES = 'systems/dogmaliter/templates/apps/skill-editor';
const fromUuidImpl = foundry.utils.fromUuid ?? globalThis.fromUuid;
const Picker = () => foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;

/** The system's own skill pictures (assets/skills/), offered beside the file picker. */
const SKILL_ICONS = ['sword', 'dagger', 'bow', 'shield', 'fire', 'frost', 'lightning', 'earth', 'heal', 'poison', 'arcane', 'curse', 'buff', 'stun', 'dash', 'eye'];
const skillIconSrc = (id) => `systems/dogmaliter/assets/skills/${id}.svg`;
const RollImpl = () => foundry.dice?.Roll ?? Roll;
const lower = (text) => String(text ?? '').trim().toLowerCase();

/**
 * The sections, top to bottom; `active`: only means something for an active
 * skill, `passive`: only for a passive one; `variant`: its fields are the
 * variant shown's.
 */
const SECTIONS = {
  main: { label: 'DOGMALITER.SkillEditor.SectionMain', icon: 'fa-solid fa-id-card' },
  passives: { label: 'DOGMALITER.SkillEditor.SectionPassives', icon: 'fa-solid fa-feather', passive: true },
  variants: { label: 'DOGMALITER.SkillVariants.Variants', icon: 'fa-solid fa-code-branch', active: true },
  use: { label: 'DOGMALITER.SkillEditor.SectionUse', icon: 'fa-solid fa-dice-d20', active: true, variant: true },
  cost: { label: 'DOGMALITER.SkillEditor.SectionCost', icon: 'fa-solid fa-coins', active: true, variant: true },
  conditions: { label: 'DOGMALITER.SkillEditor.SectionConditions', icon: 'fa-solid fa-link', active: true, variant: true },
  outcomes: { label: 'DOGMALITER.SkillEditor.SectionOutcomes', icon: 'fa-solid fa-wand-sparkles', active: true, variant: true },
  aim: { label: 'DOGMALITER.SkillEditor.SectionAim', icon: 'fa-solid fa-flask', active: true, variant: true },
  fx: { label: 'DOGMALITER.SkillEditor.SectionFx', icon: 'fa-solid fa-wand-magic-sparkles', active: true, variant: true },
};

/** A new skill's fields. */
const blankDraft = (folder = '') => ({
  kind: 'active', name: '', img: SKILL_IMG, description: '', tags: '', folder, cost: [], requirements: [], conditions: [],
  roll: '', askMultiplier: false, stat: '', statAskMultiplier: true, maxTargets: 0, cooldown: 0, sound: '', soundVolume: 0.8, outcomes: [],
  passives: [],
  aim: { ...AIM_DEFAULTS },
  fx: presetFx('none'),
  variants: [],
  levels: [],
});

/**
 * A level's fields in the draft (draft form), from a skill's `system` - its
 * variants too, each with its own fields (`nested`: one variant's, no variants).
 */
function draftFields(system = {}, nested = false) {
  return {
    kind: system.kind === 'passive' ? 'passive' : 'active',
    description: htmlToText(system.description),
    roll: system.roll ?? '',
    askMultiplier: !!system.askMultiplier,
    stat: system.stat ?? '',
    statAskMultiplier: system.statAskMultiplier !== false,
    maxTargets: Math.max(0, Number(system.maxTargets) || 0),
    cooldown: Number(system.cooldown) || 0,
    sound: system.sound ?? '',
    soundVolume: Number(system.soundVolume ?? 0.8),
    cost: foundry.utils.deepClone(system.cost ?? []).map((cost) => ({ key: cost.key, name: cost.name ?? '', amount: Number(cost.amount) || 1, duration: costDuration(cost) })),
    requirements: foundry.utils.deepClone(system.requirements ?? []).map((r) => ({ name: r.name ?? '', op: r.op || '>=', min: Number(r.min) || 0 })),
    conditions: foundry.utils.deepClone(system.conditions ?? []).map(blankCondition),
    outcomes: foundry.utils.deepClone(system.outcomes ?? []).map(blankOutcome),
    passives: foundry.utils.deepClone(system.passives ?? []).map(blankPassive),
    aim: cleanAim(system.aim ?? {}),
    fx: cleanFx(system.fx ?? {}, String(system.aim?.mode ?? 'target') !== 'target'),
    variants: nested ? [] : draftVariants(system),
  };
}

/** A level's variants in the draft: [{id, name, img, description, fields}]; the first one's fields are the level's own. */
function draftVariants(system) {
  const list = (Array.isArray(system.variants) ? system.variants : []).filter((variant) => variant?.id);
  if (list.length < 2) return [];
  return list.map((variant, index) => ({
    id: variant.id,
    name: String(variant.name ?? ''),
    img: String(variant.img ?? ''),
    description: String(variant.description ?? ''),
    fields: pickVariantFields(draftFields(index === 0 || !variant.data ? system : { ...system, ...variant.data }, true)),
  }));
}

/** The level fields of a (draft-form) object, copied. */
const pickFields = (from) => foundry.utils.deepClone(Object.fromEntries(LEVEL_FIELDS.map((key) => [key, from[key]])));

/** The variant fields of a (draft-form) object, copied. */
const pickVariantFields = (from) => foundry.utils.deepClone(Object.fromEntries(VARIANT_FIELDS.map((key) => [key, from[key]])));

/** A new level's name after `last`: the next letter after a letter, the next number after a number. */
function nextLevelName(last, count) {
  const name = String(last ?? '').trim();
  if (/^[A-Ya-y]$/.test(name)) return String.fromCharCode(name.charCodeAt(0) + 1);
  if (/^\d+$/.test(name)) return String(Number(name) + 1);
  return String(count + 1);
}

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
  timing: outcome.timing in CONFIG.DOGMALITER.outcomeTiming ? outcome.timing : 'turns',
  mods: (outcome.mods ?? []).map((mod) => ({ name: mod.name ?? '', amount: Number(mod.amount) || 0 })),
  scope: outcome.scope in CONFIG.DOGMALITER.outcomeScopes ? outcome.scope : 'all',
  value: outcome.value ?? '',
  reduce: Math.max(0, Number(outcome.reduce) || 0),
  stack: !!outcome.stack,
  maxStacks: Math.max(0, Number(outcome.maxStacks ?? 3) || 0),
  showStacks: outcome.showStacks !== false,
  extend: outcome.extend in CONFIG.DOGMALITER.stackExtend ? outcome.extend : 'reset',
});

/**
 * The little picture of a cone's or a swing's angle: an SVG path of a sector
 * pointing right, in a 32 x 32 box (360°: the whole circle).
 */
function anglePath(degrees) {
  const angle = (Math.clamp(Number(degrees) || 0, 10, 360) * Math.PI) / 180;
  if (angle >= Math.PI * 2 - 0.001) return 'M3,16 a13,13 0 1,0 26,0 a13,13 0 1,0 -26,0 Z';
  const point = (a) => `${(16 + 13 * Math.cos(a)).toFixed(2)},${(16 + 13 * Math.sin(a)).toFixed(2)}`;
  return `M16,16 L${point(-angle / 2)} A13,13 0 ${angle > Math.PI ? 1 : 0},1 ${point(angle / 2)} Z`;
}

/** A condition row. */
const blankCondition = (condition = {}) => ({
  who: condition.who in CONFIG.DOGMALITER.conditionWho ? condition.who : 'targets',
  effect: condition.effect ?? '',
  op: condition.op in CONFIG.DOGMALITER.conditionOps ? condition.op : 'has',
  stacks: Math.max(1, Number(condition.stacks) || 1),
  consume: condition.consume in CONFIG.DOGMALITER.conditionConsume ? condition.consume : 'none',
  consumeCount: Math.max(1, Math.round(Number(condition.consumeCount)) || Number(condition.stacks) || 1),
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
  // Its variants: the first is the draft's own fields; each other one, its own set.
  const variants = (draft.variants ?? []).length < 2
    ? []
    : draft.variants.map((variant, index) => ({
        id: variant.id,
        name: variant.name.trim() || String(index + 1),
        img: variant.img.trim(),
        description: variant.description.trim(),
        data: index === 0
          ? null
          : Object.fromEntries(Object.entries(systemData({ ...draft, ...pickVariantFields(variant.fields), variants: [] })).filter(([key]) => VARIANT_FIELDS.includes(key))),
      }));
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
        consume: condition.op !== 'lacks' && condition.consume in CONFIG.DOGMALITER.conditionConsume ? condition.consume : 'none',
        ...(condition.op !== 'lacks' && condition.consume === 'count' ? { consumeCount: Math.max(1, Math.round(Number(condition.consumeCount) || 1)) } : {}),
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
          if (outcome.timing === 'instant') return name && amount ? { ...base, name, amount, timing: 'instant', turns: 1, stack: false } : null;
          return name && amount ? { ...base, name, amount, timing: 'turns', turns: turns(outcome.turns), ...stackFields(outcome) } : null;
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
    aim: cleanAim(draft.aim),
    fx: cleanFx(draft.fx, draft.aim.mode !== 'target'),
    variants,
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
      levelShow: DogmaLiterSkillEditor.#onLevelShow,
      levelAdd: DogmaLiterSkillEditor.#onLevelAdd,
      levelRemove: DogmaLiterSkillEditor.#onLevelRemove,
      levelMove: DogmaLiterSkillEditor.#onLevelMove,
      variantShow: DogmaLiterSkillEditor.#onVariantShow,
      variantAdd: DogmaLiterSkillEditor.#onVariantAdd,
      variantRemove: DogmaLiterSkillEditor.#onVariantRemove,
      variantMove: DogmaLiterSkillEditor.#onVariantMove,
      variantImgPick: DogmaLiterSkillEditor.#onVariantImgPick,
      variantImgClear: DogmaLiterSkillEditor.#onVariantImgClear,
      kind: DogmaLiterSkillEditor.#onKind,
      aimMode: DogmaLiterSkillEditor.#onAimMode,
      fxPreset: DogmaLiterSkillEditor.#onFxPreset,
      fxImgPick: DogmaLiterSkillEditor.#onFxImgPick,
      fxImgClear: DogmaLiterSkillEditor.#onFxImgClear,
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
      imgBuiltin: DogmaLiterSkillEditor.#onImgBuiltin,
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
    // The skill's own fields (the first level), as kept - not as a level would change them.
    const base = item._source?.system ?? item.system;
    const levels = (base.levels ?? []).filter((level) => level?.id);
    return {
      name: item.name,
      img: item.img || SKILL_IMG,
      tags: (base.tags ?? []).join(', '),
      folder: item.folder?.id ?? item._source.folder ?? '',
      ...draftFields(base),
      levels: levels.length > 1
        ? levels.map((level, index) => ({
            id: level.id,
            name: String(level.name ?? ''),
            fields: draftFields(index === 0 || !level.data ? base : { ...base, ...level.data }),
          }))
        : [],
    };
  }

  /** The level shown (an index into `draft.levels`; 0 without levels). */
  #level = 0;

  /** The variant shown, of the level shown (an index into `draft.variants`; 0 without variants). */
  #variant = 0;

  /** Put the draft's variant fields away into the variant shown (with variants). */
  #stashVariant() {
    const variant = this.#draft.variants[this.#variant];
    if (variant) variant.fields = pickVariantFields(this.#draft);
  }

  /** Show variant `index` of the level shown: its fields become the draft's. */
  #showVariant(index) {
    this.#stashVariant();
    this.#variant = Math.clamp(index, 0, Math.max(0, this.#draft.variants.length - 1));
    const variant = this.#draft.variants[this.#variant];
    if (variant) Object.assign(this.#draft, pickVariantFields(variant.fields));
  }

  /** The level shown's fields as the level keeps them: its own (the first variant's) and every variant. */
  #levelFields() {
    this.#stashVariant();
    const fields = pickFields(this.#draft);
    const first = this.#draft.variants[0];
    if (first) Object.assign(fields, pickVariantFields(first.fields));
    return fields;
  }

  /** Put the draft's fields away into the level shown (with levels). */
  #stashLevel() {
    const level = this.#draft.levels[this.#level];
    if (level) level.fields = this.#levelFields();
  }

  /** Show level `index`: its fields become the draft's - its first variant shown. */
  #showLevel(index) {
    this.#stashLevel();
    this.#level = Math.clamp(index, 0, Math.max(0, this.#draft.levels.length - 1));
    const level = this.#draft.levels[this.#level];
    if (level) Object.assign(this.#draft, pickFields(level.fields));
    this.#variant = 0;
  }

  /** The skill's `system` to save: the first level's fields, and the others' as levels. */
  #systemToSave() {
    const draft = this.#draft;
    this.#stashLevel();
    if (draft.levels.length < 2) return { ...systemData({ ...draft, ...this.#levelFields() }), levels: [] };
    const each = draft.levels.map((level) => systemData({ ...draft, ...pickFields(level.fields) }));
    return {
      ...each[0],
      levels: draft.levels.map((level, index) => ({
        id: level.id,
        name: level.name.trim() || String(index + 1),
        data: index === 0 ? null : Object.fromEntries(LEVEL_FIELDS.map((key) => [key, each[index][key]])),
      })),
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
    // The levels and variants not shown: their formulas too.
    const badRoll = (fields) => {
      const other = String(fields?.roll ?? '').trim();
      return other && !RollImpl().validate(other) ? other : '';
    };
    draft.variants.forEach((variant, index) => {
      const formula = index === this.#variant ? '' : badRoll(variant.fields);
      if (formula) found.use.errors.push(t('DOGMALITER.SkillVariants.BadFormulaAt', { formula, variant: variantName(variant, index) }));
    });
    draft.levels.forEach((level, index) => {
      if (index === this.#level) return;
      const variants = level.fields?.variants ?? [];
      if (variants.length < 2) {
        const formula = badRoll(level.fields);
        if (formula) found.use.errors.push(t('DOGMALITER.SkillLevels.BadFormulaAt', { formula, level: levelName(level, index) }));
        return;
      }
      variants.forEach((variant, at) => {
        const formula = badRoll(variant.fields);
        if (formula) found.use.errors.push(t('DOGMALITER.SkillLevels.BadFormulaAt', { formula, level: `${levelName(level, index)} · ${variantName(variant, at)}` }));
      });
    });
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
      if (draft.variants.length) found.variants.notes.push(t('DOGMALITER.SkillVariants.PassiveIgnores'));
    } else if (draft.passives.length) {
      found.passives.notes.push(t('DOGMALITER.SkillEditor.ActiveIgnoresPassives'));
    }
    // Aimed: whoever it hits only matters through outcomes or conditions on targets
    // (a skill that moves the user does something even so).
    if (draft.aim.mode !== 'target' && !moves(draft.aim)) {
      const onTargets = draft.outcomes.some((outcome) => outcome.target === 'targets' || outcome.target === 'both') ||
        draft.conditions.some((condition) => condition.who === 'targets' && condition.effect.trim());
      if (!onTargets) found.aim.notes.push(t('DOGMALITER.Aim.NothingOnTargets'));
    }
    // Levels of different kinds: at a passive level the skill leaves the bar and is not used.
    if (draft.levels.length > 1) {
      const kindAt = (level, index) => (index === this.#level ? draft.kind : level.fields?.kind) === 'passive';
      const passiveLevels = draft.levels.filter(kindAt).map((level) => levelName(level, draft.levels.indexOf(level)));
      if (passiveLevels.length && passiveLevels.length < draft.levels.length) {
        found.main.notes.push(t('DOGMALITER.SkillLevels.MixedKinds', { list: passiveLevels.join(', ') }));
      }
    }
    const kept = cleanPassives(draft.passives).length;
    if (draft.passives.length > kept) found.passives.notes.push(t('DOGMALITER.SkillEditor.EmptyRows', { count: draft.passives.length - kept }));
    return found;
  }

  /** The effect names this skill's own outcomes make. */
  #ownEffectNames() {
    const name = this.#draft.name.trim();
    return this.#draft.outcomes
      .filter((outcome) => outcome.type === 'effect' || (outcome.type === 'attribute' && outcome.timing !== 'instant'))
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
      case 'aim': return draft.aim.mode !== 'target' ? 1 : 0;
      case 'variants': return draft.variants.length;
      case 'fx': return draft.fx.preset !== 'none' ? 1 : 0;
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
      skillIcons: SKILL_ICONS.map((id) => ({
        src: skillIconSrc(id),
        label: game.i18n.localize(`DOGMALITER.SkillEditor.Icons.${id}`),
        current: draft.img === skillIconSrc(id),
      })),
      levels: draft.levels.map((level, index) => ({
        index,
        name: levelName(level, index),
        current: index === this.#level,
        passive: (index === this.#level ? draft.kind : level.fields?.kind) === 'passive',
      })),
      level: draft.levels.length
        ? {
            index: this.#level,
            name: draft.levels[this.#level]?.name ?? '',
            first: this.#level === 0,
            last: this.#level === draft.levels.length - 1,
            count: draft.levels.length,
          }
        : null,
      sections: Object.entries(SECTIONS).map(([key, section]) => ({
        key,
        ...section,
        current: key === this.#section,
        count: this.#count(key),
        unused: (passive && section.active) || (!passive && section.passive),
        errors: problems[key].errors.length,
        notes: problems[key].notes.length,
      })),
      // Its variants (of the level shown): the cards of the Variants section, the buttons above a variant's fields.
      variants: draft.variants.map((variant, index) => ({
        index,
        name: variantName(variant, index),
        rawName: variant.name,
        img: variant.img || draft.img || SKILL_IMG,
        hasImg: !!variant.img,
        description: variant.description,
        current: index === this.#variant,
        first: index === 0,
        last: index === draft.variants.length - 1,
        summary: this.#variantSummary(index),
      })),
      variant: draft.variants.length
        ? { index: this.#variant, name: variantName(draft.variants[this.#variant], this.#variant), first: this.#variant === 0 }
        : null,
      sectionVariant: !passive && !!SECTIONS[this.#section].variant && draft.variants.length > 1,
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
        conditions: draft.conditions.map((condition, index) => ({ ...condition, index, needsStacks: condition.op === 'has', takesCount: condition.consume === 'count' })),
        aim: {
          ...draft.aim,
          aimed: draft.aim.mode !== 'target',
          area: hasArea(draft.aim),
          flies: flies(draft.aim),
          sector: isSector(draft.aim),
          cone: draft.aim.mode === 'cone',
          slash: draft.aim.mode === 'slash',
          sized: hasArea(draft.aim) || isSector(draft.aim),
          minds: flies(draft.aim) || isSector(draft.aim),
          sizeHint: isSector(draft.aim) ? 'DOGMALITER.Aim.LengthHint' : 'DOGMALITER.Aim.RadiusHint',
          sizeLabel: { cone: 'DOGMALITER.Aim.Length', slash: 'DOGMALITER.Aim.Reach' }[draft.aim.mode] ?? 'DOGMALITER.Aim.Radius',
          // How far the size's slider goes (the number may go further).
          sizeMax: { cone: 20, slash: 6 }[draft.aim.mode] ?? 10,
          anglePath: anglePath(draft.aim.angle),
          wallsLabel: isSector(draft.aim) ? 'DOGMALITER.Aim.WallsSector' : 'DOGMALITER.Aim.Walls',
          projectile: draft.aim.mode === 'projectile',
          point: draft.aim.mode === 'point',
          shownColor: draft.aim.color || AIM_COLOR,
          isProjectileOrBeam: draft.aim.mode === 'projectile',
        },
        fx: { ...draft.fx, on: draft.fx.preset !== 'none', custom: draft.fx.preset === 'custom' },
        outcomes: draft.outcomes.map((outcome, index) => ({
          ...outcome,
          index,
          number: index + 1,
          first: index === 0,
          last: index === draft.outcomes.length - 1,
          isEffect: outcome.type === 'effect',
          isAttribute: outcome.type === 'attribute',
          isInstant: outcome.type === 'attribute' && outcome.timing === 'instant',
          canStack: outcome.type === 'effect' || (outcome.type === 'attribute' && outcome.timing !== 'instant'),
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
        level: draft.levels.length ? levelName(draft.levels[this.#level], this.#level) : '',
        variant: !passive && draft.variants.length ? variantName(draft.variants[this.#variant], this.#variant) : '',
        kind: system.kind,
        kindLabel: CONFIG.DOGMALITER.skillKinds[system.kind].label,
        kindIcon: CONFIG.DOGMALITER.skillKinds[system.kind].icon,
        tags: system.tags,
        roll: rollLabel(skill),
        stat: system.stat,
        targets: system.maxTargets && usesTargets(skill) ? game.i18n.format('DOGMALITER.Skills.MaxTargetsLabel', { max: system.maxTargets }) : '',
        aim: aimLabel(skill),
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
      consumeChoices: CONFIG.DOGMALITER.conditionConsume,
      timingChoices: CONFIG.DOGMALITER.outcomeTiming,
      aimAffectsChoices: CONFIG.DOGMALITER.aimAffects,
      fxPresetChoices: Object.entries(CONFIG.DOGMALITER.fxPresets).map(([key, preset]) => ({ key, ...preset, selected: key === draft.fx.preset })),
      fxHeadChoices: Object.fromEntries(FX_HEADS.map((key) => [key, CONFIG.DOGMALITER.fxHeads[key]])),
      fxTrailChoices: Object.fromEntries(FX_TRAILS.map((key) => [key, CONFIG.DOGMALITER.fxTrails[key]])),
      fxBurstChoices: Object.fromEntries(FX_BURSTS.map((key) => [key, CONFIG.DOGMALITER.fxBursts[key]])),
      aimModeChoices: Object.entries(CONFIG.DOGMALITER.aimModes).map(([key, mode]) => ({ key, ...mode, selected: key === draft.aim.mode })),
      // Suggestions for an instant change: Health, Mana, AP, then the attributes.
      valueNames: [...Object.values(CONFIG.DOGMALITER.resources).map((resource) => game.i18n.localize(resource.label)), ...attributeNames()],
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

  /** A variant's facts in short, for its card: cost, roll, stat, aim, cooldown, effects. */
  #variantSummary(index) {
    const draft = this.#draft;
    const fields = index === this.#variant ? draft : draft.variants[index]?.fields;
    if (!fields) return [];
    const system = systemData({ ...draft, ...pickVariantFields(fields), variants: [] });
    const skill = { name: draft.name.trim(), img: draft.img, system };
    return [
      ...system.cost.map((cost) => ({ icon: 'fa-solid fa-coins', label: costLabel(cost) })),
      system.roll ? { icon: 'fa-solid fa-dice-d20', label: rollLabel(skill) } : null,
      system.stat ? { icon: 'fa-solid fa-chart-simple', label: system.stat } : null,
      aimLabel(skill) ? { icon: 'fa-solid fa-flask', label: aimLabel(skill) } : null,
      system.cooldown ? { icon: 'fa-solid fa-hourglass-half', label: game.i18n.format('DOGMALITER.Skills.CooldownTurns', { turns: system.cooldown }) } : null,
      ...system.outcomes.map((outcome) => ({ icon: CONFIG.DOGMALITER.outcomeTypes[outcome.type]?.icon, label: outcomeLabel(outcome, skill) })),
    ].filter(Boolean);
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
    // With variants: the user picks one first; the steps below are the one shown.
    if (this.#draft.variants.length > 1) {
      steps.push({
        icon: 'fa-solid fa-code-branch',
        text: t('DOGMALITER.SkillVariants.Step', {
          list: this.#draft.variants.map((variant, index) => variantName(variant, index)).join(', '),
          name: variantName(this.#draft.variants[this.#variant], this.#variant),
        }),
      });
    }
    const look = system.fx?.preset && system.fx.preset !== 'none'
      ? game.i18n.localize(system.fx.preset === 'custom' ? 'DOGMALITER.Fx.Custom' : CONFIG.DOGMALITER.fxPresets[system.fx.preset]?.label ?? 'DOGMALITER.Fx.Custom')
      : '';
    if (look) steps.push({ icon: 'fa-solid fa-wand-magic-sparkles', text: t('DOGMALITER.Fx.Step', { look }) });
    const aim = aimLabel(skill);
    if (aim) steps.push({ icon: CONFIG.DOGMALITER.aimModes[system.aim.mode]?.icon ?? 'fa-solid fa-crosshairs', text: t('DOGMALITER.Aim.Step', { aim }) });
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
    const consumed = system.conditions.filter((condition) => condition.consume && condition.consume !== 'none');
    if (consumed.length) steps.push({ icon: 'fa-solid fa-eraser', text: t('DOGMALITER.Condition.StepConsume', { list: consumed.map(conditionLabel).join('; ') }) });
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

  /** The look's little stage (the Look section); made when first shown. */
  #fxPreview = null;

  /** Play the draft's look again in the preview (as its fields change). */
  #replayFx = foundry.utils.debounce(() => {
    if (this.#fxPreview && this.#section === 'fx') this.#fxPreview.show(cleanFx(this.#draft.fx, this.#draft.aim.mode !== 'target'), cleanAim(this.#draft.aim));
  }, 150);

  /** @override - the Look section's preview goes into its place after each redraw. */
  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#mountAimPreview();
    const stage = this.element.querySelector('[data-fx-stage]');
    if (!stage) {
      this.#fxPreview?.stop();
      return;
    }
    try {
      this.#fxPreview ??= new FxPreview();
      this.#fxPreview.mount(stage);
      this.#fxPreview.show(cleanFx(this.#draft.fx, this.#draft.aim.mode !== 'target'), cleanAim(this.#draft.aim));
    } catch (error) {
      console.warn('DogmaLiter | fx preview', error);
    }
  }

  /** The Aiming section's preview: the aim on a little board, following a cursor of its own. */
  #aimPreview = null;

  #mountAimPreview() {
    const stage = this.element.querySelector('[data-aim-stage]');
    if (!stage) {
      this.#aimPreview?.stop();
      return;
    }
    try {
      this.#aimPreview ??= new AimPreview();
      this.#aimPreview.mount(stage);
      this.#showAim();
    } catch (error) {
      console.warn('DogmaLiter | aim preview', error);
    }
  }

  /** The draft's aim (and look, and max targets) into the aim preview. */
  #showAim() {
    if (!this.#aimPreview || this.#section !== 'aim' || this.#draft.aim.mode === 'target') return;
    this.#aimPreview.show(this.#draft.aim, cleanFx(this.#draft.fx, true), this.#draft.maxTargets);
  }

  /** @override */
  _onClose(options) {
    super._onClose?.(options);
    this.#fxPreview?.destroy();
    this.#fxPreview = null;
    this.#aimPreview?.destroy();
    this.#aimPreview = null;
  }

  /** @override - the draft follows its fields as they are typed in. */
  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    const follow = (event) => {
      const path = event.target.dataset.draft;
      // A field just replaced by a redraw still sends its "change": not the draft's any more.
      if (!path || !this.element.contains(event.target)) return;
      const { type } = event.target;
      const value = type === 'checkbox' ? event.target.checked : type === 'number' || type === 'range' ? Number(event.target.value) || 0 : event.target.value;
      foundry.utils.setProperty(this.#draft, path, value);
      // A slider and its number: the other one follows.
      if (type === 'number' || type === 'range') {
        for (const twin of this.element.querySelectorAll(`[data-draft="${path}"]`)) if (twin !== event.target) twin.value = event.target.value;
      }
      if (path === 'aim.angle') this.element.querySelector('[data-angle-dial]')?.setAttribute('d', anglePath(value));
      // A look changed by hand is the skill's own now; the preview plays it again.
      if (path.startsWith('fx.') || path.startsWith('aim.')) {
        if (path.startsWith('fx.') && this.#draft.fx.preset !== 'none' && this.#draft.fx.preset !== 'custom') {
          this.#draft.fx.preset = 'custom';
          for (const card of this.element.querySelectorAll('[data-action="fxPreset"].is-selected')) card.classList.remove('is-selected');
          this.element.querySelector('.dl-se-fx-custom')?.classList.add('is-on');
        }
        this.#replayFx();
        this.#showAim();
      }
      // A level's name: its button follows.
      const named = /^levels\.(\d+)\.name$/.exec(path);
      if (named) {
        const button = this.element.querySelector(`[data-action="levelShow"][data-index="${named[1]}"] .dl-se-level-name`);
        if (button) button.textContent = String(value).trim() || String(Number(named[1]) + 1);
      }
      // A variant's name: its buttons follow.
      const variantNamed = /^variants\.(\d+)\.name$/.exec(path);
      if (variantNamed) {
        for (const label of this.element.querySelectorAll(`[data-action="variantShow"][data-index="${variantNamed[1]}"] .dl-se-variant-name`)) {
          label.textContent = String(value).trim() || String(Number(variantNamed[1]) + 1);
        }
      }
      // A row's kind decides what fields it needs: redraw the fields then.
      if (event.type === 'change' && /\.(key|type|scope|status|stack|op|consume|timing|stopOnHit)$/.test(path)) this.render({ parts: ['nav', 'form', 'preview', 'footer'] });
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

  /** Show another level (data-index). */
  static #onLevelShow(event, target) {
    document.activeElement?.blur?.();
    this.#showLevel(Number(target.dataset.index));
    this.#redraw();
  }

  /**
   * A new level, a copy of the one shown, after the last. The first time the
   * skill gets levels at all: "1" (what it is now) and "2".
   */
  static #onLevelAdd() {
    document.activeElement?.blur?.();
    const levels = this.#draft.levels;
    const randomID = foundry.utils.randomID;
    if (!levels.length) levels.push({ id: randomID(8), name: '1', fields: this.#levelFields() });
    this.#stashLevel();
    const last = levels.at(-1);
    levels.push({ id: randomID(8), name: nextLevelName(last.name, levels.length), fields: pickFields(levels[this.#level].fields) });
    this.#showLevel(levels.length - 1);
    this.#redraw();
  }

  /** Remove the level shown; down to one level, the skill has no levels any more. */
  static async #onLevelRemove() {
    const levels = this.#draft.levels;
    const level = levels[this.#level];
    if (!level) return;
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize('DOGMALITER.SkillLevels.RemoveTitle') },
      content: `<p>${game.i18n.format('DOGMALITER.SkillLevels.RemoveText', { level: foundry.utils.escapeHTML(levelName(level, this.#level)) })}</p>`,
    });
    if (!confirmed) return;
    levels.splice(this.#level, 1);
    this.#level = Math.min(this.#level, levels.length - 1);
    const shown = levels[this.#level];
    if (shown) Object.assign(this.#draft, pickFields(shown.fields));
    this.#variant = 0;
    if (levels.length < 2) {
      levels.length = 0;
      this.#level = 0;
    }
    this.#redraw();
  }

  /** Move the level shown left or right (data-step: -1 / 1). */
  static #onLevelMove(event, target) {
    const levels = this.#draft.levels;
    const from = this.#level;
    const to = from + Number(target.dataset.step);
    if (to < 0 || to >= levels.length) return;
    this.#stashLevel();
    [levels[from], levels[to]] = [levels[to], levels[from]];
    this.#level = to;
    this.#redraw();
  }

  /** Show another variant's fields (data-index); data-section: and go to that section. */
  static #onVariantShow(event, target) {
    document.activeElement?.blur?.();
    this.#showVariant(Number(target.dataset.index));
    if (target.dataset.section in SECTIONS) this.#section = target.dataset.section;
    this.#redraw();
  }

  /**
   * A new variant, a copy of the one shown, at the end. The first time the
   * skill (its level shown) gets variants at all: the first one (what it is
   * now) and a copy of it.
   */
  static #onVariantAdd() {
    document.activeElement?.blur?.();
    const variants = this.#draft.variants;
    const randomID = foundry.utils.randomID;
    const named = (number) => game.i18n.format('DOGMALITER.SkillVariants.NewName', { number });
    if (!variants.length) variants.push({ id: randomID(8), name: named(1), img: '', description: '', fields: pickVariantFields(this.#draft) });
    this.#stashVariant();
    variants.push({ id: randomID(8), name: named(variants.length + 1), img: '', description: '', fields: pickVariantFields(variants[this.#variant].fields) });
    this.#showVariant(variants.length - 1);
    this.#redraw();
  }

  /** Remove a variant (data-index); down to one, the skill has no variants any more. */
  static async #onVariantRemove(event, target) {
    const variants = this.#draft.variants;
    const index = Number(target.dataset.index);
    const variant = variants[index];
    if (!variant) return;
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize('DOGMALITER.SkillVariants.RemoveTitle') },
      content: `<p>${game.i18n.format('DOGMALITER.SkillVariants.RemoveText', { name: foundry.utils.escapeHTML(variantName(variant, index)) })}</p>`,
    });
    if (!confirmed) return;
    this.#stashVariant();
    variants.splice(index, 1);
    if (index < this.#variant) this.#variant -= 1;
    this.#variant = Math.clamp(this.#variant, 0, Math.max(0, variants.length - 1));
    const shown = variants[this.#variant];
    if (shown) Object.assign(this.#draft, pickVariantFields(shown.fields));
    if (variants.length < 2) {
      variants.length = 0;
      this.#variant = 0;
    }
    this.#redraw();
  }

  /** Move a variant up or down (data-index, data-step: -1 / 1); the one shown stays shown. */
  static #onVariantMove(event, target) {
    const variants = this.#draft.variants;
    const from = Number(target.dataset.index);
    const to = from + Number(target.dataset.step);
    if (!variants[from] || to < 0 || to >= variants.length) return;
    this.#stashVariant();
    [variants[from], variants[to]] = [variants[to], variants[from]];
    if (this.#variant === from) this.#variant = to;
    else if (this.#variant === to) this.#variant = from;
    this.#redraw();
  }

  /** A variant's own picture (data-index), shown when picking it. */
  static #onVariantImgPick(event, target) {
    const variant = this.#draft.variants[Number(target.dataset.index)];
    if (!variant) return;
    new (Picker())({
      type: 'image',
      current: variant.img || this.#draft.img,
      callback: (path) => {
        variant.img = path;
        this.#redraw();
      },
    }).render(true);
  }

  static #onVariantImgClear(event, target) {
    const variant = this.#draft.variants[Number(target.dataset.index)];
    if (!variant) return;
    variant.img = '';
    this.#redraw();
  }

  /** How the skill finds its targets (data-mode): the targeted tokens, a projectile, an area. */
  static #onAimMode(event, target) {
    const before = this.#draft.aim.mode;
    this.#draft.aim.mode = target.dataset.mode in CONFIG.DOGMALITER.aimModes ? target.dataset.mode : 'target';
    // A cone or a swing starts at its own length / reach and angle.
    if (this.#draft.aim.mode !== before && SECTOR_DEFAULTS[this.#draft.aim.mode]) Object.assign(this.#draft.aim, SECTOR_DEFAULTS[this.#draft.aim.mode]);
    // Aimed with no look yet: the default one, so the flight is seen.
    if (this.#draft.aim.mode !== 'target' && this.#draft.fx.preset === 'none') this.#draft.fx = presetFx('default');
    this.#redraw();
  }

  /** A ready look (data-preset): all its fields; pictures cleared. */
  static #onFxPreset(event, target) {
    this.#draft.fx = presetFx(target.dataset.preset);
    this.#redraw();
  }

  /** A picture / GIF / video for the look (data-field: headImg, trailImg, burstImg). */
  static #onFxImgPick(event, target) {
    const field = target.dataset.field;
    if (!['headImg', 'trailImg', 'burstImg'].includes(field)) return;
    new (Picker())({
      type: 'imagevideo',
      current: this.#draft.fx[field] || '',
      callback: (path) => {
        this.#draft.fx[field] = path;
        if (this.#draft.fx.preset !== 'none') this.#draft.fx.preset = 'custom';
        this.#redraw();
      },
    }).render(true);
  }

  static #onFxImgClear(event, target) {
    const field = target.dataset.field;
    if (!['headImg', 'trailImg', 'burstImg'].includes(field)) return;
    this.#draft.fx[field] = '';
    this.#redraw();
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

  /** One of the system's own pictures (data-src). */
  static #onImgBuiltin(event, target) {
    if (!target.dataset.src) return;
    this.#draft.img = target.dataset.src;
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
    const data = { name, img: draft.img || SKILL_IMG, folder: draft.folder || null, system: this.#systemToSave() };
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
