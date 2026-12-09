/**
 * Office 37's look (src/scss/utils/_office37.scss): the hero sees in black
 * and white only, and so does the table.
 *
 *   uiTheme            (each user) 'paper' - black ink on white paper, or
 *                      'ink' - the page in negative; the body gets
 *                      `dl-theme-ink`.
 *   monochromeFoundry  (the world) Foundry's own interface in greys too -
 *                      its orange and other accents (body `dl-mono`), and
 *                      the token borders by disposition on the map: friendly
 *                      white, neutral grey, hostile black.
 *   monochromeCanvas   (the world) the map itself in greys (body
 *                      `dl-mono-board`): the scene's art, tokens, lights.
 *
 * Both switch at once, without a reload; the map's borders redraw.
 *
 * Every system window has a half-moon button in its head that flips the
 * user's theme between light and dark.
 */

import { SYSTEM_ID } from './settings.mjs';

export const THEMES = { paper: 'DOGMALITER.Theme.Paper', ink: 'DOGMALITER.Theme.Ink' };

/** Foundry's colours, kept to put back when the world turns the greys off. */
let dispositionColors = null;

/** The token borders in greys: lighter is friendlier. */
const MONO_DISPOSITIONS = {
  CONTROLLED: 0xffffff,
  FRIENDLY: 0xf0f0f0,
  NEUTRAL: 0x9a9a9a,
  HOSTILE: 0x161616,
  PARTY: 0xd2d2d2,
  SECRET: 0x5a5a5a,
  INACTIVE: 0x5a5a5a,
};

function applyDispositions(mono) {
  const colors = CONFIG.Canvas?.dispositionColors;
  if (!colors) return;
  dispositionColors ??= { ...colors };
  for (const key of Object.keys(colors)) {
    colors[key] = mono && key in MONO_DISPOSITIONS ? MONO_DISPOSITIONS[key] : dispositionColors[key];
  }
  if (canvas?.ready) for (const token of canvas.tokens.placeables) token.renderFlags?.set({ refreshBorder: true });
}

/** Put the user's theme and the world's greys on the page. */
export function applyTheme() {
  const theme = game.settings.get(SYSTEM_ID, 'uiTheme');
  const mono = game.settings.get(SYSTEM_ID, 'monochromeFoundry');
  document.body.classList.toggle('dl-theme-ink', theme === 'ink');
  document.body.classList.toggle('dl-mono', !!mono);
  document.body.classList.toggle('dl-mono-board', !!game.settings.get(SYSTEM_ID, 'monochromeCanvas'));
  applyDispositions(!!mono);
}

/** Light <-> dark, for this user. */
export function toggleTheme() {
  const theme = game.settings.get(SYSTEM_ID, 'uiTheme');
  return game.settings.set(SYSTEM_ID, 'uiTheme', theme === 'ink' ? 'paper' : 'ink');
}

/** The half-moon button in a system window's head (ApplicationV2), before its close button. */
function addThemeButton(app, element) {
  const win = element instanceof HTMLElement ? element : app.element;
  // Dialogs are short-lived: no button there.
  if (!win?.classList.contains('dogmaliter') || win.classList.contains('dl-dialog')) return;
  const header = win.querySelector(':scope > .window-header');
  if (!header || header.querySelector('.dl-theme-toggle')) return;
  const label = game.i18n.localize('DOGMALITER.Theme.Toggle');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'header-control icon fa-solid fa-circle-half-stroke dl-theme-toggle';
  button.dataset.tooltip = label;
  button.setAttribute('aria-label', label);
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    toggleTheme();
  });
  const close = header.querySelector('[data-action="close"]');
  if (close) close.before(button);
  else header.append(button);
}

/** The same button on the old-style sheets (actor, item), as Foundry adds its own there. */
function addSheetThemeButton(sheet, buttons) {
  if (!sheet.options?.classes?.includes('dogmaliter')) return;
  buttons.unshift({
    label: game.i18n.localize('DOGMALITER.Theme.Short'),
    class: 'dl-theme-toggle',
    icon: 'fa-solid fa-circle-half-stroke',
    onclick: () => toggleTheme(),
  });
}

export function registerTheme() {
  game.settings.register(SYSTEM_ID, 'uiTheme', {
    name: 'DOGMALITER.Theme.Setting',
    hint: 'DOGMALITER.Theme.SettingHint',
    scope: 'client',
    config: true,
    type: String,
    choices: THEMES,
    default: 'paper',
    onChange: () => {
      applyTheme();
      game.dogmaliter?.gmPanel?.refresh();
    },
  });
  game.settings.register(SYSTEM_ID, 'monochromeFoundry', {
    name: 'DOGMALITER.Theme.Mono',
    hint: 'DOGMALITER.Theme.MonoHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
    onChange: () => {
      applyTheme();
      game.dogmaliter?.gmPanel?.refresh();
    },
  });
  game.settings.register(SYSTEM_ID, 'monochromeCanvas', {
    name: 'DOGMALITER.Theme.Board',
    hint: 'DOGMALITER.Theme.BoardHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: false,
    onChange: () => {
      applyTheme();
      game.dogmaliter?.gmPanel?.refresh();
    },
  });
  Hooks.on('renderApplicationV2', addThemeButton);
  Hooks.on('getActorSheetHeaderButtons', addSheetThemeButton);
  Hooks.on('getItemSheetHeaderButtons', addSheetThemeButton);
  // The body is there at init; the world's settings too.
  applyTheme();
  Hooks.once('ready', applyTheme);
}
