/**
 * Extend the base Actor document.
 *
 * Attributes are free-form, the way a Roll20 sheet's are: the player adds as
 * many as they like, each with a name, a current value and a max. They are
 * stored under `system.attributes`, keyed by a random id rather than by name,
 * so renaming one never moves its data and a name may contain spaces or
 * punctuation:
 *
 *   system.attributes = { "k3Jd9...": { name: "HP", value: "14", max: "20" }, ... }
 *
 * `value` is the current value (the name Foundry uses for it everywhere, e.g.
 * token bars). `max` may be left empty.
 *
 * Besides them: the resources (CONFIG.DOGMALITER.resources) - health, mana,
 * action points - numbers under `system.health` etc. Each can be switched off
 * per actor (`enabled`); `showBar` and `showValue` say who sees its bar above
 * the token and the number on it: 'none', 'owner' (owners and the GM), 'all'
 * (module/canvas/token.mjs).
 *
 * A new actor starts with the attributes of the `defaultAttributes` setting
 * (edited on the GM panel), unless it is created with attributes of its own
 * (a copy, an import).
 *
 * Skill effects (module/rules/outcomes.mjs) add to attributes while they
 * last - in the prepared data only: `system.attributes.<id>.value` is the
 * value with them, `_source` keeps the stored one. `attributeList` gives
 * both (`value`, `base`) and the difference (`bonus`). Anything that
 * changes a value by some amount starts from `base`, or the bonus would be
 * stored and outlast the effect. A modifier for an attribute the actor does
 * not have gives it one while the effect lasts - a *temporary* attribute
 * (`temporary: true`, id `tmp…`, value = the modifier), in the prepared data
 * only: nothing is stored, the sheet shows it read-only, and anything that
 * writes an attribute treats it as missing. A passive skill's attribute bonus
 * (module/rules/passives.mjs) is added the same way, for as long as the actor
 * has the skill.
 *
 * @extends {Actor}
 */
import { passiveAttributeMods } from '../rules/passives.mjs';

export class DogmaLiterActor extends Actor {
  /**
   * The attribute rows a new actor starts with, keyed by fresh ids.
   * @returns {object}
   */
  static defaultAttributeData() {
    const list = game.settings.get('dogmaliter', 'defaultAttributes') ?? [];
    return Object.fromEntries(
      list
        .filter((attribute) => String(attribute?.name ?? '').trim())
        .map(({ name, value = '', max = '' }) => [
          foundry.utils.randomID(),
          { name: String(name).trim(), value: String(value ?? ''), max: String(max ?? '') },
        ])
    );
  }

  /** @override */
  async _preCreate(data, options, user) {
    if ((await super._preCreate(data, options, user)) === false) return false;
    const changes = {};
    if (foundry.utils.isEmpty(data.system?.attributes ?? {})) {
      changes['system.attributes'] = this.constructor.defaultAttributeData();
    }
    this.updateSource(changes);
  }

  /**
   * A new name goes on the character's token too: the prototype token (every
   * token placed from now on), and the tokens already on scenes that still
   * have the old name (a token renamed by hand - "Goblin 2" - keeps its own).
   * The actor of an unlinked token renames that token.
   * @override
   */
  async _preUpdate(changed, options, user) {
    if ((await super._preUpdate(changed, options, user)) === false) return false;
    const name = changed.name;
    if (typeof name !== 'string' || !name.trim() || name === this.name) return;
    options.dogmaliterOldName = this.name;
    if (!this.isToken && !foundry.utils.hasProperty(changed, 'prototypeToken.name')) {
      foundry.utils.setProperty(changed, 'prototypeToken.name', name);
    }
  }

  /** @override - the tokens on scenes follow the new name (see _preUpdate). */
  _onUpdate(changed, options, userId) {
    super._onUpdate(changed, options, userId);
    if (userId !== game.user.id || !('dogmaliterOldName' in options) || typeof changed.name !== 'string') return;
    this.#renameTokens(options.dogmaliterOldName, changed.name);
  }

  /** Every token of this actor named `from` gets `to` (those the user may change). */
  async #renameTokens(from, to) {
    try {
      if (this.isToken) {
        if (this.token?.name === from && this.token.isOwner) await this.token.update({ name: to });
        return;
      }
      for (const scene of game.scenes) {
        const updates = scene.tokens
          .filter((token) => token.actorId === this.id && token.name === from && token.isOwner)
          .map((token) => ({ _id: token.id, name: to }));
        if (updates.length) await scene.updateEmbeddedDocuments('Token', updates);
      }
    } catch (error) {
      console.warn('DogmaLiter | renaming the tokens of', to, error);
    }
  }

  /**
   * Add every attribute of the `defaultAttributes` setting this actor has
   * none of (by name). Existing ones are left as they are.
   * @returns {Promise<number>} how many were added
   */
  async addMissingAttributes() {
    const missing = Object.entries(this.constructor.defaultAttributeData()).filter(
      ([, attribute]) => !this.findAttribute(attribute.name) || this.findAttribute(attribute.name).temporary
    );
    if (missing.length) {
      await this.update(Object.fromEntries(missing.map(([id, attribute]) => [`system.attributes.${id}`, attribute])));
    }
    return missing.length;
  }

  /**
   * The id a temporary attribute (see the top of this file) gets: the same
   * for the same name every time, so the sheet keeps it in place.
   * @param {string} name   lower-cased
   * @returns {string}
   */
  static temporaryAttributeId(name) {
    let hash = 0;
    for (const char of name) hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0;
    return `tmp${hash.toString(36)}`;
  }

  /** @override - the skill effects' modifiers on top of the attributes. */
  prepareDerivedData() {
    super.prepareDerivedData();
    this.attributeBonus = {};
    this.system.attributes ??= {};
    const attributes = this.system.attributes;
    // Skill effects' modifiers, and passive skills' attribute bonuses (module/rules/passives.mjs).
    const sources = [];
    for (const effect of this.effects ?? []) {
      const data = effect.flags?.dogmaliter?.skillEffect;
      if (!data || effect.disabled) continue;
      // A stacking effect's modifiers count once per stack (module/rules/outcomes.mjs).
      const times = data.stack ? Math.max(1, Math.round(Number(data.stacks) || 1)) : 1;
      sources.push({ mods: data.mods ?? [], times });
    }
    sources.push({ mods: passiveAttributeMods(this), times: 1 });
    for (const { mods, times } of sources) {
      for (const mod of mods) {
        const amount = Number(mod?.amount) * times;
        const wanted = String(mod?.name ?? '').trim().toLowerCase();
        if (!wanted || !amount) continue;
        let id = Object.keys(attributes).find((key) => String(attributes[key]?.name ?? '').trim().toLowerCase() === wanted);
        // None by that name: one for as long as the effect lasts, starting at 0.
        if (!id) {
          id = this.constructor.temporaryAttributeId(wanted);
          attributes[id] = { name: String(mod.name).trim(), value: '0', max: '', temporary: true };
        }
        // Only a number can take a bonus.
        const value = Number(attributes[id].value);
        if (attributes[id].value === '' || !Number.isFinite(value)) continue;
        attributes[id].value = String(value + amount);
        this.attributeBonus[id] = (this.attributeBonus[id] ?? 0) + amount;
      }
    }
  }

  /**
   * The resources, in CONFIG order, as
   * `[{key, label, color, value, max, enabled, showBar, showValue, pct}]`.
   * @returns {object[]}
   */
  get resourceList() {
    return Object.entries(CONFIG.DOGMALITER.resources).map(([key, config]) => {
      const data = this.system[key] ?? {};
      const value = Number(data.value) || 0;
      const max = Number(data.max) || 0;
      return {
        key,
        ...config,
        value,
        max,
        enabled: data.enabled !== false,
        showBar: data.showBar ?? 'owner',
        showValue: data.showValue ?? 'owner',
        pct: max > 0 ? Math.clamp(Math.round((value / max) * 100), 0, 100) : 0,
      };
    });
  }

  /**
   * The name a roll formula can use for an attribute: `@Strength`,
   * `@Hit_Points`. Spaces become underscores; anything Foundry's formula
   * parser does not accept after an `@` (it takes Latin letters, digits, `_`
   * and `-`) is dropped. Returns '' when nothing is left - a name written
   * entirely in another alphabet has no `@` shortcut.
   * @param {string} name
   * @returns {string}
   */
  static attributeKey(name) {
    return String(name ?? '')
      .trim()
      .replace(/\s+/g, '_')
      .replace(/[^A-Za-z0-9_-]/g, '');
  }

  /**
   * Is this the picture Foundry gives an actor that has none (the grey
   * silhouette), or no picture at all? The sheet shows an empty "+" slot for
   * those instead of the silhouette.
   * @param {string} src
   * @returns {boolean}
   */
  static isDefaultImage(src) {
    if (!src) return true;
    const defaults = this.getDefaultArtwork?.({}) ?? {};
    return [defaults.img, defaults.texture?.src, CONST.DEFAULT_TOKEN, this.DEFAULT_ICON].includes(src);
  }

  /**
   * The actor's attributes in the order they were added, as
   * `[{id, name, value, max, key, base, bonus}]`: `value` with the skill
   * effects' bonuses, `base` as stored, `bonus` the difference (0 for none).
   * @returns {object[]}
   */
  get attributeList() {
    return Object.entries(this.system.attributes ?? {})
      // Only rows this sheet made: they always carry `name`. Anything else
      // under system.attributes (the template's old `level`, say) is not an
      // attribute the player added, and is left alone.
      .filter(([, attribute]) => attribute && typeof attribute === 'object' && 'name' in attribute)
      .map(([id, attribute]) => {
        const bonus = this.attributeBonus?.[id] ?? 0;
        return {
          id,
          name: attribute.name ?? '',
          value: attribute.value ?? '',
          max: attribute.max ?? '',
          key: this.constructor.attributeKey(attribute.name),
          base: bonus ? this._source.system?.attributes?.[id]?.value ?? '' : attribute.value ?? '',
          bonus,
          temporary: !!attribute.temporary,
        };
      });
  }

  /**
   * The group each attribute of the `defaultAttributes` list is in (the GM
   * picks it on the GM panel): Map<lower-cased name, {group, index}>, group
   * a key of CONFIG.DOGMALITER.attributeGroups (main, attack, combat);
   * attributes not there, or with no group, are in none. `main: true` is the old
   * spelling of the main group.
   * @returns {Map<string, {group: string, index: number}>}
   */
  static attributeGroups() {
    const groups = new Map();
    (game.settings.get('dogmaliter', 'defaultAttributes') ?? []).forEach((attribute, index) => {
      const group = attribute?.group || (attribute?.main ? 'main' : '');
      const name = String(attribute?.name ?? '').trim().toLowerCase();
      if (name && group && group in CONFIG.DOGMALITER.attributeGroups && !groups.has(name)) groups.set(name, { group, index });
    });
    return groups;
  }

  /**
   * The attributes as the sheet lists them, by group: `{main, attack,
   * combat, other}` (CONFIG.DOGMALITER.attributeGroups, then `other`).
   * Within each group, the order the owner dragged them into
   * (`flags.dogmaliter.attributeOrder`, ids) - only looks, nothing else
   * reads it. Rows not in that order yet: grouped ones in the GM's list
   * order, the rest in the order they were added, at the end.
   * @returns {Object<string, object[]>}
   */
  get orderedAttributes() {
    const groups = this.constructor.attributeGroups();
    const order = this.getFlag('dogmaliter', 'attributeOrder') ?? [];
    const position = new Map(order.map((id, index) => [id, index]));
    const list = this.attributeList.map((attribute, index) => {
      const known = groups.get(attribute.name.trim().toLowerCase());
      return { ...attribute, group: known?.group ?? 'other', fallback: known ? known.index : index };
    });
    const sort = (a, b) =>
      (position.get(a.id) ?? Infinity) - (position.get(b.id) ?? Infinity) || a.fallback - b.fallback;
    const of = (group) => list.filter((attribute) => attribute.group === group).sort(sort);
    return Object.fromEntries([...Object.keys(CONFIG.DOGMALITER.attributeGroups), 'other'].map((group) => [group, of(group)]));
  }

  /**
   * Remember the order the sheet shows the attributes in.
   * @param {string[]} ids
   */
  async setAttributeOrder(ids) {
    await this.setFlag('dogmaliter', 'attributeOrder', ids);
  }

  /**
   * Add an attribute. Returns its id.
   * @param {object} [data]
   * @param {string} [data.id]      a fresh random id when left out
   * @param {string} [data.name]
   * @param {string|number} [data.value]   current value
   * @param {string|number} [data.max]
   */
  async addAttribute({ id = foundry.utils.randomID(), name = '', value = '', max = '' } = {}) {
    await this.update({ [`system.attributes.${id}`]: { name, value, max } });
    return id;
  }

  /**
   * One attribute by its name, as shown on the sheet - not case-sensitive,
   * and any alphabet: `actor.findAttribute('Hit Points')`,
   * `actor.findAttribute('ловкость')`. Returns `{id, name, value, max, key}`,
   * or null when there is none. Meant for macros.
   * @param {string} name
   * @returns {object|null}
   */
  findAttribute(name) {
    const wanted = String(name ?? '').trim().toLowerCase();
    return this.attributeList.find((attribute) => attribute.name.trim().toLowerCase() === wanted) ?? null;
  }

  /**
   * Change an attribute found by name - only the fields given:
   * `actor.updateAttribute('Hit Points', { value: 12 })`,
   * `actor.updateAttribute('Hit Points', { value: 30, max: 30 })`.
   * An attribute that does not exist yet is created. Meant for macros.
   * @param {string} name
   * @param {object} changes   any of `value`, `max`, `name`
   * @returns {Promise<string>} the attribute's id
   */
  async updateAttribute(name, changes = {}) {
    const existing = this.findAttribute(name);
    // A temporary one (a skill effect's) is not stored: a real one is made.
    if (!existing || existing.temporary) return this.addAttribute({ name, value: changes.value ?? '', max: changes.max ?? '' });
    const update = {};
    for (const field of ['name', 'value', 'max']) {
      if (field in changes) update[`system.attributes.${existing.id}.${field}`] = changes[field];
    }
    if (Object.keys(update).length) await this.update(update);
    return existing.id;
  }

  /**
   * An update that deletes the key at `path` - a plain update would merge
   * objects and could never make a key go away. v14 does it with a
   * ForcedDeletion value; before it, with a `-=` in front of the key.
   * @param {string} path
   * @returns {object}
   */
  static deletion(path) {
    const ForcedDeletion = foundry.data.operators?.ForcedDeletion;
    if (ForcedDeletion) return { [path]: new ForcedDeletion() };
    const parts = path.split('.');
    const key = parts.pop();
    return { [[...parts, `-=${key}`].join('.')]: null };
  }

  /**
   * Remove an attribute.
   * @param {string} id
   */
  async removeAttribute(id) {
    await this.update(this.constructor.deletion(`system.attributes.${id}`));
  }

  /**
   * Roll data: the system data, plus every attribute under its formula name,
   * so `1d20 + @Strength` works in a roll, and its max as `@Strength_max`
   * (Roll20 writes that `@{Strength|max}`). A numeric value is passed as a
   * number, anything else as text.
   * @override
   */
  getRollData() {
    const data = { ...this.system };
    const asRollValue = (raw) => {
      const number = Number(raw);
      return raw !== '' && Number.isFinite(number) ? number : raw;
    };
    for (const { key, value, max } of this.attributeList) {
      if (!key) continue;
      if (!(key in data)) data[key] = asRollValue(value);
      if (max !== '' && !(`${key}_max` in data)) data[`${key}_max`] = asRollValue(max);
    }
    return data;
  }
}
