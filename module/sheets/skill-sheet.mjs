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
 *
 * A skill with variants (module/rules/skill-variants.mjs): a tab per variant
 * above the sections, which show the variant picked; "Use" uses that one.
 */

import { copyLevel, levelChoices } from '../rules/skill-levels.mjs';
import { hasVariants, variantViews, viewVariant } from '../rules/skill-variants.mjs';
import { check, isActive, useSkill } from '../rules/skills.mjs';
import { openSkillEditor } from '../apps/skill-editor.mjs';
import { skillSections, skillStatus } from '../helpers/skill-sections.mjs';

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
      variant: DogmaLiterSkillSheet.#onVariant,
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

  /** The variant shown (its id); none, or one that is gone: the first. */
  #variant = null;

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
    // A skill with variants: the one shown stands for the skill below.
    const views = active && hasVariants(item) ? variantViews(item) : [];
    const shown = views.find((view) => viewVariant(view).id === this.#variant) ?? views[0] ?? item;
    const state = actor ? check(actor, shown) : null;

    // Where it is: a character's copy, or the library's skill (and its folder).
    const folder = item.folder?.name ?? null;
    const where = actor ? t('DOGMALITER.SkillView.Copy', { name: actor.name }) : item.pack ? t('DOGMALITER.SkillView.InLibrary') : '';
    const variant = viewVariant(shown);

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
      // Its variants: a tab each (with whether the character can use it now).
      variants: views.map((view) => {
        const info = viewVariant(view);
        return {
          id: info.id,
          name: info.name,
          img: info.img || item.img,
          current: info.id === variant.id,
          blocked: actor ? !check(actor, view).canUse : false,
        };
      }),
      variant: variant ? { ...variant, img: variant.img || item.img } : null,
      status: actor ? skillStatus(state, active) : null,
      description: system.description
        ? await TextEditorImpl().enrichHTML(system.description, { secrets: item.isOwner, rollData: item.getRollData?.() ?? {}, relativeTo: item })
        : '',
      sections: skillSections(shown, { actor, state }),
      canUse: !!actor && active && actor.isOwner,
      usable: !!state?.canUse,
      canEdit: game.user.isGM,
    });
  }

  /* -------------------------------------------- */

  /** Use it - the variant shown, without asking again. */
  static async #onUse() {
    if (!this.actor) return;
    const views = variantViews(this.item);
    const shown = views.find((view) => viewVariant(view).id === this.#variant) ?? views[0];
    await useSkill(this.actor, this.item, shown ? { variant: viewVariant(shown).id } : {});
  }

  /** Show another variant (data-variant: its id). */
  static #onVariant(event, target) {
    this.#variant = target.dataset.variant ?? null;
    this.render();
  }

  /** Open the editor on the library's skill (a copy's source). */
  static async #onEdit() {
    const uuid = this.item.pack ? this.item.uuid : this.item.getFlag('dogmaliter', 'sourceUuid');
    const source = uuid ? await fromUuidImpl(uuid) : null;
    if (!source) return ui.notifications.warn(t('DOGMALITER.SkillView.NoSource'));
    openSkillEditor({ uuid: source.uuid });
  }
}
