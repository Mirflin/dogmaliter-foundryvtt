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
import * as dialogs from '../helpers/dialogs.mjs';

/** Office 37: is the actor an anomaly (a person with powers) rather than an office worker? */
export function isAnomaly(actor) {
  return actor?.getFlag?.('dogmaliter', 'profile') === 'anomaly';
}

export function setAnomaly(actor, anomaly) {
  return actor.setFlag('dogmaliter', 'profile', anomaly ? 'anomaly' : 'staff');
}

/**
 * A ragged burn hole: a closed shape round the middle of a 200x200 box,
 * its radius wobbling at several scales (gentle lobes, smaller bites, a
 * fine tear) - near round overall, so the burn eats the page evenly through
 * its whole time. Returns the SVG (a data URL), its radius at an angle as a share of
 * the box (`at`), and the smallest such share (`min`).
 */
function burnBlob() {
  const waves = [];
  const wave = (k, from, to) => waves.push({ k, a: from + Math.random() * (to - from), p: Math.random() * Math.PI * 2 });
  for (let k = 2; k <= 5; k++) wave(k, 1.5, 4);
  for (let k = 6; k <= 14; k++) wave(k, 0.7, 1.8);
  for (let k = 17; k <= 61; k += 4) wave(k, 0.3, 0.9);
  const points = 360;
  const jitter = Array.from({ length: points }, () => (Math.random() - 0.5) * 1.6);
  const radius = (angle) => 62 + waves.reduce((sum, w) => sum + w.a * Math.sin(w.k * angle + w.p), 0);
  const path = [];
  let min = Infinity;
  for (let i = 0; i < points; i++) {
    const angle = (i / points) * Math.PI * 2;
    const r = Math.min(96, Math.max(22, radius(angle) + jitter[i]));
    min = Math.min(min, r);
    path.push(`${(100 + Math.cos(angle) * r).toFixed(1)} ${(100 + Math.sin(angle) * r).toFixed(1)}`);
  }
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 200'><path d='M${path.join('L')}Z'/></svg>`;
  return {
    url: `data:image/svg+xml,${encodeURIComponent(svg)}`,
    at: (angle) => Math.min(96, Math.max(22, radius(angle))) / 200,
    min: min / 200,
  };
}

/** The description's field, which is also the name of its editor on the sheet. */
const DESCRIPTION = 'system.biography';

export class DogmaLiterActorSheet extends BaseActorSheet {
  /** @override */
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      classes: ['dogmaliter', 'sheet', 'actor', 'r20-sheet'],
      template: 'systems/dogmaliter/templates/actor/actor-sheet.hbs',
      width: 900,
      // The clipboard (Office 37's look) takes a little height for its clip.
      height: 800,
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
    context.skills = await Promise.all(
      actor.items.contents
        .filter((item) => item.type === 'skill')
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(async (item) => ({
          id: item.id,
          name: item.name,
          img: item.img,
          kind: isActive(item) ? 'active' : 'passive',
          kindLabel: CONFIG.DOGMALITER.skillKinds[isActive(item) ? 'active' : 'passive'].label,
          kindIcon: CONFIG.DOGMALITER.skillKinds[isActive(item) ? 'active' : 'passive'].icon,
          inBar: isActive(item) && !hiddenInBar(item),
          statLabel: statLabel(item),
          targetsLabel: targetsLabel(item),
          tags: item.system.tags ?? [],
          tagKey: (item.system.tags ?? []).map((tag) => tag.trim().toLowerCase()).join('|'),
          search: [item.name, (item.system.tags ?? []).join(' '), item.system.description ?? ''].join(' ').replace(/<[^>]+>/g, ' '),
          roll: rollLabel(item),
          cooldownLabel: cooldownLabel(item),
          outcomes: outcomeChips(item),
          passives: passiveLabels(item),
          ...checkSkill(actor, item),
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
    // Office 37: an office worker's clipboard, or an anomaly's case file (the GM decides).
    context.isAnomaly = isAnomaly(actor);
    context.canSetProfile = game.user.isGM;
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
    await super._render(force, options);
    this._applyProfile();
  }

  /** The window as the actor's file: the anomaly's look and the stamp's word. */
  _applyProfile() {
    const root = this.element?.[0];
    if (!root) return;
    const anomaly = isAnomaly(this.actor);
    root.classList.toggle('dl-anomaly', anomaly);
    const stamp = game.i18n.localize(anomaly ? 'DOGMALITER.Sheet.StampAnomaly' : 'DOGMALITER.Sheet.StampStaff');
    root.style.setProperty('--dl-stamp', JSON.stringify(stamp));
  }

  /* -------------------------------------------- */
  /*  Turning the pages                           */
  /* -------------------------------------------- */

  /** @override - a page change turns the file's page over. */
  _onChangeTab(event, tabs, active) {
    super._onChangeTab?.(event, tabs, active);
    const previous = this._dlPage;
    this._dlPage = active;
    if (previous && previous !== active) this._turnPage(previous, active);
  }

  /**
   * A page turned over. Copies of the pages do the moving (no names, inert)
   * over the page area and are gone when it is over.
   *   An office worker's clipboard: forward, the old page curls up from the
   *   bottom and rolls away over the clip, showing the new one under it;
   *   back, the new page unrolls down over the old one.
   *   An anomaly's file: the old page catches fire at its bottom edge and
   *   burns away, sparks and ash rising; the new one is under it.
   */
  _turnPage(from, to) {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const form = this.element?.[0]?.querySelector('form.r20');
    const body = form?.querySelector('.r20-body');
    const oldPage = body?.querySelector(`.tab[data-tab="${from}"]`);
    const newPage = body?.querySelector(`.tab[data-tab="${to}"]`);
    if (!oldPage || !newPage) return;
    form.querySelectorAll('.dl-leaf').forEach((leaf) => leaf.remove());
    clearTimeout(this._dlLeafTimer);

    const order = [...form.querySelectorAll('.r20-nav-item[data-tab]')].map((item) => item.dataset.tab);
    const forward = order.indexOf(to) > order.indexOf(from);
    const burn = isAnomaly(this.actor);
    const box = { left: body.offsetLeft, top: body.offsetTop, width: body.clientWidth, height: body.clientHeight };
    const scroll = body.scrollTop;
    const div = (className, parent) => {
      const el = document.createElement('div');
      el.className = className;
      parent?.append(el);
      return el;
    };
    const leafOf = (page, kind) => {
      const leaf = div(`dl-leaf dl-leaf--${kind}`);
      leaf.inert = true;
      leaf.setAttribute('aria-hidden', 'true');
      Object.assign(leaf.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
      // Two layers: each can be cut by its own burn hole (an anomaly's page burns from two places).
      const sheet = div('dl-leaf-sheet', div('dl-leaf-page', leaf));
      const copy = page.cloneNode(true);
      copy.classList.add('active');
      copy.removeAttribute('data-tab');
      copy.removeAttribute('data-group');
      copy.style.marginTop = `-${scroll}px`;
      for (const el of copy.querySelectorAll('[name], [id]')) {
        el.removeAttribute('name');
        el.removeAttribute('id');
      }
      sheet.append(copy);
      return leaf;
    };

    let leaves;
    let lasts;
    if (burn) {
      const leaf = leafOf(oldPage, 'burn');
      this._igniteLeaf(leaf, box, div);
      leaves = [leaf];
      lasts = 1900;
    } else {
      leaves = forward ? [leafOf(oldPage, 'out')] : [leafOf(oldPage, 'under'), leafOf(newPage, 'in')];
      for (const leaf of leaves) if (!leaf.classList.contains('dl-leaf--under')) div('dl-leaf-roll', leaf);
      lasts = 1350;
    }
    form.append(...leaves);
    this._dlLeafTimer = setTimeout(() => leaves.forEach((leaf) => leaf.remove()), lasts);
  }

  /**
   * The burning page's fire. It catches in two places - along the bottom
   * edge, then a moment later at one side - and the two holes grow into
   * each other. Each hole is a ragged blob drawn here (burnBlob), so the
   * burning edge is known exactly: sparks, ash and smoke are born on it. The CSS draws the holes, rims, scorch and glow from
   * --dl-blob1.., --dl-bx1.., --dl-bmax1...
   */
  _igniteLeaf(leaf, box, div) {
    const { width: w, height: h } = box;
    const fires = [
      { x: w * (0.25 + Math.random() * 0.5), y: h * 0.97, start: 0 },
      { x: Math.random() < 0.5 ? w * 0.04 : w * 0.96, y: h * (0.3 + Math.random() * 0.4), start: 0.15, part: 0.5 },
    ];
    fires.forEach((fire, i) => {
      fire.blob = burnBlob();
      // Grown to its full size the first blob covers nearly all the page (the
      // last scrap in a far corner goes out with the CSS's fade); the second
      // goes only part of the way.
      const reach = Math.max(...[[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => Math.hypot(x - fire.x, y - fire.y)));
      fire.max = (reach / fire.blob.min) * (fire.part ?? 0.9);
      leaf.style.setProperty(`--dl-blob${i + 1}`, `url("${fire.blob.url}")`);
      leaf.style.setProperty(`--dl-bx${i + 1}`, `${fire.x}px`);
      leaf.style.setProperty(`--dl-by${i + 1}`, `${fire.y}px`);
      leaf.style.setProperty(`--dl-bmax${i + 1}`, `${fire.max}px`);
    });
    // The rims: each layer cut by both holes, so a rim never lies over the other hole.
    const cut = (parent) => div('dl-burn-cut2', div('dl-burn-cut1', parent));
    const scorch = cut(div('dl-leaf-scorch-wrap', leaf));
    div('dl-leaf-scorch is-1', scorch);
    div('dl-leaf-scorch is-2', scorch);
    const rims = cut(div('dl-leaf-edge-wrap', leaf));
    for (const n of [1, 2]) div(`dl-leaf-char is-${n}`, rims);
    for (const n of [1, 2]) div(`dl-leaf-hot is-${n}`, rims);
    const fx = div('dl-leaf-sparks', leaf);

    // The burn's easing, as in the CSS (dl-burn: 1 s, cubic-bezier(.45, 0, .55, 1)
    // - close to smoothstep); the second fire runs from 15% of it.
    const time = 1;
    const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
    const sizeAt = (fire, t) => fire.max * smooth((t - fire.start) / (1 - fire.start));
    const inside = (fire, x, y, t) => {
      const size = sizeAt(fire, t);
      if (size <= 0) return false;
      const angle = Math.atan2(y - fire.y, x - fire.x);
      return Math.hypot(x - fire.x, y - fire.y) < fire.blob.at(angle) * size;
    };
    const onEdge = (t) => {
      for (let tries = 0; tries < 12; tries++) {
        const fire = Math.random() < 0.65 ? fires[0] : fires[1];
        const size = sizeAt(fire, t);
        if (size < 6) continue;
        const angle = Math.random() * Math.PI * 2;
        const r = fire.blob.at(angle) * size;
        const x = fire.x + Math.cos(angle) * r;
        const y = fire.y + Math.sin(angle) * r;
        const other = fire === fires[0] ? fires[1] : fires[0];
        if (x > 2 && x < w - 2 && y > 2 && y < h - 2 && !inside(other, x, y, t)) return { x, y };
      }
      return null;
    };
    const rnd = (from, to) => from + Math.random() * (to - from);
    const spawn = (count, kind, from, to, make) => {
      for (let i = 0; i < count; i++) {
        const delay = rnd(from, to) * time;
        const at = onEdge(delay / time);
        if (!at) continue;
        const el = div(`dl-fx dl-fx--${kind}`, fx);
        el.style.left = `${at.x}px`;
        el.style.top = `${at.y}px`;
        el.style.animationDelay = `${delay.toFixed(3)}s`;
        for (const [key, value] of Object.entries(make())) {
          if (key === 'duration') el.style.animationDuration = `${value.toFixed(3)}s`;
          else el.style.setProperty(`--dl-${key}`, value);
        }
      }
    };
    // Sparks: white, inked round; fly up fast.
    spawn(36, 'spark', 0.05, 0.95, () => ({ duration: rnd(0.45, 0.8), size: `${rnd(1.5, 3.5)}px`, dx: `${rnd(-30, 30)}px`, rise: `${-rnd(50, 140)}px` }));
    // Ash: dark flakes, tumbling as they drift up.
    spawn(24, 'ash', 0.15, 0.95, () => ({ duration: rnd(0.8, 1.1), size: `${rnd(3, 8)}px`, dx: `${rnd(-50, 50)}px`, rise: `${-rnd(40, 110)}px`, spin: `${rnd(-720, 720)}deg` }));
    // Smoke: soft puffs that swell and thin out.
    spawn(12, 'smoke', 0.1, 0.6, () => ({ duration: rnd(0.8, 1.1), size: `${rnd(40, 90)}px`, dx: `${rnd(-25, 25)}px`, rise: `${-rnd(50, 110)}px` }));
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
    // The page the sheet opens on (or comes back to after a redraw).
    this._dlPage = this._tabs?.[0]?.active ?? this._dlPage;
    // Office worker or anomaly: the GM's call.
    if (game.user.isGM) html.on('click', '[data-action="profile-toggle"]', (event) => {
      event.preventDefault();
      setAnomaly(this.actor, !isAnomaly(this.actor));
    });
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
