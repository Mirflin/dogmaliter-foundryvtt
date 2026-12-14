/**
 * Picking how to use a skill with variants (module/rules/skill-variants.mjs):
 * the window `useSkill` opens before anything is checked or paid. Two views:
 *
 *   compact  (first) every variant as a card, side by side in what matters:
 *            its description, cost (and whether there is enough), roll,
 *            stat check, aiming, targets, cooldown, effects - a line each,
 *            "no" where it has none, what differs between them lit up - and
 *            whether it can be used now (and why not). "Details" opens:
 *   details  a big window: on the left the variants in short (what sets
 *            each apart lit up); on the right the variant picked, in full -
 *            the skill sheet's sections (module/helpers/skill-sections.mjs)
 *            measured against the character - and its look, playing.
 *            "Back" returns to the compact view.
 *   bottom   "Use <variant>", "Cancel".
 *
 * A click picks a card, a double click (or Enter) uses it; 1-9 and the arrow
 * keys pick; D opens the details or goes back; Esc or closing the window
 * uses nothing. It follows the character
 * and their targets while open. The variant used last is picked first next
 * time (this client, until reload).
 *
 * `chooseVariant(actor, item)` - the id of the variant picked, or null.
 */

import { check, cooldownLabel, isActive, rollLabel, statLabel, targetsLabel } from '../rules/skills.mjs';
import { aimLabel, aimOf } from '../rules/aim.mjs';
import { fxLabel, fxOf } from '../rules/fx.mjs';
import { outcomeChips } from '../rules/outcomes.mjs';
import { nameWithLevel } from '../rules/skill-levels.mjs';
import { variantViews, viewVariant } from '../rules/skill-variants.mjs';
import { skillSections, skillStatus } from '../helpers/skill-sections.mjs';
import { FxPreview } from '../canvas/skill-fx.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

/** The variant each skill was last used with: item uuid -> variant id. */
const lastUsed = new Map();

export class DogmaLiterVariantPicker extends HandlebarsApplicationMixin(ApplicationV2) {
  /**
   * @param {object} options
   * @param {Actor} options.actor
   * @param {Item} options.item        the actor's skill (with variants)
   * @param {Function} options.resolve called once with the variant id, or null
   */
  constructor({ actor, item, resolve, ...options }) {
    super({ ...options, id: `dogmaliter-variants-${item.uuid.replace(/\./g, '-')}` });
    this.actor = actor;
    this.item = item;
    this.#resolve = resolve;
    // First: the one used last, if it is still there - else the first that can be used.
    const views = variantViews(item);
    const last = views.findIndex((view) => viewVariant(view).id === lastUsed.get(item.uuid));
    const usable = views.findIndex((view) => check(actor, view).canUse);
    this.#index = last >= 0 ? last : Math.max(0, usable);
  }

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ['dogmaliter', 'dl-panel', 'dl-variant-picker'],
    window: { icon: 'fa-solid fa-code-branch', resizable: true },
    position: { width: 720, height: 'auto' },
    actions: {
      pick: DogmaLiterVariantPicker.#onPick,
      details: DogmaLiterVariantPicker.#onDetails,
      back: DogmaLiterVariantPicker.#onBack,
      use: DogmaLiterVariantPicker.#onUse,
      cancel: DogmaLiterVariantPicker.#onCancel,
    },
  };

  /** @override */
  static PARTS = {
    body: { template: 'systems/dogmaliter/templates/apps/skill-variants.hbs', scrollable: ['.dl-vp-list', '.dl-vp-detail-scroll', '.dl-vc-list'] },
  };

  /** Called once: with the variant id, or null. */
  #resolve;

  /** The variant picked (its index). */
  #index = 0;

  /** Shown: the variants side by side (false), or the one picked in full (true). */
  #details = false;

  /** The look's little stage, for the variant picked. */
  #fxPreview = null;

  /** Redraw when the user's targets change: conditions and limits look at them. */
  #onTarget = (user) => {
    if (user === game.user && this.rendered) this.render();
  };

  /** @override */
  get title() {
    return t('DOGMALITER.SkillVariants.PickTitle', { name: this.item.name });
  }

  /** Give the answer (once). */
  #answer(id) {
    const resolve = this.#resolve;
    this.#resolve = null;
    resolve?.(id);
  }

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const { actor, item } = this;
    const views = variantViews(item);
    this.#index = Math.clamp(this.#index, 0, Math.max(0, views.length - 1));
    const states = views.map((view) => check(actor, view));
    // Each variant's facts in short. A fact any variant has is a line on every
    // card ("no" where it has none); one not the same on all is what sets them apart.
    const factsOf = views.map((view, index) => summaryFacts(view, states[index]));
    const keys = FACTS.filter((key) => factsOf.some((facts) => facts[key]));
    const differs = (key) => new Set(factsOf.map((facts) => facts[key]?.text ?? '')).size > 1;
    const cards = views.map((view, index) => {
      const info = viewVariant(view);
      const state = states[index];
      const facts = factsOf[index];
      return {
        index,
        id: info.id,
        key: index < 9 ? index + 1 : '',
        name: info.name,
        img: info.img || item.img,
        description: info.description,
        current: index === this.#index,
        canUse: state.canUse,
        reasons: skillStatus(state, true).reasons,
        facts: keys.map((key) => ({
          key,
          icon: FACT_ICONS[key],
          label: t(`DOGMALITER.SkillVariants.Fact.${key}`),
          values: facts[key]?.values ?? [],
          none: !facts[key],
          differs: differs(key),
        })),
        // The details' short list: only what it has.
        chips: keys.filter((key) => facts[key]).flatMap((key) =>
          facts[key].values.map((value) => ({ ...value, icon: value.icon ?? FACT_ICONS[key], kind: FACT_KINDS[key], differs: differs(key) }))),
      };
    });
    const view = views[this.#index];
    const state = states[this.#index];
    const info = viewVariant(view);
    const fx = fxOf(view);
    return Object.assign(context, {
      details: this.#details,
      skill: { name: nameWithLevel(item), img: item.img, actor: actor.name },
      cards,
      detail: {
        name: info.name,
        img: info.img || item.img,
        description: info.description,
        status: skillStatus(state, isActive(view)),
        sections: skillSections(view, { actor, state }),
        look: fx.preset !== 'none' ? fxLabel(view) : '',
        canUse: state.canUse,
      },
    });
  }

  /** @override - the look plays in its place after each redraw; the picked card is in view. */
  _onRender(context, options) {
    super._onRender?.(context, options);
    this.element.querySelector('.dl-vp-card.is-current, .dl-vc-card.is-current')?.scrollIntoView({ block: 'nearest' });
    const stage = this.element.querySelector('[data-fx-stage]');
    if (!stage) {
      this.#fxPreview?.stop();
      return;
    }
    try {
      const view = variantViews(this.item)[this.#index];
      this.#fxPreview ??= new FxPreview();
      this.#fxPreview.mount(stage);
      this.#fxPreview.show(fxOf(view), aimOf(view));
    } catch (error) {
      console.warn('DogmaLiter | variant fx preview', error);
    }
  }

  /** @override */
  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    // It follows the character: their resources, effects, cooldowns.
    this.actor.apps[this.id] = this;
    Hooks.on('targetToken', this.#onTarget);
    this.element.addEventListener('dblclick', (event) => {
      const card = event.target.closest('[data-action="pick"]');
      if (card) this.#use(Number(card.dataset.index));
    });
    this.element.addEventListener('keydown', (event) => this.#onKey(event));
    this.element.tabIndex = -1;
    this.element.focus({ preventScroll: true });
  }

  /** @override */
  _onClose(options) {
    super._onClose?.(options);
    delete this.actor.apps[this.id];
    Hooks.off('targetToken', this.#onTarget);
    this.#fxPreview?.destroy();
    this.#fxPreview = null;
    this.#answer(null);
  }

  /** 1-9 pick a variant, the arrows move, Enter uses the one picked. */
  #onKey(event) {
    if (event.target.closest('input, textarea, select')) return;
    const count = variantViews(this.item).length;
    let index = null;
    if (/^[1-9]$/.test(event.key)) index = Number(event.key) - 1;
    else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') index = (this.#index + 1) % count;
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') index = (this.#index - 1 + count) % count;
    else if (event.code === 'KeyD' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // D (whatever the layout): the details, or back.
      event.preventDefault();
      if (this.#details) DogmaLiterVariantPicker.#onBack.call(this);
      else DogmaLiterVariantPicker.#onDetails.call(this);
      return;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      this.#use(this.#index);
      return;
    }
    if (index === null || index >= count) return;
    event.preventDefault();
    this.#index = index;
    this.render();
  }

  /** Use variant `index` - if the character can. */
  #use(index) {
    const view = variantViews(this.item)[index];
    if (!view) return;
    if (!check(this.actor, view).canUse) {
      this.#index = index;
      this.render();
      return ui.notifications.warn(t('DOGMALITER.SkillVariants.CannotUse', { name: viewVariant(view).name }));
    }
    const id = viewVariant(view).id;
    lastUsed.set(this.item.uuid, id);
    this.#answer(id);
    this.close();
  }

  static #onPick(event, target) {
    this.#index = Number(target.dataset.index) || 0;
    this.render();
  }

  /** The variant picked in full (data-index: pick that one first). */
  static #onDetails(event, target) {
    if (target?.dataset?.index !== undefined) this.#index = Number(target.dataset.index) || 0;
    this.#details = true;
    this.setPosition({ width: 1100, height: 740 });
    this.render();
  }

  /** Back to the variants side by side. */
  static #onBack() {
    this.#details = false;
    this.setPosition({ width: 720, height: 'auto' });
    this.render();
  }

  static #onUse() {
    this.#use(this.#index);
  }

  static #onCancel() {
    this.close();
  }
}

/** The facts a compact card shows, in order. */
const FACTS = ['cost', 'roll', 'stat', 'aim', 'targets', 'cooldown', 'effects'];
const FACT_ICONS = {
  cost: 'fa-solid fa-coins',
  roll: 'fa-solid fa-dice-d20',
  stat: 'fa-solid fa-chart-simple',
  aim: 'fa-solid fa-crosshairs',
  targets: 'fa-solid fa-crosshairs',
  cooldown: 'fa-solid fa-hourglass-half',
  effects: 'fa-solid fa-wand-sparkles',
};
/** How the details' chips are coloured. */
const FACT_KINDS = { cost: 'cost', roll: 'roll', stat: 'roll', aim: 'aim', targets: 'plain', cooldown: 'plain', effects: 'outcome' };

/**
 * A variant's facts in short: {key: {text, values: [{label, bad, icon?}]}} -
 * only the ones it has. `text` compares it with the others.
 */
function summaryFacts(view, state) {
  const facts = {};
  const put = (key, values) => {
    const list = values.filter((value) => value?.label);
    if (list.length) facts[key] = { text: list.map((value) => value.label).join('; '), values: list };
  };
  put('cost', state.costs.map((cost) => ({ label: cost.label, bad: !cost.ok })));
  put('roll', [{ label: rollLabel(view) }]);
  put('stat', [{ label: statLabel(view), bad: !!state.stat && !state.stat.ok }]);
  const aim = aimLabel(view);
  put('aim', [{ label: aim, icon: CONFIG.DOGMALITER.aimModes[aimOf(view).mode]?.icon }]);
  if (!aim) put('targets', [{ label: targetsLabel(view), bad: !!state.targets && !state.targets.ok }]);
  put('cooldown', [{ label: cooldownLabel(view) }]);
  put('effects', outcomeChips(view).map((outcome) => ({ label: outcome.label, icon: outcome.icon })));
  return facts;
}

/**
 * Ask which variant of a skill to use.
 * @param {Actor} actor
 * @param {Item} item   the actor's skill, with variants
 * @returns {Promise<string|null>} the variant's id, or null when nothing was picked
 */
export async function chooseVariant(actor, item) {
  // The window for this skill already open: it gives up, this one asks.
  const id = `dogmaliter-variants-${item.uuid.replace(/\./g, '-')}`;
  await foundry.applications.instances.get(id)?.close({ animate: false });
  return new Promise((resolve) => {
    new DogmaLiterVariantPicker({ actor, item, resolve }).render({ force: true });
  });
}
