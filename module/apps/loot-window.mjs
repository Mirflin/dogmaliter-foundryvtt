/**
 * The window of a chest or a dead body (module/rules/containers.mjs): what
 * is inside, to take out - Take (the whole stack), Take one, Take all - with
 * the user's token in reach. One window per source; it follows what is
 * inside as it changes, and closes when the source is gone.
 *
 * The GM's window also fills it: items dragged into it go in, numbers are
 * changed in place, × removes; the loot table it is filled from, Generate
 * (module/rules/loot-tables.mjs: see what came out, keep it or roll again)
 * and Empty. A body's window opens its actor's sheet too.
 */

import {
  canOpen,
  configureLock,
  dropInto,
  emptyOut,
  entriesOf,
  generate,
  getTables,
  kindOf,
  lockOf,
  lockProblem,
  pickerFor,
  removeEntry,
  setLock,
  setQuantity,
  setSourceTable,
  setWindowOpener,
  sourceFrom,
  sourceImg,
  sourceName,
  sourceTable,
  takeFrom,
} from '../rules/containers.mjs';
import { getTable, rarityColor } from '../rules/loot-tables.mjs';
import { confirm } from '../helpers/dialogs.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

export class DogmaLiterLootWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ['dogmaliter', 'dl-panel', 'dl-loot-window'],
    window: { icon: 'fa-solid fa-box-open', resizable: true },
    position: { width: 420, height: 'auto' },
    actions: {
      take: DogmaLiterLootWindow.#onTake,
      takeOne: DogmaLiterLootWindow.#onTakeOne,
      takeAll: DogmaLiterLootWindow.#onTakeAll,
      remove: DogmaLiterLootWindow.#onRemove,
      generate: DogmaLiterLootWindow.#onGenerate,
      empty: DogmaLiterLootWindow.#onEmpty,
      openSheet: DogmaLiterLootWindow.#onOpenSheet,
      lockToggle: DogmaLiterLootWindow.#onLockToggle,
      lockSettings: DogmaLiterLootWindow.#onLockSettings,
    },
  };

  /** @override */
  static PARTS = {
    body: { template: 'systems/dogmaliter/templates/apps/loot-window.hbs', scrollable: ['.dl-lw-list'] },
  };

  /** The window of a source, opened (or brought to the front). */
  static open(doc) {
    if (!doc || !canOpen(doc)) return null;
    const id = `dogmaliter-loot-${doc.uuid.replaceAll('.', '-')}`;
    const app = foundry.applications.instances.get(id) ?? new DogmaLiterLootWindow({ id, uuid: doc.uuid });
    return app.render({ force: true });
  }

  /** Redraw every open window (or close it, its source gone). */
  static refreshAll = foundry.utils.debounce(() => {
    for (const app of foundry.applications.instances.values()) {
      if (!(app instanceof DogmaLiterLootWindow) || !app.rendered) continue;
      const doc = app.source;
      if (!doc || !canOpen(doc)) app.close();
      else app.render();
    }
  }, 150);

  get source() {
    return sourceFrom(this.options.uuid);
  }

  /** @override */
  get title() {
    const doc = this.source;
    return doc ? sourceName(doc) : t('DOGMALITER.Container.DefaultName');
  }

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const doc = this.source;
    if (!doc) return context;
    const isGM = game.user.isGM;
    const tableId = sourceTable(doc);
    const table = getTable(tableId);
    const found = pickerFor(doc);
    const lock = found.token ? lockProblem(doc, found.token.actor) : null;
    const { locked, key } = lockOf(doc);
    const entries = entriesOf(doc).map((entry) => ({
      ...entry,
      color: rarityColor(entry.rarity, table),
      rarityLabel: entry.rarity ? t(`DOGMALITER.LootTables.Rarity.${entry.rarity}`) : '',
      many: entry.quantity > 1,
    }));
    return Object.assign(context, {
      isGM,
      name: sourceName(doc),
      img: sourceImg(doc),
      body: kindOf(doc) === 'body',
      locked,
      lockHint: locked ? (key ? t('DOGMALITER.Container.NeedsKey', { key }) : t('DOGMALITER.Container.Locked')) : '',
      entries,
      canTake: !!found.token && !lock,
      takeHint: !found.token ? t(found.problem) : lock ? t(lock.message, lock.data) : t('DOGMALITER.Container.TakesAs', { name: found.token.name }),
      tables: getTables().map((entry) => ({ id: entry.id, name: entry.name || t('DOGMALITER.LootTables.Unnamed'), selected: entry.id === tableId })),
      tableId,
    });
  }

  /** @override */
  _onRender(context, options) {
    super._onRender?.(context, options);
    const doc = this.source;
    if (!doc || !game.user.isGM) return;
    this.element.querySelector('[data-loot-table]')?.addEventListener('change', (event) => setSourceTable(doc, event.target.value));
    for (const input of this.element.querySelectorAll('[data-loot-quantity]')) {
      input.addEventListener('change', () => setQuantity(doc, input.dataset.lootQuantity, input.value));
    }
  }

  /** @override */
  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    // The GM drops items in.
    this.element.addEventListener('dragover', (event) => {
      if (game.user.isGM) event.preventDefault();
    });
    this.element.addEventListener('drop', (event) => {
      if (!game.user.isGM) return;
      event.preventDefault();
      const TextEditorImpl = foundry.applications?.ux?.TextEditor?.implementation ?? TextEditor;
      const data = TextEditorImpl.getDragEventData(event);
      const doc = this.source;
      if (data?.type === 'Item' && doc) dropInto(doc, data);
    });
  }

  static #onTake(event, target) {
    const doc = this.source;
    if (doc) takeFrom(doc, target.closest('[data-entry]')?.dataset.entry, null);
  }

  static #onTakeOne(event, target) {
    const doc = this.source;
    if (doc) takeFrom(doc, target.closest('[data-entry]')?.dataset.entry, 1);
  }

  static #onTakeAll() {
    const doc = this.source;
    if (doc) takeFrom(doc, null, null);
  }

  static #onRemove(event, target) {
    const doc = this.source;
    if (doc) removeEntry(doc, target.closest('[data-entry]')?.dataset.entry);
  }

  static #onGenerate() {
    const doc = this.source;
    if (doc) generate(doc);
  }

  static async #onEmpty() {
    const doc = this.source;
    if (!doc) return;
    const sure = await confirm({
      window: { title: t('DOGMALITER.Container.Empty') },
      content: `<p>${foundry.utils.escapeHTML(t('DOGMALITER.Container.EmptyConfirm', { name: sourceName(doc) }))}</p>`,
    });
    if (sure) emptyOut(doc);
  }

  static #onLockToggle() {
    const doc = this.source;
    if (doc) setLock(doc, { locked: !lockOf(doc).locked });
  }

  static #onLockSettings() {
    const doc = this.source;
    if (doc) configureLock(doc);
  }

  static #onOpenSheet() {
    this.source?.actor?.sheet?.render(true);
  }
}

/** Call at `init`: the chests open this window; it follows what changes. */
export function registerLootWindow() {
  setWindowOpener((doc) => DogmaLiterLootWindow.open(doc));
  const refresh = () => DogmaLiterLootWindow.refreshAll();
  for (const hook of [
    'updateTile',
    'deleteTile',
    'updateRegionBehavior',
    'deleteRegionBehavior',
    'createItem',
    'updateItem',
    'deleteItem',
    'updateToken',
    'deleteToken',
    'updateActor',
    'createActiveEffect',
    'deleteActiveEffect',
    'controlToken',
  ]) {
    Hooks.on(hook, refresh);
  }
  Hooks.on('refreshToken', (token) => {
    if (token.controlled) refresh();
  });
}
