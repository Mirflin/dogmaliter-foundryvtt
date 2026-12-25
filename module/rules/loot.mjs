/**
 * Loot on the ground: items lying on a scene, that players walk up to and
 * pick up. Also what the other loot - chests and the dead
 * (module/rules/containers.mjs) - shares with it: reaching a thing with a
 * token, giving an actor an item, the right-click menu over the map, the GM
 * dragging a tile about.
 *
 * The GM drags an item (from the DL_shop module's "DogmaLiter" compendium -
 * the items imported from the site - or from anywhere else) onto the map: a
 * window asks how many, from how far it can be picked up, whether it is
 * hidden, which players see it and how it looks on the map - the item's
 * own picture, one of the system's drawings (a sack, a pouch, a crate, a
 * scroll, a glint: assets/loot/) or a picture the GM picks - and the item
 * is put down as a Tile, one cell in size. Inspecting it still shows the
 * item's own picture. The GM drags it about on the Tokens layer (Shift: off
 * the grid; a double click opens its settings) or, on the Tiles layer,
 * moves, resizes and deletes it as any tile; the Tile HUD's bag button (and
 * the right-click menu) opens the same window again.
 *
 * A loot tile keeps the item in `flags.dogmaliter.loot`:
 *   {item: <the item's data>, quantity, range (cells), users: [user ids],
 *    look: 'item' | a drawing's id | 'custom', custom: <the GM's picture>}
 * Who sees it: the GM always (a hidden one half see-through, as any hidden
 * tile); a player when the tile is not hidden and `users` is empty (everyone)
 * or has them in it - and, as anything on the map, only where their tokens
 * see. A token standing on it covers it.
 *
 * A right click on it (on the Tokens layer, where no token is under the
 * cursor) opens a small menu: Inspect - the item's picture in a window - and
 * Pick up, for one of the user's tokens (the selected ones, else their
 * character's) within `range` cells of it with no wall between them. The
 * pick-up runs on the active GM's client (module/helpers/gm-requests.mjs), so
 * two players cannot both take it: the item goes into the token's actor's
 * inventory (added to a stack of the same name, as the shop does), the tile
 * is deleted, and the GM gets a whisper in the chat. The GM's menu also has
 * Settings and Remove.
 */

import { SYSTEM_ID } from '../helpers/settings.mjs';
import * as dialogs from '../helpers/dialogs.mjs';
import { inRussian } from '../helpers/chat-language.mjs';
import { askGm, notify, registerGmHandler } from '../helpers/gm-requests.mjs';

const FLAG = 'loot';
/** How far an item can be picked up from unless set otherwise, in cells. */
export const DEFAULT_RANGE = 1;
/** The system's drawings a loot tile can show instead of the item's picture. */
const DRAWINGS = ['sack', 'pouch', 'crate', 'scroll', 'glint'];
const drawingSrc = (id) => `systems/${SYSTEM_ID}/assets/loot/${id}.svg`;

const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
export const escape = (text) => foundry.utils.escapeHTML(String(text ?? ''));

/* -------------------------------------------- */
/*  Items                                       */
/* -------------------------------------------- */

/** An item's data fit to lie about: no id, folder or owner of its own. */
export function itemSnapshot(item) {
  const data = item.toObject();
  delete data._id;
  delete data.folder;
  delete data.sort;
  delete data.ownership;
  const source = item.uuid?.startsWith('Compendium.') ? item.uuid : (data._stats?.compendiumSource ?? null);
  foundry.utils.setProperty(data, '_stats.compendiumSource', source);
  return data;
}

/** Does the item come in a number (`system.quantity`)? */
export const hasQuantity = (data) => foundry.utils.getProperty(data, 'system.quantity') !== undefined;

/** "Меч ×3" - the number only when there is more than one. */
export function itemLabel(name, quantity) {
  const count = Number(quantity) || 1;
  return count > 1 ? `${name} ×${count}` : name;
}

/** Give an actor the item: added to a stack of the same name and type when it comes in a number. */
export async function giveItem(actor, data, quantity) {
  if (hasQuantity(data)) {
    const existing = actor.items.find((item) => item.name === data.name && item.type === data.type && hasQuantity(item));
    if (existing) return existing.update({ 'system.quantity': (Number(existing.system.quantity) || 0) + quantity });
  }
  const created = foundry.utils.deepClone(data);
  delete created._id;
  if (hasQuantity(created)) created.system.quantity = quantity;
  return actor.createEmbeddedDocuments('Item', [created]);
}

/** A whisper to the GMs in the chat, in Russian (the system's chat language). */
export async function whisperGm(key, data, speaker) {
  const text = inRussian(() => t(key, data));
  await ChatMessage.implementation.create({
    content: `<p><i class="fa-solid fa-sack"></i> ${text}</p>`,
    whisper: game.users.filter((user) => user.isGM).map((user) => user.id),
    speaker: ChatMessage.implementation.getSpeaker(speaker),
  });
}

/** An image in a window of its own. */
export function showImage(src, title) {
  const ImagePopoutImpl = foundry.applications?.apps?.ImagePopout;
  if (ImagePopoutImpl) new ImagePopoutImpl({ src, caption: title, window: { title } }).render({ force: true });
  else new ImagePopout(src, { title, caption: title }).render(true);
}

/* -------------------------------------------- */
/*  The data                                    */
/* -------------------------------------------- */

/** A tile's loot, or null if it is not one. */
export function lootOf(tileDoc) {
  const loot = tileDoc?.getFlag?.(SYSTEM_ID, FLAG);
  return loot?.item ? loot : null;
}

/** May this user see the loot? The GM always. */
export function canSee(tileDoc, user = game.user) {
  const loot = lootOf(tileDoc);
  if (!loot) return false;
  if (user.isGM) return true;
  if (tileDoc.hidden) return false;
  const users = loot.users ?? [];
  return !users.length || users.includes(user.id);
}

/** What the tile shows: the item's picture, a drawing, or the GM's picture. */
function lookSrc({ look, custom }, item) {
  if (DRAWINGS.includes(look)) return drawingSrc(look);
  if (look === 'custom' && custom) return custom;
  return item.img;
}

const label = (loot) => itemLabel(loot.item.name, loot.quantity);

/* -------------------------------------------- */
/*  Geometry                                    */
/* -------------------------------------------- */

/**
 * The tile's centre. Foundry v14 places a tile by its anchor (the centre
 * unless changed); v12 and v13 by its top left corner.
 */
const placedByCenter = () => game.release.generation >= 14;

export function tileCenter(tileDoc) {
  const { x, y, width, height } = tileDoc;
  if (placedByCenter()) {
    const { anchorX = 0.5, anchorY = 0.5 } = tileDoc.texture ?? {};
    return { x: x + (0.5 - anchorX) * width, y: y + (0.5 - anchorY) * height };
  }
  return { x: x + width / 2, y: y + height / 2 };
}

/** The tile's x / y that put its centre on `center` (see tileCenter). */
function positionFor(tileDoc, center) {
  const { width, height } = tileDoc;
  if (placedByCenter()) {
    const { anchorX = 0.5, anchorY = 0.5 } = tileDoc.texture ?? {};
    return { x: Math.round(center.x - (0.5 - anchorX) * width), y: Math.round(center.y - (0.5 - anchorY) * height) };
  }
  return { x: Math.round(center.x - width / 2), y: Math.round(center.y - height / 2) };
}

/** Where the token is (not where its movement animation has got to). */
export function tokenCenter(tokenDoc) {
  if (typeof tokenDoc.getCenterPoint === 'function') return tokenDoc.getCenterPoint();
  const size = tokenDoc.parent.grid.size;
  return { x: tokenDoc.x + (tokenDoc.width * size) / 2, y: tokenDoc.y + (tokenDoc.height * size) / 2 };
}

/**
 * Why this token cannot reach a thing on the map, or null if it can.
 * `target`: {scene, center, range (cells), extra (cells the thing itself
 * reaches out, half its size past one cell), distance (scene units, measured
 * already: for a region)}. Within reach - counted from the token's edge, for
 * a big one - and, where the token is on this client's canvas, no wall
 * between them.
 */
export function reachProblem(tokenDoc, { scene, center, range = DEFAULT_RANGE, extra = 0, distance = null, walls = true }) {
  if (tokenDoc.parent !== scene) return 'DOGMALITER.Loot.TooFar';
  const from = tokenCenter(tokenDoc);
  const grid = scene.grid;
  const measured = distance ?? grid.measurePath([from, center]).distance;
  const reach = Math.max(tokenDoc.width, tokenDoc.height) - 1;
  const allowed = (Math.max(0, Number(range) || 0) + reach / 2 + extra) * grid.distance;
  if (measured > allowed + 0.001) return 'DOGMALITER.Loot.TooFar';
  const token = tokenDoc.object;
  if (walls && token && canvas.scene === scene && token.checkCollision?.(center, { origin: from, type: 'move', mode: 'any' })) {
    return 'DOGMALITER.Loot.Wall';
  }
  return null;
}

/** The tokens the user reaches things with: the selected ones, else their character's (or, for a player, any of theirs). */
export function userTokens() {
  if (!canvas.ready) return [];
  const controlled = canvas.tokens.controlled.filter((token) => token.actor?.isOwner);
  if (controlled.length) return controlled;
  if (game.user.isGM) return [];
  const character = game.user.character;
  const own = canvas.tokens.placeables.filter((token) => token.actor?.isOwner);
  return character ? own.filter((token) => token.actor?.id === character.id) : own;
}

/**
 * The user's token that reaches the thing: {token} - the closest in reach -
 * or {problem} (an i18n key). `targetFor(tokenDoc)` gives reachProblem's
 * target for that token (a region's distance depends on where it stands);
 * `skip`: tokens that do not count (the dead body itself).
 */
export function picker(targetFor, { skip = null } = {}) {
  const tokens = userTokens().filter((token) => token !== skip);
  if (!tokens.length) return { problem: 'DOGMALITER.Loot.NoToken' };
  let best = null;
  let problem = 'DOGMALITER.Loot.TooFar';
  for (const token of tokens) {
    const target = targetFor(token.document);
    const why = reachProblem(token.document, target);
    if (why) {
      if (why === 'DOGMALITER.Loot.Wall') problem = why;
      continue;
    }
    const from = tokenCenter(token.document);
    const distance = Math.hypot(from.x - target.center.x, from.y - target.center.y);
    if (!best || distance < best.distance) best = { token, distance };
  }
  return best ? { token: best.token } : { problem };
}

const tileTarget = (tileDoc) => () => ({ scene: tileDoc.parent, center: tileCenter(tileDoc), range: lootOf(tileDoc)?.range ?? DEFAULT_RANGE });

/** Can this user see the tile there - drawn for them and not in the fog? */
export function tileInSight(tile) {
  if (!tile.visible) return false;
  if (game.user.isGM || !canvas.visibility?.tokenVision) return true;
  return canvas.visibility.testVisibility(tileCenter(tile.document), { tolerance: tile.document.width / 2, object: tile });
}

/** The top tile under a point of the canvas that passes `test`, or null. */
export function tileAt(point, test) {
  const hits = canvas.tiles.placeables.filter((tile) => test(tile.document) && tile.bounds?.contains(point.x, point.y) && tileInSight(tile));
  hits.sort((a, b) => (b.document.sort ?? 0) - (a.document.sort ?? 0));
  return hits[0] ?? null;
}

/** The top visible token under a point of the canvas, or null. Tokens cover what they stand on. */
export function tokenAt(point) {
  const hits = canvas.tokens.placeables.filter((token) => token.visible && token.bounds?.contains(point.x, point.y));
  hits.sort((a, b) => (b.document.sort ?? 0) - (a.document.sort ?? 0) || (b.document.elevation ?? 0) - (a.document.elevation ?? 0));
  return hits[0] ?? null;
}

/* -------------------------------------------- */
/*  The GM: putting it down, its settings       */
/* -------------------------------------------- */

/** The players as ticks: who sees it (none ticked: everyone). */
export function usersField(chosen = []) {
  const ticked = new Set(chosen);
  const players = game.users.filter((user) => !user.isGM).sort((a, b) => a.name.localeCompare(b.name));
  if (!players.length) return `<p class="hint">${escape(t('DOGMALITER.Loot.NoPlayers'))}</p>`;
  return players
    .map(
      (user) => `<label class="dl-check"><input type="checkbox" name="users" value="${user.id}" ${ticked.has(user.id) ? 'checked' : ''}>
        <span class="dl-loot-user-dot" style="background: ${escape(user.color?.css ?? user.color)}"></span>${escape(user.name)}</label>`
    )
    .join('');
}

/**
 * The settings window: {quantity, range, hidden, users, look, custom}, or
 * null if cancelled. `current`: the loot tile's (none for a new one).
 */
async function askSettings(item, current = {}) {
  const quantity = current.quantity ?? (Number(foundry.utils.getProperty(item, 'system.quantity')) || 1);
  const range = current.range ?? DEFAULT_RANGE;
  const look = current.look ?? 'item';
  const custom = current.custom ?? '';
  const choice = (id, src, title) => `<label class="dl-loot-look" data-tooltip="${escape(title)}">
      <input type="radio" name="look" value="${id}" ${look === id ? 'checked' : ''}><img src="${escape(src)}" alt=""></label>`;
  const looks = [
    choice('item', item.img, t('DOGMALITER.Loot.LookItem')),
    ...DRAWINGS.map((id) => choice(id, drawingSrc(id), t(`DOGMALITER.Loot.Drawing.${id}`))),
    choice('custom', custom || 'icons/svg/mystery-man.svg', t('DOGMALITER.Loot.LookCustom')),
  ].join('');
  const content = `
    <div class="dl-loot-head"><img src="${escape(item.img)}" alt=""><strong>${escape(item.name)}</strong></div>
    <div class="form-group"><label>${escape(t('DOGMALITER.Loot.Quantity'))}</label>
      <input type="number" name="quantity" min="1" step="1" value="${quantity}" ${hasQuantity(item) ? '' : 'disabled'}></div>
    <div class="form-group"><label>${escape(t('DOGMALITER.Loot.Range'))}</label>
      <input type="number" name="range" min="0" step="0.5" value="${range}"></div>
    <p class="hint">${escape(t('DOGMALITER.Loot.RangeHint'))}</p>
    <label class="dl-check"><input type="checkbox" name="hidden" ${current.hidden ? 'checked' : ''}> ${escape(t('DOGMALITER.Loot.Hidden'))}</label>
    <h4>${escape(t('DOGMALITER.Loot.Look'))}</h4>
    <div class="dl-loot-looks">${looks}</div>
    <div class="dl-loot-custom">
      <input type="text" name="custom" value="${escape(custom)}" placeholder="${escape(t('DOGMALITER.Loot.CustomPath'))}" spellcheck="false">
      <button type="button" data-loot-browse data-tooltip="${escape(t('DOGMALITER.Loot.Browse'))}"><i class="fa-solid fa-file-image"></i></button>
    </div>
    <h4>${escape(t('DOGMALITER.Loot.WhoSees'))}</h4>
    <p class="hint">${escape(t('DOGMALITER.Loot.WhoSeesHint'))}</p>
    <div class="dl-loot-users">${usersField(current.users)}</div>`;
  const answer = await dialogs.wait({
    window: { title: t(current.quantity ? 'DOGMALITER.Loot.EditTitle' : 'DOGMALITER.Loot.PlaceTitle'), icon: 'fa-solid fa-sack' },
    content,
    buttons: [
      {
        action: 'ok',
        label: 'DOGMALITER.Loot.Save',
        icon: 'fa-solid fa-check',
        default: true,
        callback: (event, button) => {
          const form = button.form;
          return {
            quantity: hasQuantity(item) ? Math.max(1, Math.floor(Number(form.elements.quantity.value)) || 1) : 1,
            range: Math.max(0, Number(form.elements.range.value) || 0),
            hidden: form.elements.hidden.checked,
            look: form.querySelector('input[name="look"]:checked')?.value ?? 'item',
            custom: form.elements.custom.value.trim(),
            users: [...form.querySelectorAll('input[name="users"]:checked')].map((input) => input.value),
          };
        },
      },
      { action: 'cancel', label: 'DOGMALITER.Loot.Cancel', icon: 'fa-solid fa-xmark' },
    ],
    render: (event, dialog) => wireLookPicker(dialog.element),
    rejectClose: false,
  });
  if (!answer || typeof answer !== 'object') return null;
  // "Your picture" with no picture: the item's own.
  if (answer.look === 'custom' && !answer.custom) answer.look = 'item';
  return answer;
}

/** Foundry's file browser for an image; `callback(path)`. */
export function browseImage(current, callback) {
  const options = { type: 'image', current, callback };
  const FilePickerV2 = foundry.applications?.apps?.FilePicker;
  if (FilePickerV2) new FilePickerV2.implementation(options).render({ force: true });
  else new FilePicker(options).render(true);
}

/** The settings window's "your picture": the path field, the file browser, the preview. */
function wireLookPicker(root) {
  const field = root.querySelector('input[name="custom"]');
  const radio = root.querySelector('input[name="look"][value="custom"]');
  if (!field || !radio) return;
  const preview = radio.nextElementSibling;
  const use = (path) => {
    field.value = path;
    if (path) {
      preview.src = path;
      radio.checked = true;
    }
  };
  field.addEventListener('change', () => use(field.value.trim()));
  root.querySelector('[data-loot-browse]')?.addEventListener('click', () => browseImage(field.value, use));
}

/** Tile data for something one cell in size, centred on the cell at a point of the scene. */
export function cellTile(scene, point, data) {
  const size = scene.grid.size;
  const center = canvas.grid.getCenterPoint(point);
  const byCenter = placedByCenter();
  const topSort = Math.max(0, ...scene.tiles.map((tile) => tile.sort ?? 0));
  return {
    x: Math.round(byCenter ? center.x : center.x - size / 2),
    y: Math.round(byCenter ? center.y : center.y - size / 2),
    width: size,
    height: size,
    sort: topSort + 1,
    ...data,
  };
}

/** GM: put an item down where it was dropped on the map (`dropCanvasData`'s data). */
export async function placeLoot(dropData) {
  if (!game.user.isGM || !canvas.ready) return;
  const item = await CONFIG.Item.documentClass.fromDropData(dropData);
  if (!item) return;
  const scene = canvas.scene;
  const settings = await askSettings(item);
  if (!settings || canvas.scene !== scene) return;
  await scene.createEmbeddedDocuments('Tile', [
    cellTile(scene, dropData, {
      texture: { src: lookSrc(settings, item) },
      hidden: settings.hidden,
      flags: {
        [SYSTEM_ID]: {
          [FLAG]: {
            item: itemSnapshot(item),
            quantity: settings.quantity,
            range: settings.range,
            users: settings.users,
            look: settings.look,
            custom: settings.custom,
          },
        },
      },
    }),
  ]);
}

/** GM: the loot's settings window, for a tile already down. */
export async function configureLoot(tileDoc) {
  const loot = lootOf(tileDoc);
  if (!game.user.isGM || !loot) return;
  const settings = await askSettings(loot.item, { ...loot, hidden: tileDoc.hidden });
  if (!settings || !tileDoc.parent?.tiles.has(tileDoc.id)) return;
  await tileDoc.update({
    hidden: settings.hidden,
    'texture.src': lookSrc(settings, loot.item),
    [`flags.${SYSTEM_ID}.${FLAG}.look`]: settings.look,
    [`flags.${SYSTEM_ID}.${FLAG}.custom`]: settings.custom,
    [`flags.${SYSTEM_ID}.${FLAG}.quantity`]: settings.quantity,
    [`flags.${SYSTEM_ID}.${FLAG}.range`]: settings.range,
    [`flags.${SYSTEM_ID}.${FLAG}.users`]: settings.users,
  });
}

/** The item's own picture in a window. */
export function inspectLoot(tileDoc) {
  const loot = lootOf(tileDoc);
  if (loot) showImage(loot.item.img || tileDoc.texture?.src, label(loot));
}

/* -------------------------------------------- */
/*  Picking up                                  */
/* -------------------------------------------- */

/** Pick the loot up with the user's token in reach. Shows how it went. */
export async function pickUpLoot(tileDoc) {
  const found = picker(tileTarget(tileDoc));
  if (!found.token) {
    ui.notifications.warn(t(found.problem));
    return { ok: false };
  }
  const result = await askGm('lootPickUp', { sceneId: tileDoc.parent.id, tileId: tileDoc.id, tokenId: found.token.id });
  notify(result);
  return result;
}

/** On the active GM's client: check the request again, then give the item and take the tile away. */
async function pickUp({ sceneId, tileId, tokenId }, user) {
  const scene = game.scenes.get(sceneId);
  const tileDoc = scene?.tiles.get(tileId);
  const loot = lootOf(tileDoc);
  if (!loot || !canSee(tileDoc, user)) return { ok: false, message: 'DOGMALITER.Loot.Gone' };
  const tokenDoc = scene.tokens.get(tokenId);
  const actor = tokenDoc?.actor;
  if (!actor || !actor.testUserPermission(user, 'OWNER')) return { ok: false, message: 'DOGMALITER.Loot.NotOwner' };
  const problem = reachProblem(tokenDoc, tileTarget(tileDoc)());
  if (problem) return { ok: false, message: problem };

  const quantity = hasQuantity(loot.item) ? Math.max(1, Number(loot.quantity) || 1) : 1;
  await giveItem(actor, loot.item, quantity);
  await tileDoc.delete();
  const who = tokenDoc.name || actor.name;
  await whisperGm('DOGMALITER.Loot.ChatPicked', { actor: escape(who), item: escape(label(loot)) }, { token: tokenDoc, actor });
  return { ok: true, message: 'DOGMALITER.Loot.Picked', data: { actor: who, item: label(loot) } };
}

/* -------------------------------------------- */
/*  The right-click menu                        */
/* -------------------------------------------- */

let menu = null;

export function closeMenu() {
  if (!menu) return;
  menu.remove();
  menu = null;
  document.removeEventListener('pointerdown', onOutside, true);
  document.removeEventListener('keydown', onEscape, true);
}

function onOutside(event) {
  if (menu && !menu.contains(event.target)) closeMenu();
}

function onEscape(event) {
  if (event.key !== 'Escape') return;
  event.stopPropagation();
  closeMenu();
}

/**
 * The menu beside the cursor: {img, title, rows: [{icon, label, disabled,
 * hint, onClick}]}.
 */
export function openMenu({ img, title, rows }, clientX, clientY) {
  closeMenu();
  menu = document.createElement('div');
  menu.className = 'dogmaliter dl-loot-menu';
  const buttons = rows.map(
    (row, index) => `<button type="button" data-index="${index}" ${row.disabled ? 'disabled' : ''}>
      <i class="${row.icon}"></i><span>${escape(row.label)}${row.hint ? `<small>${escape(row.hint)}</small>` : ''}</span></button>`
  );
  menu.innerHTML = `<header>${img ? `<img src="${escape(img)}" alt="">` : ''}<strong>${escape(title)}</strong></header>${buttons.join('')}`;
  document.body.append(menu);
  // Inside the window, beside the cursor.
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(clientX + 4, window.innerWidth - width - 8)}px`;
  menu.style.top = `${Math.min(clientY + 4, window.innerHeight - height - 8)}px`;
  menu.addEventListener('click', (event) => {
    const row = rows[Number(event.target.closest('button[data-index]')?.dataset.index)];
    if (!row) return;
    closeMenu();
    row.onClick();
  });
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('keydown', onEscape, true);
}

/** Ground loot's menu. */
function lootMenu({ point, token }) {
  if (token) return null;
  const tile = tileAt(point, (doc) => !!lootOf(doc) && canSee(doc));
  if (!tile) return null;
  const tileDoc = tile.document;
  const loot = lootOf(tileDoc);
  const found = picker(tileTarget(tileDoc));
  const rows = [
    { icon: 'fa-solid fa-eye', label: t('DOGMALITER.Loot.Inspect'), onClick: () => inspectLoot(tileDoc) },
    {
      icon: 'fa-solid fa-hand',
      label: t('DOGMALITER.Loot.PickUp'),
      disabled: !found.token,
      hint: found.token ? '' : t(found.problem),
      onClick: () => pickUpLoot(tileDoc),
    },
  ];
  if (game.user.isGM) {
    rows.push({ icon: 'fa-solid fa-gear', label: t('DOGMALITER.Loot.Settings'), onClick: () => configureLoot(tileDoc) });
    rows.push({ icon: 'fa-solid fa-trash', label: t('DOGMALITER.Loot.Remove'), onClick: () => tileDoc.delete() });
  }
  return { img: tileDoc.texture?.src || loot.item.img, title: label(loot), rows };
}

/**
 * What a right click on the map can open, in order: each `provider({point,
 * token, event})` returns a menu (see openMenu) or null. `token`: the top
 * visible token under the cursor, if any.
 */
const menuProviders = [lootMenu];

export function registerMenuProvider(provider) {
  menuProviders.push(provider);
}

/* -------------------------------------------- */
/*  The GM dragging it about                    */
/* -------------------------------------------- */

/** Which tiles the GM drags on the Tokens layer, and what a double click on one does. */
const draggables = [{ test: (doc) => !!lootOf(doc), open: configureLoot }];

export function registerDraggableTile(test, open) {
  draggables.push({ test, open });
}

const draggableOf = (doc) => draggables.find((entry) => entry.test(doc)) ?? null;

/** The last click on a dragged tile, for a double click. */
let lastClick = null;

/**
 * GM, Tokens layer: a left drag on loot (no token on it) moves it - its
 * centre onto the centre of a cell, or with Shift anywhere; Esc puts it back.
 * A double click opens its settings. The press is kept from Foundry, so no
 * selection box starts under it.
 */
function onGmPointerDown(event) {
  if (event.button !== 0 || !game.user.isGM || !canvas.ready || !canvas.tokens?.active) return;
  if (event.target !== canvas.app?.view) return;
  const startPoint = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
  if (tokenAt(startPoint)) return;
  const tile = tileAt(startPoint, (doc) => !!draggableOf(doc));
  if (!tile) return;
  event.stopPropagation();
  event.preventDefault();
  closeMenu();

  const tileDoc = tile.document;
  const startCenter = tileCenter(tileDoc);
  const startMesh = tile.mesh ? { x: tile.mesh.x, y: tile.mesh.y } : null;
  const startClient = { x: event.clientX, y: event.clientY };
  let moved = false;

  const destination = (moveEvent) => {
    const point = canvas.canvasCoordinatesFromClient({ x: moveEvent.clientX, y: moveEvent.clientY });
    const center = { x: startCenter.x + point.x - startPoint.x, y: startCenter.y + point.y - startPoint.y };
    return moveEvent.shiftKey ? center : canvas.grid.getCenterPoint(center);
  };
  const restore = () => tile.renderFlags?.set({ refreshPosition: true, refreshState: true });
  const finish = () => {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('keydown', onKey, true);
  };
  const onMove = (moveEvent) => {
    if (!moved && Math.hypot(moveEvent.clientX - startClient.x, moveEvent.clientY - startClient.y) < 4) return;
    moved = true;
    const target = destination(moveEvent);
    // Only drawn there while dragging; the document moves on release.
    if (tile.mesh && startMesh && !tile.destroyed) {
      tile.mesh.position.set(startMesh.x + target.x - startCenter.x, startMesh.y + target.y - startCenter.y);
      tile.mesh.alpha = 0.75;
    }
  };
  const onUp = async (upEvent) => {
    finish();
    if (!moved) {
      const now = Date.now();
      const twice = lastClick?.id === tileDoc.id && now - lastClick.time < 400;
      lastClick = twice ? null : { id: tileDoc.id, time: now };
      if (twice) draggableOf(tileDoc)?.open(tileDoc);
      return;
    }
    const position = positionFor(tileDoc, destination(upEvent));
    if (tile.destroyed || !tileDoc.parent?.tiles.has(tileDoc.id)) return;
    if (position.x === tileDoc.x && position.y === tileDoc.y) return restore();
    try {
      await tileDoc.update(position);
    } finally {
      if (!tile.destroyed) restore();
    }
  };
  const onKey = (keyEvent) => {
    if (keyEvent.key !== 'Escape') return;
    keyEvent.stopPropagation();
    finish();
    restore();
  };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('keydown', onKey, true);
}

/**
 * A right click (not a right drag, which pans the map) on the map, on the
 * Tokens layer: the first menu a provider has for that spot.
 */
function listenForRightClicks() {
  const view = canvas.app?.view;
  if (!view || view.dataset.dlLoot) return;
  view.dataset.dlLoot = '1';
  let down = null;
  view.addEventListener('pointerdown', (event) => {
    if (event.button === 2) down = { x: event.clientX, y: event.clientY };
  });
  view.addEventListener('pointerup', (event) => {
    if (event.button !== 2 || !down) return;
    const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y);
    down = null;
    if (moved > 5 || !canvas.ready || !canvas.tokens.active) return;
    const point = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
    const context = { point, token: tokenAt(point), event };
    for (const provider of menuProviders) {
      const found = provider(context);
      if (!found) continue;
      openMenu(found, event.clientX, event.clientY);
      return;
    }
  });
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

/**
 * Where else an item dropped on the map by the GM may go (into a chest):
 * `target(data)` returns a function that takes it, or null.
 */
const dropTargets = [];

export function registerDropTarget(target) {
  dropTargets.push(target);
}

/** Call at `init`. */
export function registerLoot() {
  registerGmHandler('lootPickUp', pickUp);

  // An item dropped on the map by the GM: into a chest there, else put down as loot.
  Hooks.on('dropCanvasData', (board, data) => {
    if (data?.type !== 'Item' || !game.user.isGM) return;
    for (const target of dropTargets) {
      const take = target(data);
      if (!take) continue;
      take();
      return false;
    }
    placeLoot(data);
    return false;
  });

  // Loot meant for other players is not drawn for this one.
  Hooks.on('refreshTile', (tile) => {
    if (game.user.isGM || !lootOf(tile.document) || canSee(tile.document)) return;
    tile.visible = false;
    if (tile.mesh) tile.mesh.visible = false;
  });
  Hooks.on('updateTile', (tileDoc, changes) => {
    if (!foundry.utils.hasProperty(changes, `flags.${SYSTEM_ID}.${FLAG}`)) return;
    tileDoc.object?.renderFlags.set({ refreshVisibility: true });
  });
  Hooks.on('deleteTile', () => closeMenu());

  // The Tile HUD of a loot tile: a button for its settings.
  Hooks.on('renderTileHUD', (hud, html) => {
    const tileDoc = hud.document ?? hud.object?.document;
    if (!game.user.isGM || !lootOf(tileDoc)) return;
    addHudButton(html, { icon: 'fa-solid fa-sack', tooltip: t('DOGMALITER.Loot.Settings'), onClick: () => configureLoot(tileDoc) });
  });

  Hooks.on('canvasReady', listenForRightClicks);
  // Before Foundry sees the press (capture, on the window).
  window.addEventListener('pointerdown', onGmPointerDown, true);
  Hooks.on('canvasPan', closeMenu);
  Hooks.on('canvasTearDown', closeMenu);
}

/** A button in a placeable HUD's right column (Tile HUD, Token HUD). */
export function addHudButton(html, { icon, tooltip, onClick, className = '' }) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const column = root?.querySelector('.col.right');
  if (!column) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `control-icon dl-loot-hud ${className}`;
  button.dataset.tooltip = tooltip;
  button.innerHTML = `<i class="${icon}"></i>`;
  button.addEventListener('click', (event) => {
    event.preventDefault();
    onClick();
  });
  column.append(button);
}
