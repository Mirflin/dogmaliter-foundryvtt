/**
 * While a token is selected, two small bars let its numbers be changed right
 * there:
 *
 *   resources  above the macro hotbar: health, mana, AP (the ones switched
 *              on). The number field takes "12", or "-3" / "+5" (within 0 and
 *              the max, as the token HUD does it); - / + by 1, with Shift by
 *              5; the second field is the max.
 *   skills     bottom left, above the charges: the actor's active skills
 *              as squares, two to a row, in a tall panel of a fixed height
 *              (there even with no skills), scrolling when there are many; the name
 *              and what it does on hover, the turns of cooldown on the square; a click uses it
 *              (module/rules/skills.mjs). Passive skills are never here.
 *              The pencil in its head switches to arranging it: every active
 *              skill, a click takes one off the bar or puts it back, dragging
 *              moves it - kept on the actor's skills, so for everyone who
 *              sees it (`hudHidden`, `hudOrder`: module/rules/skills.mjs).
 *   charges    bottom left, above the players list: Атака, Блок, Уворот
 *              (module/rules/charges.mjs) - those it has with a max. - / +
 *              by 1; reaching 0 starts their recovery, shown as "↻ 1 / 2"
 *              (+1 so far / as many as the max). The GM also gets a button
 *              for one recovery step (a fight without the combat tracker).
 *
 * Each panel can be moved: dragged by its head (the name), it floats where it
 * is dropped; a double click on the head puts it back in its place. The skills
 * panel can be resized too, by its bottom-right corner. Kept per user (the
 * `hudLayout` setting: {resources|skills|charges: {left, top, width, height}}).
 *
 * The GM panel's Settings page can take any of the three away from players
 * (`hudPanels`: {resources, skills, charges}); the GM always has them.
 *
 * Only for a token the user owns (a player: their own; the GM: any). With
 * several selected, the first one; the bars say how many more there are.
 * They are redrawn when the selection or the actor changes - but not while a
 * field in one is being typed in: then when that field is left.
 */

import * as charges from '../rules/charges.mjs';
import { barOrder, check as checkSkill, hiddenInBar, setBarOrder, setShownInBar, statLabel, useSkill } from '../rules/skills.mjs';
import { outcomeChips } from '../rules/outcomes.mjs';
import { nameWithLevel } from '../rules/skill-levels.mjs';
import { SYSTEM_ID } from '../helpers/settings.mjs';

const PANELS = {
  resources: {
    key: 'resources',
    id: 'dogmaliter-token-resources',
    className: 'dogmaliter dl-token-resources',
    template: 'systems/dogmaliter/templates/hud/token-resources.hbs',
    // Above the macro hotbar.
    place: (el) => document.getElementById('ui-bottom')?.insertBefore(el, document.getElementById('hotbar')),
  },
  skills: {
    key: 'skills',
    resizable: true,
    id: 'dogmaliter-token-skills',
    className: 'dogmaliter dl-token-resources dl-left-panel dl-token-skills',
    template: 'systems/dogmaliter/templates/hud/token-skills.hbs',
    // Bottom left, above the charges (or the players list without them).
    place: (el) => {
      const column = document.getElementById('ui-left-column-1');
      const charges = document.getElementById('dogmaliter-token-charges');
      const below = charges?.parentElement === column ? charges : document.getElementById('players');
      return column?.insertBefore(el, below);
    },
  },
  charges: {
    key: 'charges',
    id: 'dogmaliter-token-charges',
    className: 'dogmaliter dl-token-resources dl-left-panel dl-token-charges',
    template: 'systems/dogmaliter/templates/hud/token-charges.hbs',
    // Bottom left, above the players list.
    place: (el) => {
      const column = document.getElementById('ui-left-column-1');
      return column?.insertBefore(el, document.getElementById('players'));
    },
  },
};

const renderTemplateImpl = foundry.applications?.handlebars?.renderTemplate ?? renderTemplate;

/** A redraw came while a field was being typed in. */
let pending = false;

/** The skills bar is being arranged (this client only). */
let arranging = false;

/** The id of the skill square being dragged while arranging. */
let dragged = null;

/** The first selected token the user owns, and how many more are selected. */
function selection() {
  const controlled = canvas.ready ? canvas.tokens.controlled : [];
  const token = controlled.find((t) => t.actor?.isOwner) ?? null;
  return { token, others: Math.max(0, controlled.length - 1) };
}

/** A panel's element, created in its place the first time. */
function element(panel) {
  let el = document.getElementById(panel.id);
  if (el) return el;
  el = document.createElement('section');
  el.id = panel.id;
  el.className = panel.className;
  if (!panel.place(el)) return null;
  el.dataset.panel = panel.key;
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  el.addEventListener('pointerdown', onGrab);
  el.addEventListener('dblclick', onResetPlace);
  applyLayout(panel, el);
  // Arranging the skills bar: squares drag onto each other.
  el.addEventListener('dragstart', (event) => {
    const square = event.target.closest?.('[data-arrange-id]');
    if (!square) return;
    dragged = square.dataset.arrangeId;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', dragged);
  });
  el.addEventListener('dragover', (event) => {
    if (!dragged || !event.target.closest?.('[data-arrange-id]')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  });
  el.addEventListener('drop', onArrangeDrop);
  el.addEventListener('dragend', () => (dragged = null));
  el.addEventListener('focusout', () => {
    if (!pending) return;
    pending = false;
    refresh();
  });
  return el;
}

/** Draw one panel with `context`, or remove it when there is nothing to show. */
async function draw(panel, context) {
  const el = document.getElementById(panel.id);
  if (!context) {
    el?.remove();
    return;
  }
  if (el?.contains(document.activeElement) && document.activeElement.matches('input')) {
    pending = true;
    return;
  }
  const html = await renderTemplateImpl(panel.template, context);
  const target = element(panel);
  if (!target) return;
  target.innerHTML = html;
  target.dataset.tokenId = context.tokenId;
  const head = target.querySelector('.dl-tr-head');
  if (head) {
    head.dataset.tooltip = game.i18n.localize('DOGMALITER.TokenResources.MoveHint');
    head.dataset.tooltipDirection = 'UP';
  }
  if (panel.resizable) {
    target.insertAdjacentHTML('beforeend', `<div class="dl-hud-resize" data-tooltip="${game.i18n.localize('DOGMALITER.TokenResources.ResizeHint')}"></div>`);
  }
}

/* -------------------------------------------- */
/*  Moving and resizing                         */
/* -------------------------------------------- */

/** The smallest the skills panel gets. */
const MIN_SIZE = { width: 72, height: 110 };

/** Where each panel was put: {key: {left, top, width, height}}. */
function layout() {
  try {
    return game.settings.get(SYSTEM_ID, 'hudLayout') ?? {};
  } catch {
    return {};
  }
}

/** Keep a panel's place (`null`: back to where it belongs). */
function saveLayout(key, changes) {
  const all = foundry.utils.deepClone(layout());
  if (changes === null) delete all[key];
  else all[key] = { ...(all[key] ?? {}), ...changes };
  return game.settings.set(SYSTEM_ID, 'hudLayout', all);
}

/** Where moved panels float: the UI's root, not scaled like the columns. */
function floatRoot() {
  return document.getElementById('interface');
}

/** Keep a floating panel on the screen. */
function clampFloating(el) {
  const root = floatRoot();
  if (!root || !el.classList.contains('is-floating')) return;
  const base = root.getBoundingClientRect();
  const rect = el.getBoundingClientRect();
  const left = Math.min(Math.max(0, parseFloat(el.style.left) || 0), Math.max(0, base.width - rect.width));
  const top = Math.min(Math.max(0, parseFloat(el.style.top) || 0), Math.max(0, base.height - rect.height));
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}

/** Put a panel where its user left it, or in its own place. */
function applyLayout(panel, el) {
  const saved = layout()[panel.key] ?? {};
  const root = floatRoot();
  if (root && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
    if (el.parentElement !== root) root.append(el);
    el.classList.add('is-floating');
    el.style.left = `${saved.left}px`;
    el.style.top = `${saved.top}px`;
    requestAnimationFrame(() => clampFloating(el));
  } else {
    el.classList.remove('is-floating');
    el.style.left = '';
    el.style.top = '';
    if (!el.isConnected || el.parentElement === root) panel.place(el);
  }
  if (!panel.resizable) return;
  const sized = Number.isFinite(saved.width) && Number.isFinite(saved.height);
  el.classList.toggle('is-sized', sized);
  el.style.width = sized ? `${saved.width}px` : '';
  el.style.height = sized ? `${saved.height}px` : '';
}

/** Every panel shown, put where it belongs (the setting changed). */
function applyAll() {
  for (const panel of Object.values(PANELS)) {
    const el = document.getElementById(panel.id);
    if (el) applyLayout(panel, el);
  }
}

/** The panel of an element's events. */
function panelOf(el) {
  return PANELS[el?.dataset.panel] ?? null;
}

/**
 * The head drags the panel (not its buttons); the corner resizes the skills.
 * Either one makes the panel float where it is.
 */
function onGrab(event) {
  if (event.button !== 0) return;
  const el = event.currentTarget;
  const panel = panelOf(el);
  const corner = event.target.closest('.dl-hud-resize');
  const head = event.target.closest('.dl-tr-head');
  if (!panel || (!corner && !head) || (!corner && event.target.closest('button, input, a, select'))) return;
  const root = floatRoot();
  if (!root) return;
  event.preventDefault();
  const base = root.getBoundingClientRect();
  const rect = el.getBoundingClientRect();
  // The columns are scaled by the UI scale; a floating panel is too.
  const scale = rect.width / (el.offsetWidth || rect.width) || 1;
  const start = { x: event.clientX, y: event.clientY, width: el.offsetWidth, height: el.offsetHeight };
  let moved = false;
  const float = () => {
    if (el.classList.contains('is-floating')) return;
    el.style.left = `${Math.round(rect.left - base.left)}px`;
    el.style.top = `${Math.round(rect.top - base.top)}px`;
    root.append(el);
    el.classList.add('is-floating');
  };
  const move = (e) => {
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (!moved && Math.hypot(dx, dy) < 4) return;
    if (!moved) {
      moved = true;
      game.tooltip?.deactivate?.();
      float();
      el.classList.add(corner ? 'is-resizing' : 'is-dragging');
    }
    if (corner) {
      el.classList.add('is-sized');
      el.style.width = `${Math.round(Math.max(MIN_SIZE.width, start.width + dx / scale))}px`;
      el.style.height = `${Math.round(Math.max(MIN_SIZE.height, start.height + dy / scale))}px`;
      return;
    }
    el.style.left = `${Math.round(rect.left - base.left + dx)}px`;
    el.style.top = `${Math.round(rect.top - base.top + dy)}px`;
    clampFloating(el);
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    el.classList.remove('is-dragging', 'is-resizing');
    if (!moved) return;
    clampFloating(el);
    const place = { left: parseFloat(el.style.left) || 0, top: parseFloat(el.style.top) || 0 };
    if (corner) Object.assign(place, { width: parseFloat(el.style.width), height: parseFloat(el.style.height) });
    saveLayout(panel.key, place);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

/** A double click on the head: the panel goes back to its place and size. */
function onResetPlace(event) {
  const el = event.currentTarget;
  const panel = panelOf(el);
  if (!panel || !event.target.closest('.dl-tr-head') || event.target.closest('button, input')) return;
  event.preventDefault();
  game.tooltip?.deactivate?.();
  saveLayout(panel.key, null);
}

/** Every panel back where it belongs. */
export function resetLayout() {
  return game.settings.set(SYSTEM_ID, 'hudLayout', {});
}

/** Does this user get the panel? The GM's Settings page can take a panel away from players. */
function panelOn(panel) {
  if (game.user.isGM) return true;
  try {
    return game.settings.get(SYSTEM_ID, 'hudPanels')?.[panel.key] !== false;
  } catch {
    return true;
  }
}

async function render() {
  const { token, others } = selection();
  const actor = token?.actor;
  const base = actor ? { tokenId: token.id, name: token.document.name, img: token.document.texture?.src, others } : null;
  const resources = (actor?.resourceList ?? []).filter((resource) => resource.enabled);
  const chargeList = actor ? charges.list(actor) : [];
  await draw(PANELS.resources, resources.length && panelOn(PANELS.resources) ? { ...base, resources } : null);
  await draw(PANELS.charges, chargeList.length && panelOn(PANELS.charges) ? { ...base, charges: chargeList, isGM: game.user.isGM } : null);
  // The active skills in the owner's order; arranging, the hidden ones too.
  const skills = (actor ? barOrder(actor) : [])
    .filter((item) => arranging || !hiddenInBar(item))
    .map((item) => {
      const state = checkSkill(actor, item);
      const cost = state.costs.map((c) => c.label).join(', ');
      const outcomes = outcomeChips(item).map((o) => o.label).join('; ');
      const blocked = [
        ...state.requirements.filter((r) => !r.met).map((r) => r.label),
        ...state.conditions.filter((c) => !c.met).map((c) => (c.detail ? `${c.label} (${c.detail})` : c.label)),
        ...(state.targets && !state.targets.ok ? [state.targets.label] : []),
      ].join(', ');
      // With variants: each one by name (⛔ the ones that can't be used now); the click asks which.
      const variants = state.variants
        ? `${game.i18n.localize('DOGMALITER.SkillVariants.Variants')}: ${state.variants.map((v) => (v.canUse ? v.variant.name : `⛔ ${v.variant.name}`)).join(', ')}`
        : '';
      const tooltip = (variants
        ? [nameWithLevel(item), variants]
        : [cost ? `${nameWithLevel(item)} — ${cost}` : nameWithLevel(item), statLabel(item), outcomes, blocked ? `⛔ ${blocked}` : '']
      ).filter(Boolean).join(' · ');
      return { id: item.id, name: item.name, img: item.img, cooldown: state.cooldown, canUse: state.canUse, tooltip, hidden: hiddenInBar(item), variants: !!state.variants };
    });
  // Shown for any selected actor, with no skills too: the panel keeps its place and size.
  await draw(PANELS.skills, actor && panelOn(PANELS.skills) ? { ...base, skills, arranging } : null);
}

/** Redraw soon - several changes often come at once. */
export const refresh = foundry.utils.debounce(render, 50);

/** The actor of the token a panel shows. */
function actorOf(el) {
  const id = el.closest('[data-token-id]')?.dataset.tokenId;
  return canvas.tokens?.get(id)?.actor ?? null;
}

async function onClick(event) {
  const actor = actorOf(event.target);
  if (!actor) return;

  // The pencil: arrange the bar, or be done with it.
  if (event.target.closest('[data-action="arrange"]')) {
    event.preventDefault();
    arranging = !arranging;
    return refresh();
  }

  // Arranging: a square goes off the bar, or back on.
  const arrangeButton = event.target.closest('[data-arrange-id]');
  if (arrangeButton) {
    event.preventDefault();
    const item = actor.items.get(arrangeButton.dataset.arrangeId);
    if (item) await setShownInBar(item, hiddenInBar(item));
    return;
  }

  // A skill square: use it.
  const skillButton = event.target.closest('[data-skill-id]');
  if (skillButton) {
    event.preventDefault();
    const item = actor.items.get(skillButton.dataset.skillId);
    if (item) await useSkill(actor, item);
    return;
  }

  // One recovery step for every recovering charge (GM).
  if (event.target.closest('[data-action="recover"]')) {
    event.preventDefault();
    const recovered = await charges.recover(actor);
    if (!recovered.length) ui.notifications.info(game.i18n.localize('DOGMALITER.Charges.NothingToRecover'));
    return;
  }

  const button = event.target.closest('[data-step]');
  if (!button) return;
  event.preventDefault();
  const step = Number(button.dataset.step);
  const chargeKey = button.closest('[data-charge]')?.dataset.charge;
  if (chargeKey) return charges.setValue(actor, chargeKey, charges.get(actor, chargeKey).value + step);
  const key = button.closest('[data-resource]')?.dataset.resource;
  if (key) await actor.modifyTokenAttribute(key, step * (event.shiftKey ? 5 : 1), true, true);
}

/** Arranging: a dragged square dropped on another takes its place. */
async function onArrangeDrop(event) {
  const target = event.target.closest?.('[data-arrange-id]');
  const actor = actorOf(event.target);
  if (!target || !dragged || !actor) return;
  event.preventDefault();
  const ids = barOrder(actor).map((item) => item.id).filter((id) => id !== dragged);
  const at = ids.indexOf(target.dataset.arrangeId);
  if (at < 0 || target.dataset.arrangeId === dragged) return;
  // Dropped on the right half: after it, else before.
  const rect = target.getBoundingClientRect();
  ids.splice(event.clientX > rect.left + rect.width / 2 ? at + 1 : at, 0, dragged);
  dragged = null;
  await setBarOrder(actor, ids);
}

/** A resource's value field ("12", "-3", "+5") or max field. */
async function onChange(event) {
  const input = event.target;
  const key = input.closest('[data-resource]')?.dataset.resource;
  const actor = actorOf(input);
  if (!key || !actor) return;
  const raw = input.value.trim().replace(/\s+/g, '');
  const number = Number(raw);
  if (!raw || !Number.isFinite(number)) return refresh();
  if (input.dataset.field === 'max') return actor.update({ [`system.${key}.max`]: Math.max(0, number) });
  await actor.modifyTokenAttribute(key, number, /^[+-]/.test(raw), true);
  input.value = actor.system[key]?.value ?? '';
}

/** Call at `init`. */
export function registerTokenResources() {
  // Where this user moved the panels (`user` scope is v13+; v12: this browser).
  game.settings.register(SYSTEM_ID, 'hudLayout', {
    scope: (game.release?.generation ?? 12) >= 13 ? 'user' : 'client',
    config: false,
    type: Object,
    default: {},
    onChange: () => applyAll(),
  });
  // Which panels players get (the GM always has all three).
  game.settings.register(SYSTEM_ID, 'hudPanels', {
    scope: 'world',
    config: false,
    type: Object,
    default: { resources: true, skills: true, charges: true },
    onChange: () => {
      refresh();
      game.dogmaliter?.gmPanel?.refresh();
    },
  });
  window.addEventListener('resize', foundry.utils.debounce(() => {
    for (const panel of Object.values(PANELS)) {
      const el = document.getElementById(panel.id);
      if (el) clampFloating(el);
    }
  }, 100));
  Hooks.on('controlToken', () => refresh());
  // Targets decide whether a skill's conditions on them are met.
  Hooks.on('targetToken', (user) => {
    if (user === game.user) refresh();
  });
  Hooks.on('canvasReady', () => refresh());
  Hooks.on('canvasTearDown', () => {
    for (const panel of Object.values(PANELS)) document.getElementById(panel.id)?.remove();
  });
  Hooks.on('deleteToken', () => refresh());
  Hooks.on('updateToken', (tokenDoc, changes) => {
    if ('delta' in changes || 'name' in changes || 'texture' in changes) refresh();
  });
  Hooks.on('updateActor', (actor) => {
    if (actor.getActiveTokens?.().some((token) => token.controlled)) refresh();
  });
  // The selected actor's skills changed (added, removed, cooldown).
  for (const hook of ['createItem', 'updateItem', 'deleteItem']) {
    Hooks.on(hook, (item) => {
      if (item.parent?.getActiveTokens?.().some((token) => token.controlled)) refresh();
    });
  }
  // A skill effect's bonus can meet a skill's requirement, or stop meeting it;
  // an effect on a target can meet a skill's condition on targets.
  for (const hook of ['createActiveEffect', 'updateActiveEffect', 'deleteActiveEffect']) {
    Hooks.on(hook, (effect) => {
      if (effect.parent?.getActiveTokens?.().some((token) => token.controlled || token.isTargeted)) refresh();
    });
  }
  // Combat starting or ending changes what charges and cooldowns count.
  for (const hook of ['updateCombat', 'deleteCombat', 'createCombatant', 'deleteCombatant']) Hooks.on(hook, () => refresh());
}
