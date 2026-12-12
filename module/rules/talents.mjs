/**
 * Talent trees: the GM draws trees of talents (module/apps/talent-editor.mjs),
 * assigns each to any number of actors, and hands out talent points (GM
 * panel -> Talents). A player spends points on their character's trees
 * (module/apps/talent-viewer.mjs): each rank of a talent can raise an
 * attribute or a resource and give skills from the skills compendium.
 *
 * Trees - the world setting `talentTrees`, an array (only the GM writes it):
 *
 *   { id, name, description,
 *     img          background picture of the canvas, or ''
 *     bgColor      background colour of the canvas (under the picture)
 *     accent       colour of what can be learnt now
 *     lineColor    colour of the connections
 *     pool         every tree has its own points (the GM gives them per tree);
 *                  'shared' - learning spends the tree's own points first,
 *                             then the actor's common pool;
 *                  'own'    - only the tree's own points
 *     actors       [actor id] - who has this tree
 *     nodes        [node], links [link] }
 *
 *   node = { id, name, icon (picture or Font Awesome classes), description,
 *     kind ('minor' | 'notable' | 'keystone' - size and look), shape, size
 *     (0 = by kind), color ('' = the tree's), x, y,
 *     hidden ('' - always seen; 'parent' - hidden until a talent leading
 *     into it is learnt; 'requirements' - hidden until the character meets
 *     its attribute requirements; 'gm' - hidden until the GM reveals it, to
 *     each character separately: `isRevealed`), maxRank, cost (points per rank),
 *     parents ('any' - one talent leading into it is enough; 'all' - every
 *     one; 'chosen' - the ones in `required`, all of them), required
 *     [nodeId], requireAll (the old spelling of parents 'all'), minSpent
 *     (points spent in the tree first), group (only one talent of a group
 *     can be learnt), excludes [nodeId] (learning this one closes those, and
 *     the other way round: either can be learnt, not both),
 *     requirements [{name, op, min}] - attributes, as a skill's,
 *     sound, soundVolume,
 *     ranks [{ bonuses: [{key, name, field, amount}], skills: [uuid],
 *              skillLevels: {<uuid>: levelId},
 *              options: [{label, bonuses, skills, skillLevels}] }] }
 *       - one entry per rank: what learning that rank gives. `key` is a
 *         resource (health, mana, ap) or 'attribute' (with `name`); `field`
 *         is 'value', 'max' or 'both'. `options`: the player picks one of
 *         them when learning the rank (on top of the rank's own bonuses
 *         and skills, which always come). `skillLevels`: the level a
 *         skill with levels is given at (none: its first level); a
 *         character who has the skill at a lower level goes up to it.
 *
 *   link = { id, from, to, style ('straight' | 'curve' | 'elbow'), minRank,
 *     requirements [{name, op, min}], color ('' = the tree's), dash ('solid'
 *     | 'dashed' | 'dotted'), width (0 = the default), arrow (shown to the
 *     players too), label } - `to` can be learnt once `from` has at least
 *     `minRank` ranks (1: learnt at all) and the character meets the
 *     connection's attribute requirements - any incoming one, every one, or
 *     the chosen ones (`parents`). A talent with no incoming connections is
 *     a root: open from the start.
 *
 * An actor's progress - `flags.dogmaliter.talents`:
 *
 *   { points: { shared: n, <treeId>: n },      unspent points
 *     trees: { <treeId>: { nodes: { <nodeId>: [rank record] } } },
 *     revealed: { <treeId>: [nodeId] } }        hidden talents the GM has shown this character
 *
 *   rank record = { cost, paid: {<pool>: n}, bonuses: [...], skills: [uuid],
 *     raised: [{item, source, from, to}] (skills it took up a level: the
 *     copy, from which level to which), created: [name], choice (the
 *     picked option's label) } - what that
 *     rank cost and gave, so that refunding it takes back exactly that,
 *     whatever the GM changed in the tree since.
 *
 * Bonuses change the stored values themselves (as the GM would by hand), so
 * every roll, macro and panel sees them; the action log shows them as
 * "talent: <name>". A missing attribute is created (and removed again when
 * the rank that created it is taken back). Skills given by a talent
 * are copies marked `flags.dogmaliter.talent` - refunding removes them; a
 * skill the actor already had is left alone and not taken back - only a
 * level the talent raised it to goes back down.
 *
 * `game.dogmaliter.talents` - see the bottom of this file.
 */

import { SYSTEM_ID } from '../helpers/settings.mjs';
import { compare, findCopy, hasSkill, pack as skillPack, requirementLabel } from './skills.mjs';
import { copyLevel, isHigher, levelIndex, levelKind, levelsOf, levelName, setLevel } from './skill-levels.mjs';
import { fireTrigger, playSound } from '../audio/triggers.mjs';
import { note as logNote } from './action-log.mjs';
import * as dialogs from '../helpers/dialogs.mjs';

export const SETTING = 'talentTrees';
const FLAG = 'talents';
const fromUuidImpl = foundry.utils.fromUuid ?? globalThis.fromUuid;
const escape = (text) => foundry.utils.escapeHTML(String(text ?? ''));
const lower = (text) => String(text ?? '').trim().toLowerCase();

/** Node looks. The clip-paths are in the stylesheet (`.dl-tt-node.shape-*`). */
export const SHAPES = {
  circle: 'DOGMALITER.Talents.Shape.circle',
  square: 'DOGMALITER.Talents.Shape.square',
  diamond: 'DOGMALITER.Talents.Shape.diamond',
  hexagon: 'DOGMALITER.Talents.Shape.hexagon',
  octagon: 'DOGMALITER.Talents.Shape.octagon',
};

/** Node kinds: their default size and shape. */
export const KINDS = {
  minor: { label: 'DOGMALITER.Talents.Kind.minor', size: 52, shape: 'circle' },
  notable: { label: 'DOGMALITER.Talents.Kind.notable', size: 70, shape: 'octagon' },
  keystone: { label: 'DOGMALITER.Talents.Kind.keystone', size: 92, shape: 'diamond' },
};

/** How a talent can be hidden from players. */
export const HIDDEN_MODES = {
  '': 'DOGMALITER.Talents.HiddenMode.none',
  parent: 'DOGMALITER.Talents.HiddenMode.parent',
  requirements: 'DOGMALITER.Talents.HiddenMode.requirements',
  gm: 'DOGMALITER.Talents.HiddenMode.gm',
};

/** A connection's shape, line and arrow. */
export const LINK_STYLES = {
  straight: 'DOGMALITER.Talents.LinkStraight',
  curve: 'DOGMALITER.Talents.LinkCurve',
  elbow: 'DOGMALITER.Talents.LinkElbow',
};
export const LINK_DASHES = {
  solid: 'DOGMALITER.Talents.LinkDash.solid',
  dashed: 'DOGMALITER.Talents.LinkDash.dashed',
  dotted: 'DOGMALITER.Talents.LinkDash.dotted',
};

/** Which of the talents leading into a talent must be learnt. */
export const PARENT_MODES = {
  any: 'DOGMALITER.Talents.ParentMode.any',
  all: 'DOGMALITER.Talents.ParentMode.all',
  chosen: 'DOGMALITER.Talents.ParentMode.chosen',
};

/** What a bonus changes: the current value, the max, or both. */
export const BONUS_FIELDS = {
  value: 'DOGMALITER.Talents.Field.value',
  max: 'DOGMALITER.Talents.Field.max',
  both: 'DOGMALITER.Talents.Field.both',
};

export const DEFAULT_ICON = 'icons/svg/aura.svg';

/* -------------------------------------------- */
/*  Blank data and clean-up                     */
/* -------------------------------------------- */

export function blankRank() {
  return { bonuses: [], skills: [], skillLevels: {}, options: [] };
}

/** One option of a rank's choice. */
export function blankOption() {
  return { label: '', bonuses: [], skills: [], skillLevels: {} };
}

export function blankBonus() {
  return { key: 'attribute', name: '', field: 'value', amount: 1 };
}

export function blankNode(x = 0, y = 0) {
  return {
    id: foundry.utils.randomID(),
    name: game.i18n.localize('DOGMALITER.Talents.NewNode'),
    icon: DEFAULT_ICON,
    description: '',
    kind: 'minor',
    shape: '',
    size: 0,
    color: '',
    x: Math.round(x),
    y: Math.round(y),
    hidden: '',
    maxRank: 1,
    cost: 1,
    requireAll: false,
    parents: 'any',
    required: [],
    minSpent: 0,
    group: '',
    excludes: [],
    requirements: [],
    sound: '',
    soundVolume: 0.8,
    ranks: [blankRank()],
  };
}

export function blankTree(name = game.i18n.localize('DOGMALITER.Talents.NewTree')) {
  return {
    id: foundry.utils.randomID(),
    name,
    description: '',
    img: '',
    bgColor: '#14181b',
    accent: '#16a3a8',
    lineColor: '#c9a54a',
    pool: 'shared',
    actors: [],
    nodes: [],
    links: [],
  };
}

const num = (value, fallback = 0) => (Number.isFinite(Number(value)) && value !== '' && value !== null ? Number(value) : fallback);

/** A node with every field present and of the right kind - for imports and old data. */
export function cleanNode(node = {}) {
  const base = blankNode();
  const out = { ...base, ...node };
  out.id = String(node.id || base.id);
  out.name = String(out.name ?? '');
  out.icon = String(out.icon || DEFAULT_ICON);
  out.description = String(out.description ?? '');
  out.kind = out.kind in KINDS ? out.kind : 'minor';
  out.shape = out.shape in SHAPES ? out.shape : '';
  out.size = Math.max(0, Math.round(num(out.size)));
  out.color = String(out.color ?? '');
  out.x = Math.round(num(out.x));
  out.y = Math.round(num(out.y));
  // Before the two modes it was a tick: hidden until the talent before it is learnt.
  out.hidden = out.hidden === true ? 'parent' : out.hidden in HIDDEN_MODES ? out.hidden : '';
  out.maxRank = Math.clamp(Math.round(num(out.maxRank, 1)), 1, 20);
  out.cost = Math.max(0, Math.round(num(out.cost, 1)));
  // Before the modes: a tick, requireAll (every parent, not any one).
  out.parents = node.parents in PARENT_MODES ? node.parents : node.requireAll ? 'all' : 'any';
  out.requireAll = out.parents === 'all';
  out.required = [...new Set((Array.isArray(out.required) ? out.required : []).filter((id) => typeof id === 'string' && id))];
  out.excludes = [...new Set((Array.isArray(out.excludes) ? out.excludes : []).filter((id) => typeof id === 'string' && id && id !== out.id))];
  out.minSpent = Math.max(0, Math.round(num(out.minSpent)));
  out.group = String(out.group ?? '').trim();
  out.requirements = cleanRequirements(out.requirements);
  out.sound = String(out.sound ?? '');
  out.soundVolume = Math.clamp(num(out.soundVolume, 0.8), 0, 1);
  const ranks = Array.isArray(out.ranks) ? out.ranks : [];
  out.ranks = Array.from({ length: out.maxRank }, (_, i) => {
    const rank = ranks[i] ?? {};
    return {
      ...cleanReward(rank),
      options: (Array.isArray(rank.options) ? rank.options : [])
        .filter((o) => o && typeof o === 'object')
        .map((o) => ({ label: String(o.label ?? ''), ...cleanReward(o) })),
    };
  });
  return out;
}

/** Bonuses and skills, cleaned: a rank's own, or one option's. */
function cleanReward(reward) {
  return {
    bonuses: (Array.isArray(reward.bonuses) ? reward.bonuses : [])
      .filter((b) => b && typeof b === 'object')
      .map((b) => {
        const key = b.key in CONFIG.DOGMALITER.resources || b.key === 'attribute' ? b.key : 'attribute';
        return {
          key,
          name: String(b.name ?? ''),
          // An attribute's bonus goes to its value; current / max is for resources.
          field: key !== 'attribute' && b.field in BONUS_FIELDS ? b.field : 'value',
          amount: num(b.amount),
        };
      }),
    skills: (Array.isArray(reward.skills) ? reward.skills : []).filter((uuid) => typeof uuid === 'string' && uuid),
    // The level each skill is given at; only for skills it gives.
    skillLevels: Object.fromEntries(
      Object.entries(reward.skillLevels && typeof reward.skillLevels === 'object' ? reward.skillLevels : {})
        .filter(([uuid, id]) => typeof id === 'string' && id && (reward.skills ?? []).includes(uuid))
    ),
  };
}

/** Attribute requirements, cleaned: [{name, op, min}]. */
function cleanRequirements(list) {
  return (Array.isArray(list) ? list : [])
    .filter((r) => r && typeof r === 'object')
    .map((r) => ({ name: String(r.name ?? ''), op: r.op in CONFIG.DOGMALITER.requirementOps ? r.op : '>=', min: num(r.min) }));
}

/** A connection with every field present. */
export function cleanLink(link = {}, fromMaxRank = 20) {
  return {
    id: String(link.id || foundry.utils.randomID()),
    from: link.from,
    to: link.to,
    style: link.style in LINK_STYLES ? link.style : 'straight',
    minRank: Math.clamp(Math.round(num(link.minRank, 1)), 1, fromMaxRank),
    requirements: cleanRequirements(link.requirements),
    color: /^#[0-9a-f]{6}$/i.test(String(link.color ?? '')) ? link.color : '',
    dash: link.dash in LINK_DASHES ? link.dash : 'solid',
    width: Math.clamp(Math.round(num(link.width)), 0, 12),
    arrow: !!link.arrow,
    label: String(link.label ?? '').trim(),
  };
}

/** A tree with every field present - for imports and old data. */
export function cleanTree(tree = {}) {
  const base = blankTree();
  const out = { ...base, ...tree };
  out.id = String(tree.id || base.id);
  out.name = String(out.name ?? '').trim() || base.name;
  out.description = String(out.description ?? '');
  out.img = String(out.img ?? '');
  out.bgColor = /^#[0-9a-f]{6}$/i.test(String(out.bgColor ?? '')) ? out.bgColor : base.bgColor;
  out.accent = String(out.accent || base.accent);
  out.lineColor = String(out.lineColor || base.lineColor);
  out.pool = out.pool === 'own' ? 'own' : 'shared';
  out.actors = [...new Set((Array.isArray(out.actors) ? out.actors : []).filter((id) => typeof id === 'string'))];
  out.nodes = (Array.isArray(out.nodes) ? out.nodes : []).map(cleanNode);
  const ids = new Set(out.nodes.map((node) => node.id));
  const seen = new Set();
  out.links = (Array.isArray(out.links) ? out.links : [])
    .filter((link) => link && ids.has(link.from) && ids.has(link.to) && link.from !== link.to)
    .filter((link) => {
      const key = `${link.from}>${link.to}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((link) => cleanLink(link, out.nodes.find((n) => n.id === link.from)?.maxRank ?? 1));
  // Chosen parents and exclusions only point at talents that are there (and lead in).
  for (const node of out.nodes) {
    const parents = new Set(out.links.filter((link) => link.to === node.id).map((link) => link.from));
    node.required = node.required.filter((id) => parents.has(id));
    node.excludes = node.excludes.filter((id) => ids.has(id));
  }
  return out;
}

/* -------------------------------------------- */
/*  Trees: storage                              */
/* -------------------------------------------- */

/** Every tree, cleaned - a copy, safe to change. */
export function getTrees() {
  return (game.settings.get(SYSTEM_ID, SETTING) ?? []).map(cleanTree);
}

/** One tree by id, or null. */
export function getTree(id) {
  return getTrees().find((tree) => tree.id === id) ?? null;
}

/** Save one tree (new or changed). GM only. */
export async function saveTree(tree) {
  const trees = getTrees();
  const clean = cleanTree(tree);
  const index = trees.findIndex((t) => t.id === clean.id);
  const before = new Set(index >= 0 ? trees[index].actors : []);
  if (index >= 0) trees[index] = clean;
  else trees.push(clean);
  await game.settings.set(SYSTEM_ID, SETTING, trees);
  // Trees given and taken away go to the action log.
  const after = new Set(clean.actors);
  for (const id of after) if (!before.has(id)) logTalent(game.actors.get(id), 'Given', { tree: clean.name });
  for (const id of before) if (!after.has(id)) logTalent(game.actors.get(id), 'Taken', { tree: clean.name });
  return clean;
}

/** Delete a tree. Actors keep their progress in it until it is reset. */
export async function deleteTree(id) {
  await game.settings.set(SYSTEM_ID, SETTING, getTrees().filter((tree) => tree.id !== id));
}

/** A copy of a tree with new ids, nobody assigned. */
export async function duplicateTree(id) {
  const tree = getTree(id);
  if (!tree) return null;
  const copy = cloneWithNewIds(tree);
  copy.name = game.i18n.format('DOGMALITER.Talents.CopyName', { name: tree.name });
  copy.actors = [];
  return saveTree(copy);
}

/** The same tree with every id new - nodes, links and the tree. */
export function cloneWithNewIds(tree) {
  const copy = foundry.utils.deepClone(tree);
  const map = new Map(copy.nodes.map((node) => [node.id, foundry.utils.randomID()]));
  copy.id = foundry.utils.randomID();
  for (const node of copy.nodes) node.id = map.get(node.id);
  copy.links = copy.links.map((link) => ({ ...link, id: foundry.utils.randomID(), from: map.get(link.from), to: map.get(link.to) }));
  return cleanTree(copy);
}

/** Give or take a tree from an actor. */
export async function assign(treeId, actorId, on) {
  const tree = getTree(treeId);
  if (!tree) return;
  const actors = new Set(tree.actors);
  if (on) actors.add(actorId);
  else actors.delete(actorId);
  tree.actors = [...actors];
  await saveTree(tree);
}

/** The trees an actor has, in setting order. */
export function treesOf(actor) {
  if (!actor) return [];
  return getTrees().filter((tree) => tree.actors.includes(actor.id));
}

/* -------------------------------------------- */
/*  An actor's progress                         */
/* -------------------------------------------- */

/** The actor's talent flag, cleaned - a copy. */
export function progress(actor) {
  const raw = foundry.utils.deepClone(actor?.getFlag?.(SYSTEM_ID, FLAG) ?? {});
  const points = raw.points && typeof raw.points === 'object' ? raw.points : {};
  const revealed = raw.revealed && typeof raw.revealed === 'object' ? raw.revealed : {};
  const trees = raw.trees && typeof raw.trees === 'object' ? raw.trees : {};
  for (const [id, data] of Object.entries(trees)) {
    if (!data || typeof data !== 'object') trees[id] = { nodes: {} };
    else trees[id].nodes = data.nodes && typeof data.nodes === 'object' ? data.nodes : {};
    for (const [nodeId, records] of Object.entries(trees[id].nodes)) {
      if (!Array.isArray(records)) trees[id].nodes[nodeId] = [];
    }
  }
  return { points, trees, revealed };
}

/** Does the tree also draw on the actor's common pool (after its own points)? */
export function usesShared(tree) {
  return tree?.pool !== 'own';
}

/** Unspent points in a pool: 'shared' or a tree's id. */
export function pointsIn(actor, pool = 'shared') {
  return Math.max(0, num(progress(actor).points[pool]));
}

/** Unspent points a tree can use: its own, and the common pool unless it keeps to its own. */
export function pointsFor(actor, tree) {
  if (!tree) return 0;
  return pointsIn(actor, tree.id) + (usesShared(tree) ? pointsIn(actor, 'shared') : 0);
}

/** A tree's points apart: `{own, shared (null when it does not use them), total}`. */
export function pointsOf(actor, tree) {
  const own = pointsIn(actor, tree.id);
  const shared = usesShared(tree) ? pointsIn(actor, 'shared') : null;
  return { own, shared, total: own + (shared ?? 0) };
}

/** How a cost is paid in a tree: its own points first, then the common pool. `{<pool>: n}`. */
function payment(actor, tree, cost) {
  const own = Math.min(pointsIn(actor, tree.id), cost);
  const paid = {};
  if (own) paid[tree.id] = own;
  if (cost - own) paid.shared = cost - own;
  return paid;
}

/** Where a rank's points came from: `paid`, or the one pool older records name. */
function paidOf(record, tree) {
  if (record?.paid && typeof record.paid === 'object') return record.paid;
  const pool = record?.pool || (tree?.pool === 'own' ? tree.id : 'shared');
  return { [pool]: num(record?.cost) };
}

/* -------------------------------------------- */
/*  The action log                              */
/* -------------------------------------------- */

/** A line of kind 'talent' in the action log (module/rules/action-log.mjs), in this client's language. */
function logTalent(actor, key, data) {
  if (!actor) return;
  const text = game.i18n.format(`DOGMALITER.Talents.Log.${key}`, data).replace(/\s+/g, ' ').trim();
  logNote(actor, text.charAt(0).toUpperCase() + text.slice(1), 'talent');
}

/** "общие" / "дерево «Огонь»" - a pool in words. */
function poolLabel(pool) {
  if (pool === 'shared') return game.i18n.localize('DOGMALITER.Talents.Log.PoolShared');
  return game.i18n.format('DOGMALITER.Talents.Log.PoolTree', { tree: getTree(pool)?.name ?? '?' });
}

/** "дерево «Огонь» 1, общие 1" - points by pool, or "0". */
function paidText(paid = {}) {
  const parts = Object.entries(paid).filter(([, n]) => num(n)).map(([pool, n]) => `${poolLabel(pool)} ${num(n)}`);
  return parts.join(', ') || '0';
}

/** " Получено: Сила +1, Рывок." - or nothing. */
function gainedText(list) {
  return list.length ? game.i18n.format('DOGMALITER.Talents.Log.Gained', { list: list.join(', ') }) : '';
}

/** " Забрано: Сила +1, Рывок." - or nothing. */
function lostText(list) {
  return list.length ? game.i18n.format('DOGMALITER.Talents.Log.Lost', { list: list.join(', ') }) : '';
}

/** The ranks learnt in a tree: { nodeId: rank }. */
export function ranksIn(actor, treeId) {
  const nodes = progress(actor).trees[treeId]?.nodes ?? {};
  return Object.fromEntries(Object.entries(nodes).map(([id, records]) => [id, records.length]));
}

/** Points spent in a tree (what the learnt ranks cost when learnt). */
export function spentIn(actor, treeId) {
  const nodes = progress(actor).trees[treeId]?.nodes ?? {};
  return Object.values(nodes).reduce((sum, records) => sum + records.reduce((s, r) => s + num(r?.cost), 0), 0);
}

/** The tree ids the actor has progress in (assigned now or not). */
export function treeIdsWithProgress(actor) {
  return Object.entries(progress(actor).trees)
    .filter(([, data]) => Object.values(data.nodes).some((records) => records.length))
    .map(([id]) => id);
}

/**
 * Set or change a pool's points. GM panel: "5" sets, "+2" / "-1" changes.
 * Never below 0.
 */
export async function setPoints(actor, pool, value, { relative = false } = {}) {
  const current = pointsIn(actor, pool);
  const next = Math.max(0, Math.round(relative ? current + num(value) : num(value)));
  if (next === current) return next;
  await actor.update({ [`flags.${SYSTEM_ID}.${FLAG}.points.${pool}`]: next });
  const delta = next - current;
  logTalent(actor, 'Points', { pool: poolLabel(pool), from: current, to: next, delta: delta > 0 ? `+${delta}` : String(delta) });
  return next;
}

/* -------------------------------------------- */
/*  Rules                                       */
/* -------------------------------------------- */

/** The talents that lead into a node. */
function incoming(tree, node) {
  return tree.links.filter((link) => link.to === node.id).map((link) => tree.nodes.find((n) => n.id === link.from)).filter(Boolean);
}

/**
 * The connections into a node that must be met, and whether one is enough:
 * `{links, any}` - every incoming one ('all'), the chosen ones ('chosen';
 * none chosen: as 'any'), or any one of them ('any').
 */
function neededLinks(tree, node) {
  const links = tree.links.filter((link) => link.to === node.id && tree.nodes.some((n) => n.id === link.from));
  if (node.parents === 'all' || node.requireAll) return { links, any: false };
  if (node.parents === 'chosen') {
    const chosen = links.filter((link) => (node.required ?? []).includes(link.from));
    if (chosen.length) return { links: chosen, any: false };
  }
  return { links, any: true };
}

/** The attribute requirements an actor does not meet: [{req, value}] (none: met). */
export function unmetRequirements(actor, requirements) {
  const unmet = [];
  for (const requirement of (requirements ?? []).filter((r) => String(r.name ?? '').trim())) {
    const value = Number(actor?.findAttribute?.(requirement.name)?.value);
    if (!(Number.isFinite(value) && compare(value, requirement.op, Number(requirement.min) || 0))) {
      unmet.push({ req: requirementLabel(requirement), value: Number.isFinite(value) ? value : '—' });
    }
  }
  return unmet;
}

/**
 * Is a connection met: its talent at the rank it asks for (at least 1) -
 * and, with an actor, its attribute requirements too?
 */
function linkMet(link, ranks, actor = null) {
  if ((ranks[link.from] ?? 0) < Math.max(1, num(link.minRank, 1))) return false;
  return !actor || !unmetRequirements(actor, link.requirements).length;
}

/** Does the actor meet a connection's attribute requirements? (The canvas greys one that is not.) */
export function linkOpenFor(actor, link) {
  return !unmetRequirements(actor, link.requirements).length;
}

/** Are the talents leading into a node learnt as far as it needs (true for a root)? */
function parentsMet(tree, node, ranks, actor = null) {
  const { links, any } = neededLinks(tree, node);
  if (!links.length) return true;
  return any ? links.some((link) => linkMet(link, ranks, actor)) : links.every((link) => linkMet(link, ranks, actor));
}

/** "Сила (ранг 2)" for a connection that asks for more than rank 1; "[Ловкость ≥ 3]" for its attributes. */
function linkLabel(tree, link) {
  const name = tree.nodes.find((n) => n.id === link.from)?.name ?? '?';
  const min = Math.max(1, num(link.minRank, 1));
  const base = min > 1 ? game.i18n.format('DOGMALITER.Talents.WithRank', { name, rank: min }) : name;
  const reqs = (link.requirements ?? []).filter((r) => String(r.name ?? '').trim()).map(requirementLabel);
  return reqs.length ? `${base} [${reqs.join(', ')}]` : base;
}

/** The learnt talents that close this one (it excludes them, or they it). */
export function closedBy(tree, node, ranks) {
  return tree.nodes.filter(
    (other) => other.id !== node.id && (ranks[other.id] ?? 0) > 0 && ((node.excludes ?? []).includes(other.id) || (other.excludes ?? []).includes(node.id))
  );
}

/**
 * What the tree's shape demands of a node, measured against some ranks and
 * points spent: its incoming connections and the points spent first.
 * @returns {string[]} the reasons it is not met - empty when it is
 */
function structuralReasons(tree, node, ranks, spent, actor = null) {
  const reasons = [];
  if (!parentsMet(tree, node, ranks, actor)) {
    const { links, any } = neededLinks(tree, node);
    const missing = links.filter((link) => !linkMet(link, ranks, actor)).map((link) => linkLabel(tree, link));
    reasons.push(game.i18n.format(any ? 'DOGMALITER.Talents.Why.NeedAny' : 'DOGMALITER.Talents.Why.NeedAll', { list: missing.join(', ') }));
  }
  if (node.minSpent > spent) reasons.push(game.i18n.format('DOGMALITER.Talents.Why.MinSpent', { min: node.minSpent, spent }));
  return reasons;
}

/**
 * Does a player see this talent? One not hidden: always. Any hidden one:
 * once it is learnt, or once the GM has revealed it to this character
 * (`revealed`). Besides that, a 'parent' one: once what leads into it is
 * learnt as far as it needs (`parentsMet`) - one with nothing leading into
 * it waits for the GM. A 'requirements' one: once the character meets its
 * attribute requirements. A 'gm' one: only the GM.
 * @param {Set<string>} [revealed]   the node ids the GM revealed to the character
 * @param {Actor} [actor]            whose attributes a 'requirements' one looks at
 */
export function isRevealed(tree, node, ranks, revealed = new Set(), actor = null) {
  if (!node.hidden || (ranks[node.id] ?? 0) > 0 || revealed.has(node.id)) return true;
  if (node.hidden === 'requirements') return !!actor && !unmetRequirements(actor, node.requirements).length;
  if (node.hidden !== 'parent') return false;
  if (!incoming(tree, node).length) return false;
  return parentsMet(tree, node, ranks);
}

/** The hidden talents of a tree the GM has revealed to this actor. */
export function revealedIn(actor, treeId) {
  const list = progress(actor).revealed[treeId];
  return new Set(Array.isArray(list) ? list : []);
}

/** GM: reveal a hidden talent to one character, or hide it from them again. */
export async function setRevealed(actor, treeId, nodeId, on) {
  const list = revealedIn(actor, treeId);
  if (on) list.add(nodeId);
  else list.delete(nodeId);
  await actor.update({ [`flags.${SYSTEM_ID}.${FLAG}.revealed.${treeId}`]: [...list] });
  const tree = getTree(treeId);
  const node = tree?.nodes.find((n) => n.id === nodeId);
  if (node) logTalent(actor, on ? 'Revealed' : 'Hidden', { name: node.name, tree: tree.name });
  return on;
}

/** The talents of a tree the actor's player does not see yet - for the current user (none for the GM). */
export function concealed(tree, ranks, revealed = new Set(), actor = null) {
  if (game.user.isGM) return new Set();
  return new Set(tree.nodes.filter((node) => !isRevealed(tree, node, ranks, revealed, actor)).map((node) => node.id));
}

/**
 * Where a node stands for an actor.
 * @returns {{rank, maxRank, cost, state, reasons, canBuy, canRefund, refundReason}}
 *   state: 'maxed' | 'learnt' (some ranks) | 'available' | 'open' (only points
 *   missing) | 'locked'
 */
export function nodeStatus(actor, tree, node, { ranks = ranksIn(actor, tree.id), spent = spentIn(actor, tree.id) } = {}) {
  const rank = ranks[node.id] ?? 0;
  const points = pointsFor(actor, tree);
  const reasons = [];
  let closers = [];
  if (rank < node.maxRank) {
    reasons.push(...structuralReasons(tree, node, ranks, spent, actor));
    for (const unmet of unmetRequirements(actor, node.requirements)) reasons.push(game.i18n.format('DOGMALITER.Talents.Why.Attribute', unmet));
    if (!rank) {
      closers = closedBy(tree, node, ranks);
      if (closers.length) reasons.push(game.i18n.format('DOGMALITER.Talents.Why.Closed', { list: closers.map((n) => n.name).join(', ') }));
    }
    if (node.group && !rank) {
      const taken = tree.nodes.find((n) => n.id !== node.id && lower(n.group) === lower(node.group) && (ranks[n.id] ?? 0) > 0);
      if (taken) reasons.push(game.i18n.format('DOGMALITER.Talents.Why.Group', { name: taken.name }));
    }
    if (!game.user.isGM && !isRevealed(tree, node, ranks, revealedIn(actor, tree.id), actor)) reasons.push(game.i18n.localize('DOGMALITER.Talents.Why.Hidden'));
  }
  const pointsShort = rank < node.maxRank && points < node.cost;
  // 'open': nothing stands in the way but the points.
  const state = rank >= node.maxRank ? 'maxed' : rank > 0 ? 'learnt' : reasons.length ? 'locked' : pointsShort ? 'open' : 'available';

  // Refunding the last rank must leave every other learnt talent standing.
  let refundReason = '';
  if (rank > 0) {
    const after = { ...ranks, [node.id]: rank - 1 };
    const lastCost = num(progress(actor).trees[tree.id]?.nodes?.[node.id]?.at(-1)?.cost, node.cost);
    const spentAfter = spent - lastCost;
    const broken = tree.nodes.filter((n) => n.id !== node.id && (after[n.id] ?? 0) > 0 && structuralReasons(tree, n, after, spentAfter).length);
    if (broken.length) refundReason = game.i18n.format('DOGMALITER.Talents.Why.Needed', { list: broken.map((n) => n.name).join(', ') });
  }
  return {
    rank,
    maxRank: node.maxRank,
    cost: node.cost,
    points,
    state,
    reasons: pointsShort && !reasons.length ? [game.i18n.format('DOGMALITER.Talents.Why.Points', { cost: node.cost, points })] : reasons,
    canBuy: rank < node.maxRank && !reasons.length && !pointsShort,
    canRefund: rank > 0 && !refundReason,
    refundReason,
    // Closed by a learnt talent it excludes (or that excludes it).
    closed: closers.length > 0,
  };
}

/* -------------------------------------------- */
/*  Bonuses                                     */
/* -------------------------------------------- */

/** "Сила +2", "Здоровье +5". */
export function bonusLabel(bonus) {
  const name = bonus.key === 'attribute' ? bonus.name : game.i18n.localize(CONFIG.DOGMALITER.resources[bonus.key]?.label ?? bonus.key);
  const amount = num(bonus.amount);
  return `${name} ${amount >= 0 ? '+' : ''}${amount}`;
}

/** The bonuses that mean something. */
function usefulBonuses(bonuses) {
  return (bonuses ?? []).filter((b) => num(b.amount) && (b.key in CONFIG.DOGMALITER.resources || (b.key === 'attribute' && String(b.name ?? '').trim())));
}

/**
 * Add bonuses (sign +1) or take them back (sign -1) into `work`, a running
 * picture of the values touched - so several bonuses to one attribute add up.
 */
function applyBonuses(actor, bonuses, sign, work) {
  for (const bonus of usefulBonuses(bonuses)) {
    const amount = sign * num(bonus.amount);
    const doValue = bonus.field !== 'max';
    const doMax = bonus.field !== 'value';
    if (bonus.key in CONFIG.DOGMALITER.resources) {
      const key = `r:${bonus.key}`;
      const entry = work.get(key) ?? {
        resource: bonus.key,
        value: num(actor.system[bonus.key]?.value),
        max: num(actor.system[bonus.key]?.max),
        maxTouched: false,
      };
      if (doValue) entry.value += amount;
      if (doMax) {
        entry.max += amount;
        entry.maxTouched = true;
      }
      work.set(key, entry);
      continue;
    }
    const name = String(bonus.name).trim();
    const key = `a:${lower(name)}`;
    let entry = work.get(key);
    if (!entry) {
      const found = actor.findAttribute(name);
      // A temporary attribute (a skill effect's) is not stored: as good as missing.
      const existing = found?.temporary ? null : found;
      // Taking back from an attribute that is gone: nothing to take.
      if (!existing && sign < 0) continue;
      entry = existing
        // As stored (`base`): a skill effect's bonus must not be written in.
        ? { id: existing.id, name: existing.name, value: existing.base ?? existing.value, max: existing.max, created: false }
        : { id: foundry.utils.randomID(), name, value: '', max: '', created: true };
    }
    if (doValue) entry.value = String(num(entry.value) + amount);
    if (doMax) entry.max = String(num(entry.max) + amount);
    work.set(key, entry);
  }
}

/**
 * The actor update that `work` describes. `drop` - lower-cased names of
 * attributes a talent created: taken back down to nothing, they are removed.
 */
function workUpdate(work, update = {}, drop = new Set()) {
  for (const [key, entry] of work.entries()) {
    if (!entry.resource && !entry.created && drop.has(key.slice(2)) && !num(entry.value) && !num(entry.max)) {
      Object.assign(update, attributeDeletion(`system.attributes.${entry.id}`));
      continue;
    }
    if (entry.resource) {
      let { value, max } = entry;
      max = Math.max(0, max);
      value = Math.max(0, value);
      // A lower max pulls the current value down with it.
      if (entry.maxTouched) value = Math.min(value, max);
      update[`system.${entry.resource}.value`] = value;
      if (entry.maxTouched) update[`system.${entry.resource}.max`] = max;
    } else if (entry.created) {
      update[`system.attributes.${entry.id}`] = { name: entry.name, value: entry.value, max: entry.max };
    } else {
      update[`system.attributes.${entry.id}.value`] = entry.value;
      update[`system.attributes.${entry.id}.max`] = entry.max;
    }
  }
  return update;
}

/** An update that deletes a key (the actor class knows how, per Foundry version). */
function attributeDeletion(path) {
  return CONFIG.Actor.documentClass.deletion(path);
}

/* -------------------------------------------- */
/*  Learning and refunding                      */
/* -------------------------------------------- */

/** Can the current user see the skills compendium? */
function canReadSkills() {
  const p = skillPack();
  return !!p && (game.user.isGM || p.testUserPermission?.(game.user, 'OBSERVER') || p.visible);
}

/**
 * The window that asks which option to take - module/apps/talent-pickers.mjs
 * sets it at `init`; without it, a plain dialog.
 */
let optionChooser = null;
export function setOptionChooser(fn) {
  optionChooser = fn;
}

/** An option's name: its label, or "Variant 2". */
export function optionLabel(option, index) {
  return String(option?.label ?? '').trim() || game.i18n.format('DOGMALITER.Talents.OptionN', { n: index + 1 });
}

/**
 * Ask which option of a rank to take: a radio list with what each gives.
 * @returns {Promise<number|null>} the option's index, or null when closed
 */
async function askChoice(node, rankIndex, options) {
  const rows = options.map((option, index) => {
    const { bonuses, skills } = rewardLabels(option);
    const gives = [...bonuses, ...skills.map((s) => `📖 ${s}`)].map(escape).join(', ');
    return `<label class="dl-tt-choice">
      <input type="radio" name="choice" value="${index}" ${index === 0 ? 'checked' : ''}>
      <span><strong>${escape(optionLabel(option, index))}</strong>${gives ? `<br><span class="dl-tt-choice-gives">${gives}</span>` : ''}</span>
    </label>`;
  });
  const answer = await dialogs.wait({
    window: { title: game.i18n.format('DOGMALITER.Talents.ChoiceTitle', { name: node.name }), icon: 'fa-solid fa-code-branch' },
    classes: ['dogmaliter', 'dl-tt-choice-dialog'],
    content: `<p>${escape(game.i18n.format('DOGMALITER.Talents.ChoiceText', { rank: rankIndex + 1 }))}</p>${rows.join('')}`,
    buttons: [
      { action: 'ok', label: 'DOGMALITER.Talents.Learn', icon: 'fa-solid fa-star', default: true, callback: (e, button) => Number(button.form.elements.choice.value) },
      { action: 'cancel', label: 'DOGMALITER.Skills.Cancel', icon: 'fa-solid fa-xmark' },
    ],
    rejectClose: false,
  });
  return typeof answer === 'number' && Number.isInteger(answer) ? answer : null;
}

/** A skill's level name, by id ('' for a skill without levels). */
function levelLabelOf(skill, levelId) {
  const levels = levelsOf(skill);
  if (levels.length < 2) return '';
  const index = levelIndex(skill, levelId);
  return levelName(levels[index], index);
}

/** "Огненный шар (ур. 2)" for a skill with levels, at the level given; its name otherwise. */
function freshLabel(skill, levelId = null) {
  const label = levelLabelOf(skill, levelId);
  return label ? game.i18n.format('DOGMALITER.SkillLevels.NameWithLevel', { name: skill.name, level: label }) : skill.name;
}

/** "Огненный шар: уровень ↑ 2" - and "(пассивный)" when that level is passive and the one before was not. */
function raisedLabel(raise) {
  const label = game.i18n.format('DOGMALITER.SkillLevels.Raised', { name: raise.name, level: raise.label });
  return raise.passive ? `${label} (${game.i18n.localize('DOGMALITER.SkillLevels.PassiveMark')})` : label;
}

/**
 * Put back down the levels a refunded rank raised: each copy still at the
 * level that rank took it to goes back to where it was (a copy another
 * talent has taken higher since stays).
 */
async function lowerRaised(actor, raised = []) {
  const lowered = [];
  for (const raise of raised ?? []) {
    const item = actor.items.get(raise.item) ?? actor.items.find((i) => i.type === 'skill' && i.getFlag(SYSTEM_ID, 'sourceUuid') === raise.source);
    if (!item || (copyLevel(item)?.id ?? '') !== raise.to) continue;
    await setLevel(item, raise.from);
    lowered.push(game.i18n.format('DOGMALITER.SkillLevels.Lowered', { name: item.name, level: copyLevel(item)?.name ?? '' }));
  }
  return lowered;
}

/**
 * Learn the next rank of a talent: pay, add its bonuses, give its skills,
 * play its sound, post it to chat, fire the "talent" trigger. A rank with
 * options asks which one (or takes `choice`, the option's index).
 * @returns {Promise<boolean>}
 */
export async function learn(actor, treeId, nodeId, { choice = null } = {}) {
  const tree = getTree(treeId);
  const node = tree?.nodes.find((n) => n.id === nodeId);
  if (!actor || !node) return false;
  if (!actor.isOwner) {
    ui.notifications.warn(game.i18n.localize('DOGMALITER.Talents.NotOwner'));
    return false;
  }
  const status = nodeStatus(actor, tree, node);
  if (!status.canBuy) {
    if (status.rank >= node.maxRank) ui.notifications.info(game.i18n.format('DOGMALITER.Talents.Maxed', { name: node.name }));
    else ui.notifications.warn(`${node.name}: ${status.reasons.join('; ')}`);
    return false;
  }
  const rank = node.ranks[status.rank] ?? blankRank();

  // A choice: one of the rank's options, on top of what the rank always gives.
  const options = (rank.options ?? []).filter((o) => usefulBonuses(o.bonuses).length || o.skills.length);
  let picked = null;
  if (options.length) {
    const index = options.length === 1 ? 0 : Number.isInteger(choice) ? choice : await (optionChooser ?? askChoice)(node, status.rank, options);
    picked = options[index] ?? null;
    if (!picked) return false;
  }
  const reward = {
    bonuses: [...rank.bonuses, ...(picked?.bonuses ?? [])],
    skills: [...new Set([...rank.skills, ...(picked?.skills ?? [])])],
    // The level of each: the option's over the rank's.
    skillLevels: { ...(rank.skillLevels ?? {}), ...(picked?.skillLevels ?? {}) },
  };
  const choiceLabel = picked ? optionLabel(picked, options.indexOf(picked)) : '';

  // The skills first: when they cannot be read, nothing is paid.
  const skills = [];
  for (const uuid of reward.skills) {
    const skill = await fromUuidImpl(uuid).catch(() => null);
    if (skill) {
      skills.push(skill);
      continue;
    }
    if (!canReadSkills()) {
      ui.notifications.error(game.i18n.localize('DOGMALITER.Talents.NoSkillAccess'));
      return false;
    }
    ui.notifications.warn(game.i18n.format('DOGMALITER.Talents.SkillMissing', { name: node.name }));
  }

  const paid = payment(actor, tree, node.cost);
  const work = new Map();
  applyBonuses(actor, reward.bonuses, 1, work);
  const fresh = skills.filter((skill) => !hasSkill(actor, skill));
  const levelFor = (skill) => reward.skillLevels[skill.uuid] ?? null;
  // A skill the character has at a lower level than this rank gives: it goes up.
  const raised = skills
    .filter((skill) => !fresh.includes(skill))
    .map((skill) => ({ skill, copy: findCopy(actor, skill), to: levelFor(skill) }))
    .filter(({ copy, to }) => copy && isHigher(copy, to))
    .map(({ skill, copy, to }) => ({
      item: copy.id,
      source: skill.uuid,
      from: copyLevel(copy)?.id ?? '',
      to,
      name: copy.name,
      label: levelLabelOf(copy, to),
      // An active skill going up to a passive level leaves the bar of skills: say so.
      passive: levelKind(copy, to) === 'passive' && levelKind(copy, copyLevel(copy)?.id ?? null) !== 'passive',
    }));
  const record = {
    cost: node.cost,
    paid,
    bonuses: foundry.utils.deepClone(usefulBonuses(reward.bonuses)),
    skills: fresh.map((skill) => skill.uuid),
    raised: raised.map(({ item, source, from, to }) => ({ item, source, from, to })),
    // Attributes this rank created: refunding it removes them again.
    created: [...work.values()].filter((entry) => entry.created).map((entry) => lower(entry.name)),
    choice: choiceLabel,
  };
  const records = progress(actor).trees[tree.id]?.nodes?.[node.id] ?? [];
  const update = workUpdate(work, {
    [`flags.${SYSTEM_ID}.${FLAG}.trees.${tree.id}.nodes.${node.id}`]: [...records, record],
  });
  for (const [pool, amount] of Object.entries(paid)) update[`flags.${SYSTEM_ID}.${FLAG}.points.${pool}`] = pointsIn(actor, pool) - amount;
  const reason = game.i18n.format('DOGMALITER.Talents.LogReason', { name: node.name });
  await actor.update(update, { dogmaliterReason: reason });

  if (fresh.length) {
    const data = fresh.map((skill) => {
      const copy = skill.toObject();
      delete copy._id;
      const source = skill.getFlag?.(SYSTEM_ID, 'sourceUuid') ?? skill.uuid;
      if (copy.flags?.[SYSTEM_ID]) delete copy.flags[SYSTEM_ID].cooldown;
      foundry.utils.setProperty(copy, '_stats.compendiumSource', source);
      foundry.utils.setProperty(copy, `flags.${SYSTEM_ID}.sourceUuid`, source);
      foundry.utils.setProperty(copy, `flags.${SYSTEM_ID}.talent`, { tree: tree.id, node: node.id, rank: status.rank });
      // Given at the rank's level (the first: no mark).
      if (copy.flags?.[SYSTEM_ID]) delete copy.flags[SYSTEM_ID].level;
      const level = levelFor(skill);
      if (level && levelIndex(skill, level) > 0) foundry.utils.setProperty(copy, `flags.${SYSTEM_ID}.level`, level);
      return copy;
    });
    await actor.createEmbeddedDocuments('Item', data);
  }
  for (const raise of raised) await setLevel(actor.items.get(raise.item), raise.to);

  logTalent(actor, 'Learn', {
    name: node.name,
    tree: tree.name,
    rank: status.rank + 1,
    max: node.maxRank,
    choice: choiceLabel ? game.i18n.format('DOGMALITER.Talents.Log.Choice', { choice: choiceLabel }) : '',
    paid: paidText(paid),
    gained: gainedText([...record.bonuses.map((b) => bonusLabel(b)), ...fresh.map((skill) => freshLabel(skill, levelFor(skill))), ...raised.map(raisedLabel)]),
  });
  if (node.sound) playSound({ sound: node.sound, volume: node.soundVolume, audience: 'all' });
  // Skills as links: a click in the chat opens the skill and its description.
  const gained = [
    ...record.bonuses.map((b) => escape(bonusLabel(b))),
    ...fresh.map((skill) => `@UUID[${skill.uuid}]{${freshLabel(skill, levelFor(skill)).replace(/[{}\]]/g, '')}}`),
    ...raised.map((raise) => `@UUID[${raise.source}]{${raisedLabel(raise).replace(/[{}\]]/g, '')}}`),
  ];
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `
      <div class="dogmaliter dl-talent-card">
        <h3>${iconHtml(node.icon)} ${escape(node.name)}</h3>
        <p class="dl-talent-card-sub">${escape(tree.name)} · ${escape(game.i18n.format('DOGMALITER.Talents.RankOf', { rank: status.rank + 1, max: node.maxRank }))}</p>
        ${choiceLabel ? `<p class="dl-talent-card-sub"><strong>${escape(game.i18n.localize('DOGMALITER.Talents.Chosen'))}:</strong> ${escape(choiceLabel)}</p>` : ''}
        ${gained.length ? `<p>${gained.map((g) => `<span class="dl-talent-card-chip">${g}</span>`).join(' ')}</p>` : ''}
      </div>`,
  });
  await fireTrigger('talent', { values: [node.name, tree.name], actor, data: { tree: tree.name, talent: node.name, rank: status.rank + 1, choice: choiceLabel } });
  Hooks.callAll('dogmaliter.talentLearned', actor, tree, node, status.rank + 1);
  return true;
}

/**
 * Take back the last rank of a talent: return its points, take back its
 * bonuses and the skills it gave.
 * @param {object} [options]
 * @param {boolean} [options.force]  skip the check that other talents still stand (GM reset)
 * @returns {Promise<boolean>}
 */
export async function refund(actor, treeId, nodeId, { force = false } = {}) {
  const tree = getTree(treeId);
  const node = tree?.nodes.find((n) => n.id === nodeId);
  if (!actor || !node) return false;
  if (!actor.isOwner) {
    ui.notifications.warn(game.i18n.localize('DOGMALITER.Talents.NotOwner'));
    return false;
  }
  const status = nodeStatus(actor, tree, node);
  if (!status.rank) return false;
  if (!force && !status.canRefund) {
    ui.notifications.warn(`${node.name}: ${status.refundReason}`);
    return false;
  }
  const records = progress(actor).trees[tree.id]?.nodes?.[node.id] ?? [];
  const record = records.at(-1) ?? { cost: node.cost, bonuses: [], skills: [] };
  const work = new Map();
  applyBonuses(actor, record.bonuses, -1, work);
  const update = workUpdate(work, {
    [`flags.${SYSTEM_ID}.${FLAG}.trees.${tree.id}.nodes.${node.id}`]: records.slice(0, -1),
  }, new Set(record.created ?? []));
  // The points go back to the pools they came from.
  for (const [pool, amount] of Object.entries(paidOf(record, tree))) update[`flags.${SYSTEM_ID}.${FLAG}.points.${pool}`] = pointsIn(actor, pool) + num(amount);
  await actor.update(update, { dogmaliterReason: game.i18n.format('DOGMALITER.Talents.LogRefund', { name: node.name }) });
  const rankIndex = records.length - 1;
  const removed = await removeGrantedSkills(actor, (mark) => mark.tree === tree.id && mark.node === node.id && Number(mark.rank) === rankIndex, record.skills);
  removed.push(...(await lowerRaised(actor, record.raised)));
  logTalent(actor, 'Refund', {
    name: node.name,
    tree: tree.name,
    rank: rankIndex + 1,
    max: node.maxRank,
    paid: paidText(paidOf(record, tree)),
    lost: lostText([...(record.bonuses ?? []).map((b) => bonusLabel(b)), ...removed]),
  });
  Hooks.callAll('dogmaliter.talentRefunded', actor, tree, node, rankIndex);
  return true;
}

/**
 * Forget a whole tree: every rank refunded at once - points back to where
 * they came from, bonuses and skills taken back. Works for a tree that has
 * been deleted or unassigned too: it goes by what the actor's records say.
 */
export async function resetTree(actor, treeId) {
  if (!actor) return false;
  return refundNodes(actor, treeId, null, game.i18n.format('DOGMALITER.Talents.LogReset', { name: getTree(treeId)?.name ?? '?' }));
}

/**
 * Remove the skills talents gave: the copies marked as given by a talent
 * that `matches`, and - should a mark have been lost - the copies of the
 * compendium skills a talent's records say it gave (`sources`). A skill the
 * actor had before the talent is in neither, and stays.
 */
async function removeGrantedSkills(actor, matches, sources = []) {
  const from = new Set(sources);
  const granted = actor.items.filter((item) => {
    if (item.type !== 'skill') return false;
    const mark = item.getFlag(SYSTEM_ID, 'talent');
    if (mark) return matches(mark);
    const source = item.getFlag(SYSTEM_ID, 'sourceUuid') ?? item._stats?.compendiumSource ?? null;
    return !!source && from.has(source);
  });
  if (granted.length) await actor.deleteEmbeddedDocuments('Item', granted.map((item) => item.id));
  return granted.map((item) => item.name);
}

/**
 * GM: take back every rank of one talent - points back, bonuses and skills
 * taken back - whatever stands on it (those stay learnt).
 * @returns {Promise<boolean>}
 */
export async function refundTalent(actor, treeId, nodeId) {
  const tree = getTree(treeId);
  const node = tree?.nodes.find((n) => n.id === nodeId);
  if (!actor || !node || !(ranksIn(actor, treeId)[nodeId] > 0)) return false;
  return refundNodes(actor, treeId, new Set([nodeId]), game.i18n.format('DOGMALITER.Talents.LogRefund', { name: node.name }));
}

/**
 * The GM's "reset the branch": a talent and every learnt talent that stands
 * on it (directly or further down) - whatever would no longer be open once
 * it is gone - refunded at once, points back.
 * @returns {Promise<string[]|false>} the names of the talents reset
 */
export async function resetBranch(actor, treeId, nodeId) {
  const tree = getTree(treeId);
  const node = tree?.nodes.find((n) => n.id === nodeId);
  if (!actor || !node) return false;
  const ranks = ranksIn(actor, tree.id);
  if (!(ranks[node.id] > 0)) return false;
  const records = progress(actor).trees[tree.id]?.nodes ?? {};
  const costOf = (id) => (records[id] ?? []).reduce((sum, r) => sum + num(r?.cost), 0);
  const gone = new Set([node.id]);
  const after = { ...ranks, [node.id]: 0 };
  let spent = spentIn(actor, tree.id) - costOf(node.id);
  // Whatever falls once these are gone, falls too - until nothing more does.
  for (let changed = true; changed; ) {
    changed = false;
    for (const other of tree.nodes) {
      if (gone.has(other.id) || !(after[other.id] > 0)) continue;
      if (!structuralReasons(tree, other, after, spent).length) continue;
      gone.add(other.id);
      after[other.id] = 0;
      spent -= costOf(other.id);
      changed = true;
    }
  }
  await refundNodes(actor, tree.id, gone, game.i18n.format('DOGMALITER.Talents.LogBranch', { name: node.name }));
  return tree.nodes.filter((n) => gone.has(n.id)).map((n) => n.name);
}

/**
 * Refund every rank of some talents of a tree (all of them: `nodeIds`
 * null) in one go - bonuses and skills taken back, points returned to the
 * pools they came from.
 */
async function refundNodes(actor, treeId, nodeIds, reason) {
  // With nothing recorded (nothing learnt) a reset still clears what the
  // tree's talents left behind: their skills.
  const data = progress(actor).trees[treeId] ?? { nodes: {} };
  const tree = getTree(treeId);
  const all = nodeIds === null;
  const work = new Map();
  const back = {};
  const created = new Set();
  const sources = [];
  const touched = [];
  const raisedAll = [];
  const lostBonuses = [];
  const names = [];
  for (const [nodeId, records] of Object.entries(data.nodes)) {
    if (!all && !nodeIds.has(nodeId)) continue;
    touched.push(nodeId);
    if (records.length) {
      const name = tree?.nodes.find((n) => n.id === nodeId)?.name ?? '?';
      names.push(records.length > 1 ? `${name} ×${records.length}` : name);
    }
    for (const record of [...records].reverse()) {
      lostBonuses.push(...(record.bonuses ?? []).map((b) => bonusLabel(b)));
      sources.push(...(record.skills ?? []));
      raisedAll.push(...(record.raised ?? []));
      applyBonuses(actor, record.bonuses, -1, work);
      for (const name of record.created ?? []) created.add(name);
      for (const [pool, amount] of Object.entries(paidOf(record, tree))) back[pool] = (back[pool] ?? 0) + num(amount);
    }
  }
  // Every refunded talent's records emptied (arrays replace whole).
  const base = Object.fromEntries((all ? touched : [...nodeIds]).map((id) => [`flags.${SYSTEM_ID}.${FLAG}.trees.${treeId}.nodes.${id}`, []]));
  const update = workUpdate(work, base, created);
  for (const [pool, amount] of Object.entries(back)) update[`flags.${SYSTEM_ID}.${FLAG}.points.${pool}`] = pointsIn(actor, pool) + amount;
  if (!foundry.utils.isEmpty(update)) await actor.update(update, { dogmaliterReason: reason });
  const removed = await removeGrantedSkills(actor, (mark) => mark.tree === treeId && (all || nodeIds.has(mark.node)), sources);
  // Latest first, so each copy ends at the level it had before the first of them.
  removed.push(...(await lowerRaised(actor, raisedAll)));
  if (names.length || removed.length) {
    logTalent(actor, 'Reset', {
      what: reason,
      list: names.join(', ') || '—',
      paid: paidText(back, tree),
      lost: lostText([...lostBonuses, ...removed]),
    });
  }
  return true;
}

/* -------------------------------------------- */
/*  Describing                                  */
/* -------------------------------------------- */

/** Is this icon a Font Awesome class list rather than a picture? */
export function isFontIcon(icon) {
  return /^fa[a-z-]*\s|^fa-/.test(String(icon ?? '').trim());
}

/** The icon as HTML: <i> for Font Awesome, <img> for a picture. */
export function iconHtml(icon) {
  const value = String(icon || DEFAULT_ICON).trim();
  return isFontIcon(value) ? `<i class="${escape(value)}" inert></i>` : `<img src="${escape(value)}" alt="" draggable="false"/>`;
}

/** Plain text with line breaks as HTML. */
export function textHtml(text) {
  return String(text ?? '')
    .split(/\n\s*\n/)
    .map((para) => para.trim())
    .filter(Boolean)
    .map((para) => `<p>${escape(para).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

/**
 * A reward's labels: bonuses, then skill names (looked up in the compendium
 * index). Works for a rank (its own rewards; its options separately: see
 * `optionLabel`) and for one option.
 */
export function rewardLabels(rank) {
  const index = skillPack()?.index;
  const skills = (rank?.skills ?? []).map((uuid) => {
    const id = uuid.split('.').pop();
    const doc = fromUuidSyncSafe(uuid);
    // With its level, for a skill that has levels.
    if (doc?.name) return freshLabel(doc, rank?.skillLevels?.[uuid] ?? null);
    return index?.get(id)?.name ?? game.i18n.localize('DOGMALITER.Talents.UnknownSkill');
  });
  return { bonuses: usefulBonuses(rank?.bonuses).map(bonusLabel), skills };
}

function fromUuidSyncSafe(uuid) {
  try {
    return (foundry.utils.fromUuidSync ?? globalThis.fromUuidSync)(uuid);
  } catch {
    return null;
  }
}

/* -------------------------------------------- */
/*  Export / import                             */
/* -------------------------------------------- */

/** Download a tree as JSON. */
export function exportTree(tree) {
  const save = foundry.utils.saveDataToFile ?? globalThis.saveDataToFile;
  const data = { ...cleanTree(tree), actors: [], dogmaliterTalentTree: 1 };
  const file = `talents-${tree.name.replace(/[^\p{L}\p{N}_-]+/gu, '-').toLowerCase() || 'tree'}.json`;
  save(JSON.stringify(data, null, 2), 'text/json', file);
}

/** Make a tree from JSON text: new ids, nobody assigned. */
export async function importTree(text) {
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || !Array.isArray(data.nodes)) throw new Error('not a talent tree');
  const tree = cloneWithNewIds(cleanTree(data));
  tree.actors = [];
  return saveTree(tree);
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

/** Redraw what shows talents: viewers, editors' tree lists, sheets. */
export function refreshTalentApps() {
  for (const app of foundry.applications.instances.values()) {
    if (app.options?.classes?.includes('dl-talent-viewer')) app.refresh?.();
  }
  for (const app of Object.values(ui.windows ?? {})) {
    if (app.rendered && app.options?.classes?.includes('r20-sheet')) app.render(false);
  }
}

/** Call at `ready`. */
export function registerTalents() {
  Hooks.on('updateActor', (actor, changes) => {
    if (!foundry.utils.hasProperty(changes, `flags.${SYSTEM_ID}`) && !changes.system) return;
    for (const app of foundry.applications.instances.values()) {
      if (app.options?.classes?.includes('dl-talent-viewer') && app.actor?.uuid === actor.uuid) app.refresh?.();
    }
  });
}
