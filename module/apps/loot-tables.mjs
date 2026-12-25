/**
 * The loot table editor (GM): the tables on the left, the one picked on the
 * right - its name, how it is rolled (chances / picks by weight, and how
 * many picks), the rarities' colours and multipliers, its groups (each may
 * set the rarity of all its entries) and its entries. Items (or a folder of
 * them) dragged in become entries: rarity (the site's, when the item has
 * one), chance % or weight, how many (a number, dice 1d4 or a range 2-5),
 * group, "once" (picks), what it keeps out (entries, whole groups), on / off. Every change is saved
 * at once (module/rules/loot-tables.mjs). Try: one roll, or a thousand -
 * how often each entry comes out, and how many on average.
 *
 * Opened from the Token controls' dice button, or
 * `game.dogmaliter.lootTables.open()`.
 */

import {
  RARITIES,
  effectiveChance,
  entryFor,
  getTables,
  groupRef,
  groupsOf,
  multiplierOf,
  newTable,
  normalizeTable,
  pickShare,
  rarityOf,
  resultItems,
  rollTable,
  setTables,
  updateTable,
  validNumber,
} from '../rules/loot-tables.mjs';
import * as dialogs from '../helpers/dialogs.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
const escape = (text) => foundry.utils.escapeHTML(String(text ?? ''));
const percent = (value) => `${(Math.round(value * 10) / 10).toLocaleString(game.i18n.lang)}%`;

/** How many rolls "try a thousand times" makes. */
const TRIES = 1000;

let editor = null;

export class DogmaLiterLootTables extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @override */
  static DEFAULT_OPTIONS = {
    id: 'dogmaliter-loot-tables',
    classes: ['dogmaliter', 'dl-panel', 'dl-loot-tables'],
    window: { title: 'DOGMALITER.LootTables.Title', icon: 'fa-solid fa-dice', resizable: true },
    position: { width: 1040, height: 700 },
    actions: {
      tablePick: DogmaLiterLootTables.#onTablePick,
      tableCreate: DogmaLiterLootTables.#onTableCreate,
      tableCopy: DogmaLiterLootTables.#onTableCopy,
      tableDelete: DogmaLiterLootTables.#onTableDelete,
      entryDelete: DogmaLiterLootTables.#onEntryDelete,
      entryExcludes: DogmaLiterLootTables.#onEntryExcludes,
      entryOpen: DogmaLiterLootTables.#onEntryOpen,
      rarityReset: DogmaLiterLootTables.#onRarityReset,
      tryOnce: DogmaLiterLootTables.#onTryOnce,
      tryMany: DogmaLiterLootTables.#onTryMany,
    },
  };

  /** @override */
  static PARTS = {
    body: { template: 'systems/dogmaliter/templates/apps/loot-tables.hbs', scrollable: ['.dl-ltt-list', '.dl-ltt-main'] },
  };

  /** The table shown: its id. */
  #tableId = null;

  #table() {
    const tables = getTables();
    return tables.find((table) => table.id === this.#tableId) ?? tables[0] ?? null;
  }

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const tables = getTables();
    const table = this.#table();
    this.#tableId = table?.id ?? null;
    const groups = table ? groupsOf(table) : [];
    // What an excludes reference reads as: an entry's name, or «group».
    const refNames = new Map(table?.entries.map((entry) => [entry.id, entry.name]) ?? []);
    for (const name of groups) refNames.set(groupRef(name), t('DOGMALITER.LootTables.GroupRef', { name }));
    const rarityOptions = (selected, blank) => [
      { key: '', label: blank, selected: !selected },
      ...Object.keys(RARITIES).map((key) => ({ key, label: t(`DOGMALITER.LootTables.Rarity.${key}`), selected: selected === key })),
    ];
    return Object.assign(context, {
      tables: tables.map((entry) => ({
        id: entry.id,
        name: entry.name || t('DOGMALITER.LootTables.Unnamed'),
        count: entry.entries.length,
        current: entry.id === table?.id,
      })),
      table: table && {
        ...table,
        pick: table.mode === 'pick',
        rollsValid: validNumber(table.rolls),
        groupList: groups.map((name) => {
          const rarity = table.groups[name]?.rarity ?? '';
          return {
            name,
            count: table.entries.filter((entry) => entry.group === name).length,
            color: rarity ? table.rarities[rarity]?.color : '',
            rarityOptions: rarityOptions(rarity, t('DOGMALITER.LootTables.GroupOwnRarity')),
          };
        }),
        rarities: Object.keys(RARITIES).map((key) => ({ key, label: t(`DOGMALITER.LootTables.Rarity.${key}`), ...table.rarities[key] })),
        entries: table.entries.map((entry) => {
          const rarity = rarityOf(table, entry);
          const byGroup = !!(entry.group && table.groups[entry.group]?.rarity);
          return {
            ...entry,
            color: rarity ? table.rarities[rarity]?.color : '',
            multiplier: multiplierOf(table, entry),
            share: percent(table.mode === 'pick' ? pickShare(table, entry) : effectiveChance(table, entry)),
            quantityValid: validNumber(entry.quantity),
            excludesLabel: entry.excludes.map((ref) => refNames.get(ref)).filter(Boolean).join(', '),
            excludesCount: entry.excludes.filter((ref) => refNames.has(ref)).length,
            byGroup,
            rarityOptions: rarityOptions(rarity, t('DOGMALITER.LootTables.NoRarity')),
          };
        }),
      },
      groups,
    });
  }

  /** @override */
  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    this.element.addEventListener('change', (event) => this.#onChange(event));
    this.element.addEventListener('dragover', (event) => event.preventDefault());
    this.element.addEventListener('drop', (event) => this.#onDrop(event));
  }

  /** Any field changed: saved at once. */
  async #onChange(event) {
    const input = event.target;
    const table = this.#table();
    if (!table) return;
    const value = input.type === 'checkbox' ? input.checked : input.value;
    if (input.dataset.field) {
      const field = input.dataset.field;
      return updateTable(table.id, (draft) => {
        if (field === 'name') draft.name = String(value).trim();
        else if (field === 'mode') draft.mode = value === 'pick' ? 'pick' : 'chance';
        else if (field === 'rolls') draft.rolls = String(value).trim() || '1';
        else return false;
      });
    }
    if (input.dataset.group) {
      const name = input.dataset.group;
      return updateTable(table.id, (draft) => {
        draft.groups[name] = { ...(draft.groups[name] ?? {}), rarity: value in RARITIES ? value : '' };
      });
    }
    if (input.dataset.rarity) {
      const { rarity, rarityField } = input.dataset;
      return updateTable(table.id, (draft) => {
        if (!draft.rarities[rarity]) return false;
        if (rarityField === 'color') draft.rarities[rarity].color = value;
        else if (rarityField === 'multiplier') draft.rarities[rarity].multiplier = Math.max(0, Number(value) || 0);
        else return false;
      });
    }
    const entryId = input.closest('[data-entry-id]')?.dataset.entryId;
    const field = input.dataset.entryField;
    if (!entryId || !field) return;
    return updateTable(table.id, (draft) => {
      const entry = draft.entries.find((e) => e.id === entryId);
      if (!entry) return false;
      switch (field) {
        case 'rarity':
          entry.rarity = value in RARITIES ? value : '';
          break;
        case 'chance':
          entry.chance = Math.min(100, Math.max(0, Number(value) || 0));
          break;
        case 'weight':
          entry.weight = Math.max(0, Number(value) || 0);
          break;
        case 'quantity':
          entry.quantity = String(value).trim() || '1';
          break;
        case 'group':
          entry.group = String(value).trim();
          break;
        case 'unique':
        case 'enabled':
          entry[field] = !!value;
          break;
        default:
          return false;
      }
    });
  }

  /** Items, or a folder of them, dragged in: entries of the table shown (a new table if there is none). */
  async #onDrop(event) {
    event.preventDefault();
    const TextEditorImpl = foundry.applications?.ux?.TextEditor?.implementation ?? TextEditor;
    const data = TextEditorImpl.getDragEventData(event);
    let items = [];
    if (data?.type === 'Item') {
      const item = await CONFIG.Item.documentClass.fromDropData(data);
      if (item) items = [item];
    } else if (data?.type === 'Folder') {
      const folder = await CONFIG.Folder.documentClass.fromDropData(data);
      if (folder?.type !== 'Item') return;
      items = folder.pack ? await game.packs.get(folder.pack).getDocuments({ folder: folder.id }) : folder.contents;
    }
    if (!items.length) return;
    const tables = getTables();
    let table = tables.find((entry) => entry.id === this.#tableId);
    if (!table) {
      table = newTable(t('DOGMALITER.LootTables.NewName'));
      tables.push(table);
      this.#tableId = table.id;
    }
    table.entries.push(...items.map((item) => entryFor(item)));
    await setTables(tables);
  }

  static #onTablePick(event, target) {
    this.#tableId = target.closest('[data-table-id]')?.dataset.tableId ?? null;
    this.render();
  }

  static async #onTableCreate() {
    const table = newTable(t('DOGMALITER.LootTables.NewName'));
    this.#tableId = table.id;
    await setTables([...getTables(), table]);
  }

  static async #onTableCopy() {
    const table = this.#table();
    if (!table) return;
    const copy = normalizeTable({ ...foundry.utils.deepClone(table), id: foundry.utils.randomID(), name: t('DOGMALITER.LootTables.CopyName', { name: table.name }) });
    this.#tableId = copy.id;
    await setTables([...getTables(), copy]);
  }

  static async #onTableDelete() {
    const table = this.#table();
    if (!table) return;
    const sure = await dialogs.confirm({
      window: { title: t('DOGMALITER.LootTables.Delete') },
      content: `<p>${escape(t('DOGMALITER.LootTables.DeleteConfirm', { name: table.name || t('DOGMALITER.LootTables.Unnamed') }))}</p>`,
    });
    if (!sure) return;
    this.#tableId = null;
    await setTables(getTables().filter((entry) => entry.id !== table.id));
  }

  static async #onEntryDelete(event, target) {
    const table = this.#table();
    const entryId = target.closest('[data-entry-id]')?.dataset.entryId;
    if (!table || !entryId) return;
    await updateTable(table.id, (draft) => {
      draft.entries = draft.entries.filter((entry) => entry.id !== entryId);
      for (const entry of draft.entries) entry.excludes = entry.excludes.filter((id) => id !== entryId);
    });
  }

  /** What an entry keeps out: the table's other entries, ticked. */
  static async #onEntryExcludes(event, target) {
    const table = this.#table();
    const entryId = target.closest('[data-entry-id]')?.dataset.entryId;
    const entry = table?.entries.find((e) => e.id === entryId);
    if (!entry) return;
    const others = table.entries.filter((e) => e.id !== entryId);
    // Whole groups - not its own: that one excludes the rest already.
    const groups = groupsOf(table).filter((name) => name !== entry.group);
    if (!others.length && !groups.length) return ui.notifications.info(t('DOGMALITER.LootTables.NoOthers'));
    const box = (value, inner) =>
      `<label class="dl-check dl-ltt-exclude"><input type="checkbox" name="excludes" value="${escape(value)}" ${entry.excludes.includes(value) ? 'checked' : ''}>${inner}</label>`;
    const groupRows = groups
      .map((name) => {
        const count = table.entries.filter((e) => e.group === name).length;
        return box(groupRef(name), `<i class="fa-solid fa-layer-group"></i>${escape(name)} <span class="dl-hint">(${count})</span>`);
      })
      .join('');
    const entryRows = others.map((other) => box(other.id, `<img src="${escape(other.img)}" alt="">${escape(other.name)}`)).join('');
    const rows = `${groupRows ? `<h4>${escape(t('DOGMALITER.LootTables.Groups'))}</h4>${groupRows}` : ''}${entryRows ? `<h4>${escape(t('DOGMALITER.LootTables.Entries'))}</h4>${entryRows}` : ''}`;
    const chosen = await dialogs.wait({
      window: { title: t('DOGMALITER.LootTables.ExcludesTitle', { name: entry.name }), icon: 'fa-solid fa-ban' },
      content: `<p class="hint">${escape(t('DOGMALITER.LootTables.ExcludesHint'))}</p><div class="dl-ltt-excludes">${rows}</div>`,
      buttons: [
        {
          action: 'ok',
          label: 'DOGMALITER.Loot.Save',
          icon: 'fa-solid fa-check',
          default: true,
          callback: (e, button) => [...button.form.querySelectorAll('input[name="excludes"]:checked')].map((input) => input.value),
        },
        { action: 'cancel', label: 'DOGMALITER.Loot.Cancel', icon: 'fa-solid fa-xmark' },
      ],
      rejectClose: false,
    });
    if (!Array.isArray(chosen)) return;
    await updateTable(table.id, (draft) => {
      const own = draft.entries.find((e) => e.id === entryId);
      if (own) own.excludes = chosen;
    });
  }

  static async #onEntryOpen(event, target) {
    const entry = this.#table()?.entries.find((e) => e.id === target.closest('[data-entry-id]')?.dataset.entryId);
    const item = entry?.uuid ? await fromUuid(entry.uuid).catch(() => null) : null;
    if (item) item.sheet?.render(true);
    else ui.notifications.warn(t('DOGMALITER.LootTables.ItemGone'));
  }

  static async #onRarityReset() {
    const table = this.#table();
    if (table) await updateTable(table.id, (draft) => void (draft.rarities = normalizeTable({}).rarities));
  }

  /** One roll of the table, shown. */
  static async #onTryOnce() {
    const table = this.#table();
    if (!table) return;
    const items = await resultItems(await rollTable(table));
    const rows = items.length
      ? items
          .map(({ data, quantity, rarity }) => {
            const color = rarity ? table.rarities[rarity]?.color : '';
            return `<li class="dl-lw-row"${color ? ` style="--dl-rarity: ${color}"` : ''}><img src="${escape(data.img)}" alt="">
              <span class="dl-lw-name">${escape(data.name)}</span><span class="dl-lw-qty">×${quantity}</span></li>`;
          })
          .join('')
      : `<li class="dl-lw-empty">${escape(t('DOGMALITER.Container.RolledNothing'))}</li>`;
    dialogs.prompt({
      window: { title: t('DOGMALITER.LootTables.TryOnceTitle', { name: table.name || t('DOGMALITER.LootTables.Unnamed') }), icon: 'fa-solid fa-dice' },
      content: `<ol class="dl-lw-list">${rows}</ol>`,
      ok: { label: 'DOGMALITER.LootTables.Close', icon: 'fa-solid fa-check' },
      rejectClose: false,
    });
  }

  /** A thousand rolls: how often each entry came out, and how many on average when it did. */
  static async #onTryMany() {
    const table = this.#table();
    if (!table) return;
    const counts = new Map(table.entries.map((entry) => [entry.id, { times: 0, total: 0 }]));
    let empty = 0;
    let sizes = 0;
    for (let i = 0; i < TRIES; i++) {
      const results = await rollTable(table);
      if (!results.length) empty++;
      sizes += results.length;
      for (const { entry, quantity } of results) {
        const count = counts.get(entry.id);
        count.times++;
        count.total += quantity;
      }
    }
    const rows = table.entries
      .map((entry) => {
        const { times, total } = counts.get(entry.id);
        const rarity = rarityOf(table, entry);
        const color = rarity ? table.rarities[rarity]?.color : '';
        return `<tr${color ? ` style="--dl-rarity: ${color}"` : ''}><td class="dl-ltt-sim-name"><img src="${escape(entry.img)}" alt="">${escape(entry.name)}</td>
          <td>${percent((100 * times) / TRIES)}</td><td>${times ? (Math.round((10 * total) / times) / 10).toLocaleString(game.i18n.lang) : '—'}</td></tr>`;
      })
      .join('');
    dialogs.prompt({
      window: { title: t('DOGMALITER.LootTables.TryManyTitle', { count: TRIES }), icon: 'fa-solid fa-chart-simple' },
      content: `<p class="hint">${escape(t('DOGMALITER.LootTables.TryManySummary', { empty: percent((100 * empty) / TRIES), average: (Math.round((10 * sizes) / TRIES) / 10).toLocaleString(game.i18n.lang) }))}</p>
        <table class="dl-ltt-sim"><thead><tr><th>${escape(t('DOGMALITER.LootTables.Item'))}</th><th>${escape(t('DOGMALITER.LootTables.HowOften'))}</th><th>${escape(t('DOGMALITER.LootTables.AverageCount'))}</th></tr></thead><tbody>${rows}</tbody></table>`,
      ok: { label: 'DOGMALITER.LootTables.Close', icon: 'fa-solid fa-check' },
      rejectClose: false,
    });
  }
}

export const lootTables = {
  get app() {
    return editor;
  },
  open() {
    if (!game.user.isGM) return;
    editor ??= new DogmaLiterLootTables();
    return editor.render({ force: true });
  },
  close() {
    return editor?.close();
  },
  toggle() {
    return editor?.rendered ? this.close() : this.open();
  },
  refresh() {
    if (editor?.rendered) editor.render();
  },
};

/** Call at `init`: the Token controls button. */
export function registerLootTablesEditor() {
  Hooks.on('getSceneControlButtons', (controls) => {
    if (!game.user?.isGM) return;
    const tool = { name: 'dogmaliterLootTables', title: 'DOGMALITER.LootTables.Title', icon: 'fa-solid fa-dice', button: true, visible: true };
    if (Array.isArray(controls)) {
      controls.find((control) => control.name === 'token')?.tools.push({ ...tool, onClick: () => lootTables.toggle() });
      return;
    }
    const tokens = controls.tokens;
    if (!tokens) return;
    tokens.tools.dogmaliterLootTables = { ...tool, order: Object.keys(tokens.tools).length, onChange: () => lootTables.toggle() };
  });
}
