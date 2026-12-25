/**
 * Requests a player sends to the active GM's client, for changes they may
 * not make themselves (another actor's items, a tile's flags), with the
 * answer sent back to them.
 *
 *   registerGmHandler('lootPickUp', async (data, user) => ({ok, message, data}))
 *   const result = await askGm('lootPickUp', {...});
 *
 * A handler gets the request's data and the user who sent it, checks
 * everything again (a player's client is not trusted), and returns
 * {ok, message, data}: `message` an i18n key, `data` its values. Handlers run
 * one at a time, in the order the requests came, so two players cannot both
 * take the same thing. The GM's own requests run on their client directly,
 * through the same queue.
 */

import { SYSTEM_ID } from './settings.mjs';

const SOCKET = `system.${SYSTEM_ID}`;
const TIMEOUT = 15000;

const handlers = new Map();
/** Requests waiting for the GM's answer: request id -> resolve. */
const pending = new Map();
let queue = Promise.resolve();

/** Handle `op` on the active GM's client. Call at `init`. */
export function registerGmHandler(op, handler) {
  handlers.set(op, handler);
}

function enqueue(op, data, userId) {
  const run = queue
    .then(() => {
      const handler = handlers.get(op);
      const user = game.users.get(userId);
      if (!handler || !user) return { ok: false, message: 'DOGMALITER.GmRequest.Failed' };
      return handler(data ?? {}, user);
    })
    .catch((error) => {
      console.error(`DogmaLiter | GM request "${op}" failed`, error);
      return { ok: false, message: 'DOGMALITER.GmRequest.Failed' };
    });
  queue = run;
  return run;
}

/** Run `op` on the active GM's client; resolves with its {ok, message, data}. */
export async function askGm(op, data) {
  if (game.users.activeGM?.isSelf) return enqueue(op, data, game.user.id);
  if (!game.users.activeGM) return { ok: false, message: 'DOGMALITER.GmRequest.NoGM' };
  const requestId = foundry.utils.randomID();
  return new Promise((resolve) => {
    pending.set(requestId, resolve);
    game.socket.emit(SOCKET, { action: 'gmRequest', op, requestId, userId: game.user.id, data });
    setTimeout(() => {
      if (!pending.has(requestId)) return;
      pending.delete(requestId);
      resolve({ ok: false, message: 'DOGMALITER.GmRequest.Timeout' });
    }, TIMEOUT);
  });
}

/** A result as a notification: info when it went through, a warning when not. */
export function notify(result) {
  if (!result?.message) return;
  const text = result.data ? game.i18n.format(result.message, result.data) : game.i18n.localize(result.message);
  if (result.ok) ui.notifications.info(text);
  else ui.notifications.warn(text);
}

/** Call at `ready`. */
export function registerGmRequests() {
  game.socket.on(SOCKET, async (message) => {
    if (message?.action === 'gmRequest') {
      if (!game.users.activeGM?.isSelf) return;
      const result = await enqueue(message.op, message.data, message.userId);
      game.socket.emit(SOCKET, { action: 'gmRequestResult', requestId: message.requestId, userId: message.userId, result });
    } else if (message?.action === 'gmRequestResult' && message.userId === game.user.id) {
      pending.get(message.requestId)?.(message.result);
      pending.delete(message.requestId);
    }
  });
}
