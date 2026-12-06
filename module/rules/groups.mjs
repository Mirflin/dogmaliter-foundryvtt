/**
 * Groups of characters (the GM panel's Groups page): a party, a squad of
 * goblins, the passengers of a carriage. A group has a name and its actors;
 * the panel shows them together (their resources added up, who is online,
 * who is on the scene) and puts the whole group on the map in one go.
 *
 * Kept in the world setting `actorGroups`: [{id, name, actorIds: [ids]}],
 * written by the GM. An actor can be in any number of groups; a deleted
 * actor simply drops out.
 *
 * Putting a group on the map (`placeGroup`): every open window is hidden, the
 * group's formation follows the mouse over the map, and a click puts it there
 * - a token for every member, side by side around the cell clicked. A
 * player's character (or a linked actor) whose token is already on the scene
 * is moved there instead of getting a second one. Alt + click: the new
 * tokens are hidden (or shown, when the Settings page has them hidden).
 * Esc or a right click: cancelled. Then the windows come back.
 */

import { SYSTEM_ID } from '../helpers/settings.mjs';
import { playersFirst } from '../helpers/players-first.mjs';

const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

/** Call at `init`. `onChange`: redraw what shows the groups. */
export function registerGroups(onChange) {
  game.settings.register(SYSTEM_ID, 'actorGroups', {
    scope: 'world',
    config: false,
    type: Array,
    default: [],
    onChange: () => onChange?.(),
  });
  // New tokens of a group are put down hidden (Alt + click does the other).
  game.settings.register(SYSTEM_ID, 'groupPlaceHidden', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
    onChange: () => onChange?.(),
  });
}

/** Are a group's new tokens put down hidden (before Alt)? */
function placeHidden() {
  try {
    return !!game.settings.get(SYSTEM_ID, 'groupPlaceHidden');
  } catch {
    return false;
  }
}

/** Every group, a copy: [{id, name, actorIds}]. */
export function getGroups() {
  try {
    return foundry.utils.deepClone(game.settings.get(SYSTEM_ID, 'actorGroups') ?? []);
  } catch {
    return [];
  }
}

/** One group, or null. */
export function getGroup(id) {
  return getGroups().find((group) => group.id === id) ?? null;
}

function saveGroups(groups) {
  return game.settings.set(SYSTEM_ID, 'actorGroups', groups);
}

/** Change one group with `fn(group)`; returns the saved groups. */
async function changeGroup(id, fn) {
  const groups = getGroups();
  const group = groups.find((g) => g.id === id);
  if (!group) return groups;
  fn(group);
  group.actorIds = [...new Set(group.actorIds)];
  await saveGroups(groups);
  return groups;
}

/** A new group (with these actors); returns it. */
export async function createGroup(name = null, actorIds = []) {
  const groups = getGroups();
  const group = {
    id: foundry.utils.randomID(),
    name: name?.trim() || t('DOGMALITER.Groups.DefaultName', { n: groups.length + 1 }),
    actorIds: [...new Set(actorIds)],
  };
  groups.push(group);
  await saveGroups(groups);
  return group;
}

export function renameGroup(id, name) {
  return changeGroup(id, (group) => {
    group.name = String(name ?? '').trim() || group.name;
  });
}

export async function deleteGroup(id) {
  await saveGroups(getGroups().filter((group) => group.id !== id));
}

export function addMembers(id, actorIds) {
  return changeGroup(id, (group) => group.actorIds.push(...actorIds));
}

export function removeMember(id, actorId) {
  return changeGroup(id, (group) => {
    group.actorIds = group.actorIds.filter((a) => a !== actorId);
  });
}

/** A group's actors that still exist: players' characters first, then as added. */
export function membersOf(group) {
  const actors = (group?.actorIds ?? []).map((id) => game.actors.get(id)).filter(Boolean);
  return actors.sort((a, b) => Number(!!b.hasPlayerOwner) - Number(!!a.hasPlayerOwner));
}

/** The actors a group could take: those not in it, players' characters first. */
export function candidatesFor(group) {
  const inside = new Set(group?.actorIds ?? []);
  return game.actors.contents.filter((actor) => !inside.has(actor.id)).sort(playersFirst);
}

/* -------------------------------------------- */
/*  Putting a group on the map                  */
/* -------------------------------------------- */

/** A placement going on: its cancel function. */
let placing = null;

/** Is a group being put on the map? */
export function isPlacing() {
  return !!placing;
}

/**
 * Where each member goes, the click at `center`: a block of cells as square
 * as can be, its middle cell the one clicked. [{actor, x, y}] (top-left
 * corners, in canvas pixels).
 */
function formation(actors, center) {
  const size = canvas.dimensions?.size ?? canvas.grid?.size ?? 100;
  const cell = Math.max(1, ...actors.map((a) => Math.max(a.prototypeToken?.width ?? 1, a.prototypeToken?.height ?? 1)));
  const cols = Math.ceil(Math.sqrt(actors.length));
  const rows = Math.ceil(actors.length / cols);
  const step = cell * size;
  // The cell clicked, by its top-left corner.
  const gridless = canvas.grid?.isGridless ?? canvas.grid?.type === CONST.GRID_TYPES.GRIDLESS;
  const origin = gridless || !canvas.grid?.getTopLeftPoint
    ? { x: center.x - size / 2, y: center.y - size / 2 }
    : canvas.grid.getTopLeftPoint(center);
  return actors.map((actor, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    return {
      actor,
      x: Math.round(origin.x + (col - Math.floor((cols - 1) / 2)) * step),
      y: Math.round(origin.y + (row - Math.floor((rows - 1) / 2)) * step),
      width: (actor.prototypeToken?.width ?? 1) * size,
      height: (actor.prototypeToken?.height ?? 1) * size,
    };
  });
}

/** Every open window, hidden while the map is clicked; a function that shows them again. */
function hideWindows() {
  const hidden = [];
  const hide = (element) => {
    if (!element || element.classList.contains('dl-placing-hidden')) return;
    element.classList.add('dl-placing-hidden');
    hidden.push(element);
  };
  for (const app of foundry.applications.instances?.values?.() ?? []) {
    if (app.rendered && app.hasFrame) hide(app.element);
  }
  for (const app of Object.values(ui.windows ?? {})) {
    const element = app.element?.[0] ?? app.element;
    if (element instanceof HTMLElement) hide(element);
  }
  return () => {
    for (const element of hidden) element.classList.remove('dl-placing-hidden');
  };
}

/**
 * Put a group's members on the scene being viewed: wait for a click on the
 * map. Resolves with the number of tokens put there (0: cancelled).
 */
export function placeGroup(groupId) {
  const group = getGroup(groupId);
  const actors = membersOf(group);
  const scene = canvas.scene;
  if (!game.user.isGM || !canvas.ready || !scene) {
    ui.notifications.warn(t('DOGMALITER.Groups.NoScene'));
    return Promise.resolve(0);
  }
  if (!actors.length) {
    ui.notifications.warn(t('DOGMALITER.Groups.Empty'));
    return Promise.resolve(0);
  }
  placing?.();

  return new Promise((resolve) => {
    const showWindows = hideWindows();
    const view = canvas.app.view;
    const notice = ui.notifications.info(t(placeHidden() ? 'DOGMALITER.Groups.PlaceHintHidden' : 'DOGMALITER.Groups.PlaceHint', { name: group.name, count: actors.length }), { permanent: true });

    // The formation under the mouse.
    const preview = new PIXI.Graphics();
    canvas.controls?.addChild(preview);
    const draw = (clientX, clientY) => {
      if (preview.destroyed) return;
      const point = canvas.canvasCoordinatesFromClient({ x: clientX, y: clientY });
      preview.clear();
      for (const spot of formation(actors, point)) {
        preview.lineStyle(3, 0x16a3a8, 0.95).beginFill(0x16a3a8, 0.25);
        preview.drawRoundedRect(spot.x + 2, spot.y + 2, spot.width - 4, spot.height - 4, 8);
        preview.endFill();
      }
    };

    const finish = (count) => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('contextmenu', onContext, true);
      preview.destroy();
      if (notice) ui.notifications.remove?.(notice);
      document.body.classList.remove('dl-placing-group');
      showWindows();
      placing = null;
      resolve(count);
    };
    const cancel = () => {
      ui.notifications.info(t('DOGMALITER.Groups.PlaceCancelled'));
      finish(0);
    };

    const onMove = (event) => {
      if (event.target === view) draw(event.clientX, event.clientY);
    };
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    };
    const onContext = (event) => {
      if (event.target !== view) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onDown = async (event) => {
      if (event.target !== view) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.button === 2) return cancel();
      if (event.button !== 0) return;
      const point = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
      // Alt does the opposite of the Settings page's choice.
      const hidden = placeHidden() !== event.altKey;
      const spots = formation(actors, point);
      finish(spots.length);
      try {
        await putTokens(scene, spots, hidden);
        ui.notifications.info(t('DOGMALITER.Groups.Placed', { name: group.name, count: spots.length }));
      } catch (error) {
        console.error('DogmaLiter | placing a group', error);
        ui.notifications.error(t('DOGMALITER.Groups.PlaceFailed'));
      }
    };

    document.body.classList.add('dl-placing-group');
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('contextmenu', onContext, true);
    placing = cancel;
  });
}

/** Stop putting a group on the map. */
export function cancelPlacing() {
  placing?.();
}

/** Tokens for the spots: a linked actor's token on the scene moves; the rest are new. */
async function putTokens(scene, spots, hidden) {
  const updates = [];
  const creates = [];
  for (const spot of spots) {
    const { actor } = spot;
    // A player's character (or any linked actor) is one person: its token moves.
    const single = actor.hasPlayerOwner || actor.prototypeToken?.actorLink;
    const own = single ? scene.tokens.find((token) => token.actorId === actor.id) : null;
    if (own) {
      updates.push({ _id: own.id, x: spot.x, y: spot.y });
      continue;
    }
    const doc = await actor.getTokenDocument({ x: spot.x, y: spot.y, hidden: hidden || actor.prototypeToken?.hidden });
    creates.push(doc.toObject());
  }
  if (updates.length) await scene.updateEmbeddedDocuments('Token', updates, { animate: false, teleport: true });
  if (creates.length) await scene.createEmbeddedDocuments('Token', creates);
}
