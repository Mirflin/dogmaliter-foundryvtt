/**
 * Hotkeys: which key opens which window - or which page of it. They are
 * Foundry's own keybindings (Configure Controls -> DogmaLiter shows the same
 * ones), kept per browser like every keybinding; the GM panel's Hotkeys page
 * sets them in place (module/apps/gm-panel.mjs).
 *
 *   GM panel         the panel; or straight on one of its pages
 *   Effect manager   the manager; or straight on Effects / Skills / Character
 *   Skills, talents  the skill library (GM); the talent trees of the selected
 *                    token's character, or of your own (everyone)
 *   Foundry          the character sheet (core's own, default C)
 *
 * The panel, the manager and the library register their plain "open" key
 * themselves (settings.mjs, effect-manager.mjs, skill-library.mjs); the
 * others are registered here. None has a key until one is set.
 */

import { SYSTEM_ID } from './settings.mjs';

/** The GM panel's pages a key can open straight away. */
const GM_PAGES = [
  { page: 'scene', icon: 'fa-solid fa-map', label: 'DOGMALITER.Panel.TabScene' },
  { page: 'groups', icon: 'fa-solid fa-people-group', label: 'DOGMALITER.Panel.TabGroups' },
  { page: 'regions', icon: 'fa-solid fa-draw-polygon', label: 'DOGMALITER.Panel.TabRegions' },
  { page: 'sounds', icon: 'fa-solid fa-volume-high', label: 'DOGMALITER.Panel.TabSounds' },
  { page: 'music', icon: 'fa-solid fa-music', label: 'DOGMALITER.Panel.TabMusic' },
  { page: 'log', icon: 'fa-solid fa-list-ul', label: 'DOGMALITER.Panel.TabLog' },
  { page: 'talents', icon: 'fa-solid fa-sitemap', label: 'DOGMALITER.Panel.TabTalents' },
  { page: 'macros', icon: 'fa-solid fa-code', label: 'DOGMALITER.Panel.TabMacros' },
  { page: 'settings', icon: 'fa-solid fa-gear', label: 'DOGMALITER.Panel.TabSettings' },
];

/** The effect manager's pages. */
const EM_PAGES = [
  { page: 'effects', icon: 'fa-solid fa-wand-sparkles', label: 'DOGMALITER.Effects.TabEffects' },
  { page: 'skills', icon: 'fa-solid fa-book', label: 'DOGMALITER.Effects.TabSkills' },
  { page: 'character', icon: 'fa-solid fa-user-pen', label: 'DOGMALITER.Effects.TabCharacter' },
];

/**
 * What the Hotkeys page lists, in groups. Each key: `namespace`, `action`
 * (as registered), `icon`, `label` (a lang key; `page` - a page's name to
 * format it with), `gmOnly`.
 */
export const HOTKEY_GROUPS = [
  {
    id: 'panel',
    icon: 'fa-solid fa-sliders',
    label: 'DOGMALITER.Hotkeys.GroupPanel',
    keys: [
      { namespace: SYSTEM_ID, action: 'openGmPanel', icon: 'fa-solid fa-sliders', label: 'DOGMALITER.Panel.Open', gmOnly: true },
      ...GM_PAGES.map((p) => ({ namespace: SYSTEM_ID, action: `gmPanel-${p.page}`, icon: p.icon, label: 'DOGMALITER.Hotkeys.PanelPage', page: p.label, gmOnly: true })),
    ],
  },
  {
    id: 'manager',
    icon: 'fa-solid fa-wand-magic-sparkles',
    label: 'DOGMALITER.Hotkeys.GroupManager',
    keys: [
      { namespace: SYSTEM_ID, action: 'openEffectManager', icon: 'fa-solid fa-wand-magic-sparkles', label: 'DOGMALITER.Effects.Open', gmOnly: true },
      ...EM_PAGES.map((p) => ({ namespace: SYSTEM_ID, action: `effectManager-${p.page}`, icon: p.icon, label: 'DOGMALITER.Hotkeys.ManagerPage', page: p.label, gmOnly: true })),
    ],
  },
  {
    id: 'skills',
    icon: 'fa-solid fa-book',
    label: 'DOGMALITER.Hotkeys.GroupSkills',
    keys: [
      { namespace: SYSTEM_ID, action: 'openSkillLibrary', icon: 'fa-solid fa-book', label: 'DOGMALITER.Skills.LibraryOpen', gmOnly: true },
      { namespace: SYSTEM_ID, action: 'openTalents', icon: 'fa-solid fa-star', label: 'DOGMALITER.Hotkeys.Talents', gmOnly: false },
    ],
  },
  {
    id: 'core',
    icon: 'fa-solid fa-dice-d20',
    label: 'DOGMALITER.Hotkeys.GroupCore',
    keys: [
      { namespace: 'core', action: 'characterSheet', icon: 'fa-solid fa-user', label: 'KEYBINDINGS.ToggleCharacterSheet', gmOnly: false },
    ],
  },
];

/** The keys set for one entry (bindings: `{key, modifiers}`). */
export function hotkeyBindings(entry) {
  try {
    return foundry.utils.deepClone(game.keybindings.get(entry.namespace, entry.action) ?? []);
  } catch {
    return [];
  }
}

/** Set an entry's keys (`undefined`: back to its default). */
export function setHotkey(entry, bindings) {
  return game.keybindings.set(entry.namespace, entry.action, bindings);
}

/** "Ctrl + Shift + E" */
export function bindingLabel(binding) {
  const { KeyboardManager } = foundry.helpers.interaction;
  const names = { Control: 'Ctrl', Shift: 'Shift', Alt: 'Alt' };
  const parts = (binding.modifiers ?? []).map((m) => names[m] ?? m);
  parts.push(KeyboardManager.getKeycodeDisplayString(binding.key));
  return parts.join(' + ');
}

/** The names of the other actions the same key (with the same modifiers) does. */
export function bindingConflicts(binding, ownId) {
  const same = (b) => b?.key === binding.key && [...(b.modifiers ?? [])].sort().join() === [...(binding.modifiers ?? [])].sort().join();
  const out = [];
  for (const [id, bindings] of game.keybindings.bindings ?? []) {
    if (id === ownId || !bindings?.some(same)) continue;
    const action = game.keybindings.actions.get(id);
    if (action) out.push(game.i18n.localize(action.name));
  }
  return out;
}

/** The actor the talents key opens: the selected token's, else your own character. */
function talentActor() {
  return canvas.tokens?.controlled.find((token) => token.actor?.isOwner)?.actor ?? game.user.character ?? null;
}

/** Call at `init`: the keys that open a page, and the talent trees'. */
export function registerHotkeys() {
  const bind = (action, name, onDown, restricted = true) => game.keybindings.register(SYSTEM_ID, action, {
    name,
    editable: [],
    restricted,
    onDown: () => {
      onDown();
      return true;
    },
  });
  // Formatted names: the lang is loaded by init.
  const pageName = (key, page) => () => game.i18n.format(key, { page: game.i18n.localize(page) });
  for (const p of GM_PAGES) {
    bind(`gmPanel-${p.page}`, 'DOGMALITER.Hotkeys.PanelPage', () => game.dogmaliter.gmPanel.togglePage(p.page));
  }
  for (const p of EM_PAGES) {
    bind(`effectManager-${p.page}`, 'DOGMALITER.Hotkeys.ManagerPage', () => game.dogmaliter.effectManager.togglePage(p.page));
  }
  bind('openTalents', 'DOGMALITER.Hotkeys.Talents', () => {
    const actor = talentActor();
    if (!actor) return ui.notifications.warn(game.i18n.localize('DOGMALITER.Hotkeys.NoCharacter'));
    game.dogmaliter.talents.open(actor);
  }, false);
  // Foundry shows a keybinding's name as it is: the page goes in it once the lang is there.
  Hooks.once('i18nInit', () => {
    for (const p of GM_PAGES) {
      const action = game.keybindings.actions.get(`${SYSTEM_ID}.gmPanel-${p.page}`);
      if (action) action.name = pageName('DOGMALITER.Hotkeys.PanelPage', p.label)();
    }
    for (const p of EM_PAGES) {
      const action = game.keybindings.actions.get(`${SYSTEM_ID}.effectManager-${p.page}`);
      if (action) action.name = pageName('DOGMALITER.Hotkeys.ManagerPage', p.label)();
    }
  });
}
