/**
 * Whose mouse cursors are shown on the map (the GM panel's Settings page).
 * Foundry shows every user's cursor to everyone (the "Show cursor"
 * permission only stops a user sending theirs). Two world settings narrow
 * that, on every client:
 *
 *   cursorsPlayers  a player's cursor is seen by: everyone ('all'), the GM
 *                   only ('gm'), nobody ('none')
 *   cursorGm        players see the GM's cursor (GMs always see each other's)
 *
 * A cursor not to be shown is simply never drawn: Foundry's ControlsLayer
 * (drawCursor / updateCursor) is wrapped, so it holds for whatever sends
 * cursor positions. A user's own cursor is the mouse itself, never drawn.
 */

import { SYSTEM_ID } from './settings.mjs';

/** Does this client show `user`'s cursor? */
export function showsCursorOf(user) {
  if (!user || user.isSelf) return false;
  let players = 'all';
  let gm = true;
  try {
    players = game.settings.get(SYSTEM_ID, 'cursorsPlayers');
    gm = game.settings.get(SYSTEM_ID, 'cursorGm');
  } catch {
    return true;
  }
  if (user.isGM) return game.user.isGM || gm;
  if (players === 'none') return false;
  if (players === 'gm') return game.user.isGM;
  return true;
}

/** Hide the cursors that should not be shown now; the rest come back with their next move. */
export function refreshCursors() {
  if (!canvas?.ready || !canvas.controls?.updateCursor) return;
  for (const user of game.users) {
    if (!user.isSelf && !showsCursorOf(user)) canvas.controls.updateCursor(user, null);
  }
}

/** Call at `init`: the settings, and the ControlsLayer's cursors kept to them. */
export function registerCursors() {
  const onChange = () => {
    refreshCursors();
    game.dogmaliter?.gmPanel?.refresh();
  };
  game.settings.register(SYSTEM_ID, 'cursorsPlayers', {
    scope: 'world',
    config: false,
    type: String,
    choices: { all: 'all', gm: 'gm', none: 'none' },
    default: 'all',
    onChange,
  });
  game.settings.register(SYSTEM_ID, 'cursorGm', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: true,
    onChange,
  });

  const Layer = CONFIG.Canvas?.layers?.controls?.layerClass;
  const proto = Layer?.prototype;
  if (!proto?.updateCursor || !proto?.drawCursor) {
    console.warn('DogmaLiter | the cursor settings cannot work: ControlsLayer has no drawCursor / updateCursor');
    return;
  }
  const { drawCursor, updateCursor } = proto;
  proto.updateCursor = function (user, position) {
    return updateCursor.call(this, user, user?.isSelf || showsCursorOf(user) ? position : null);
  };
  proto.drawCursor = function (user) {
    const cursor = drawCursor.call(this, user);
    if (cursor && !user?.isSelf && !showsCursorOf(user)) cursor.visible = false;
    return cursor;
  };
}
