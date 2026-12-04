/**
 * An actor's talent trees, as the player sees them (module/rules/talents.mjs):
 * one tab per tree the actor has, the points that can be spent, the tree on
 * a canvas (module/apps/talent-canvas.mjs).
 *
 *   click a talent         learn its next rank
 *   right-click a talent   player: take back its last rank (when nothing
 *                          stands on it); GM: a menu - take back the last
 *                          rank, the whole talent (what stands on it stays),
 *                          or the branch (it and every learnt talent that
 *                          stands on it), reveal / hide it - points back
 *   Ctrl / Alt + click     (GM) reveal a hidden talent to this character,
 *                          or hide it from them again - each character apart
 *   Shift + right-click    (GM) reset the branch straight away
 *   "Reset tree"           (GM) the whole tree, points back
 *   hover                  description, cost, what each rank gives, and why
 *                          it cannot be learnt yet
 *
 * Opened from the character sheet's Talents page, or by the GM from the GM
 * panel (the GM sees the hidden talents too, marked).
 */

import {
  concealed, getTrees, iconHtml, isRevealed, linkOpenFor, revealedIn, setRevealed, learn, nodeStatus, optionLabel, pointsOf, ranksIn, refund, refundTalent, resetBranch, resetTree, rewardLabels, spentIn, textHtml, treesOf,
} from '../rules/talents.mjs';
import { TalentCanvas } from './talent-canvas.mjs';
import * as dialogs from '../helpers/dialogs.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const escape = (text) => foundry.utils.escapeHTML(String(text ?? ''));

export class DogmaLiterTalentViewer extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(options = {}) {
    super({ ...options, id: `dogmaliter-talents-${options.actor.uuid.replace(/\./g, '-')}` });
    this.actor = options.actor;
    this.#treeId = options.treeId ?? null;
  }

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ['dogmaliter', 'dl-panel', 'dl-talent-viewer'],
    window: { title: 'DOGMALITER.Talents.ViewerTitle', icon: 'fa-solid fa-star', resizable: true },
    position: { width: 1000, height: 720 },
    actions: {
      treeTab: DogmaLiterTalentViewer.#onTreeTab,
      fit: DogmaLiterTalentViewer.#onFit,
      editTree: DogmaLiterTalentViewer.#onEditTree,
      resetTree: DogmaLiterTalentViewer.#onResetTree,
    },
  };

  /** @override */
  static PARTS = {
    main: { template: 'systems/dogmaliter/templates/apps/talents/viewer.hbs' },
  };

  #treeId = null;
  /** Each tree's view (pan / zoom), kept across redraws. */
  #views = {};
  /** @type {TalentCanvas|null} */
  #canvas = null;

  /** Redraw soon - several changes come at once. */
  refresh = foundry.utils.debounce(() => {
    if (this.rendered) this.render();
  }, 60);

  /** @override */
  get title() {
    return `${game.i18n.localize('DOGMALITER.Talents.ViewerTitle')}: ${this.actor.name}`;
  }

  /** The trees shown: the ones assigned to the actor. */
  #trees() {
    return treesOf(this.actor);
  }

  #tree() {
    const trees = this.#trees();
    return trees.find((tree) => tree.id === this.#treeId) ?? trees[0] ?? null;
  }

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const trees = this.#trees();
    const tree = this.#tree();
    this.#treeId = tree?.id ?? null;
    const points = tree ? pointsOf(this.actor, tree) : { own: 0, shared: null, total: 0 };
    return Object.assign(context, {
      actorName: this.actor.name,
      actorImg: this.actor.img,
      isGM: game.user.isGM,
      editable: this.actor.isOwner,
      // Each tree's own points on its tab.
      tabs: trees.map((t) => ({ id: t.id, name: t.name, active: t.id === tree?.id, points: pointsOf(this.actor, t).own })),
      tree,
      description: tree?.description ? textHtml(tree.description) : '',
      points: points.total,
      ownPoints: points.own,
      sharedPoints: points.shared,
      poolOwn: tree?.pool === 'own',
      spent: tree ? spentIn(this.actor, tree.id) : 0,
    });
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender?.(context, options);
    const tree = this.#tree();
    const stage = this.element.querySelector('[data-stage]');
    if (!tree || !stage) return;
    const ranks = ranksIn(this.actor, tree.id);
    // Players do not see a hidden talent until what leads into it is learnt;
    // the GM sees it, marked, while it is still hidden from the player.
    const revealed = revealedIn(this.actor, tree.id);
    const hide = concealed(tree, ranks, revealed, this.actor);
    const marked = new Set(tree.nodes.filter((n) => !isRevealed(tree, n, ranks, revealed, this.actor)).map((n) => n.id));
    const spent = spentIn(this.actor, tree.id);
    const status = Object.fromEntries(tree.nodes.map((node) => [node.id, nodeStatus(this.actor, tree, node, { ranks, spent })]));
    this.#canvas = new TalentCanvas(stage, {
      editable: false,
      view: this.#views[tree.id] ?? null,
      onView: (view) => (this.#views[tree.id] = view),
      tooltip: (id) => this.#tooltip(tree, id, status[id]),
      onNodeClick: (id, event) => ((event.ctrlKey || event.altKey || event.metaKey) && game.user.isGM ? this.#toggleReveal(tree, id) : this.#learn(tree, id)),
      onNodeContext: (id, event) => {
        if (!game.user.isGM) return this.#refund(tree, id);
        if (event.shiftKey) return this.#resetBranch(tree, id);
        return this.#gmMenu(tree, id, event);
      },
    });
    // Connections whose attribute requirements the character does not meet: greyed.
    const closedLinks = new Set(tree.links.filter((link) => !linkOpenFor(this.actor, link)).map((link) => link.id));
    this.#canvas.draw(tree, { status, hide, concealed: marked, closedLinks });
  }

  async #learn(tree, nodeId) {
    if (!this.actor.isOwner) return;
    await learn(this.actor, tree.id, nodeId);
  }

  async #refund(tree, nodeId) {
    if (!this.actor.isOwner) return;
    await refund(this.actor, tree.id, nodeId);
  }

  /**
   * GM: show a hidden talent to this character (only this one), or hide it
   * from them again. A learnt talent stays seen either way.
   */
  async #toggleReveal(tree, nodeId) {
    const node = tree.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    if (!node.hidden) return ui.notifications.info(game.i18n.format('DOGMALITER.Talents.NotHidden', { name: node.name }));
    const on = !revealedIn(this.actor, tree.id).has(nodeId);
    await setRevealed(this.actor, tree.id, nodeId, on);
    ui.notifications.info(game.i18n.format(on ? 'DOGMALITER.Talents.RevealedTo' : 'DOGMALITER.Talents.HiddenFrom', { name: node.name, actor: this.actor.name }));
  }

  /**
   * GM: what can be done to one talent of this character - a small menu at
   * the pointer. Any rank can be taken back, whatever stands on it.
   */
  #gmMenu(tree, nodeId, event) {
    this.element.querySelector('.dl-tt-gm-menu')?.remove();
    const node = tree.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const rank = ranksIn(this.actor, tree.id)[nodeId] ?? 0;
    const t = (key, data) => escape(data ? game.i18n.format(key, data) : game.i18n.localize(key));
    const shown = revealedIn(this.actor, tree.id).has(nodeId);
    const items = [
      { id: 'rank', icon: 'fa-rotate-left', label: t('DOGMALITER.Talents.Gm.RefundRank'), off: !rank },
      { id: 'talent', icon: 'fa-eraser', label: t('DOGMALITER.Talents.Gm.RefundTalent', { ranks: rank }), off: !rank },
      { id: 'branch', icon: 'fa-code-branch', label: t('DOGMALITER.Talents.ResetBranch'), off: !rank, danger: true },
    ];
    if (node.hidden) items.push({ id: 'reveal', icon: shown ? 'fa-eye-slash' : 'fa-eye', label: t(shown ? 'DOGMALITER.Talents.Gm.Hide' : 'DOGMALITER.Talents.Gm.Reveal') });
    const menu = document.createElement('div');
    menu.className = 'dl-tt-gm-menu';
    menu.innerHTML = `<header>${escape(node.name)} · ${rank}/${node.maxRank}</header>${items
      .map((item) => `<button type="button" data-gm="${item.id}" class="${item.danger ? 'is-danger' : ''}" ${item.off ? 'disabled' : ''}><i class="fa-solid ${item.icon}" inert></i> ${item.label}</button>`)
      .join('')}`;
    const host = this.element.querySelector('.window-content') ?? this.element;
    host.append(menu);
    const box = host.getBoundingClientRect();
    const x = Math.min(event.clientX - box.left + host.scrollLeft, host.clientWidth - menu.offsetWidth - 4);
    const y = Math.min(event.clientY - box.top + host.scrollTop, host.clientHeight - menu.offsetHeight - 4);
    menu.style.left = `${Math.max(4, x)}px`;
    menu.style.top = `${Math.max(4, y)}px`;
    const close = () => {
      menu.remove();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escapeKey, true);
    };
    const outside = (e) => !menu.contains(e.target) && close();
    const escapeKey = (e) => e.key === 'Escape' && close();
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escapeKey, true);
    menu.addEventListener('click', async (e) => {
      const action = e.target.closest('[data-gm]')?.dataset.gm;
      if (!action) return;
      close();
      if (action === 'rank') await refund(this.actor, tree.id, nodeId, { force: true });
      else if (action === 'talent') await refundTalent(this.actor, tree.id, nodeId);
      else if (action === 'branch') await this.#resetBranch(tree, nodeId);
      else if (action === 'reveal') await this.#toggleReveal(tree, nodeId);
    });
  }

  /** GM: a talent and everything that stands on it, refunded - after asking. */
  async #resetBranch(tree, nodeId) {
    const node = tree.nodes.find((n) => n.id === nodeId);
    if (!node || !(ranksIn(this.actor, tree.id)[nodeId] > 0)) return;
    const confirmed = await dialogs.confirm({
      window: { title: game.i18n.localize('DOGMALITER.Talents.ResetBranch') },
      content: `<p>${game.i18n.format('DOGMALITER.Talents.ResetBranchConfirm', { name: escape(node.name), actor: escape(this.actor.name) })}</p>`,
    });
    if (!confirmed) return;
    const names = await resetBranch(this.actor, tree.id, nodeId);
    if (names) ui.notifications.info(game.i18n.format('DOGMALITER.Talents.BranchReset', { list: names.join(', ') }));
  }

  /** The tooltip of one talent. */
  #tooltip(tree, nodeId, status) {
    const node = tree.nodes.find((n) => n.id === nodeId);
    if (!node || !status) return '';
    const t = (key, data) => escape(data ? game.i18n.format(key, data) : game.i18n.localize(key));
    const chips = (reward) => {
      const { bonuses, skills } = rewardLabels(reward);
      return [
        ...bonuses.map((b) => `<span class="dl-tt-tip-chip">${escape(b)}</span>`),
        ...skills.map((s) => `<span class="dl-tt-tip-chip is-skill"><i class="fa-solid fa-book" inert></i> ${escape(s)}</span>`),
      ];
    };
    const taken = this.#records(tree.id, node.id);
    const ranks = node.ranks
      .map((rank, index) => {
        const items = chips(rank);
        const options = (rank.options ?? []).filter((o) => chips(o).length);
        if (!items.length && !options.length) return '';
        const state = index < status.rank ? 'is-done' : index === status.rank ? 'is-next' : '';
        const label = node.maxRank > 1 ? `<span class="dl-tt-tip-rank">${t('DOGMALITER.Talents.RankN', { n: index + 1 })}</span>` : '';
        // Learnt with a choice: what was chosen; not yet: what can be chosen.
        const chosen = taken[index]?.choice;
        const choice = chosen
          ? `<div class="dl-tt-tip-option is-chosen"><i class="fa-solid fa-check" inert></i> ${escape(chosen)}</div>`
          : options.length
            ? `<div class="dl-tt-tip-choose">${t('DOGMALITER.Talents.ChooseOne')}</div>` +
              options.map((o, i) => `<div class="dl-tt-tip-option"><strong>${escape(optionLabel(o, i))}:</strong> ${chips(o).join(' ')}</div>`).join('')
            : '';
        return `<div class="dl-tt-tip-reward ${state}">${label}${items.join(' ')}${choice}</div>`;
      })
      .join('');
    const kind = game.i18n.localize(`DOGMALITER.Talents.Kind.${node.kind}`);
    let footer = '';
    if (status.state === 'maxed') footer = `<p class="dl-tt-tip-ok">${t('DOGMALITER.Talents.Tip.Maxed')}</p>`;
    else if (status.canBuy) footer = `<p class="dl-tt-tip-ok">${t('DOGMALITER.Talents.Tip.Learn', { cost: node.cost })}</p>`;
    else footer = status.reasons.map((r) => `<p class="dl-tt-tip-bad">${escape(r)}</p>`).join('');
    if (status.rank > 0) {
      footer += status.canRefund
        ? `<p class="dl-muted">${t('DOGMALITER.Talents.Tip.Refund')}</p>`
        : `<p class="dl-tt-tip-bad">${escape(status.refundReason)}</p>`;
      if (game.user.isGM) footer += `<p class="dl-muted">${t('DOGMALITER.Talents.Tip.Branch')}</p>`;
    }
    if (game.user.isGM && node.hidden) {
      const shown = revealedIn(this.actor, tree.id).has(node.id);
      footer += `<p class="dl-muted">${t(shown ? 'DOGMALITER.Talents.Tip.Unreveal' : 'DOGMALITER.Talents.Tip.Reveal', { actor: this.actor.name })}</p>`;
    }
    return `
      <div class="dl-tt-tip-head">
        <span class="dl-tt-tip-icon">${iconHtml(node.icon)}</span>
        <span><strong>${escape(node.name)}</strong><br><span class="dl-muted">${escape(kind)}${node.hidden && !isRevealed(tree, node, ranksIn(this.actor, tree.id), revealedIn(this.actor, tree.id), this.actor) ? ` · ${t('DOGMALITER.Talents.HiddenShort')}` : ''}</span></span>
        <span class="dl-tt-tip-rankbox">${status.rank}/${node.maxRank}</span>
      </div>
      ${node.description ? `<div class="dl-tt-tip-text">${textHtml(node.description)}</div>` : ''}
      <p class="dl-muted">${t('DOGMALITER.Talents.Tip.Cost', { cost: node.cost })}</p>
      ${ranks}
      ${footer}`;
  }

  /** What the actor's learnt ranks of a talent recorded (cost, choice, ...). */
  #records(treeId, nodeId) {
    return this.actor.getFlag('dogmaliter', 'talents')?.trees?.[treeId]?.nodes?.[nodeId] ?? [];
  }

  /** GM: forget the whole tree for this actor, points back. */
  static async #onResetTree() {
    const tree = this.#tree();
    if (!tree || !game.user.isGM) return;
    const confirmed = await dialogs.confirm({
      window: { title: game.i18n.localize('DOGMALITER.Talents.Reset') },
      content: `<p>${game.i18n.format('DOGMALITER.Talents.ResetConfirm', { actor: escape(this.actor.name), tree: escape(tree.name) })}</p>`,
    });
    if (confirmed) await resetTree(this.actor, tree.id);
  }

  static #onTreeTab(event, target) {
    this.#treeId = target.dataset.treeId;
    this.render();
  }

  static #onFit() {
    this.#canvas?.fit();
  }

  static #onEditTree() {
    if (this.#treeId) game.dogmaliter.talents.edit(this.#treeId);
  }
}

/** Open an actor's talent trees (its window again if open). */
export function openTalentViewer(actor, treeId = null) {
  if (!actor) return null;
  const id = `dogmaliter-talents-${actor.uuid.replace(/\./g, '-')}`;
  const open = foundry.applications.instances.get(id);
  if (open) return open.render({ force: true });
  if (!getTrees().some((tree) => tree.actors.includes(actor.id))) {
    ui.notifications.info(game.i18n.format('DOGMALITER.Talents.NoTrees', { name: actor.name }));
    return null;
  }
  return new DogmaLiterTalentViewer({ actor, treeId }).render({ force: true });
}
