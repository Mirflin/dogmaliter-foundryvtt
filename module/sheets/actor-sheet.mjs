/**
 * The character sheet, in the GM panel's and the skill editor's layout: on
 * the left, the portrait and the name, the resources switched on (value and
 * max, saved in place), the pages with their counts, and the Roll /
 * Reaction buttons; on the right, the page shown, with its heading. The pages:
 *
 *   Main        - the portrait, the token image, and the description in a
 *                 Word-like rich-text editor.
 *   Attributes  - a list the player builds themselves: add a row, name it,
 *                 type its current value and max. Usable in rolls as `@Name`
 *                 and `@Name_max`.
 *   Inventory   - every item the actor carries, with buttons to open, send
 *                 and delete each one. "Send" fires the
 *                 `dogmaliter.sendItem` hook (see `_onItemSend`).
 *   Skills      - the actor's skills (module/rules/skills.mjs): kind, cost,
 *                 requirements and conditions (met or not), the stat it
 *                 checks, tags, outcomes, description; an active one has
 *                 "Use" (pays and posts it) and the eye that shows it on the
 *                 bar of skills bottom left or takes it off; a passive one
 *                 is only shown. Search, tag and kind filters. Above them,
 *                 the skill effects the actor has (module/rules/outcomes.mjs),
 *                 with the turns left and the stacks.
 *
 * An attribute's field shows the value as stored; a skill effect's bonus is
 * shown beside it, not in it - the sheet saves every field at once, and the
 * bonus would be saved with it. A skill dropped on the sheet - from the
 *                 compendium, the GM panel - is added once, not twice.
 *   Talents     - the talent trees the GM gave this actor
 *                 (module/rules/talents.mjs): points left, what is learnt,
 *                 "Open" shows the tree (module/apps/talent-viewer.mjs).
 *
 * The "Roll" button in the header opens the stat check
 * (macros/stat-roll.js), "Reaction" the block / dodge macro (macros/reaction.js),
 * for this actor - see module/rolls/system-macros.mjs.
 *
 * Both images use Foundry's own `data-edit` mechanism: clicking one opens the
 * file picker, and the chosen path is written to the document path named in
 * the attribute (`img` for the portrait, `prototypeToken.texture.src` for the
 * token). The token image is the actor's prototype token - the image every
 * token placed from now on starts with. Tokens already on a scene keep theirs.
 *
 * Every plain field saves itself on change (`submitOnChange`), the same as on
 * Roll20. The description editor saves with its toolbar's save button or
 * Ctrl+S, and with anything else on the sheet - see "The description editor"
 * below.
 */

/** Foundry v13+ keeps the v1 sheet under `foundry.appv1`; v12 only has the global. */
const BaseActorSheet = foundry.appv1?.sheets?.ActorSheet ?? ActorSheet;
/** Same move for the text editor helper. */
const TextEditorImpl = foundry.applications?.ux?.TextEditor?.implementation ?? TextEditor;

import { check as checkSkill, cooldownLabel, giveSkill, hiddenInBar, isActive, rollLabel, setShownInBar, statLabel, targetsLabel, useSkill } from '../rules/skills.mjs';
import { concealed, revealedIn, pointsFor, pointsIn, ranksIn, spentIn, textHtml, treesOf } from '../rules/talents.mjs';
import { openTalentViewer } from '../apps/talent-viewer.mjs';
import { attributeTooltip, resourceTooltip, valueShares } from '../rules/stat-breakdown.mjs';
import { effectInfo, outcomeChips, removeEffect, skillEffects } from '../rules/outcomes.mjs';
import { passiveLabels } from '../rules/passives.mjs';
import { copyLevel, levelChoices, setLevel } from '../rules/skill-levels.mjs';
import { hasVariants, variantViews, viewVariant } from '../rules/skill-variants.mjs';
import { aimLabel } from '../rules/aim.mjs';
import * as dialogs from '../helpers/dialogs.mjs';
import { getTables } from '../rules/loot-tables.mjs';

/** The description's field, which is also the name of its editor on the sheet. */
const DESCRIPTION = 'system.biography';

export class DogmaLiterActorSheet extends BaseActorSheet {
  /** @override */
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      classes: ['dogmaliter', 'sheet', 'actor', 'r20-sheet'],
      template: 'systems/dogmaliter/templates/actor/actor-sheet.hbs',
      width: 900,
      height: 760,
      resizable: true,
      submitOnChange: true,
      closeOnSubmit: false,
      tabs: [
        {
          navSelector: '.sheet-tabs',
          contentSelector: '.sheet-body',
          initial: 'main',
        },
      ],
    });
  }

  /* -------------------------------------------- */

  /** @override */
  async getData() {
    const context = await super.getData();
    const actor = this.actor;

    context.system = actor.system;
    // null = no picture yet: the template shows the empty "+" slot instead.
    const isDefault = (src) => actor.constructor.isDefaultImage(src);
    context.portrait = isDefault(actor.img) ? null : actor.img;
    const tokenSrc = actor.prototypeToken?.texture?.src;
    context.token = isDefault(tokenSrc) ? null : tokenSrc;
    // The Attributes page: the groups (main characteristics, attack types,
    // combat), then the rest, each in the order the owner dragged them into. Hovering a row shows
    // what its value is made of: the base, each talent's bonus, effects
    // (module/rules/stat-breakdown.mjs).
    const shares = valueShares(actor);
    // The value field shows what is stored; a skill effect's bonus is shown
    // beside it (module/rules/outcomes.mjs).
    const withTooltip = (attribute) => ({
      ...attribute,
      bonusLabel: attribute.bonus ? `(${attribute.bonus > 0 ? '+' : ''}${attribute.bonus})` : '',
      tooltip: attributeTooltip(actor, attribute, shares),
    });
    const ordered = actor.orderedAttributes;
    context.attributeGroups = Object.entries(CONFIG.DOGMALITER.attributeGroups)
      .map(([key, group]) => ({ key, ...group, rows: ordered[key].map(withTooltip) }))
      .filter((group) => group.rows.length);
    context.attributes = ordered.other.map(withTooltip);
    context.resources = actor.resourceList.map((resource) => ({ ...resource, tooltip: resourceTooltip(actor, resource.key, shares) }));
    context.skillEffects = skillEffects(actor).map(effectInfo);
    // Who sees a resource's bar above the token, and the number on it.
    context.viewerChoices = {
      none: 'DOGMALITER.Sheet.ShowNone',
      owner: 'DOGMALITER.Sheet.ShowOwner',
      all: 'DOGMALITER.Sheet.ShowAll',
    };
    context.inventory = actor.items.contents
      .filter((item) => item.type !== 'skill')
      .sort((a, b) => (a.sort || 0) - (b.sort || 0) || a.name.localeCompare(b.name))
      .map((item) => {
        const quantity = item.system?.quantity;
        return {
          id: item.id,
          name: item.name,
          img: item.img,
          typeLabel: game.i18n.localize(CONFIG.Item.typeLabels?.[item.type] ?? item.type),
          hasQuantity: quantity !== undefined && quantity !== null,
          quantity,
        };
      });
    context.isGM = game.user.isGM;
    // The GM's loot table for this actor: rolled for each of its tokens put on the map (module/rules/containers.mjs).
    if (context.isGM) {
      context.lootTable = actor.getFlag('dogmaliter', 'lootTable') ?? '';
      context.lootTableChoices = Object.fromEntries(
        getTables().map((table) => [table.id, table.name || game.i18n.localize('DOGMALITER.LootTables.Unnamed')])
      );
    }
    context.skills = await Promise.all(
      actor.items.contents
        .filter((item) => item.type === 'skill')
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(async (item) => ({
          id: item.id,
          name: item.name,
          img: item.img,
          kind: isActive(item) ? 'active' : 'passive',
          // A skill with levels: the one it has, and (for the GM) the others to pick.
          level: copyLevel(item)?.name ?? '',
          levels: copyLevel(item) ? levelChoices(item).map((level) => ({ ...level, selected: level.index === copyLevel(item).index })) : [],
          kindLabel: CONFIG.DOGMALITER.skillKinds[isActive(item) ? 'active' : 'passive'].label,
          kindIcon: CONFIG.DOGMALITER.skillKinds[isActive(item) ? 'active' : 'passive'].icon,
          inBar: isActive(item) && !hiddenInBar(item),
          statLabel: statLabel(item),
          targetsLabel: targetsLabel(item),
          aimLabel: aimLabel(item),
          tags: item.system.tags ?? [],
          tagKey: (item.system.tags ?? []).map((tag) => tag.trim().toLowerCase()).join('|'),
          search: [item.name, (item.system.tags ?? []).join(' '), item.system.description ?? ''].join(' ').replace(/<[^>]+>/g, ' '),
          roll: rollLabel(item),
          cooldownLabel: cooldownLabel(item),
          outcomes: outcomeChips(item),
          passives: passiveLabels(item),
          ...checkSkill(actor, item),
          // With variants: their names (the chips above are the first one's); Use asks which.
          variantList: isActive(item) && hasVariants(item) ? variantViews(item).map((view) => viewVariant(view).name).join(' / ') : '',
          description: await TextEditorImpl.enrichHTML(item.system.description ?? '', { relativeTo: item }),
        }))
    );
    // The Skills page's tag filter: every tag the actor's skills have.
    context.skillTags = [...new Set(context.skills.flatMap((skill) => skill.tags.map((tag) => tag.trim().toLowerCase())))]
      .sort()
      .map((tag) => ({ tag, selected: tag === this._skillTag }));
    context.skillSearch = this._skillSearch ?? '';
    context.skillKind = this._skillKind ?? '';
    context.skillKinds = Object.entries(CONFIG.DOGMALITER.skillKinds).map(([key, kind]) => ({ key, label: kind.label, selected: key === this._skillKind }));
    // The Talents page: the trees the GM gave this actor.
    const trees = treesOf(actor);
    context.talentTrees = trees.map((tree) => {
      const ranks = ranksIn(actor, tree.id);
      const hidden = concealed(tree, ranks, revealedIn(actor, tree.id), actor);
      const visible = tree.nodes.filter((node) => !hidden.has(node.id));
      return {
        id: tree.id,
        name: tree.name,
        description: textHtml(tree.description),
        own: tree.pool === 'own',
        points: pointsFor(actor, tree),
        spent: spentIn(actor, tree.id),
        learnt: visible.filter((node) => (ranks[node.id] ?? 0) > 0).length,
        total: visible.length,
      };
    });
    // The left side: the resources switched on, who plays it, the pages.
    context.activeResources = context.resources.filter((resource) => resource.enabled);
    context.owners = game.users.filter((user) => !user.isGM && actor.testUserPermission(user, 'OWNER')).map((user) => user.name).join(', ');
    const attributeCount = context.attributeGroups.reduce((sum, group) => sum + group.rows.length, 0) + context.attributes.length;
    context.pages = [
      { id: 'main', icon: 'fas fa-id-card', label: 'DOGMALITER.Sheet.TabMain', count: 0 },
      { id: 'resources', icon: 'fas fa-heart-pulse', label: 'DOGMALITER.Sheet.TabResources', count: context.activeResources.length },
      { id: 'attributes', icon: 'fas fa-list-ol', label: 'DOGMALITER.Sheet.TabAttributes', count: attributeCount },
      { id: 'inventory', icon: 'fas fa-box-open', label: 'DOGMALITER.Sheet.TabInventory', count: context.inventory.length },
      { id: 'skills', icon: 'fas fa-book', label: 'DOGMALITER.Sheet.TabSkills', count: context.skills.length },
      { id: 'talents', icon: 'fas fa-sitemap', label: 'DOGMALITER.Sheet.TabTalents', count: trees.length },
    ];
    context.talentPoints = pointsIn(actor, 'shared');
    context.talentShared = trees.some((tree) => tree.pool !== 'own');
    context.editable = this.isEditable;
    // What the description looks like to someone who cannot edit it: links,
    // inline rolls and the like turned into their live form.
    context.enrichedDescription = await TextEditorImpl.enrichHTML(actor.system.biography ?? '', {
      secrets: actor.isOwner,
      rollData: actor.getRollData(),
      relativeTo: actor,
    });

    return context;
  }

  /* -------------------------------------------- */
  /*  The description editor                      */
  /* -------------------------------------------- */

  // The editor is always open, like a Word page - no pencil to click first.
  // Its content is saved by the save button in its toolbar (or Ctrl+S), by any
  // other field on the sheet saving (the whole form goes up together), and on
  // closing the sheet.
  //
  // The one hazard of an always-open editor is a re-render that nobody on
  // this sheet asked for - another player changing this actor, a token bar
  // moving - which would rebuild the editor and throw away what is being
  // typed. So while the editor holds unsaved text, those re-renders are
  // skipped; the next save brings the sheet up to date.

  /** The description as the editor currently has it, or null if the editor is not running. */
  _editorHtml() {
    const view = this.editors?.[DESCRIPTION]?.instance?.view;
    return view ? ProseMirror.dom.serializeString(view.state.doc.content) : null;
  }

  /** Does the editor hold text that has not been saved yet? */
  _hasUnsavedDescription() {
    const html = this._editorHtml();
    return html !== null && html !== this._savedDescription;
  }

  /** @override - remember what the editor started with, as the editor itself writes it. */
  async activateEditor(name, options = {}, initialContent = '') {
    const instance = await super.activateEditor(name, options, initialContent);
    if (name === DESCRIPTION) this._savedDescription = this._editorHtml();
    return instance;
  }

  /** @override - anything submitted includes the editor, so after this it has nothing unsaved. */
  async _updateObject(event, formData) {
    const html = this._editorHtml();
    if (html !== null) this._savedDescription = html;
    return super._updateObject(event, formData);
  }

  /** @override */
  async _render(force = false, options = {}) {
    const rendered = this._state === this.constructor.RENDER_STATES.RENDERED;
    if (!force && rendered && this._hasUnsavedDescription()) return;
    return super._render(force, options);
  }

  /* -------------------------------------------- */

  /** @override */
  activateListeners(html) {
    super.activateListeners(html);
    // Anyone who can see the sheet may open an item to read it.
    html.on('click', '[data-action="item-open"]', this._onItemOpen.bind(this));
    // The resources at a glance on the left: a click opens their page.
    html.on('click', '[data-action="tab-resources"]', (event) => {
      event.preventDefault();
      this._tabs?.[0]?.activate('resources', { triggerCallback: true });
    });
    // Anyone who can see the sheet may look at its talent trees (only an owner learns).
    html.on('click', '[data-action="talents-open"]', (event) => {
      event.preventDefault();
      openTalentViewer(this.actor, event.currentTarget.dataset.treeId || null);
    });
    // The Skills page's search and tag filter: anyone who can see the sheet;
    // they only hide rows, nothing is saved.
    html.on('input', '[data-skill-search]', (event) => {
      this._skillSearch = event.currentTarget.value;
      this._filterSkills(html);
    });
    html.on('change', '[data-skill-tag]', (event) => {
      event.stopPropagation();
      this._skillTag = event.currentTarget.value;
      this._filterSkills(html);
    });
    html.on('change', '[data-skill-kind]', (event) => {
      event.stopPropagation();
      this._skillKind = event.currentTarget.value;
      this._filterSkills(html);
    });
    this._filterSkills(html);
    if (!this.isEditable) return;

    html.on('click', '[data-action="attribute-add"]', this._onAttributeAdd.bind(this));
    html.on('click', '[data-action="attribute-delete"]', this._onAttributeDelete.bind(this));
    html.on('click', '[data-action="token-from-portrait"]', this._onTokenFromPortrait.bind(this));
    html.on('click', '[data-action="image-pick"]', this._onImagePick.bind(this));
    html.on('click', '[data-action="image-remove"]', this._onImageRemove.bind(this));
    html.on('click', '[data-action="item-send"]', this._onItemSend.bind(this));
    html.on('click', '[data-action="item-delete"]', this._onItemDelete.bind(this));
    html.on('click', '[data-action="skill-use"]', this._onSkillUse.bind(this));
    html.on('click', '[data-action="skill-bar"]', this._onSkillBar.bind(this));
    html.on('change', 'select[data-action="skill-level"]', this._onSkillLevel.bind(this));
    html.on('click', '[data-action="effect-remove"]', this._onEffectRemove.bind(this));
    html.on('click', '[data-action="stat-roll"]', this._onStatRoll.bind(this));
    html.on('click', '[data-action="reaction-roll"]', this._onReactionRoll.bind(this));
    this._activateAttributeDrag(html[0] ?? html);

    // A row that was just added gets the cursor in its name field. Done here,
    // after the re-render the new row caused, because before it the row is
    // not in the page yet.
    if (this._focusAttribute) {
      html.find(`[name="system.attributes.${this._focusAttribute}.name"]`).trigger('focus');
      this._focusAttribute = null;
    }
  }

  /**
   * Add an empty attribute row. Whatever was being typed in another row has
   * already been saved: leaving a field to click the button fires its
   * `change`, and the sheet submits on change.
   * @param {Event} event
   */
  async _onAttributeAdd(event) {
    event.preventDefault();
    // The id is picked here, before the update, so it is already known when
    // the re-render lands - however quickly that happens.
    const id = foundry.utils.randomID();
    this._focusAttribute = id;
    await this.actor.addAttribute({ id });
  }

  /**
   * Attribute rows move by dragging their grip, within their own group
   * (main characteristics / the rest - the main ones stay on top). Only the
   * order changes (`actor.setAttributeOrder`), nothing else. The events stop
   * here, so the sheet's own drop (items, skills) never sees them.
   * @param {HTMLElement} root
   */
  _activateAttributeDrag(root) {
    const TYPE = 'application/x-dogmaliter-attribute';
    let dragged = null;
    const clear = () => root.querySelectorAll('.r20-attr-row.is-drop-before, .r20-attr-row.is-drop-after')
      .forEach((row) => row.classList.remove('is-drop-before', 'is-drop-after'));
    const targetOf = (event) => {
      const row = event.target.closest?.('.r20-attr-row[data-attribute-id]');
      if (!row || !dragged || row === dragged || row.parentElement !== dragged.parentElement) return null;
      const box = row.getBoundingClientRect();
      return { row, after: event.clientY > box.top + box.height / 2 };
    };

    root.querySelectorAll('[data-attribute-grip]').forEach((grip) => {
      grip.addEventListener('dragstart', (event) => {
        event.stopPropagation();
        dragged = grip.closest('.r20-attr-row');
        dragged.classList.add('is-dragging');
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData(TYPE, dragged.dataset.attributeId);
        event.dataTransfer.setDragImage(dragged, 16, 16);
      });
      grip.addEventListener('dragend', () => {
        dragged?.classList.remove('is-dragging');
        dragged = null;
        clear();
      });
    });

    root.querySelectorAll('.r20-attr-list').forEach((list) => {
      list.addEventListener('dragover', (event) => {
        if (!dragged) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'move';
        clear();
        const target = targetOf(event);
        target?.row.classList.add(target.after ? 'is-drop-after' : 'is-drop-before');
      });
      list.addEventListener('drop', (event) => {
        if (!dragged) return;
        event.preventDefault();
        event.stopPropagation();
        const target = targetOf(event);
        clear();
        if (!target) return;
        target.row.parentElement.insertBefore(dragged, target.after ? target.row.nextSibling : target.row);
        const ids = [...root.querySelectorAll('.r20-attr-row[data-attribute-id]')].map((row) => row.dataset.attributeId);
        this.actor.setAttributeOrder(ids);
      });
    });
  }

  /**
   * Delete one attribute row.
   * @param {Event} event
   */
  async _onAttributeDelete(event) {
    event.preventDefault();
    const id = event.currentTarget.closest('[data-attribute-id]')?.dataset.attributeId;
    if (id) await this.actor.removeAttribute(id);
  }

  /**
   * The empty "+" slot: pick a file for it. (A picture that is already there
   * is changed by clicking it - Foundry's own `data-edit`; the empty slot has
   * no picture to click, so it opens the file picker itself.)
   * @param {Event} event
   */
  _onImagePick(event) {
    event.preventDefault();
    const field = event.currentTarget.dataset.field;
    const Picker = foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;
    new Picker({
      type: 'image',
      current: '',
      callback: (path) => this.actor.update({ [field]: path }),
    }).render(true);
  }

  /**
   * Remove a picture. "Removed" means back to Foundry's default for an actor
   * with no picture - the field cannot be empty - which the sheet shows as
   * the empty "+" slot again.
   * @param {Event} event
   */
  async _onImageRemove(event) {
    event.preventDefault();
    const field = event.currentTarget.dataset.field;
    const defaults = this.actor.constructor.getDefaultArtwork?.(this.actor.toObject()) ?? {};
    const fallback = field === 'img' ? defaults.img : defaults.texture?.src;
    await this.actor.update({ [field]: fallback ?? CONST.DEFAULT_TOKEN });
  }

  /**
   * Use the portrait as the token image, as Roll20's "use the character's
   * avatar" does.
   * @param {Event} event
   */
  async _onTokenFromPortrait(event) {
    event.preventDefault();
    await this.actor.update({ 'prototypeToken.texture.src': this.actor.img });
  }

  /**
   * The stat check (module/rolls/system-macros.mjs) for this actor. A token's
   * sheet speaks as that token; a character's sheet as its token on the
   * scene, if it has one.
   * @param {Event} event
   */
  _onStatRoll(event) {
    event.preventDefault();
    game.dogmaliter.rollStat({ actor: this.actor, token: this.token?.object ?? null });
  }

  /**
   * The reaction - block or dodge - for this actor, speaking as for the stat check.
   * @param {Event} event
   */
  _onReactionRoll(event) {
    event.preventDefault();
    game.dogmaliter.rollReaction({ actor: this.actor, token: this.token?.object ?? null });
  }

  /* -------------------------------------------- */
  /*  Inventory                                   */
  /* -------------------------------------------- */

  /**
   * Hide the skills that do not match the Skills page's search and tag.
   * @param {jQuery} html
   */
  _filterSkills(html) {
    const wanted = (this._skillSearch ?? '').trim().toLowerCase();
    const tag = this._skillTag ?? '';
    const kind = this._skillKind ?? '';
    for (const row of html[0].querySelectorAll('.r20-skill[data-search-text]')) {
      const wrongTag = !!tag && !row.dataset.tags.split('|').includes(tag);
      const wrongKind = !!kind && row.dataset.kind !== kind;
      row.hidden = wrongTag || wrongKind || (!!wanted && !row.dataset.searchText.toLowerCase().includes(wanted));
    }
  }

  /**
   * Use a skill: check its requirements, pay its cost, post it to chat.
   * @param {Event} event
   */
  async _onSkillUse(event) {
    event.preventDefault();
    const item = this._inventoryItem(event);
    if (item) await useSkill(this.actor, item);
  }

  /**
   * Show an active skill on the bar of skills bottom left, or take it off.
   * @param {Event} event
   */
  /** The GM sets the level a skill is at (its select). */
  async _onSkillLevel(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!game.user.isGM) return;
    const item = this.actor.items.get(event.currentTarget.closest('[data-item-id]')?.dataset.itemId);
    if (item) await setLevel(item, event.currentTarget.value);
  }

  async _onSkillBar(event) {
    event.preventDefault();
    const item = this._inventoryItem(event);
    if (item && isActive(item)) await setShownInBar(item, hiddenInBar(item));
  }

  /**
   * End a skill effect before its turns run out.
   * @param {Event} event
   */
  async _onEffectRemove(event) {
    event.preventDefault();
    const id = event.currentTarget.closest('[data-effect-id]')?.dataset.effectId;
    if (id) await removeEffect(this.actor, id);
  }

  /**
   * @override - a skill dropped from elsewhere (the compendium, the GM panel)
   * is given the way the panel gives it: once, and remembering its source, so
   * changes to it reach this copy.
   */
  async _onDropItem(event, data) {
    if (!this.actor.isOwner) return false;
    const ItemImpl = getDocumentClass('Item');
    const item = await ItemImpl.fromDropData(data);
    if (item?.type !== 'skill' || item.parent === this.actor) return super._onDropItem(event, data);
    return giveSkill(this.actor, item);
  }

  /**
   * The item an inventory button belongs to.
   * @param {Event} event
   * @returns {Item|undefined}
   */
  _inventoryItem(event) {
    const id = event.currentTarget.closest('[data-item-id]')?.dataset.itemId;
    return this.actor.items.get(id);
  }

  /**
   * Open the item's own sheet.
   * @param {Event} event
   */
  _onItemOpen(event) {
    event.preventDefault();
    this._inventoryItem(event)?.sheet.render(true);
  }

  /**
   * Send the item to the external inventory. The sending itself is done by
   * whoever listens to the `dogmaliter.sendItem` hook - a module, say. A
   * listener that handles it returns `false`, which stops the hook; if
   * nobody does, the player is told sending is not set up yet.
   *
   *   Hooks.on('dogmaliter.sendItem', (item, actor) => { ...; return false; });
   *
   * @param {Event} event
   */
  _onItemSend(event) {
    event.preventDefault();
    const item = this._inventoryItem(event);
    if (!item) return;
    const handled = Hooks.call('dogmaliter.sendItem', item, this.actor) === false;
    if (!handled) ui.notifications.info(game.i18n.localize('DOGMALITER.Sheet.SendNotConnected'));
  }

  /**
   * Delete the item, after asking.
   * @param {Event} event
   */
  async _onItemDelete(event) {
    event.preventDefault();
    const item = this._inventoryItem(event);
    if (!item) return;
    const confirmed = await dialogs.confirm({
      window: { title: game.i18n.localize('DOGMALITER.Sheet.DeleteItem') },
      content: `<p>${game.i18n.format('DOGMALITER.Sheet.DeleteItemConfirm', {
        name: foundry.utils.escapeHTML(item.name),
      })}</p>`,
    });
    if (confirmed) await item.delete();
  }
}
