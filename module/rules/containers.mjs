/**
 * Chests and the dead: places on the map that hold items, opened by a token
 * that has walked up to them, in a window (module/apps/loot-window.mjs) to
 * take the items out of.
 *
 * Three kinds, one way to use them:
 * - a chest drawn as a picture: any Tile the GM makes a chest with the Tile
 *   HUD's chest button. Kept in `flags.dogmaliter.container`:
 *   {name, range (cells), table (a loot table's id), items: [entry]};
 * - a chest as an area: a Region with the behavior "Chest (loot)" -
 *   `system.range`; the items and the table in the behavior's
 *   `flags.dogmaliter.items` / `.lootTable`, its name the behavior's (or the
 *   region's);
 * - a dead body: a token whose actor nobody plays and is dead (the token
 *   HUD's "Dead" status). What it holds is its actor's inventory - the items
 *   of type `item` (for an unlinked token, that token's own copy) - and its
 *   table is in `flags.dogmaliter.lootTable` of the token, else of its actor
 *   (set on the actor sheet's Inventory page). A token put on the map whose
 *   actor has a table rolls it at once: the GM who put it there sees what
 *   came out (Add / Replace / Roll again / Cancel), one token at a time.
 * An entry of a chest: {id, data (the item's data), quantity}.
 *
 * A right click (Tokens layer) on a chest's tile, inside a chest region or
 * on a body opens a menu: Open / Search. The window lists what is inside;
 * Take (the whole stack), Take one, Take all - for the user's token in reach
 * (`range` cells: from the tile, from the region's edge, 1 from the body;
 * walls in the way count for tiles and bodies). Taking runs on the active
 * GM's client (module/helpers/gm-requests.mjs): checked again, the item moves
 * into the token's actor's inventory (on a stack of the same name), the GM
 * gets a whisper.
 *
 * The GM fills a chest or a body by hand (drag items into the window, or
 * onto the chest on the map; change numbers; remove) or from a loot table
 * (module/rules/loot-tables.mjs): Generate rolls it and shows what came out -
 * Add it, Replace what is there with it, or Roll again. Players see a hidden
 * chest tile, a disabled chest behavior or a body before death as nothing.
 */

import { SYSTEM_ID } from '../helpers/settings.mjs';
import * as dialogs from '../helpers/dialogs.mjs';
import { askGm, notify, registerGmHandler } from '../helpers/gm-requests.mjs';
import {
  DEFAULT_RANGE,
  addHudButton,
  escape,
  giveItem,
  hasQuantity,
  itemLabel,
  itemSnapshot,
  picker,
  reachProblem,
  registerDraggableTile,
  registerDropTarget,
  registerMenuProvider,
  tileAt,
  tileCenter,
  tokenCenter,
  whisperGm,
} from './loot.mjs';
import { getTable, getTables, itemRarity, rarityColor, resultItems, rollTable } from './loot-tables.mjs';

/** The chest behavior's type, as declared in system.json. */
export const CONTAINER = 'container';
const FLAG = 'container';
const TABLE_FLAG = 'lootTable';
const ITEMS_FLAG = 'items';

const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
const fields = foundry.data.fields;

/** The window that shows a source (set by module/apps/loot-window.mjs, which imports this file). */
let openWindow = () => {};
export function setWindowOpener(opener) {
  openWindow = opener;
}

/* -------------------------------------------- */
/*  The chest behavior                          */
/* -------------------------------------------- */

export class ContainerBehaviorType extends foundry.data.regionBehaviors.RegionBehaviorType {
  /** @override */
  static LOCALIZATION_PREFIXES = ['DOGMALITER.Container'];

  /** @override */
  static defineSchema() {
    return {
      range: new fields.NumberField({ required: true, nullable: false, min: 0, step: 0.5, initial: DEFAULT_RANGE }),
    };
  }
}

/* -------------------------------------------- */
/*  Sources                                     */
/* -------------------------------------------- */

/** 'tile', 'region' or 'body' - what kind of source a document is, or null. */
export function kindOf(doc) {
  if (!doc) return null;
  if (doc.documentName === 'Tile') return doc.getFlag(SYSTEM_ID, FLAG) ? 'tile' : null;
  if (doc.documentName === 'RegionBehavior') return doc.type === CONTAINER ? 'region' : null;
  if (doc.documentName === 'Token') return doc.actor ? 'body' : null;
  return null;
}

/** A source from its UUID (a tile's, a chest behavior's, a token's), or null. */
export function sourceFrom(uuid) {
  const doc = uuid ? fromUuidSync(uuid) : null;
  return kindOf(doc) ? doc : null;
}

/** The scene a source is on. */
export function sceneOf(doc) {
  return kindOf(doc) === 'region' ? doc.parent?.parent : doc.parent;
}

/** A chest tile's or behavior's settings: {name, range, table}. */
function settingsOf(doc) {
  switch (kindOf(doc)) {
    case 'tile': {
      const data = doc.getFlag(SYSTEM_ID, FLAG) ?? {};
      return { name: data.name || t('DOGMALITER.Container.DefaultName'), range: data.range ?? DEFAULT_RANGE, table: data.table ?? '' };
    }
    case 'region':
      return {
        name: doc.name || doc.parent?.name || t('DOGMALITER.Container.DefaultName'),
        range: doc.system.range ?? DEFAULT_RANGE,
        table: doc.getFlag(SYSTEM_ID, TABLE_FLAG) ?? '',
      };
    case 'body':
      return {
        name: doc.name || doc.actor?.name,
        range: DEFAULT_RANGE,
        table: doc.getFlag(SYSTEM_ID, TABLE_FLAG) || doc.actor?.getFlag(SYSTEM_ID, TABLE_FLAG) || '',
      };
  }
  return null;
}

export function sourceName(doc) {
  return settingsOf(doc)?.name ?? '';
}

export function sourceTable(doc) {
  return settingsOf(doc)?.table ?? '';
}

/** The picture of a source: the tile's, the token's, a chest for a region. */
export function sourceImg(doc) {
  switch (kindOf(doc)) {
    case 'tile':
      return doc.texture?.src;
    case 'body':
      return doc.texture?.src || doc.actor?.img;
  }
  return 'icons/svg/chest.svg';
}

/** A chest's stored entries: [{id, data, quantity}]. */
function chestItems(doc) {
  const items = kindOf(doc) === 'tile' ? doc.getFlag(SYSTEM_ID, FLAG)?.items : doc.getFlag(SYSTEM_ID, ITEMS_FLAG);
  return foundry.utils.deepClone(Array.isArray(items) ? items : []).filter((entry) => entry?.data);
}

function writeChestItems(doc, items) {
  if (kindOf(doc) === 'tile') return doc.update({ [`flags.${SYSTEM_ID}.${FLAG}.items`]: items });
  return doc.update({ [`flags.${SYSTEM_ID}.${ITEMS_FLAG}`]: items });
}

/** The items a body holds: its actor's items of type `item`. */
function bodyItems(doc) {
  return doc.actor?.items.filter((item) => item.type === 'item') ?? [];
}

const quantityOf = (item) => (hasQuantity(item) ? Math.max(0, Number(item.system.quantity) || 0) : 1);

/** What a source holds: [{id, name, img, quantity, rarity}]. */
export function entriesOf(doc) {
  if (kindOf(doc) === 'body') {
    return bodyItems(doc).map((item) => ({ id: item.id, name: item.name, img: item.img, quantity: quantityOf(item), rarity: itemRarity(item) }));
  }
  return chestItems(doc).map((entry) => ({
    id: entry.id,
    name: entry.data.name,
    img: entry.data.img,
    quantity: hasQuantity(entry.data) ? Math.max(1, Number(entry.quantity) || 1) : 1,
    rarity: itemRarity(entry.data),
  }));
}

/** Is the actor dead - the "Dead" status on? */
export function isDead(actor) {
  const dead = CONFIG.specialStatusEffects?.DEFEATED ?? 'dead';
  return !!actor?.statuses?.has?.(dead);
}

/** May this user open the source? The GM always. */
export function canOpen(doc, user = game.user) {
  const kind = kindOf(doc);
  if (!kind) return false;
  if (user.isGM) return true;
  if (kind === 'tile') return !doc.hidden;
  if (kind === 'region') return !doc.disabled;
  return isDead(doc.actor) && !doc.actor.hasPlayerOwner && !doc.hidden;
}

/* -------------------------------------------- */
/*  Reach                                       */
/* -------------------------------------------- */

function regionPolygons(region) {
  try {
    return region.polygons ?? [];
  } catch {
    return [];
  }
}

function regionContains(region, point) {
  try {
    if (region.polygonTree) return region.polygonTree.testPoint(point);
  } catch {
    /* fall through */
  }
  return regionPolygons(region).some((polygon) => polygon.contains(point.x, point.y));
}

function regionCenter(region) {
  const bounds = region.bounds;
  if (bounds) return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const points = regionPolygons(region).flatMap((polygon) => {
    const pairs = [];
    for (let i = 0; i < polygon.points.length; i += 2) pairs.push({ x: polygon.points[i], y: polygon.points[i + 1] });
    return pairs;
  });
  if (!points.length) return { x: 0, y: 0 };
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

/** How far a point is from the region's edge, in scene units (0 inside). */
function regionDistance(region, point) {
  if (regionContains(region, point)) return 0;
  let best = Infinity;
  for (const polygon of regionPolygons(region)) {
    const p = polygon.points;
    for (let i = 0; i < p.length; i += 2) {
      const ax = p[i];
      const ay = p[i + 1];
      const bx = p[(i + 2) % p.length];
      const by = p[(i + 3) % p.length];
      const dx = bx - ax;
      const dy = by - ay;
      const length = dx * dx + dy * dy;
      const along = length ? Math.max(0, Math.min(1, ((point.x - ax) * dx + (point.y - ay) * dy) / length)) : 0;
      best = Math.min(best, Math.hypot(point.x - (ax + along * dx), point.y - (ay + along * dy)));
    }
  }
  const grid = region.parent.grid;
  return (best / grid.size) * grid.distance;
}

/** reachProblem's target for a token reaching the source (see module/rules/loot.mjs). */
function targetFor(doc) {
  const kind = kindOf(doc);
  const range = settingsOf(doc)?.range ?? DEFAULT_RANGE;
  if (kind === 'tile') return () => ({ scene: doc.parent, center: tileCenter(doc), range });
  if (kind === 'region') {
    const region = doc.parent;
    return (tokenDoc) => ({
      scene: region.parent,
      center: regionCenter(region),
      range,
      distance: regionDistance(region, tokenCenter(tokenDoc)),
      walls: false,
    });
  }
  return () => ({ scene: doc.parent, center: tokenCenter(doc), range, extra: (Math.max(doc.width, doc.height) - 1) / 2 });
}

/** The user's token that reaches the source: {token} or {problem}. */
export function pickerFor(doc) {
  return picker(targetFor(doc), { skip: kindOf(doc) === 'body' ? doc.object : null });
}

/* -------------------------------------------- */
/*  Changing what is inside (GM)                */
/* -------------------------------------------- */

/** Take `quantity` (all, if null) of an entry out: {data, quantity}, or null. */
async function takeOut(doc, entryId, quantity = null) {
  if (kindOf(doc) === 'body') {
    const item = doc.actor.items.get(entryId);
    if (!item || item.type !== 'item') return null;
    const total = quantityOf(item);
    const count = Math.min(total, quantity ?? total);
    if (count <= 0) return null;
    const data = itemSnapshot(item);
    if (hasQuantity(item) && count < total) await item.update({ 'system.quantity': total - count });
    else await item.delete();
    return { data, quantity: count };
  }
  const items = chestItems(doc);
  const entry = items.find((e) => e.id === entryId);
  if (!entry) return null;
  const total = hasQuantity(entry.data) ? Math.max(1, Number(entry.quantity) || 1) : 1;
  const count = Math.min(total, quantity ?? total);
  if (count <= 0) return null;
  if (count < total) entry.quantity = total - count;
  else items.splice(items.indexOf(entry), 1);
  await writeChestItems(doc, items);
  return { data: entry.data, quantity: count };
}

/** GM: put items in: [{data, quantity}], on stacks of the same name where they come in a number. */
export async function putIn(doc, list) {
  if (!game.user.isGM || !list.length) return;
  if (kindOf(doc) === 'body') {
    for (const { data, quantity } of list) await giveItem(doc.actor, data, quantity);
    return;
  }
  const items = chestItems(doc);
  for (const { data, quantity } of list) {
    const stack = hasQuantity(data) ? items.find((e) => e.data.name === data.name && e.data.type === data.type && hasQuantity(e.data)) : null;
    if (stack) stack.quantity = (Number(stack.quantity) || 0) + quantity;
    else items.push({ id: foundry.utils.randomID(), data: foundry.utils.deepClone(data), quantity: hasQuantity(data) ? quantity : 1 });
  }
  await writeChestItems(doc, items);
}

/** GM: take everything out (it is gone, not given). */
export async function emptyOut(doc) {
  if (!game.user.isGM) return;
  if (kindOf(doc) === 'body') {
    const ids = bodyItems(doc).map((item) => item.id);
    if (ids.length) await doc.actor.deleteEmbeddedDocuments('Item', ids);
    return;
  }
  await writeChestItems(doc, []);
}

/** GM: remove one entry. */
export async function removeEntry(doc, entryId) {
  if (!game.user.isGM) return;
  if (kindOf(doc) === 'body') return doc.actor.items.get(entryId)?.delete();
  await writeChestItems(
    doc,
    chestItems(doc).filter((e) => e.id !== entryId)
  );
}

/** GM: an entry's number. */
export async function setQuantity(doc, entryId, quantity) {
  if (!game.user.isGM) return;
  const count = Math.max(1, Math.floor(Number(quantity)) || 1);
  if (kindOf(doc) === 'body') {
    const item = doc.actor.items.get(entryId);
    if (item && hasQuantity(item)) await item.update({ 'system.quantity': count });
    return;
  }
  const items = chestItems(doc);
  const entry = items.find((e) => e.id === entryId);
  if (!entry || !hasQuantity(entry.data)) return;
  entry.quantity = count;
  await writeChestItems(doc, items);
}

/** GM: the loot table a source is filled from ('' for none). */
export async function setSourceTable(doc, tableId) {
  if (!game.user.isGM) return;
  if (kindOf(doc) === 'tile') return doc.update({ [`flags.${SYSTEM_ID}.${FLAG}.table`]: tableId });
  return doc.update({ [`flags.${SYSTEM_ID}.${TABLE_FLAG}`]: tableId });
}

/** GM: items dropped on a source (drop data of an Item). */
export async function dropInto(doc, dropData) {
  const item = await CONFIG.Item.documentClass.fromDropData(dropData);
  if (!item) return;
  const quantity = hasQuantity(item) ? Math.max(1, Number(item.system.quantity) || 1) : 1;
  await putIn(doc, [{ data: itemSnapshot(item), quantity }]);
}

/* -------------------------------------------- */
/*  Generating from a table (GM)                */
/* -------------------------------------------- */

/**
 * GM: roll the source's table and show what came out: Add, Replace, Roll
 * again or Cancel. Returns once the GM has chosen.
 */
export async function generate(doc, tableId = sourceTable(doc)) {
  if (!game.user.isGM) return;
  const table = getTable(tableId);
  if (!table) return ui.notifications.warn(t('DOGMALITER.Container.NoTable'));
  for (;;) {
    const items = await resultItems(await rollTable(table));
    const rows = items.length
      ? items
          .map(({ data, quantity, rarity }) => {
            const color = rarityColor(rarity, table);
            const mark = rarity ? `<span class="dl-lw-rarity" style="color: ${color}">${escape(t(`DOGMALITER.LootTables.Rarity.${rarity}`))}</span>` : '';
            return `<li class="dl-lw-row"${color ? ` style="--dl-rarity: ${color}"` : ''}><img src="${escape(data.img)}" alt="">
              <span class="dl-lw-name">${escape(data.name)}${mark}</span><span class="dl-lw-qty">×${quantity}</span></li>`;
          })
          .join('')
      : `<li class="dl-lw-empty">${escape(t('DOGMALITER.Container.RolledNothing'))}</li>`;
    const choice = await dialogs.wait({
      window: { title: t('DOGMALITER.Container.GeneratedTitle', { table: table.name || t('DOGMALITER.LootTables.Unnamed') }), icon: 'fa-solid fa-dice' },
      content: `<p class="hint">${escape(t('DOGMALITER.Container.GeneratedHint', { name: sourceName(doc) }))}</p><ol class="dl-lw-list">${rows}</ol>`,
      buttons: [
        { action: 'add', label: 'DOGMALITER.Container.Add', icon: 'fa-solid fa-plus', default: true },
        { action: 'replace', label: 'DOGMALITER.Container.Replace', icon: 'fa-solid fa-right-left' },
        { action: 'again', label: 'DOGMALITER.Container.RollAgain', icon: 'fa-solid fa-dice' },
        { action: 'cancel', label: 'DOGMALITER.Loot.Cancel', icon: 'fa-solid fa-xmark' },
      ],
      rejectClose: false,
    });
    if (choice === 'again') continue;
    if (choice === 'replace') {
      await emptyOut(doc);
      await putIn(doc, items);
    } else if (choice === 'add') await putIn(doc, items);
    return;
  }
}

/** The new tokens waiting to roll their actor's table, one window at a time. */
let rolling = Promise.resolve();

/** A token just put on the map by this GM, of an actor with a loot table: roll it for that token. */
function onTokenPlaced(tokenDoc, options, userId) {
  if (userId !== game.user.id || !game.user.isGM) return;
  const actor = tokenDoc.actor;
  const tableId = actor?.getFlag(SYSTEM_ID, TABLE_FLAG);
  if (!tableId || actor.hasPlayerOwner || !getTable(tableId)) return;
  rolling = rolling
    .then(() => (tokenDoc.parent?.tokens.has(tokenDoc.id) ? generate(tokenDoc, tableId) : null))
    .catch((error) => console.error('DogmaLiter | Rolling a new token\'s loot failed', error));
}

/* -------------------------------------------- */
/*  Taking                                      */
/* -------------------------------------------- */

/**
 * Take from a source with the user's token in reach: `entryId` (null: all),
 * `quantity` (null: the whole stack). Shows how it went.
 */
export async function takeFrom(doc, entryId = null, quantity = null) {
  const found = pickerFor(doc);
  if (!found.token) {
    ui.notifications.warn(t(found.problem));
    return { ok: false };
  }
  const result = await askGm('lootTake', { source: doc.uuid, entryId, quantity, tokenId: found.token.id });
  notify(result);
  return result;
}

/** On the active GM's client: check the request again, then move the items. */
async function onTake({ source, entryId, quantity, tokenId }, user) {
  const doc = sourceFrom(source);
  if (!doc || !canOpen(doc, user)) return { ok: false, message: 'DOGMALITER.Container.Gone' };
  const scene = sceneOf(doc);
  const tokenDoc = scene?.tokens.get(tokenId);
  const actor = tokenDoc?.actor;
  if (!actor || !actor.testUserPermission(user, 'OWNER')) return { ok: false, message: 'DOGMALITER.Loot.NotOwner' };
  if (kindOf(doc) === 'body' && tokenDoc === doc) return { ok: false, message: 'DOGMALITER.Loot.NotOwner' };
  const problem = reachProblem(tokenDoc, targetFor(doc)(tokenDoc));
  if (problem) return { ok: false, message: problem };

  const ids = entryId ? [entryId] : entriesOf(doc).map((entry) => entry.id);
  const taken = [];
  for (const id of ids) {
    const out = await takeOut(doc, id, entryId ? quantity : null);
    if (!out) continue;
    await giveItem(actor, out.data, out.quantity);
    taken.push(itemLabel(out.data.name, out.quantity));
  }
  if (!taken.length) return { ok: false, message: 'DOGMALITER.Container.Gone' };
  const who = tokenDoc.name || actor.name;
  const list = taken.join(', ');
  await whisperGm('DOGMALITER.Container.ChatTaken', { actor: escape(who), from: escape(sourceName(doc)), items: escape(list) }, { token: tokenDoc, actor });
  return { ok: true, message: 'DOGMALITER.Container.Taken', data: { actor: who, items: list } };
}

/* -------------------------------------------- */
/*  Chest tiles (GM)                            */
/* -------------------------------------------- */

/** GM: make a tile a chest (asking its name and reach), or change those. */
export async function configureChestTile(tileDoc) {
  if (!game.user.isGM) return;
  const current = tileDoc.getFlag(SYSTEM_ID, FLAG) ?? null;
  const answer = await dialogs.wait({
    window: { title: t('DOGMALITER.Container.SettingsTitle'), icon: 'fa-solid fa-box-open' },
    content: `
      <div class="form-group"><label>${escape(t('DOGMALITER.Container.Name'))}</label>
        <input type="text" name="name" value="${escape(current?.name ?? '')}" placeholder="${escape(t('DOGMALITER.Container.DefaultName'))}" autofocus></div>
      <div class="form-group"><label>${escape(t('DOGMALITER.Loot.Range'))}</label>
        <input type="number" name="range" min="0" step="0.5" value="${current?.range ?? DEFAULT_RANGE}"></div>
      <p class="hint">${escape(t('DOGMALITER.Container.RangeHint'))}</p>`,
    buttons: [
      {
        action: 'ok',
        label: 'DOGMALITER.Loot.Save',
        icon: 'fa-solid fa-check',
        default: true,
        callback: (event, button) => ({
          name: button.form.elements.name.value.trim(),
          range: Math.max(0, Number(button.form.elements.range.value) || 0),
        }),
      },
      ...(current ? [{ action: 'unmake', label: 'DOGMALITER.Container.Unmake', icon: 'fa-solid fa-ban' }] : []),
      { action: 'cancel', label: 'DOGMALITER.Loot.Cancel', icon: 'fa-solid fa-xmark' },
    ],
    rejectClose: false,
  });
  if (answer === 'unmake') return tileDoc.unsetFlag(SYSTEM_ID, FLAG);
  if (!answer || typeof answer !== 'object') return;
  await tileDoc.update({
    [`flags.${SYSTEM_ID}.${FLAG}.name`]: answer.name,
    [`flags.${SYSTEM_ID}.${FLAG}.range`]: answer.range,
    ...(current ? {} : { [`flags.${SYSTEM_ID}.${FLAG}.items`]: [], [`flags.${SYSTEM_ID}.${FLAG}.table`]: '' }),
  });
}

/* -------------------------------------------- */
/*  On the map                                  */
/* -------------------------------------------- */

/** The open chest region under a point (players: not in the fog), or its behavior; else null. */
function chestRegionAt(point) {
  const scene = canvas.scene;
  if (!scene?.regions) return null;
  if (!game.user.isGM && canvas.visibility?.tokenVision && !canvas.visibility.testVisibility(point, { tolerance: 2 })) return null;
  for (const region of scene.regions) {
    const behavior = region.behaviors?.find((b) => b.type === CONTAINER && canOpen(b));
    if (behavior && regionContains(region, point)) return behavior;
  }
  return null;
}

/** The menu for a source: Open (or Search), and the GM's own rows. */
function sourceMenu(doc) {
  const kind = kindOf(doc);
  const found = pickerFor(doc);
  const rows = [
    {
      icon: kind === 'body' ? 'fa-solid fa-magnifying-glass' : 'fa-solid fa-box-open',
      label: t(kind === 'body' ? 'DOGMALITER.Container.Search' : 'DOGMALITER.Container.Open'),
      disabled: !game.user.isGM && !found.token,
      hint: found.token || game.user.isGM ? '' : t(found.problem),
      onClick: () => openWindow(doc),
    },
  ];
  if (game.user.isGM && kind === 'tile') rows.push({ icon: 'fa-solid fa-gear', label: t('DOGMALITER.Loot.Settings'), onClick: () => configureChestTile(doc) });
  return { img: sourceImg(doc), title: sourceName(doc), rows };
}

/** A right click on the map: a body (players), a chest tile, a chest region. */
function containerMenu({ point, token }) {
  if (token) {
    // The GM has the token HUD's button instead.
    if (game.user.isGM || kindOf(token.document) !== 'body' || !canOpen(token.document)) return null;
    return sourceMenu(token.document);
  }
  const tile = tileAt(point, (doc) => kindOf(doc) === 'tile' && canOpen(doc));
  if (tile) return sourceMenu(tile.document);
  const behavior = chestRegionAt(point);
  return behavior ? sourceMenu(behavior) : null;
}

/** An item dropped by the GM on a chest on the map goes into it. */
function chestDropTarget(data) {
  if (!canvas.ready) return null;
  const point = { x: data.x, y: data.y };
  const tile = tileAt(point, (doc) => kindOf(doc) === 'tile');
  const doc = tile?.document ?? chestRegionAt(point);
  if (!doc) return null;
  return async () => {
    await dropInto(doc, data);
    ui.notifications.info(t('DOGMALITER.Container.Dropped', { name: sourceName(doc) }));
  };
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

/** Call at `init`. */
export function registerContainers() {
  CONFIG.RegionBehavior.dataModels[CONTAINER] = ContainerBehaviorType;
  CONFIG.RegionBehavior.typeIcons[CONTAINER] = 'fa-solid fa-box-open';
  CONFIG.RegionBehavior.typeHints ??= {};
  CONFIG.RegionBehavior.typeHints[CONTAINER] = 'DOGMALITER.Container.Hint';

  registerGmHandler('lootTake', onTake);
  registerMenuProvider(containerMenu);
  registerDropTarget(chestDropTarget);
  registerDraggableTile((doc) => kindOf(doc) === 'tile', (doc) => openWindow(doc));

  // The Tile HUD: make a tile a chest / its settings; open it.
  Hooks.on('renderTileHUD', (hud, html) => {
    const tileDoc = hud.document ?? hud.object?.document;
    if (!game.user.isGM || !tileDoc || tileDoc.getFlag(SYSTEM_ID, 'loot')) return;
    const chest = kindOf(tileDoc) === 'tile';
    addHudButton(html, {
      icon: 'fa-solid fa-box-open',
      tooltip: t(chest ? 'DOGMALITER.Container.Settings' : 'DOGMALITER.Container.Make'),
      className: chest ? 'active' : '',
      onClick: () => configureChestTile(tileDoc),
    });
    if (chest) addHudButton(html, { icon: 'fa-solid fa-sack', tooltip: t('DOGMALITER.Container.Open'), onClick: () => openWindow(tileDoc) });
  });

  Hooks.on('createToken', onTokenPlaced);

  // The Token HUD (GM): the token's loot - filled before it dies.
  Hooks.on('renderTokenHUD', (hud, html) => {
    const tokenDoc = hud.document ?? hud.object?.document;
    if (!game.user.isGM || kindOf(tokenDoc) !== 'body' || tokenDoc.actor.hasPlayerOwner) return;
    addHudButton(html, { icon: 'fa-solid fa-sack', tooltip: t('DOGMALITER.Container.BodyLoot'), onClick: () => openWindow(tokenDoc) });
  });
}

export { getTables };
