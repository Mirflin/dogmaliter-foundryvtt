/**
 * Two small windows of the talent trees (module/rules/talents.mjs), in the
 * GM panel's look:
 *
 *   pickSkill()      the editor's skill picker: every skill of the skills
 *                    compendium as a card, a search (name, tag, description)
 *                    and a tag filter; a click picks one. Cards also drag
 *                    (onto a rank in the editor) like the skill library's.
 *   chooseOption()   learning a rank that has options: each option as a
 *                    card - its bonuses and skills; a skill's name opens its
 *                    description in place (the book icon: its sheet).
 *
 * Both return a promise: the picked skill's uuid / option's index, or null
 * when the window is closed.
 */

import { allSkills, cooldownLabel, costLabel, costs, requirementLabel, requirements, rollLabel } from '../rules/skills.mjs';
import { bonusLabel, iconHtml, optionLabel } from '../rules/talents.mjs';
import { htmlToText } from './skill-editor.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const fromUuidImpl = foundry.utils.fromUuid ?? globalThis.fromUuid;
const TextEditorImpl = foundry.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
const TEMPLATES = 'systems/dogmaliter/templates/apps/talents';
const lower = (text) => String(text ?? '').trim().toLowerCase();

/** What a card shows of a skill. */
async function skillCard(item, { full = false } = {}) {
  const tags = item.system?.tags ?? [];
  const text = htmlToText(item.system?.description);
  return {
    uuid: item.uuid,
    name: item.name,
    img: item.img,
    tags,
    roll: rollLabel(item),
    cooldown: cooldownLabel(item),
    costs: costs(item).map(costLabel),
    requirements: requirements(item).map(requirementLabel),
    excerpt: text.length > 160 ? `${text.slice(0, 160)}…` : text,
    description: full ? await TextEditorImpl.enrichHTML(item.system?.description ?? '', { relativeTo: item }) : '',
    search: [item.name, tags.join(' '), text].join(' ').toLowerCase(),
    tagKey: tags.map(lower).join('|'),
  };
}

/* -------------------------------------------- */
/*  The skill picker                            */
/* -------------------------------------------- */

class TalentSkillPicker extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(options = {}) {
    super({ ...options, id: `dogmaliter-talent-skill-picker-${foundry.utils.randomID()}` });
    this.#resolve = options.resolve;
    this.#exclude = new Set(options.exclude ?? []);
  }

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ['dogmaliter', 'dl-panel', 'dl-tt-picker'],
    window: { title: 'DOGMALITER.Talents.PickSkillTitle', icon: 'fa-solid fa-book', resizable: true },
    position: { width: 720, height: 620 },
    actions: {
      pick: TalentSkillPicker.#onPick,
      library: () => game.dogmaliter.skillLibrary.open(),
    },
  };

  /** @override */
  static PARTS = {
    main: { template: `${TEMPLATES}/skill-picker.hbs`, scrollable: ['.dl-tt-picker-list'] },
  };

  #resolve;
  #exclude;
  #result = null;
  #search = '';
  #tag = '';

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const skills = await Promise.all((await allSkills()).map((item) => skillCard(item)));
    for (const skill of skills) skill.added = this.#exclude.has(skill.uuid);
    return Object.assign(context, {
      skills,
      tags: [...new Set(skills.flatMap((s) => s.tags.map(lower)))].sort(),
      search: this.#search,
    });
  }

  /** @override */
  _onRender(context, options) {
    super._onRender?.(context, options);
    const filter = () => {
      let shown = 0;
      for (const card of this.element.querySelectorAll('[data-skill-uuid]')) {
        const hide = (this.#tag && !card.dataset.tags.split('|').includes(this.#tag)) || (this.#search && !card.dataset.searchText.includes(lower(this.#search)));
        card.hidden = !!hide;
        if (!hide) shown++;
      }
      const none = this.element.querySelector('[data-nothing]');
      if (none) none.hidden = shown > 0;
    };
    const search = this.element.querySelector('[data-picker-search]');
    search?.addEventListener('input', () => {
      this.#search = search.value;
      filter();
    });
    this.element.querySelector('[data-picker-tag]')?.addEventListener('change', (event) => {
      this.#tag = event.target.value;
      filter();
    });
    // The cards drag like the library's: onto a rank of the editor, or a sheet.
    this.element.addEventListener('dragstart', (event) => {
      const card = event.target.closest?.('[data-skill-uuid]');
      if (card) event.dataTransfer.setData('text/plain', JSON.stringify({ type: 'Item', uuid: card.dataset.skillUuid }));
    });
    filter();
    search?.focus();
  }

  static #onPick(event, target) {
    this.#result = target.closest('[data-skill-uuid]')?.dataset.skillUuid ?? null;
    this.close();
  }

  /** @override */
  _onClose(options) {
    super._onClose?.(options);
    this.#resolve?.(this.#result);
  }
}

/**
 * Pick a skill of the compendium.
 * @param {object} [options]
 * @param {string[]} [options.exclude]   uuids already chosen (marked on their cards)
 * @returns {Promise<string|null>} its uuid
 */
export function pickSkill(options = {}) {
  return new Promise((resolve) => new TalentSkillPicker({ ...options, resolve }).render({ force: true }));
}

/* -------------------------------------------- */
/*  The choice of an option                     */
/* -------------------------------------------- */

class TalentChoice extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(options = {}) {
    super({ ...options, id: `dogmaliter-talent-choice-${foundry.utils.randomID()}` });
    this.node = options.node;
    this.rankIndex = options.rankIndex;
    this.choices = options.choices;
    this.#resolve = options.resolve;
  }

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ['dogmaliter', 'dl-panel', 'dl-tt-choice-window'],
    window: { icon: 'fa-solid fa-code-branch', resizable: true },
    position: { width: 760, height: 'auto' },
    actions: {
      select: TalentChoice.#onSelect,
      skillToggle: TalentChoice.#onSkillToggle,
      skillOpen: TalentChoice.#onSkillOpen,
      confirm: TalentChoice.#onConfirm,
      cancel: TalentChoice.#onCancel,
    },
  };

  /** @override */
  static PARTS = {
    main: { template: `${TEMPLATES}/choice.hbs`, scrollable: ['.dl-tt-opt-grid'] },
  };

  #resolve;
  #selected = 0;
  #result = null;

  /** @override */
  get title() {
    return game.i18n.format('DOGMALITER.Talents.ChoiceTitle', { name: this.node.name });
  }

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const cards = await Promise.all(
      this.choices.map(async (option, index) => {
        const skills = (await Promise.all(option.skills.map((uuid) => fromUuidImpl(uuid).catch(() => null)))).filter(Boolean);
        return {
          index,
          label: optionLabel(option, index),
          selected: index === this.#selected,
          bonuses: (option.bonuses ?? []).filter((b) => Number(b.amount)).map(bonusLabel),
          skills: await Promise.all(skills.map((item) => skillCard(item, { full: true }))),
        };
      })
    );
    return Object.assign(context, {
      icon: iconHtml(this.node.icon),
      name: this.node.name,
      rank: this.rankIndex + 1,
      maxRank: this.node.maxRank,
      cards,
    });
  }

  static #onSelect(event, target) {
    // A click on a skill's name or its book opens that, it does not pick the card.
    if (event.target.closest('[data-action="skillToggle"], [data-action="skillOpen"], .dl-tt-opt-desc')) return;
    this.#selected = Number(target.dataset.index);
    for (const card of this.element.querySelectorAll('[data-action="select"]')) {
      card.classList.toggle('is-selected', Number(card.dataset.index) === this.#selected);
    }
  }

  /** A skill's description opens and closes in place. */
  static #onSkillToggle(event, target) {
    event.stopPropagation();
    target.closest('.dl-tt-opt-skill')?.classList.toggle('is-open');
    this.setPosition({ height: 'auto' });
  }

  static async #onSkillOpen(event, target) {
    event.stopPropagation();
    (await fromUuidImpl(target.dataset.uuid))?.sheet?.render(true);
  }

  static #onConfirm() {
    this.#result = this.#selected;
    this.close();
  }

  static #onCancel() {
    this.close();
  }

  /** @override */
  _onClose(options) {
    super._onClose?.(options);
    this.#resolve?.(this.#result);
  }
}

/**
 * Ask which option of a rank to take.
 * @returns {Promise<number|null>} the option's index
 */
export function chooseOption(node, rankIndex, choices) {
  return new Promise((resolve) => new TalentChoice({ node, rankIndex, choices, resolve }).render({ force: true }));
}
