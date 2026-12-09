/**
 * The canvas a talent tree is drawn on - shared by the editor
 * (module/apps/talent-editor.mjs) and the viewer (module/apps/talent-viewer.mjs).
 *
 * A "stage" element (fixed in the window, the tree's background picture on
 * it) holds a "world" layer that pans and zooms: an SVG with the connections
 * and the nodes as HTML (any shape by clip-path, a picture or a Font Awesome
 * icon inside). Coordinates are the tree's own: a node's x / y is its centre.
 *
 *   wheel             zoom at the cursor
 *   drag background   pan (left or middle button; in the viewer a node too)
 *   drag node         move it (editor only), via `onNodeMove`
 *   click             `onNodeClick` / `onLinkClick` / `onBackgroundClick`
 *   right-click node  `onNodeContext`
 *   double-click      `onBackgroundDblClick` (empty space, world point)
 *   hover node        `tooltip(nodeId)` -> HTML in a floating box
 */

import { KINDS, iconHtml } from '../rules/talents.mjs';

const escape = (text) => foundry.utils.escapeHTML(String(text ?? ''));
const DRAG_THRESHOLD = 4;

/** A node's size in tree units. */
export function nodeSize(node) {
  return node.size > 0 ? node.size : KINDS[node.kind]?.size ?? 52;
}

/** A node's shape. */
export function nodeShape(node) {
  return node.shape || KINDS[node.kind]?.shape || 'circle';
}

export class TalentCanvas {
  /**
   * @param {HTMLElement} host   the element the canvas is drawn into
   * @param {object} options
   * @param {boolean} [options.editable]   nodes can be dragged
   * @param {object}  [options.view]       {x, y, zoom} to start from (kept by the caller across redraws)
   * @param {Function} [options.tooltip]   nodeId -> HTML, or '' for none
   */
  constructor(host, options = {}) {
    // The stage fills the host (which keeps its place in the window's layout).
    host.innerHTML = '<div class="dl-tt-stage" tabindex="0"><div class="dl-tt-world"><svg class="dl-tt-links" width="1" height="1"></svg><div class="dl-tt-nodes"></div></div><div class="dl-tt-tooltip" hidden></div></div>';
    const stage = host.firstElementChild;
    this.stage = stage;
    this.options = options;
    this.view = options.view ?? null;
    this.tree = null;
    this.decor = {};
    this.world = stage.querySelector('.dl-tt-world');
    this.svg = stage.querySelector('.dl-tt-links');
    this.layer = stage.querySelector('.dl-tt-nodes');
    this.tip = stage.querySelector('.dl-tt-tooltip');
    // Until the view is moved by hand, it follows the window's size (and
    // the opening animation, during which the window is scaled).
    this.#autoFit = !this.view;
    this.#resize = new ResizeObserver(() => {
      if (this.#autoFit && this.tree) this.fit();
    });
    this.#resize.observe(stage);
    this.#listen();
  }

  /* -------------------------------------------- */
  /*  Drawing                                     */
  /* -------------------------------------------- */

  /**
   * Draw a tree.
   * @param {object} tree
   * @param {object} [decor]
   * @param {object} [decor.status]      nodeId -> {state, rank, maxRank, canBuy}
   * @param {Set}    [decor.hide]        node ids not to draw at all
   * @param {string} [decor.selected]    selected node id
   * @param {string} [decor.selectedLink]
   * @param {string} [decor.connectFrom] node a new connection starts from
   * @param {boolean} [decor.arrows]     show the connections' direction
   * @param {boolean} [decor.grid]
   * @param {Set}    [decor.concealed]   node ids marked as hidden (default: the nodes' own `hidden`)
   */
  draw(tree, decor = {}) {
    this.tree = tree;
    this.decor = decor;
    const style = this.stage.style;
    style.setProperty('--dl-tt-accent', tree.accent);
    style.setProperty('--dl-tt-line', tree.lineColor);
    style.setProperty('--dl-tt-bg', tree.bgColor || '#121212');
    style.backgroundImage = tree.img ? `url("${tree.img.replace(/"/g, '%22')}")` : '';
    this.stage.classList.toggle('has-image', !!tree.img);
    this.stage.classList.toggle('show-grid', !!decor.grid);
    this.layer.innerHTML = tree.nodes.filter((node) => !decor.hide?.has(node.id)).map((node) => this.#nodeHtml(node)).join('');
    this.drawLinks();
    if (!this.view) this.fit();
    else this.#applyView();
  }

  /** The view still follows the window: nobody has panned or zoomed yet. */
  #autoFit = false;
  #resize = null;

  #nodeHtml(node) {
    const status = this.decor.status?.[node.id];
    const size = nodeSize(node);
    const classes = [
      'dl-tt-node',
      `shape-${nodeShape(node)}`,
      `kind-${node.kind}`,
      status ? `is-${status.state}` : '',
      status?.canBuy ? 'can-buy' : '',
      status?.closed ? 'is-closed' : '',
      this.#isConcealed(node) ? 'is-hidden' : '',
      this.decor.selected === node.id ? 'is-selected' : '',
      this.decor.connectFrom === node.id ? 'is-connect-from' : '',
    ].filter(Boolean).join(' ');
    const color = node.color ? `--dl-tt-node: ${escape(node.color)};` : '';
    const rank = status && node.maxRank > 1 ? `<span class="dl-tt-rank">${status.rank}/${node.maxRank}</span>` : '';
    const rankSingle = !status && node.maxRank > 1 ? `<span class="dl-tt-rank">${node.maxRank}</span>` : '';
    const hidden = this.#isConcealed(node) ? '<span class="dl-tt-badge" ><i class="fa-solid fa-eye-slash" inert></i></span>' : '';
    const closed = status?.closed ? '<span class="dl-tt-badge dl-tt-badge--closed"><i class="fa-solid fa-ban" inert></i></span>' : '';
    return `<div class="${classes}" data-node-id="${escape(node.id)}" style="left:${node.x}px;top:${node.y}px;--dl-tt-size:${size}px;${color}">
      <div class="dl-tt-frame"><div class="dl-tt-inner">${iconHtml(node.icon)}</div></div>
      ${rank}${rankSingle}${hidden}${closed}
      <span class="dl-tt-name">${escape(node.name)}</span>
    </div>`;
  }

  #isConcealed(node) {
    return this.decor.concealed ? this.decor.concealed.has(node.id) : node.hidden;
  }

  /** Redraw only the connections - cheap, for dragging. */
  drawLinks() {
    const tree = this.tree;
    if (!tree) return;
    const byId = new Map(tree.nodes.map((node) => [node.id, node]));
    const status = this.decor.status;
    const paths = [];
    for (const link of tree.links) {
      if (this.decor.hide?.has(link.from) || this.decor.hide?.has(link.to)) continue;
      const a = byId.get(link.from);
      const b = byId.get(link.to);
      if (!a || !b) continue;
      const { d, mid, angle } = linkGeometry(a, b, link.style);
      // A connection that asks for more than rank 1 counts once its talent has that.
      const minRank = Math.max(1, Number(link.minRank) || 1);
      const closed = this.decor.closedLinks?.has(link.id);
      let state = '';
      if (status) {
        const from = (status[a.id]?.rank ?? 0) >= minRank;
        const to = status[b.id]?.rank > 0;
        state = from && to ? 'is-active' : from && !closed ? 'is-reachable' : 'is-locked';
      }
      // Badges in the middle: the rank it asks for, a lock for attribute requirements.
      const reqs = (link.requirements ?? []).filter((r) => String(r.name ?? '').trim());
      const badges = [];
      if (minRank > 1) badges.push(`<circle r="11"/><text dy="4">≥${minRank}</text>`);
      if (reqs.length) badges.push(`<circle r="11" class="dl-tt-link-req"/><text dy="4" class="dl-tt-link-req">!</text>`);
      const badge = badges
        .map((inner, i) => `<g class="dl-tt-link-rank" transform="translate(${mid.x + (i - (badges.length - 1) / 2) * 26} ${mid.y})">${inner}</g>`)
        .join('');
      const label = link.label
        ? `<text class="dl-tt-link-label" x="${mid.x}" y="${mid.y - (badges.length ? 20 : 10)}">${escape(link.label)}</text>`
        : '';
      const selected = this.decor.selectedLink === link.id ? 'is-selected' : '';
      // The arrow points along the line; past the badges when there are some.
      const ahead = badges.length ? 16 + badges.length * 13 : 0;
      const arrow = this.decor.arrows || link.arrow
        ? `<path class="dl-tt-arrow" d="M -7 -6 L 7 0 L -7 6 Z" transform="translate(${mid.x} ${mid.y}) rotate(${angle}) translate(${ahead} 0)"/>`
        : '';
      // The connection's own look: colour, line, thickness (CSS variables, so states still show).
      const look = [
        link.color ? `--dl-tt-line: ${link.color}` : '',
        link.width ? `--dl-tt-link-width: ${link.width}` : '',
        link.dash === 'dashed' ? '--dl-tt-link-dash: 12 8' : link.dash === 'dotted' ? '--dl-tt-link-dash: 1 8' : '',
      ].filter(Boolean).join('; ');
      const title = reqs.length ? `<title>${escape(reqs.map((r) => `${r.name} ${CONFIG.DOGMALITER.requirementOps[r.op] ?? '≥'} ${r.min}`).join(', '))}</title>` : '';
      paths.push(`<g class="dl-tt-link ${state} ${selected} ${closed ? 'is-closed' : ''} dash-${link.dash || 'solid'}" data-link-id="${escape(link.id)}" style="${look}">
        ${title}<path class="dl-tt-link-hit" d="${d}"/><path class="dl-tt-link-line" d="${d}"/>${arrow}${badge}${label}</g>`);
    }
    // In the editor: talents that close each other, a dashed red line.
    if (this.decor.arrows) {
      const drawn = new Set();
      for (const node of tree.nodes) {
        for (const id of node.excludes ?? []) {
          const other = byId.get(id);
          const key = [node.id, id].sort().join('|');
          if (!other || drawn.has(key)) continue;
          drawn.add(key);
          paths.unshift(`<path class="dl-tt-exclude" d="M ${node.x} ${node.y} L ${other.x} ${other.y}"/>`);
        }
      }
    }
    this.svg.innerHTML = paths.join('');
  }

  /** Move one node's element (while it is dragged) and its connections. */
  moveNode(node) {
    const element = this.layer.querySelector(`[data-node-id="${CSS.escape(node.id)}"]`);
    if (element) {
      element.style.left = `${node.x}px`;
      element.style.top = `${node.y}px`;
    }
    this.drawLinks();
  }

  /* -------------------------------------------- */
  /*  View                                        */
  /* -------------------------------------------- */

  #applyView() {
    const { x, y, zoom } = this.view;
    this.world.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    this.stage.style.setProperty('--dl-tt-zoom', zoom);
    this.options.onView?.(this.view);
  }

  /** Show the whole tree. */
  fit() {
    // Layout sizes, not the screen rectangle: those ignore the window's
    // opening animation (a scale transform).
    const width = this.stage.clientWidth || 800;
    const height = this.stage.clientHeight || 600;
    const nodes = (this.tree?.nodes ?? []).filter((node) => !this.decor.hide?.has(node.id));
    if (!nodes.length) {
      this.view = { x: width / 2, y: height / 2, zoom: 1 };
      return this.#applyView();
    }
    const pad = 70;
    const xs = nodes.flatMap((n) => [n.x - nodeSize(n) / 2, n.x + nodeSize(n) / 2]);
    const ys = nodes.flatMap((n) => [n.y - nodeSize(n) / 2, n.y + nodeSize(n) / 2 + 24]);
    const minX = Math.min(...xs) - pad;
    const maxX = Math.max(...xs) + pad;
    const minY = Math.min(...ys) - pad;
    const maxY = Math.max(...ys) + pad;
    const zoom = Math.clamp(Math.min(width / (maxX - minX), height / (maxY - minY)), 0.25, 1.5);
    this.view = {
      zoom,
      x: width / 2 - ((minX + maxX) / 2) * zoom,
      y: height / 2 - ((minY + maxY) / 2) * zoom,
    };
    this.#applyView();
  }

  /** Zoom by a factor around a point of the stage (its centre by default). */
  zoomBy(factor, clientX = null, clientY = null) {
    this.#autoFit = false;
    const rect = this.stage.getBoundingClientRect();
    const px = clientX === null ? rect.width / 2 : clientX - rect.left;
    const py = clientY === null ? rect.height / 2 : clientY - rect.top;
    const zoom = Math.clamp(this.view.zoom * factor, 0.2, 3);
    const k = zoom / this.view.zoom;
    this.view = { zoom, x: px - (px - this.view.x) * k, y: py - (py - this.view.y) * k };
    this.#applyView();
  }

  /** A point of the screen in tree units. */
  toWorld(clientX, clientY) {
    const rect = this.stage.getBoundingClientRect();
    return { x: (clientX - rect.left - this.view.x) / this.view.zoom, y: (clientY - rect.top - this.view.y) / this.view.zoom };
  }

  /** The centre of what is shown, in tree units. */
  center() {
    return { x: (this.stage.clientWidth / 2 - this.view.x) / this.view.zoom, y: (this.stage.clientHeight / 2 - this.view.y) / this.view.zoom };
  }

  /* -------------------------------------------- */
  /*  Pointer                                     */
  /* -------------------------------------------- */

  #listen() {
    const stage = this.stage;
    stage.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.zoomBy(event.deltaY < 0 ? 1.12 : 1 / 1.12, event.clientX, event.clientY);
    }, { passive: false });

    stage.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      const nodeEl = event.target.closest('[data-node-id]');
      if (nodeEl) this.options.onNodeContext?.(nodeEl.dataset.nodeId, event);
    });

    stage.addEventListener('dblclick', (event) => {
      if (event.target.closest('[data-node-id], [data-link-id]')) return;
      this.options.onBackgroundDblClick?.(this.toWorld(event.clientX, event.clientY), event);
    });

    stage.addEventListener('pointerdown', (event) => {
      if (event.button === 2) return;
      stage.focus({ preventScroll: true });
      const nodeEl = event.target.closest('[data-node-id]');
      const linkEl = event.target.closest('[data-link-id]');
      const start = { x: event.clientX, y: event.clientY };
      const node = nodeEl ? this.tree?.nodes.find((n) => n.id === nodeEl.dataset.nodeId) : null;
      const origin = node ? { x: node.x, y: node.y } : null;
      const viewOrigin = { ...this.view };
      let moved = false;
      stage.setPointerCapture(event.pointerId);

      const move = (e) => {
        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;
        if (!moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        moved = true;
        this.#hideTip();
        if (node && this.options.editable && event.button === 0) {
          let x = origin.x + dx / this.view.zoom;
          let y = origin.y + dy / this.view.zoom;
          const snap = this.options.snap?.();
          if (snap && !e.altKey) {
            x = Math.round(x / snap) * snap;
            y = Math.round(y / snap) * snap;
          }
          node.x = Math.round(x);
          node.y = Math.round(y);
          this.moveNode(node);
        } else if (!node || !this.options.editable || event.button !== 0) {
          stage.classList.add('is-panning');
          this.#autoFit = false;
          this.view = { ...this.view, x: viewOrigin.x + dx, y: viewOrigin.y + dy };
          this.#applyView();
        }
      };
      const up = (e) => {
        stage.removeEventListener('pointermove', move);
        stage.removeEventListener('pointerup', up);
        stage.removeEventListener('pointercancel', up);
        stage.classList.remove('is-panning');
        if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
        if (moved) {
          if (node && this.options.editable && event.button === 0) this.options.onNodeMove?.(node);
          return;
        }
        if (event.button !== 0) return;
        if (node) this.options.onNodeClick?.(node.id, e);
        else if (linkEl) this.options.onLinkClick?.(linkEl.dataset.linkId, e);
        else this.options.onBackgroundClick?.(this.toWorld(e.clientX, e.clientY), e);
      };
      stage.addEventListener('pointermove', move);
      stage.addEventListener('pointerup', up);
      stage.addEventListener('pointercancel', up);
    });

    // The tooltip follows the cursor over a node.
    stage.addEventListener('pointerover', (event) => {
      const nodeEl = event.target.closest('[data-node-id]');
      if (!nodeEl || !this.options.tooltip || stage.classList.contains('is-panning')) return;
      const html = this.options.tooltip(nodeEl.dataset.nodeId);
      if (!html) return;
      this.tip.innerHTML = html;
      this.tip.hidden = false;
      this.#placeTip(event);
    });
    stage.addEventListener('pointermove', (event) => {
      if (!this.tip.hidden) this.#placeTip(event);
    });
    stage.addEventListener('pointerout', (event) => {
      const from = event.target.closest('[data-node-id]');
      if (from && !from.contains(event.relatedTarget)) this.#hideTip();
    });
    stage.addEventListener('pointerleave', () => this.#hideTip());
  }

  #placeTip(event) {
    const rect = this.stage.getBoundingClientRect();
    const tip = this.tip;
    let x = event.clientX - rect.left + 18;
    let y = event.clientY - rect.top + 18;
    if (x + tip.offsetWidth > rect.width - 8) x = event.clientX - rect.left - tip.offsetWidth - 18;
    if (y + tip.offsetHeight > rect.height - 8) y = Math.max(8, rect.height - tip.offsetHeight - 8);
    tip.style.left = `${Math.max(8, x)}px`;
    tip.style.top = `${y}px`;
  }

  #hideTip() {
    this.tip.hidden = true;
  }

  /** Refresh the open tooltip's text (after learning a rank, say). */
  refreshTip(nodeId) {
    if (this.tip.hidden || !this.options.tooltip) return;
    const html = this.options.tooltip(nodeId);
    if (html) this.tip.innerHTML = html;
  }
}

/** The SVG path of a connection, its middle and its direction there (degrees). */
function linkGeometry(a, b, style) {
  if (style === 'elbow') {
    // Across, down (or up), across: the bend halfway between.
    const mx = (a.x + b.x) / 2;
    const mid = { x: mx, y: (a.y + b.y) / 2 };
    const angle = b.y === a.y ? (b.x >= a.x ? 0 : 180) : b.y > a.y ? 90 : -90;
    return { d: `M ${a.x} ${a.y} L ${mx} ${a.y} L ${mx} ${b.y} L ${b.x} ${b.y}`, mid, angle };
  }
  if (style === 'curve') {
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    // The control point: off the middle, a fifth of the length to the side.
    const cx = mx - dy * 0.25;
    const cy = my + dx * 0.25;
    const mid = { x: 0.25 * a.x + 0.5 * cx + 0.25 * b.x, y: 0.25 * a.y + 0.5 * cy + 0.25 * b.y };
    const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    return { d: `M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`, mid, angle };
  }
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  return { d: `M ${a.x} ${a.y} L ${b.x} ${b.y}`, mid, angle };
}
