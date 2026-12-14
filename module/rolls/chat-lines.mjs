/**
 * Which lines the system's chat cards show - set on the GM panel's Macros
 * page, separately for players' characters and for NPCs.
 *
 * The cards mark their lines: `data-dl-line="<card>.<line>"` - the stat
 * check and reaction macros (macros/stat-roll.js, macros/reaction.js) and
 * the skill card (module/rules/skills.mjs). Before a message is made, the
 * lines switched off for its speaker are taken out (`preCreateChatMessage`,
 * on the client that makes it), so nobody sees them - the GM neither.
 *
 *   players   an actor a player owns
 *   npcs      any other actor (and a message with no actor: the GM's)
 *
 * One world setting, `chatLines`: {players: [hidden lines], npcs: [hidden lines]}.
 * A world macro edited by hand before the lines were marked keeps showing
 * everything - "Restore the original" on the panel brings the marks.
 */

import { SYSTEM_ID } from '../helpers/settings.mjs';

const KEY = 'chatLines';

/** The cards and their lines, in the order the card shows them. Labels: DOGMALITER.ChatLines.<card>.<line>. */
export const CHAT_LINES = {
  statRoll: {
    icon: 'fa-solid fa-dice-d20',
    lines: ['attack', 'attackMult', 'advantage', 'attackCharges', 'distance', 'crit', 'formula', 'die', 'stat', 'mult', 'formulaName'],
  },
  reaction: {
    icon: 'fa-solid fa-shield-halved',
    lines: ['formula', 'die', 'mult', 'charges'],
  },
  skill: {
    icon: 'fa-solid fa-book',
    lines: [
      'variant', 'tags', 'paid', 'targets',
      'check', 'formula', 'dice', 'mult', 'passive',
      'statCheck', 'statFormula', 'statDie', 'statMult', 'statPassive',
      'consumed', 'effects', 'description',
    ],
  },
};

/** The two groups the lines are set for. */
export const CHAT_GROUPS = ['players', 'npcs'];

/** Every line's key ("statRoll.die"). */
const ALL = new Set(Object.entries(CHAT_LINES).flatMap(([card, { lines }]) => lines.map((line) => `${card}.${line}`)));

export function registerChatLines(onChange) {
  game.settings.register(SYSTEM_ID, KEY, {
    scope: 'world',
    config: false,
    type: Object,
    default: { players: [], npcs: [] },
    onChange,
  });
}

/** The lines switched off: {players: Set, npcs: Set}. */
export function hiddenLines() {
  const stored = game.settings.get(SYSTEM_ID, KEY) ?? {};
  return Object.fromEntries(CHAT_GROUPS.map((group) => [group, new Set((Array.isArray(stored[group]) ? stored[group] : []).filter((key) => ALL.has(key)))]));
}

/** Show a line to a group, or not (GM). */
export async function setLineShown(group, key, shown) {
  if (!CHAT_GROUPS.includes(group) || !ALL.has(key)) return;
  const hidden = hiddenLines();
  if (shown) hidden[group].delete(key);
  else hidden[group].add(key);
  await game.settings.set(SYSTEM_ID, KEY, Object.fromEntries(CHAT_GROUPS.map((g) => [g, [...hidden[g]]])));
}

/** Every line of a card (or of all of them) shown to a group, or hidden (GM). */
export async function setCardShown(group, card, shown) {
  if (!CHAT_GROUPS.includes(group)) return;
  const hidden = hiddenLines();
  const keys = [...ALL].filter((key) => !card || key.startsWith(`${card}.`));
  for (const key of keys) {
    if (shown) hidden[group].delete(key);
    else hidden[group].add(key);
  }
  await game.settings.set(SYSTEM_ID, KEY, Object.fromEntries(CHAT_GROUPS.map((g) => [g, [...hidden[g]]])));
}

/** 'players' for an actor a player owns, else 'npcs'. No actor: by who writes (the GM: npcs). */
export function groupOf(actor, user = game.user) {
  if (actor) return actor.hasPlayerOwner ? 'players' : 'npcs';
  return user?.isGM ? 'npcs' : 'players';
}

/** The card's HTML without the lines switched off for this group. */
export function stripLines(html, group) {
  const hidden = hiddenLines()[group];
  if (!hidden?.size || !String(html ?? '').includes('data-dl-line')) return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  let changed = false;
  for (const element of template.content.querySelectorAll('[data-dl-line]')) {
    if (!hidden.has(element.dataset.dlLine)) continue;
    element.remove();
    changed = true;
  }
  if (!changed) return html;
  const box = document.createElement('div');
  box.append(template.content);
  return box.innerHTML;
}

/** For the panel: every card with its lines and whether each group sees them. */
export function chatLinesContext() {
  const hidden = hiddenLines();
  return Object.entries(CHAT_LINES).map(([card, { icon, lines }]) => ({
    card,
    icon,
    label: `DOGMALITER.ChatLines.${card}.title`,
    lines: lines.map((line) => {
      const key = `${card}.${line}`;
      return {
        key,
        label: `DOGMALITER.ChatLines.${card}.${line}`,
        players: !hidden.players.has(key),
        npcs: !hidden.npcs.has(key),
      };
    }),
    allPlayers: lines.every((line) => !hidden.players.has(`${card}.${line}`)),
    allNpcs: lines.every((line) => !hidden.npcs.has(`${card}.${line}`)),
  }));
}

/** Call at `ready`: lines switched off leave every card before it is posted. */
export function registerChatLineFilter() {
  Hooks.on('preCreateChatMessage', (message) => {
    const content = message.content;
    if (!String(content ?? '').includes('data-dl-line')) return;
    const MessageClass = ChatMessage.implementation ?? ChatMessage;
    const actor = MessageClass.getSpeakerActor?.(message.speaker) ?? game.actors.get(message.speaker?.actor) ?? null;
    const stripped = stripLines(content, groupOf(actor));
    if (stripped !== content) message.updateSource({ content: stripped });
  });
}
