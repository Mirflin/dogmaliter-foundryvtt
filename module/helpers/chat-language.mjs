/**
 * The skill's chat card and its multiplier window are in Russian whatever
 * language the client is in - as the system's macros (macros/*.js) write
 * theirs. The system's own Russian strings (lang/ru.json) are loaded once, at
 * `ready`; `inRussian(fn)` runs `fn` - which must not wait on anything - with
 * them in place of the client's, so `game.i18n` gives Russian inside it.
 * Strings Russian does not have (Foundry's own, in an English client) come
 * out as they are.
 */

let russian = null;

/** Call at `ready`: load the Russian strings (none needed in a Russian client). */
export async function loadChatLanguage() {
  if (game.i18n.lang === 'ru') return;
  try {
    const json = await foundry.utils.fetchJsonWithTimeout('systems/dogmaliter/lang/ru.json');
    russian = foundry.utils.mergeObject(foundry.utils.deepClone(game.i18n.translations), json, { inplace: false });
  } catch (error) {
    console.warn('DogmaLiter | Russian strings for the chat cards could not be loaded', error);
  }
}

/**
 * Run `fn` with Russian strings.
 * @template T
 * @param {() => T} fn   synchronous
 * @returns {T}
 */
export function inRussian(fn) {
  if (!russian) return fn();
  const own = game.i18n.translations;
  game.i18n.translations = russian;
  try {
    return fn();
  } finally {
    game.i18n.translations = own;
  }
}
