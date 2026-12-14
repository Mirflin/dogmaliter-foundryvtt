/**
 * Skill variants. An active skill (module/rules/skills.mjs) may have
 * variants - ways of using it the user picks from each time: a Fireball
 * thrown as one ball or as a volley, a strike to the head or to the legs.
 * Each variant works its own way: its own cost, roll, stat check, targets,
 * cooldown, effects, conditions, aiming and look (VARIANT_FIELDS). The
 * skill's kind, description, passives, name, picture and tags are shared.
 *
 *   system.variants   [{ id, name, img, description, data }] - none (or one):
 *                     the skill has no variants. The first variant is the
 *                     skill's own fields (its `data` is null); every other
 *                     one keeps a full set of VARIANT_FIELDS in `data`.
 *                     `img` (may be empty: the skill's) and `description`
 *                     (plain text) are shown when picking.
 *
 * Variants belong to a level (module/rules/skill-levels.mjs): `variants` is
 * one of LEVEL_FIELDS, so every level has its own set - a level may add a
 * variant, drop one or make one stronger. A character's copy uses the
 * variants of its level.
 *
 * Using a skill with variants opens the picker (module/apps/skill-variant-picker.mjs):
 * every variant, what it costs and does, and whether it can be used now.
 * The one picked is used as if it were the skill: `variantView` gives the
 * copy with that variant's fields in `system` - everything else (its id,
 * flags, cooldown, actor) is the copy's own. The cooldown is the skill's:
 * whichever variant was used, the skill waits.
 *
 * In macros: `game.dogmaliter.skills.useSkill(actor, item, { variant: 'Залп' })`
 * (a variant's id or name) uses that variant without asking.
 */

/** What a variant can change: how the skill is used. Kind, description, passives, name, picture and tags are the skill's. */
export const VARIANT_FIELDS = [
  'cost',
  'requirements',
  'conditions',
  'roll',
  'askMultiplier',
  'stat',
  'statAskMultiplier',
  'maxTargets',
  'cooldown',
  'outcomes',
  'sound',
  'soundVolume',
  'aim',
  'fx',
];

/** The key a view keeps its variant under (see `variantView`). */
const VIEW = Symbol('dogmaliter.variant');

/** The skill's variants as prepared for its level ({id, name, img, description, data}); [] with none. */
export function variantsOf(skill) {
  const list = skill?.system?.variants;
  return Array.isArray(list) ? list.filter((variant) => variant && typeof variant.id === 'string' && variant.id) : [];
}

/** Does the skill have variants to pick from (two or more)? */
export function hasVariants(skill) {
  return variantsOf(skill).length > 1;
}

/** A variant's name, or its number when it has none. */
export function variantName(variant, index) {
  return String(variant?.name ?? '').trim() || String(index + 1);
}

/** Where a variant (by id, or by name, not case-sensitive) stands among the skill's variants; -1 if it has none such. */
export function findVariant(skill, idOrName) {
  const list = variantsOf(skill);
  const wanted = String(idOrName ?? '').trim();
  if (!wanted) return -1;
  const byId = list.findIndex((variant) => variant.id === wanted);
  if (byId >= 0) return byId;
  return list.findIndex((variant, index) => variantName(variant, index).toLowerCase() === wanted.toLowerCase());
}

/** Is this a variant's view of a skill (made by `variantView`)? */
export function isVariantView(item) {
  return !!item?.[VIEW];
}

/** The variant a view stands for ({id, index, name, img, description, count}), or null for a plain skill. */
export function viewVariant(item) {
  return item?.[VIEW] ?? null;
}

/**
 * A skill as one of its variants: the same document (id, flags, actor,
 * update, setFlag...), with that variant's fields in `system`. The first
 * variant is the skill's own fields. A skill without variants comes back
 * as it is.
 * @param {Item} item
 * @param {string|number} which   a variant's id or name, or its index
 * @returns {Item}
 */
export function variantView(item, which) {
  if (isVariantView(item)) return item;
  const list = variantsOf(item);
  if (list.length < 2) return item;
  const index = typeof which === 'number' ? Math.clamp(Math.round(which), 0, list.length - 1) : Math.max(0, findVariant(item, which));
  const variant = list[index];
  const system = { ...item.system };
  if (index > 0 && variant.data) {
    for (const key of VARIANT_FIELDS) if (key in variant.data) system[key] = foundry.utils.deepClone(variant.data[key]);
  }
  const info = {
    id: variant.id,
    index,
    name: variantName(variant, index),
    img: String(variant.img ?? '').trim(),
    description: String(variant.description ?? '').trim(),
    count: list.length,
  };
  // An empty shell of the same class stands in front: the document's own
  // properties (`system` among them) may be fixed, and a proxy may not answer
  // differently for those of its target. Everything is read on the document
  // itself, so getters and private fields work as on it.
  const shell = Object.create(Object.getPrototypeOf(item));
  return new Proxy(shell, {
    get(target, prop) {
      if (prop === 'system') return system;
      if (prop === VIEW) return info;
      const value = Reflect.get(item, prop, item);
      return typeof value === 'function' ? value.bind(item) : value;
    },
    has(target, prop) {
      return prop === VIEW || prop in item;
    },
    set(target, prop, value) {
      item[prop] = value;
      return true;
    },
  });
}

/** Every variant of a skill as a view, in order; [] for a skill without variants. */
export function variantViews(item) {
  const list = variantsOf(item);
  return list.length > 1 ? list.map((variant, index) => variantView(item, index)) : [];
}

/** "Залп" - the variant a view stands for, or '' for a plain skill. */
export function variantLabel(item) {
  return viewVariant(item)?.name ?? '';
}
