/**
 * Players' characters first. An actor a player (a user who is not a GM) owns
 * is a player's character; every list and search of the system puts those
 * above the rest - the effect manager's tokens, the GM panel's talents, the
 * skill library's "Give", the talent editor's "Assigned to" - and so does
 * Foundry's Actors sidebar (within each folder, the players' characters come
 * first, marked with a person icon).
 */

/** Does a player (not a GM) own this actor? */
export function isPlayerCharacter(actor) {
  return !!actor?.hasPlayerOwner;
}

/** Sort: players' characters first, then by name. Takes actors, or anything with `.actor`. */
export function playersFirst(a, b) {
  const actorA = a?.actor ?? a;
  const actorB = b?.actor ?? b;
  return isPlayerCharacter(actorB) - isPlayerCharacter(actorA) || String(a?.name ?? actorA?.name ?? '').localeCompare(String(b?.name ?? actorB?.name ?? ''));
}

/**
 * Foundry's Actors sidebar: in each list (the top one, each folder's), the
 * players' characters are moved above the others - in their order - and get
 * a mark. Folders stay where they are. The Settings page of the GM panel can
 * switch the sidebar part off (`playersFirstSidebar`); the system's own
 * lists keep the order.
 */
function reorderDirectory(app, element) {
  if (!sidebarOn()) return;
  const root = element instanceof HTMLElement ? element : element?.[0];
  if (!root) return;
  const lists = root.querySelectorAll('ol.directory-list, ol.subdirectory');
  for (const list of lists) {
    const entries = [...list.children].filter((li) => li.matches('.directory-item.entry, .directory-item.document'));
    if (entries.length < 2) {
      for (const li of entries) mark(li);
      continue;
    }
    const players = entries.filter((li) => isPlayerCharacter(game.actors.get(li.dataset.entryId ?? li.dataset.documentId)));
    if (!players.length) continue;
    const others = entries.filter((li) => !players.includes(li));
    // Put them back in place of the first entry: players first.
    const anchor = entries[0];
    const marker = document.createComment('');
    list.insertBefore(marker, anchor);
    for (const li of [...players, ...others]) list.insertBefore(li, marker);
    marker.remove();
    for (const li of entries) mark(li);
  }
}

/** The person icon beside a player's character in the sidebar. */
function mark(li) {
  const actor = game.actors.get(li.dataset.entryId ?? li.dataset.documentId);
  const name = li.querySelector('.entry-name, .document-name');
  if (!name || name.querySelector('.dl-player-mark')) return;
  if (!isPlayerCharacter(actor)) return;
  const icon = document.createElement('i');
  icon.className = 'fa-solid fa-user dl-player-mark';
  icon.dataset.tooltip = game.i18n.localize('DOGMALITER.Players.Mark');
  icon.setAttribute('inert', '');
  name.prepend(icon);
}

/** The GM's Settings page can leave the Actors sidebar in Foundry's order. */
function sidebarOn() {
  try {
    return game.settings.get('dogmaliter', 'playersFirstSidebar') !== false;
  } catch {
    return true;
  }
}

/** Call at `init`. */
export function registerPlayersFirst() {
  game.settings.register('dogmaliter', 'playersFirstSidebar', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: true,
    onChange: () => {
      ui.actors?.render();
      game.dogmaliter?.gmPanel?.refresh();
    },
  });
  Hooks.on('renderActorDirectory', reorderDirectory);
  // Who owns an actor changes: the sidebar's order follows.
  Hooks.on('updateActor', (actor, changes) => {
    if ('ownership' in changes) ui.actors?.render();
  });
}
