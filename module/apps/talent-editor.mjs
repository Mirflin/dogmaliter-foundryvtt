/**
 * The talent tree editor (GM only): one tree drawn on a canvas
 * (module/apps/talent-canvas.mjs), its settings and the selected talent or
 * connection in an inspector on the right.
 *
 *   double-click empty space   new talent there
 *   drag a talent              move it (snaps to the grid while it is on; Alt: free)
 *   right-click a talent       start a connection from it (as "Connect")
 *   "Connect" mode             click a talent, then the next: a connection
 *                              between them (again: removes it); it chains on
 *                              from the last one, Esc ends it
 *   Del                        delete the selected talent / connection
 *   Ctrl+D                     duplicate the selected talent
 *   drag the inspector's edge  make it wider / narrower (remembered per user)
 *
 * The tree is edited as a draft and written to the world (the `talentTrees`
 * setting, module/rules/talents.mjs) by "Save". Closing with unsaved changes
 * asks first.
 */

import {
  BONUS_FIELDS, HIDDEN_MODES, KINDS, LINK_DASHES, LINK_STYLES, PARENT_MODES, SHAPES, blankBonus, cleanLink, blankNode, blankOption, blankRank, blankTree, cleanNode, cleanTree,
  exportTree, getTree, rewardLabels, saveTree,
} from '../rules/talents.mjs';
import { TalentCanvas } from './talent-canvas.mjs';
import { allSkills } from '../rules/skills.mjs';
import { levelChoices } from '../rules/skill-levels.mjs';
import { attributeNames } from './skill-editor.mjs';
import { playSound } from '../audio/triggers.mjs';
import { pickSkill } from './talent-pickers.mjs';
import * as dialogs from '../helpers/dialogs.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const renderTemplateImpl = foundry.applications?.handlebars?.renderTemplate ?? globalThis.renderTemplate;
const Picker = () => foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;
const fromUuidImpl = foundry.utils.fromUuid ?? globalThis.fromUuid;

const TEMPLATES = 'systems/dogmaliter/templates/apps/talents';
const GRID = 20;

/** Fields whose change shows on the canvas. */
const VISUAL = new Set(['name', 'icon', 'kind', 'shape', 'size', 'color', 'hidden', 'maxRank', 'accent', 'lineColor', 'img', 'bgColor', 'style', 'minRank',
  'dash', 'width', 'arrow', 'label']);

/** The inspector's width: remembered per user and browser. */
const INSPECTOR_KEY = 'dogmaliter.talentInspectorWidth';
const INSPECTOR_MIN = 300;
function inspectorWidth() {
  try {
    return Math.max(INSPECTOR_MIN, Number(localStorage.getItem(INSPECTOR_KEY)) || 420);
  } catch {
    return 420;
  }
}

export class DogmaLiterTalentEditor extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(options = {}) {
    const tree = (options.treeId && getTree(options.treeId)) || blankTree();
    super({ ...options, id: `dogmaliter-talent-editor-${tree.id}` });
    this.#draft = tree;
    this.#isNew = !options.treeId || !getTree(options.treeId);
    this.#dirty = this.#isNew;
  }

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ['dogmaliter', 'dl-panel', 'dl-talent-editor'],
    window: { title: 'DOGMALITER.Talents.EditorTitle', icon: 'fa-solid fa-sitemap', resizable: true },
    position: { width: 1200, height: 780 },
    actions: {
      addNode: DogmaLiterTalentEditor.#onAddNode,
      connectMode: DogmaLiterTalentEditor.#onConnectMode,
      snapToggle: DogmaLiterTalentEditor.#onSnapToggle,
      zoomIn: DogmaLiterTalentEditor.#onZoomIn,
      zoomOut: DogmaLiterTalentEditor.#onZoomOut,
      fit: DogmaLiterTalentEditor.#onFit,
      treeSettings: DogmaLiterTalentEditor.#onTreeSettings,
      save: DogmaLiterTalentEditor.#onSave,
      exportTree: DogmaLiterTalentEditor.#onExport,
      deleteSelected: DogmaLiterTalentEditor.#onDeleteSelected,
      duplicateNode: DogmaLiterTalentEditor.#onDuplicateNode,
      linkReverse: DogmaLiterTalentEditor.#onLinkReverse,
      linkSelect: DogmaLiterTalentEditor.#onLinkSelect,
      linkRemove: DogmaLiterTalentEditor.#onLinkRemove,
      nodeSelect: DogmaLiterTalentEditor.#onNodeSelect,
      excludeRemove: DogmaLiterTalentEditor.#onExcludeRemove,
      imgPick: DogmaLiterTalentEditor.#onImgPick,
      iconPick: DogmaLiterTalentEditor.#onIconPick,
      soundPick: DogmaLiterTalentEditor.#onSoundPick,
      soundTest: DogmaLiterTalentEditor.#onSoundTest,
      reqAdd: DogmaLiterTalentEditor.#onReqAdd,
      reqRemove: DogmaLiterTalentEditor.#onReqRemove,
      bonusAdd: DogmaLiterTalentEditor.#onBonusAdd,
      bonusRemove: DogmaLiterTalentEditor.#onBonusRemove,
      skillAdd: DogmaLiterTalentEditor.#onSkillAdd,
      skillLibrary: () => game.dogmaliter.skillLibrary.open(),
      skillRemove: DogmaLiterTalentEditor.#onSkillRemove,
      skillOpen: DogmaLiterTalentEditor.#onSkillOpen,
      rankCopy: DogmaLiterTalentEditor.#onRankCopy,
      optionAdd: DogmaLiterTalentEditor.#onOptionAdd,
      optionRemove: DogmaLiterTalentEditor.#onOptionRemove,
      actorsAll: DogmaLiterTalentEditor.#onActorsAll,
      colorReset: DogmaLiterTalentEditor.#onColorReset,
    },
  };

  /** @override */
  static PARTS = {
    main: { template: `${TEMPLATES}/editor.hbs` },
  };

  /** The tree being edited. */
  #draft;
  #isNew = false;
  #dirty = false;
  /** The assigned actors were changed here: save them (else keep what the GM panel set meanwhile). */
  #actorsTouched = false;
  /** {type: 'tree' | 'node' | 'link', id} */
  #selected = { type: 'tree', id: null };
  #connect = false;
  #connectFrom = null;
  #snap = true;
  #view = null;
  /** @type {TalentCanvas|null} */
  #canvas = null;
  /** A click on empty space waits to see whether it is a double-click. */
  #clickTimer = null;
  /** The compendium's skills, for the reward pickers: [{uuid, name, img}]. */
  #skills = null;

  /** @override */
  get title() {
    return `${game.i18n.localize('DOGMALITER.Talents.EditorTitle')}: ${this.#draft?.name ?? ''}`;
  }

  /** The tree being edited (a live draft). */
  get draft() {
    return this.#draft;
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    return Object.assign(context, { connect: this.#connect, snap: this.#snap, dirty: this.#dirty });
  }

  /** @override */
  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    // Inspector fields: the draft follows them.
    this.element.addEventListener('input', (event) => this.#onField(event));
    this.element.addEventListener('change', (event) => this.#onField(event));
    // A skill dragged from the library or the compendium onto a rank.
    this.element.addEventListener('dragover', (event) => {
      if (event.target.closest?.('[data-reward-drop]')) event.preventDefault();
    });
    this.element.addEventListener('drop', (event) => this.#onDrop(event));
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender?.(context, options);
    const stage = this.element.querySelector('[data-stage]');
    this.#canvas = new TalentCanvas(stage, {
      editable: true,
      view: this.#view,
      snap: () => (this.#snap ? GRID : 0),
      onView: (view) => {
        this.#view = view;
        const zoom = this.element.querySelector('[data-zoom]');
        if (zoom) zoom.textContent = `${Math.round(view.zoom * 100)}%`;
      },
      onNodeClick: (id) => this.#nodeClicked(id),
      onNodeContext: (id) => {
        this.#setConnect(true);
        this.#connectFrom = id;
        this.#draw();
      },
      onLinkClick: (id) => this.#select('link', id),
      onBackgroundClick: () => {
        // A click on empty space ends the chain of connections - unless it
        // is the first half of a double-click, which adds a connected talent.
        clearTimeout(this.#clickTimer);
        this.#clickTimer = setTimeout(() => {
          if (this.#connect && this.#connectFrom) {
            this.#connectFrom = null;
            this.#draw();
          } else if (!this.#connect && this.#selected.type !== 'tree') this.#select('tree');
        }, 320);
      },
      onBackgroundDblClick: (point) => {
        clearTimeout(this.#clickTimer);
        this.#addNode(point);
      },
      onNodeMove: () => this.#markDirty(),
    });
    this.#canvas.stage.addEventListener('keydown', (event) => this.#onKey(event));
    this.#canvas.stage.classList.toggle('is-connecting', this.#connect);
    this.#setupSplitter();
    this.#draw();
    await this.#renderInspector();
  }

  /** The inspector's left edge drags to resize it. */
  #setupSplitter() {
    const inspector = this.element.querySelector('[data-inspector]');
    const splitter = this.element.querySelector('[data-splitter]');
    if (!inspector || !splitter) return;
    inspector.style.flexBasis = `${inspectorWidth()}px`;
    splitter.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      splitter.setPointerCapture(event.pointerId);
      splitter.classList.add('is-dragging');
      const startX = event.clientX;
      const startWidth = inspector.getBoundingClientRect().width;
      // The canvas keeps at least a third of the window.
      const max = () => Math.max(INSPECTOR_MIN, this.element.querySelector('.dl-tt-body').clientWidth * 0.67);
      const move = (e) => {
        const width = Math.clamp(startWidth - (e.clientX - startX), INSPECTOR_MIN, max());
        inspector.style.flexBasis = `${width}px`;
      };
      const up = (e) => {
        splitter.removeEventListener('pointermove', move);
        splitter.removeEventListener('pointerup', up);
        splitter.classList.remove('is-dragging');
        if (splitter.hasPointerCapture(e.pointerId)) splitter.releasePointerCapture(e.pointerId);
        try {
          localStorage.setItem(INSPECTOR_KEY, String(Math.round(inspector.getBoundingClientRect().width)));
        } catch {}
      };
      splitter.addEventListener('pointermove', move);
      splitter.addEventListener('pointerup', up);
    });
    // Double-click: back to the default width.
    splitter.addEventListener('dblclick', () => {
      inspector.style.flexBasis = '420px';
      try {
        localStorage.removeItem(INSPECTOR_KEY);
      } catch {}
    });
  }

  /** Redraw the canvas. */
  #draw() {
    this.#canvas?.draw(this.#draft, {
      selected: this.#selected.type === 'node' ? this.#selected.id : null,
      selectedLink: this.#selected.type === 'link' ? this.#selected.id : null,
      connectFrom: this.#connect ? this.#connectFrom : null,
      arrows: true,
      grid: this.#snap,
    });
    const counts = this.element.querySelector('[data-counts]');
    if (counts) {
      counts.textContent = game.i18n.format('DOGMALITER.Talents.Counts', { nodes: this.#draft.nodes.length, links: this.#draft.links.length });
    }
  }

  /** The selected node, link or the tree itself. */
  #target() {
    const { type, id } = this.#selected;
    if (type === 'node') return this.#draft.nodes.find((n) => n.id === id) ?? null;
    if (type === 'link') return this.#draft.links.find((l) => l.id === id) ?? null;
    return this.#draft;
  }

  #nodeName(id) {
    return this.#draft.nodes.find((n) => n.id === id)?.name ?? '?';
  }

  /** Draw the inspector for what is selected. */
  async #renderInspector() {
    const host = this.element?.querySelector('[data-inspector]');
    if (!host) return;
    const scroll = host.scrollTop;
    host.innerHTML = await renderTemplateImpl(`${TEMPLATES}/inspector.hbs`, await this.#inspectorContext());
    host.scrollTop = scroll;
  }

  async #inspectorContext() {
    const target = this.#target();
    if (!target) this.#selected = { type: 'tree', id: null };
    const type = this.#selected.type;
    const tree = this.#draft;
    if (type === 'link') {
      // Old links get their new fields (colour, line, requirements…) before they are shown.
      const fromMaxRank = tree.nodes.find((n) => n.id === target.from)?.maxRank ?? 1;
      Object.assign(target, cleanLink(target, fromMaxRank));
      return {
        type,
        link: target,
        fromName: this.#nodeName(target.from),
        toName: this.#nodeName(target.to),
        fromMaxRank,
        lineColor: target.color || tree.lineColor || '#c9a54a',
        styleChoices: LINK_STYLES,
        dashChoices: LINK_DASHES,
        opChoices: CONFIG.DOGMALITER.requirementOps,
        requirements: target.requirements.map((req, index) => ({ ...req, index })),
        attributeNames: attributeNames(),
      };
    }
    if (type === 'node') {
      this.#skills ??= (await allSkills()).map((item) => ({ uuid: item.uuid, name: item.name, img: item.img, levels: levelChoices(item) }));
      const skillName = (uuid) => this.#skills.find((s) => s.uuid === uuid)?.name ?? rewardLabels({ skills: [uuid] }).skills[0];
      const skillImg = (uuid) => this.#skills.find((s) => s.uuid === uuid)?.img ?? 'icons/svg/book.svg';
      const node = target;
      return {
        type,
        node,
        isFontIcon: /^fa/.test(node.icon.trim()),
        kindChoices: Object.fromEntries(Object.entries(KINDS).map(([key, kind]) => [key, kind.label])),
        shapeChoices: SHAPES,
        hiddenChoices: HIDDEN_MODES,
        opChoices: CONFIG.DOGMALITER.requirementOps,
        bonusKeyChoices: {
          attribute: 'DOGMALITER.Talents.BonusAttribute',
          ...Object.fromEntries(Object.entries(CONFIG.DOGMALITER.resources).map(([key, res]) => [key, res.label])),
        },
        fieldChoices: BONUS_FIELDS,
        hasSkills: this.#skills.length > 0,
        requirements: node.requirements.map((req, index) => ({ ...req, index })),
        ranks: node.ranks.map((rank, index) => {
          // A rank's own rewards, and each option's: the same fields under another path.
          const reward = (data, path) => ({
            path,
            bonuses: data.bonuses.map((bonus, b) => ({ ...bonus, index: b, path: `${path}.bonuses.${b}`, isAttribute: bonus.key === 'attribute' })),
            skills: data.skills.map((uuid, i) => {
              // A skill with levels: which one this rank gives (none chosen: the first).
              const levels = this.#skills.find((s) => s.uuid === uuid)?.levels ?? [];
              const chosen = data.skillLevels?.[uuid] ?? levels[0]?.id;
              return {
                uuid,
                index: i,
                name: skillName(uuid),
                img: skillImg(uuid),
                levels: levels.length > 1 ? levels.map((level) => ({ ...level, selected: level.id === chosen })) : [],
              };
            }),
          });
          return {
            index,
            number: index + 1,
            canCopy: index > 0,
            ...reward(rank, `ranks.${index}`),
            options: (rank.options ?? []).map((option, o) => ({
              ...reward(option, `ranks.${index}.options.${o}`),
              label: option.label,
              number: o + 1,
            })),
          };
        }),
        incoming: tree.links.filter((l) => l.to === node.id).map((l) => ({
          id: l.id,
          from: l.from,
          name: this.#nodeName(l.from),
          minRank: Math.max(1, Number(l.minRank) || 1),
          maxRank: tree.nodes.find((n) => n.id === l.from)?.maxRank ?? 1,
          required: (node.required ?? []).includes(l.from),
        })),
        parentChoices: PARENT_MODES,
        chosenMode: node.parents === 'chosen',
        // Closes: its own list (removable here), and those whose list has it (shown, removed there).
        excludes: tree.nodes
          .filter((n) => n.id !== node.id && ((node.excludes ?? []).includes(n.id) || (n.excludes ?? []).includes(node.id)))
          .map((n) => ({ id: n.id, name: n.name, own: (node.excludes ?? []).includes(n.id) })),
        excludeChoices: tree.nodes
          .filter((n) => n.id !== node.id && !(node.excludes ?? []).includes(n.id) && !(n.excludes ?? []).includes(node.id))
          .map((n) => ({ id: n.id, name: n.name }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        outgoing: tree.links.filter((l) => l.from === node.id).map((l) => ({ id: l.id, name: this.#nodeName(l.to) })),
        groups: [...new Set(tree.nodes.map((n) => n.group).filter(Boolean))],
        attributeNames: attributeNames(),
      };
    }
    const owners = (actor) => game.users.filter((u) => !u.isGM && actor.testUserPermission(u, 'OWNER')).map((u) => u.name);
    const actors = game.actors.contents
      .map((actor) => ({ id: actor.id, name: actor.name, img: actor.img, owners: owners(actor).join(', '), checked: tree.actors.includes(actor.id) }))
      .sort((a, b) => !!b.owners - !!a.owners || b.checked - a.checked || a.name.localeCompare(b.name));
    return {
      type: 'tree',
      tree,
      poolChoices: { shared: 'DOGMALITER.Talents.PoolShared', own: 'DOGMALITER.Talents.PoolOwn' },
      actors,
    };
  }

  /* -------------------------------------------- */
  /*  Selection, connecting, editing              */
  /* -------------------------------------------- */

  #select(type, id = null) {
    this.#selected = { type, id };
    this.#draw();
    this.#renderInspector();
  }

  #setConnect(on) {
    this.#connect = on;
    if (!on) this.#connectFrom = null;
    this.element.querySelector('[data-action="connectMode"]')?.classList.toggle('is-active', on);
    this.#canvas?.stage.classList.toggle('is-connecting', on);
  }

  #nodeClicked(id) {
    if (!this.#connect) return this.#select('node', id);
    if (!this.#connectFrom || this.#connectFrom === id) {
      this.#connectFrom = id;
      return this.#draw();
    }
    const from = this.#connectFrom;
    const links = this.#draft.links;
    const existing = links.findIndex((l) => (l.from === from && l.to === id) || (l.from === id && l.to === from));
    if (existing >= 0) links.splice(existing, 1);
    else links.push(cleanLink({ from, to: id }));
    // Chains on: the next click connects from here.
    this.#connectFrom = id;
    this.#markDirty();
    this.#draw();
    if (this.#selected.type === 'node') this.#renderInspector();
  }

  #addNode(point = this.#canvas?.center() ?? { x: 0, y: 0 }) {
    const snap = (v) => (this.#snap ? Math.round(v / GRID) * GRID : Math.round(v));
    const node = blankNode(snap(point.x), snap(point.y));
    this.#draft.nodes.push(node);
    this.#markDirty();
    // A new talent while connecting: connected from the last one.
    if (this.#connect && this.#connectFrom) {
      this.#draft.links.push(cleanLink({ from: this.#connectFrom, to: node.id }));
      this.#connectFrom = node.id;
    }
    this.#select('node', node.id);
  }

  #deleteSelected() {
    const { type, id } = this.#selected;
    if (type === 'node') {
      this.#draft.nodes = this.#draft.nodes.filter((n) => n.id !== id);
      this.#draft.links = this.#draft.links.filter((l) => l.from !== id && l.to !== id);
      if (this.#connectFrom === id) this.#connectFrom = null;
    } else if (type === 'link') {
      this.#draft.links = this.#draft.links.filter((l) => l.id !== id);
    } else return;
    this.#markDirty();
    this.#select('tree');
  }

  #duplicateNode() {
    const node = this.#selected.type === 'node' ? this.#target() : null;
    if (!node) return;
    const copy = foundry.utils.deepClone(node);
    copy.id = foundry.utils.randomID();
    copy.x += GRID * 3;
    copy.y += GRID * 3;
    this.#draft.nodes.push(copy);
    this.#markDirty();
    this.#select('node', copy.id);
  }

  #markDirty() {
    this.#dirty = true;
    this.element?.querySelector('[data-action="save"]')?.classList.add('is-dirty');
  }

  #onKey(event) {
    const key = event.key;
    if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      this.#deleteSelected();
    } else if (key === 'Escape') {
      // Foundry would close the window on Esc: only when there is nothing to cancel.
      if (this.#connect || this.#selected.type !== 'tree') {
        event.preventDefault();
        event.stopPropagation();
        if (this.#connect) {
          this.#setConnect(false);
          this.#draw();
        } else this.#select('tree');
      }
    } else if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 'd') {
      event.preventDefault();
      event.stopPropagation();
      this.#duplicateNode();
    } else if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 's') {
      event.preventDefault();
      event.stopPropagation();
      this.#save();
    }
  }

  /** An inspector field changed: into the draft (`data-field`, a path in the selected thing). */
  #onField(event) {
    const input = event.target;
    // A node's parents: a connection's rank, a parent ticked as required, a talent it closes.
    if (input.dataset.linkField || input.dataset.requiredToggle !== undefined || input.dataset.excludeAdd !== undefined) {
      if (event.type !== 'change') return;
      const node = this.#selected.type === 'node' ? this.#target() : null;
      if (input.dataset.linkField) {
        const link = this.#draft.links.find((l) => l.id === input.dataset.linkId);
        if (link) link[input.dataset.linkField] = Math.max(1, Math.round(Number(input.value) || 1));
      } else if (node && input.dataset.requiredToggle !== undefined) {
        const required = new Set(node.required ?? []);
        if (input.checked) required.add(input.dataset.requiredToggle);
        else required.delete(input.dataset.requiredToggle);
        node.required = [...required];
      } else if (node && input.value) {
        node.excludes = [...new Set([...(node.excludes ?? []), input.value])];
        this.#renderInspector();
      }
      this.#markDirty();
      this.#draw();
      return;
    }
    // The level a rank gives a skill at (data-skill-level: the reward's path, data-uuid: the skill).
    if (input.dataset.skillLevel !== undefined) {
      if (event.type !== 'change') return;
      const reward = this.#reward(input.dataset.skillLevel);
      if (!reward) return;
      reward.skillLevels ??= {};
      const first = this.#skills?.find((s) => s.uuid === input.dataset.uuid)?.levels?.[0]?.id;
      if (!input.value || input.value === first) delete reward.skillLevels[input.dataset.uuid];
      else reward.skillLevels[input.dataset.uuid] = input.value;
      return this.#markDirty();
    }
    if (input.dataset.actorToggle) {
      if (event.type !== 'change') return;
      const actors = new Set(this.#draft.actors);
      if (input.checked) actors.add(input.dataset.actorToggle);
      else actors.delete(input.dataset.actorToggle);
      this.#draft.actors = [...actors];
      this.#actorsTouched = true;
      return this.#markDirty();
    }
    const path = input.dataset.field;
    if (!path || !this.element.contains(input)) return;
    const target = this.#target();
    if (!target) return;
    let value;
    if (input.type === 'checkbox') value = input.checked;
    else if (input.type === 'number' || input.type === 'range') value = input.value === '' ? 0 : Number(input.value);
    else value = input.value;
    foundry.utils.setProperty(target, path, value);
    this.#markDirty();

    const field = path.split('.').pop();
    if (this.#selected.type === 'node' && event.type === 'change') {
      // Ranks follow the max rank; a node's values are kept in shape.
      Object.assign(target, cleanNode(target));
      if (path === 'maxRank' || field === 'key' || path === 'icon' || path === 'parents') this.#renderInspector();
    }
    if (this.#selected.type === 'link' && event.type === 'change') {
      const fromMaxRank = this.#draft.nodes.find((n) => n.id === target.from)?.maxRank ?? 1;
      Object.assign(target, cleanLink(target, fromMaxRank));
      if (path === 'color') this.#renderInspector();
    }
    if (VISUAL.has(path) || this.#selected.type === 'tree' || this.#selected.type === 'link') this.#draw();
    if (path === 'name' && this.#selected.type === 'tree') {
      const title = this.element.querySelector('.window-title');
      if (title) title.textContent = this.title;
    }
  }

  /** A skill dropped on a rank: it becomes a reward of that rank. */
  async #onDrop(event) {
    const zone = event.target.closest?.('[data-reward-drop]');
    if (!zone) return;
    event.preventDefault();
    let data;
    try {
      data = JSON.parse(event.dataTransfer.getData('text/plain'));
    } catch {
      return;
    }
    if (data?.type !== 'Item' || !data.uuid) return;
    const item = await fromUuidImpl(data.uuid);
    if (item?.type !== 'skill') return ui.notifications.warn(game.i18n.localize('DOGMALITER.Talents.DropSkillOnly'));
    const uuid = item.getFlag?.('dogmaliter', 'sourceUuid') ?? item.uuid;
    this.#addSkill(zone.dataset.rewardDrop, uuid);
  }

  /** A rank's or an option's rewards ({bonuses, skills}) by its path in the selected talent. */
  #reward(path) {
    const node = this.#selected.type === 'node' ? this.#target() : null;
    const reward = node && path ? foundry.utils.getProperty(node, path) : null;
    return reward && Array.isArray(reward.bonuses) && Array.isArray(reward.skills) ? reward : null;
  }

  #addSkill(path, uuid) {
    const reward = this.#reward(path);
    if (!reward || !uuid) return;
    if (!reward.skills.includes(uuid)) reward.skills.push(uuid);
    this.#skills = null;
    this.#markDirty();
    this.#renderInspector();
  }

  /** Write the draft to the world. */
  async #save() {
    document.activeElement?.blur?.();
    const tree = cleanTree(this.#draft);
    if (!this.#actorsTouched) tree.actors = getTree(tree.id)?.actors ?? tree.actors;
    this.#draft = foundry.utils.deepClone(await saveTree(tree));
    this.#isNew = false;
    this.#dirty = false;
    this.#actorsTouched = false;
    this.element?.querySelector('[data-action="save"]')?.classList.remove('is-dirty');
    ui.notifications.info(game.i18n.format('DOGMALITER.Talents.Saved', { name: tree.name }));
    this.#draw();
    this.#renderInspector();
  }

  /** @override - unsaved changes: ask first. */
  async close(options = {}) {
    if (this.#dirty && !options.discard && this.rendered) {
      const choice = await dialogs.wait({
        window: { title: game.i18n.localize('DOGMALITER.Talents.UnsavedTitle'), icon: 'fa-solid fa-floppy-disk' },
        content: `<p>${game.i18n.format('DOGMALITER.Talents.UnsavedText', { name: foundry.utils.escapeHTML(this.#draft.name) })}</p>`,
        buttons: [
          { action: 'save', label: 'DOGMALITER.Talents.Save', icon: 'fa-solid fa-floppy-disk', default: true },
          { action: 'discard', label: 'DOGMALITER.Talents.Discard', icon: 'fa-solid fa-trash' },
          { action: 'cancel', label: 'DOGMALITER.Skills.Cancel', icon: 'fa-solid fa-xmark' },
        ],
        rejectClose: false,
      });
      if (choice === 'save') await this.#save();
      else if (choice !== 'discard') return this;
    }
    return super.close(options);
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  static #onAddNode() {
    this.#addNode();
  }

  static #onConnectMode() {
    this.#setConnect(!this.#connect);
    // Starting from the selected talent, if there is one.
    if (this.#connect && this.#selected.type === 'node') this.#connectFrom = this.#selected.id;
    this.#draw();
  }

  static #onSnapToggle(event, target) {
    this.#snap = !this.#snap;
    target.classList.toggle('is-active', this.#snap);
    this.#draw();
  }

  static #onZoomIn() {
    this.#canvas?.zoomBy(1.25);
  }

  static #onZoomOut() {
    this.#canvas?.zoomBy(1 / 1.25);
  }

  static #onFit() {
    this.#canvas?.fit();
  }

  static #onTreeSettings() {
    this.#select('tree');
  }

  static #onSave() {
    return this.#save();
  }

  static #onExport() {
    exportTree(cleanTree(this.#draft));
  }

  static #onDeleteSelected() {
    this.#deleteSelected();
  }

  static #onDuplicateNode() {
    this.#duplicateNode();
  }

  static #onLinkReverse() {
    const link = this.#selected.type === 'link' ? this.#target() : null;
    if (!link) return;
    [link.from, link.to] = [link.to, link.from];
    this.#markDirty();
    this.#draw();
    this.#renderInspector();
  }

  static #onLinkSelect(event, target) {
    this.#select('link', target.dataset.linkId);
  }

  static #onLinkRemove(event, target) {
    this.#draft.links = this.#draft.links.filter((l) => l.id !== target.dataset.linkId);
    this.#markDirty();
    this.#draw();
    this.#renderInspector();
  }

  static #onNodeSelect(event, target) {
    this.#select('node', target.dataset.nodeId);
  }

  /** Stop a talent closing another. */
  static #onExcludeRemove(event, target) {
    const node = this.#selected.type === 'node' ? this.#target() : null;
    if (!node) return;
    node.excludes = (node.excludes ?? []).filter((id) => id !== target.dataset.nodeId);
    this.#markDirty();
    this.#draw();
    this.#renderInspector();
  }

  static #onImgPick() {
    new (Picker())({
      type: 'image',
      current: this.#draft.img,
      callback: (path) => {
        this.#draft.img = path;
        this.#markDirty();
        this.#draw();
        this.#renderInspector();
      },
    }).render(true);
  }

  static #onIconPick() {
    const node = this.#target();
    if (!node) return;
    new (Picker())({
      type: 'imagevideo',
      current: /^fa/.test(node.icon) ? '' : node.icon,
      callback: (path) => {
        node.icon = path;
        this.#markDirty();
        this.#draw();
        this.#renderInspector();
      },
    }).render(true);
  }

  static #onSoundPick() {
    const node = this.#target();
    if (!node) return;
    new (Picker())({
      type: 'audio',
      current: node.sound,
      callback: (path) => {
        node.sound = path;
        this.#markDirty();
        this.#renderInspector();
      },
    }).render(true);
  }

  static #onSoundTest() {
    const node = this.#target();
    if (node?.sound) playSound({ sound: node.sound, volume: node.soundVolume, audience: 'self' });
  }

  static #onReqAdd() {
    this.#target()?.requirements.push({ name: '', op: '>=', min: 1 });
    this.#markDirty();
    this.#renderInspector();
  }

  static #onReqRemove(event, target) {
    this.#target()?.requirements.splice(Number(target.dataset.index), 1);
    this.#markDirty();
    this.#renderInspector();
  }

  static #onBonusAdd(event, target) {
    this.#reward(target.dataset.path)?.bonuses.push(blankBonus());
    this.#markDirty();
    this.#renderInspector();
  }

  static #onBonusRemove(event, target) {
    this.#reward(target.dataset.path)?.bonuses.splice(Number(target.dataset.index), 1);
    this.#markDirty();
    this.#renderInspector();
  }

  /** Pick a skill in the picker (search by name, tag, description) and add it. */
  static async #onSkillAdd(event, target) {
    const path = target.dataset.path;
    const uuid = await pickSkill({ exclude: this.#reward(path)?.skills ?? [] });
    if (uuid && this.rendered) this.#addSkill(path, uuid);
  }

  static #onSkillRemove(event, target) {
    const reward = this.#reward(target.dataset.path);
    const [uuid] = reward?.skills.splice(Number(target.dataset.index), 1) ?? [];
    if (uuid && reward.skillLevels) delete reward.skillLevels[uuid];
    this.#markDirty();
    this.#renderInspector();
  }

  /** A new option of a rank's choice. */
  static #onOptionAdd(event, target) {
    const rank = this.#target()?.ranks?.[Number(target.dataset.rank)];
    if (!rank) return;
    rank.options ??= [];
    rank.options.push(blankOption());
    this.#markDirty();
    this.#renderInspector();
  }

  static #onOptionRemove(event, target) {
    const rank = this.#target()?.ranks?.[Number(target.dataset.rank)];
    rank?.options?.splice(Number(target.dataset.index), 1);
    this.#markDirty();
    this.#renderInspector();
  }

  static async #onSkillOpen(event, target) {
    const item = await fromUuidImpl(target.dataset.uuid);
    item?.sheet?.render(true);
  }

  /** This rank gives what the one before it gives. */
  static #onRankCopy(event, target) {
    const node = this.#target();
    const index = Number(target.dataset.rank);
    if (!node?.ranks[index - 1]) return;
    node.ranks[index] = foundry.utils.deepClone(node.ranks[index - 1]) ?? blankRank();
    this.#markDirty();
    this.#renderInspector();
  }

  /** The talent takes the tree's colour again. */
  static #onColorReset() {
    const node = this.#target();
    if (!node) return;
    node.color = '';
    this.#markDirty();
    this.#draw();
    this.#renderInspector();
  }

  /** Assign the tree to every player's character, or to nobody. */
  static #onActorsAll(event, target) {
    this.#draft.actors = target.dataset.all === '1'
      ? game.actors.filter((actor) => actor.hasPlayerOwner).map((actor) => actor.id)
      : [];
    this.#actorsTouched = true;
    this.#markDirty();
    this.#renderInspector();
  }
}

/** Open the editor for a tree (its window again if open), or for a new tree. */
export function openTalentEditor(treeId = null) {
  if (!game.user.isGM) return null;
  const open = treeId ? foundry.applications.instances.get(`dogmaliter-talent-editor-${treeId}`) : null;
  if (open) return open.render({ force: true });
  return new DogmaLiterTalentEditor({ treeId }).render({ force: true });
}
