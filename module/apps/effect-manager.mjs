/**
 * The GM's effect and skill manager: a window for a token's actor, opened by
 * its own button in the Token controls (the wand) or a keybinding (unset by
 * default; GM panel -> Hotkeys). On the left, every token of the scene shown,
 * in two tabs - Players (actors a player owns; their characters that have no
 * token on this scene too, below) and NPCs - each with its health bar, and a
 * search that looks through both (players first): a click picks one (and
 * selects it on the map), the crosshairs show it on the map. It follows the
 * selection too: select another token, and it shows that one.
 *
 *   Effects  every Active Effect on the actor - skill effects
 *            (module/rules/outcomes.mjs) with their turns, stacks, who put
 *            them on, from which skill, what they change; other effects
 *            (token statuses set by hand) too. Turns and stacks are changed
 *            in place; a plain status given turns becomes a timed one; 0
 *            turns ends an effect; the cross takes it off. Below: put on any
 *            effect there is - the token statuses, and every effect and
 *            attribute change of the compendium's skills - with turns and
 *            stacks.
 *   Skills   the actor's skills with their cooldowns (module/rules/skills.mjs):
 *            the turns left are changed in place, one or all are made ready.
 *            Cooldowns only count in combat; out of it they are kept but do
 *            not stop a skill.
 *   Character  who plays it (online or not, the scene they look at - pull
 *            them here; make it a player's character), its resources and
 *            every attribute by group, all editable in place ("12" sets,
 *            "-3" / "+5" changes; a skill effect's bonus beside it), and its
 *            token shown / hidden. Once the GM panel's Players page.
 *
 * The window redraws when the actor's effects, skills or combat change -
 * not while a field is being typed in: then when that field is left.
 */

import { allSkills, cooldownLabel, isActive } from '../rules/skills.mjs';
import { addCatalogEffect, changeEffect, effectCatalog, effectInfo, removeEffect } from '../rules/outcomes.mjs';
import { inCombat } from '../rules/charges.mjs';
import { note as logNote } from '../rules/action-log.mjs';
import { playersFirst } from '../helpers/players-first.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const lower = (text) => String(text ?? '').trim().toLowerCase();

/** The manager's pages. */
const PAGES = ['effects', 'skills', 'character'];

/** The players (not GMs) who own an actor. */
const ownersOf = (actor) => game.users.filter((user) => !user.isGM && actor.testUserPermission(user, 'OWNER'));

/** The first resource shown as a bar in the token list (health, as a rule). */
function listBar(actor) {
  const resource = (actor.resourceList ?? []).find((r) => r.enabled && r.max > 0);
  return resource ? { pct: resource.pct, color: resource.color, label: `${game.i18n.localize(resource.label)}: ${resource.value} / ${resource.max}`, low: resource.pct <= 25 } : null;
}

/** Pull users to a scene - Scene#pullUsers is v13+. */
function pullUsers(scene, users) {
  if (scene.pullUsers) return scene.pullUsers(users);
  for (const user of users) if (user.active) game.socket.emit('pullToScene', scene.id, user.id);
}

export class DogmaLiterEffectManager extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @override */
  static DEFAULT_OPTIONS = {
    id: 'dogmaliter-effect-manager',
    classes: ['dogmaliter', 'dl-panel', 'dl-effect-manager'],
    window: { title: 'DOGMALITER.Effects.Title', icon: 'fa-solid fa-wand-magic-sparkles', resizable: true },
    position: { width: 900, height: 660 },
    actions: {
      managerTab: DogmaLiterEffectManager.#onTab,
      tokenSide: DogmaLiterEffectManager.#onTokenSide,
      tokenPick: DogmaLiterEffectManager.#onTokenPick,
      tokenPan: DogmaLiterEffectManager.#onTokenPan,
      tokenHidden: DogmaLiterEffectManager.#onTokenHidden,
      openSheet: DogmaLiterEffectManager.#onOpenSheet,
      pullUser: DogmaLiterEffectManager.#onPullUser,
      effectRemove: DogmaLiterEffectManager.#onEffectRemove,
      effectAdd: DogmaLiterEffectManager.#onEffectAdd,
      cooldownClear: DogmaLiterEffectManager.#onCooldownClear,
      cooldownClearAll: DogmaLiterEffectManager.#onCooldownClearAll,
    },
  };

  /** @override */
  static PARTS = {
    body: { template: 'systems/dogmaliter/templates/apps/effect-manager.hbs', scrollable: ['.dl-em-scroll', '.dl-em-token-list'] },
  };

  /** 'effects', 'skills' or 'character'. */
  #tab = 'effects';

  /** A player's character with no token on this scene, picked in the list: its id. */
  #actorId = null;

  /** The Character page's attribute search. */
  #attrSearch = '';

  /** Show a page, from outside (a hotkey). */
  showPage(page) {
    if (PAGES.includes(page)) this.#tab = page;
  }

  /** The page shown. */
  get page() {
    return this.#tab;
  }

  /** The token list's tab: 'players' or 'npcs'. */
  #side = 'players';

  /** The token list's search. */
  #tokenSearch = '';

  /** The token picked in the list (or last selected on the map): its id. */
  #tokenId = null;

  /** The catalog of effects to put on (loaded with the compendium's skills). */
  #catalog = [];

  /** The add form's picks, kept across redraws. */
  #pick = { id: '', turns: 1, stacks: 1, search: '' };

  /** A redraw came while a field was being typed in. */
  #pending = false;

  /** Redraw soon - several changes often come at once. */
  refresh = foundry.utils.debounce(() => {
    if (!this.rendered) return;
    if (this.element.contains(document.activeElement) && document.activeElement.matches('input, select')) {
      this.#pending = true;
      return;
    }
    this.render();
  }, 100);

  /** The actor shown: the token's, or the player's character picked with no token here. */
  get actor() {
    if (this.#actorId) return game.actors.get(this.#actorId) ?? null;
    return this.token?.actor ?? null;
  }

  /** The token shown: the one picked (or last selected), else the first selected; or null. */
  get token() {
    if (!canvas.ready || this.#actorId) return null;
    const picked = this.#tokenId ? canvas.tokens.get(this.#tokenId) : null;
    if (picked?.actor) return picked;
    return canvas.tokens.controlled.find((token) => token.actor) || null;
  }

  /** Show this token (it was selected on the map). */
  follow(tokenId) {
    this.#tokenId = tokenId;
    this.#actorId = null;
    const token = canvas.tokens?.get(tokenId);
    if (!token?.actor) return;
    this.#side = token.actor.hasPlayerOwner ? 'players' : 'npcs';
    // A search that would hide it from the list goes.
    const wanted = lower(this.#tokenSearch);
    if (wanted && !lower(`${token.document.name} ${token.actor.name}`).includes(wanted)) this.#tokenSearch = '';
  }

  /**
   * The list on the left: the scene's tokens with an actor - players' and
   * NPCs' - and the players' characters with no token here. Both sides are
   * drawn (players first); the side tab hides the other, a search shows both.
   */
  #tokenList(shown) {
    const tokens = canvas.ready ? canvas.tokens.placeables.filter((token) => token.actor) : [];
    const row = (actor, extra) => {
      const owners = ownersOf(actor);
      return {
        name: actor.name,
        img: actor.img,
        player: actor.hasPlayerOwner,
        side: actor.hasPlayerOwner ? 'players' : 'npcs',
        inCombat: inCombat(actor),
        effects: actor.effects?.size ?? 0,
        bar: listBar(actor),
        online: owners.some((user) => user.active),
        owners: owners.map((user) => user.name).join(', '),
        ...extra,
      };
    };
    const list = tokens
      .map((token) => row(token.actor, {
        id: token.id,
        name: token.document.name || token.actor.name,
        img: token.document.texture?.src || token.actor.img,
        hidden: token.document.hidden,
        current: !this.#actorId && token === shown,
        search: lower(`${token.document.name} ${token.actor.name}`),
      }))
      .sort((a, b) => b.inCombat - a.inCombat || a.name.localeCompare(b.name));
    // Players' characters with no token on this scene: still theirs to look after.
    const placed = new Set(tokens.map((token) => token.actor?.id));
    const away = game.actors.contents
      .filter((actor) => actor.hasPlayerOwner && !placed.has(actor.id))
      .sort(playersFirst)
      .map((actor) => row(actor, { actorId: actor.id, away: true, current: this.#actorId === actor.id, search: lower(actor.name) }));
    const players = list.filter((token) => token.player);
    const npcs = list.filter((token) => !token.player);
    return {
      side: this.#side,
      search: this.#tokenSearch,
      sides: [
        { id: 'players', label: 'DOGMALITER.Effects.Players', icon: 'fa-solid fa-user', count: players.length + away.length, active: this.#side === 'players' },
        { id: 'npcs', label: 'DOGMALITER.Effects.Npcs', icon: 'fa-solid fa-dragon', count: npcs.length, active: this.#side === 'npcs' },
      ],
      players,
      away,
      npcs,
      empty: !list.length && !away.length,
    };
  }

  /** The Character page: who plays the actor, its resources and attributes by group. */
  #characterContext(actor, token) {
    const scene = canvas.scene;
    const owners = ownersOf(actor);
    const players = owners
      .sort((a, b) => b.active - a.active || a.name.localeCompare(b.name))
      .map((user) => ({
        id: user.id,
        name: user.name,
        color: user.color?.css ?? user.color ?? '',
        active: user.active,
        sceneName: game.scenes.get(user.viewedScene)?.name ?? '—',
        away: !!scene && user.active && user.viewedScene !== scene.id,
        main: user.character?.id === actor.id,
      }));
    // Players to make it the character of: those whose character it is not yet.
    const userChoices = Object.fromEntries(game.users
      .filter((user) => !user.isGM && user.character?.id !== actor.id)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((user) => [user.id, user.character ? game.i18n.format('DOGMALITER.Effects.UserWithCharacter', { user: user.name, actor: user.character.name }) : user.name]));
    const resources = (actor.resourceList ?? []).filter((r) => r.enabled).map((r) => ({ ...r, low: r.max > 0 && r.pct <= 25 }));
    // Attributes in the groups of the list new actors start with (its order), the rest after.
    const order = actor.constructor.attributeGroups?.() ?? new Map();
    const groupKeys = Object.keys(CONFIG.DOGMALITER.attributeGroups);
    const groups = new Map([...groupKeys, ''].map((key) => [key, []]));
    for (const attribute of actor.attributeList ?? []) {
      const known = order.get(lower(attribute.name));
      const key = known?.group && groups.has(known.group) ? known.group : '';
      const value = Number(attribute.base);
      const max = Number(attribute.max);
      const hasBar = attribute.max !== '' && Number.isFinite(value) && Number.isFinite(max) && max > 0;
      const pct = hasBar ? Math.clamp(Math.round((value / max) * 100), 0, 100) : 0;
      groups.get(key).push({
        ...attribute,
        value: attribute.base,
        bonus: attribute.bonus ? (attribute.bonus > 0 ? `+${attribute.bonus}` : String(attribute.bonus)) : '',
        hasBar,
        pct,
        low: hasBar && pct <= 25,
        index: known?.index ?? Infinity,
        search: lower(attribute.name),
      });
    }
    const attributeGroups = [...groups.entries()]
      .filter(([, list]) => list.length)
      .map(([key, list]) => ({
        key: key || 'other',
        label: key ? CONFIG.DOGMALITER.attributeGroups[key].label : 'DOGMALITER.Effects.OtherAttributes',
        icon: key ? CONFIG.DOGMALITER.attributeGroups[key].icon : 'fa-solid fa-list',
        color: key ? CONFIG.DOGMALITER.attributeGroups[key].color : '',
        attributes: list.sort((a, b) => a.index - b.index || a.name.localeCompare(b.name)),
      }));
    return {
      players,
      isPlayers: players.length > 0,
      userChoices,
      hasUsers: Object.keys(userChoices).length > 0,
      resources,
      attributeGroups,
      attributeCount: (actor.attributeList ?? []).length,
      attrSearch: this.#attrSearch,
      unlinked: !!token && !token.document.actorLink,
    };
  }

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    this.#catalog = effectCatalog(await allSkills().catch(() => []));
    const actor = this.actor;
    const token = this.token;
    const tab = this.#tab;
    context.tabs = [
      { id: 'effects', label: 'DOGMALITER.Effects.TabEffects', icon: 'fa-solid fa-wand-sparkles', active: tab === 'effects' },
      { id: 'skills', label: 'DOGMALITER.Effects.TabSkills', icon: 'fa-solid fa-book', active: tab === 'skills' },
      { id: 'character', label: 'DOGMALITER.Effects.TabCharacter', icon: 'fa-solid fa-user-pen', active: tab === 'character' },
    ];
    context.tab = tab;
    context.tokenList = this.#tokenList(token);
    if (!actor) return Object.assign(context, { actor: null });

    const effects = (actor.effects?.contents ?? []).map(effectInfo).sort((a, b) => b.timed - a.timed || a.name.localeCompare(b.name));
    const pickId = this.#catalog.some((entry) => entry.id === this.#pick.id) ? this.#pick.id : this.#catalog[0]?.id ?? '';
    this.#pick.id = pickId;
    const picked = this.#catalog.find((entry) => entry.id === pickId) ?? null;
    // The catalog in groups: the statuses, then each skill.
    const groups = new Map();
    for (const entry of this.#catalog) {
      const group = entry.kind === 'status' ? game.i18n.localize('DOGMALITER.Effects.GroupStatuses') : entry.group;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push({ ...entry, selected: entry.id === pickId });
    }
    const skills = actor.items.contents
      .filter((item) => item.type === 'skill')
      .sort((a, b) => isActive(b) - isActive(a) || a.name.localeCompare(b.name))
      .map((item) => {
        const kind = isActive(item) ? 'active' : 'passive';
        return {
          id: item.id,
          name: item.name,
          img: item.img,
          kind,
          kindLabel: CONFIG.DOGMALITER.skillKinds[kind].label,
          kindIcon: CONFIG.DOGMALITER.skillKinds[kind].icon,
          base: cooldownLabel(item),
          cooldown: Math.max(0, Number(item.getFlag('dogmaliter', 'cooldown')) || 0),
        };
      });

    return Object.assign(context, {
      actor: {
        name: token?.document?.name ?? actor.name,
        img: token?.document?.texture?.src ?? actor.img,
        inCombat: inCombat(actor),
        owners: ownersOf(actor).map((user) => user.name).join(', '),
        tokenId: token?.id ?? null,
        hidden: !!token?.document.hidden,
        away: !token,
      },
      character: tab === 'character' ? this.#characterContext(actor, token) : null,
      others: token?.controlled ? Math.max(0, (canvas.tokens?.controlled.length ?? 1) - 1) : 0,
      effects,
      timedCount: effects.filter((effect) => effect.timed).length,
      catalogGroups: [...groups.entries()].map(([label, entries]) => ({ label, entries })),
      pick: { ...this.#pick, stackable: !!picked?.stack, img: picked?.img ?? '' },
      skills,
      cooling: skills.filter((skill) => skill.cooldown > 0).length,
    });
  }

  /** @override */
  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    // Turns, stacks and cooldowns change when their field does.
    this.element.addEventListener('change', (event) => this.#onFieldChange(event));
    // The add form's picks follow their fields.
    this.element.addEventListener('input', (event) => {
      if (event.target.matches('[data-token-search]')) {
        this.#tokenSearch = event.target.value;
        this.#filterTokens();
        return;
      }
      if (event.target.matches('[data-attr-search]')) {
        this.#attrSearch = event.target.value;
        this.#filterAttributes();
        return;
      }
      const field = event.target.dataset.pick;
      if (!field) return;
      if (field === 'search') {
        this.#pick.search = event.target.value;
        this.#filterCatalog();
      } else {
        this.#pick[field] = event.target.type === 'number' ? Number(event.target.value) || 1 : event.target.value;
      }
    });
    this.element.addEventListener('focusout', () => {
      if (!this.#pending) return;
      // After the focus has settled: still in a field here, keep waiting.
      setTimeout(() => {
        if (this.element?.contains(document.activeElement) && document.activeElement.matches('input, select')) return;
        this.#pending = false;
        this.render();
      }, 0);
    });
  }

  /** @override */
  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#filterCatalog();
    this.#filterTokens();
    this.#filterAttributes();
  }

  /** The Character page: hide the attributes that do not match its search (and groups left empty). */
  #filterAttributes() {
    const wanted = lower(this.#attrSearch);
    for (const group of this.element.querySelectorAll('.dl-em-attr-group')) {
      let any = false;
      for (const row of group.querySelectorAll('[data-attribute-row]')) {
        const show = !wanted || row.dataset.search.includes(wanted);
        row.hidden = !show;
        any ||= show;
      }
      group.hidden = !any;
    }
  }

  /**
   * The list: with no search, the side tab's rows; with one, every row that
   * matches on both sides (players first), each side under its heading.
   */
  #filterTokens() {
    const wanted = lower(this.#tokenSearch);
    const list = this.element.querySelector('.dl-em-token-list');
    if (!list) return;
    list.classList.toggle('is-searching', !!wanted);
    const shownBy = { players: 0, npcs: 0, away: 0 };
    for (const row of list.querySelectorAll('.dl-em-token[data-search]')) {
      const group = row.dataset.group;
      const side = group === 'npcs' ? 'npcs' : 'players';
      const show = wanted ? row.dataset.search.includes(wanted) : side === this.#side;
      row.hidden = !show;
      if (show) shownBy[group]++;
    }
    for (const head of list.querySelectorAll('.dl-em-token-group')) {
      const group = head.dataset.group;
      // The players' and NPCs' headings only while searching; "not on this scene" whenever it has rows.
      head.hidden = !shownBy[group] || (group !== 'away' && !wanted);
    }
    const empty = list.querySelector('.dl-em-token-none');
    const total = shownBy.players + shownBy.npcs + shownBy.away;
    if (empty) empty.hidden = total > 0 || !list.querySelector('.dl-em-token[data-search]');
  }

  /** Hide the catalog's options that do not match the search. */
  #filterCatalog() {
    const select = this.element.querySelector('[data-pick="id"]');
    if (!select) return;
    const wanted = lower(this.#pick.search);
    let first = null;
    for (const group of select.querySelectorAll('optgroup')) {
      let any = false;
      for (const option of group.querySelectorAll('option')) {
        const show = !wanted || lower(`${option.textContent} ${group.label}`).includes(wanted);
        option.hidden = !show;
        if (show) {
          any = true;
          first ??= option;
        }
      }
      group.hidden = !any;
    }
    // The picked one hidden by the search: the first that shows.
    if (select.selectedOptions[0]?.hidden && first) {
      select.value = first.value;
      this.#pick.id = first.value;
    }
    this.#syncPick();
  }

  /** The add form's picture and stacks field follow the effect picked - no redraw. */
  #syncPick() {
    const option = this.element.querySelector('[data-pick="id"]')?.selectedOptions[0];
    const img = this.element.querySelector('.dl-em-add [data-pick-img]');
    const stacks = this.element.querySelector('[data-pick="stacks"]');
    if (img) img.src = option?.dataset.img || '';
    if (stacks) stacks.disabled = option?.dataset.stack !== 'true';
  }

  /** A turns, stacks or cooldown field changed. */
  async #onFieldChange(event) {
    const input = event.target;
    const actor = this.actor;
    if (!actor) return;
    if (input.dataset.pick === 'id') {
      this.#pick.id = input.value;
      // Whether stacks can be set depends on the effect picked.
      return this.#syncPick();
    }
    const effectId = input.closest('[data-effect-id]')?.dataset.effectId;
    const raw = input.value.trim();
    if (effectId && input.dataset.field === 'turns') {
      // Empty on an effect with no turns: leave it so.
      if (!raw && input.dataset.timed !== 'true') return;
      await changeEffect(actor, effectId, { turns: Math.max(0, Math.round(Number(raw) || 0)) });
      return;
    }
    if (effectId && input.dataset.field === 'stacks') {
      await changeEffect(actor, effectId, { stacks: Math.max(1, Math.round(Number(raw) || 1)) });
      return;
    }
    const skillId = input.closest('[data-skill-id]')?.dataset.skillId;
    if (skillId && input.dataset.field === 'cooldown') {
      await setCooldown(actor, actor.items.get(skillId), Math.max(0, Math.round(Number(raw) || 0)));
      return;
    }
    switch (input.dataset.field) {
      case 'attrValue':
      case 'attrMax':
        return this.#changeAttribute(actor, input);
      case 'resValue':
      case 'resMax':
        return this.#changeResource(actor, input);
      case 'assignUser':
        return this.#assignUser(actor, input);
    }
  }

  /** "12" sets; "-3" or "+5" changes a number by that much. */
  static #typed(raw, current) {
    const text = String(raw ?? '').trim();
    const delta = Number(text.replace(/\s+/g, ''));
    if (/^[+-]/.test(text) && Number.isFinite(delta) && current !== '' && Number.isFinite(Number(current))) return String(Number(current) + delta);
    return text;
  }

  /** An attribute's value or max typed in (stored as text, as the sheet stores it). */
  async #changeAttribute(actor, input) {
    const attribute = actor.attributeList.find((a) => a.id === input.closest('[data-attribute-id]')?.dataset.attributeId);
    if (!attribute || attribute.temporary) return;
    const field = input.dataset.field === 'attrMax' ? 'max' : 'value';
    const value = DogmaLiterEffectManager.#typed(input.value, field === 'max' ? attribute.max : attribute.base);
    input.value = value;
    await actor.update({ [`system.attributes.${attribute.id}.${field}`]: value });
  }

  /** A resource's value ("-3" / "+5": within 0 and the max, as the token HUD does it) or max. */
  async #changeResource(actor, input) {
    const key = input.closest('[data-resource]')?.dataset.resource;
    const raw = input.value.trim().replace(/\s+/g, '');
    const number = Number(raw);
    if (!key || !raw || !Number.isFinite(number)) return;
    if (input.dataset.field === 'resMax') {
      const current = Number(actor.system[key]?.max) || 0;
      const max = Math.max(0, /^[+-]/.test(raw) ? current + number : number);
      await actor.update({ [`system.${key}.max`]: max });
      return;
    }
    await actor.modifyTokenAttribute(key, number, /^[+-]/.test(raw), true);
  }

  /**
   * Make the actor a player's character: they become its owner (which lets
   * them change its values) and it is their character.
   */
  async #assignUser(actor, input) {
    const user = game.users.get(input.value);
    if (!user) return;
    if (!actor.testUserPermission(user, 'OWNER')) {
      await actor.update({ [`ownership.${user.id}`]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER });
    }
    // A token's own (unlinked) actor cannot be a user's character: its base actor is.
    const base = actor.isToken ? actor.token?.baseActor ?? game.actors.get(actor.id) : actor;
    if (base) await user.update({ character: base.id });
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  static #onTab(event, target) {
    this.#tab = PAGES.includes(target.dataset.page) ? target.dataset.page : 'effects';
    this.render();
  }

  static #onTokenSide(event, target) {
    this.#side = target.dataset.side === 'npcs' ? 'npcs' : 'players';
    // A side tab picked ends the search across both.
    this.#tokenSearch = '';
    this.render();
  }

  /** Show the token clicked - and select it on the map; or the player's character with no token here. */
  static #onTokenPick(event, target) {
    if (event.target.closest('[data-action="tokenPan"]')) return;
    const row = target.closest('[data-token-id], [data-actor-id]');
    if (row?.dataset.actorId) {
      if (!game.actors.has(row.dataset.actorId)) return;
      this.#actorId = row.dataset.actorId;
      this.#tokenId = null;
      this.render();
      return;
    }
    const id = row?.dataset.tokenId;
    const token = canvas.tokens?.get(id);
    if (!token) return;
    this.#tokenId = id;
    this.#actorId = null;
    if (canvas.tokens.active) token.control({ releaseOthers: true });
    this.render();
  }

  /** Show the token on the map. */
  static #onTokenPan(event, target) {
    event.stopPropagation();
    const token = canvas.tokens?.get(target.closest('[data-token-id]')?.dataset.tokenId);
    if (token) canvas.animatePan({ x: token.center.x, y: token.center.y, duration: 400 });
  }

  /** Show / hide the token shown from the players. */
  static #onTokenHidden() {
    const token = this.token;
    token?.document.update({ hidden: !token.document.hidden });
  }

  static #onOpenSheet() {
    this.actor?.sheet.render(true);
  }

  /** Bring a player who looks at another scene over to this one. */
  static #onPullUser(event, target) {
    const user = game.users.get(target.closest('[data-user-id]')?.dataset.userId);
    if (canvas.scene && user) pullUsers(canvas.scene, [user]);
  }

  static async #onEffectRemove(event, target) {
    const id = target.closest('[data-effect-id]')?.dataset.effectId;
    if (this.actor && id) await removeEffect(this.actor, id);
  }

  /** Put on the effect picked, with its turns and stacks. */
  static async #onEffectAdd() {
    const actor = this.actor;
    const form = this.element.querySelector('.dl-em-add');
    if (!actor || !form) return;
    const id = form.querySelector('[data-pick="id"]')?.value ?? this.#pick.id;
    const entry = this.#catalog.find((e) => e.id === id);
    if (!entry) return ui.notifications.warn(game.i18n.localize('DOGMALITER.Effects.PickFirst'));
    const turns = Math.max(1, Math.round(Number(form.querySelector('[data-pick="turns"]')?.value) || 1));
    const stacks = Math.max(1, Math.round(Number(form.querySelector('[data-pick="stacks"]')?.value) || 1));
    Object.assign(this.#pick, { id, turns, stacks });
    await addCatalogEffect(actor, entry, { turns, stacks: entry.stack ? stacks : 1 });
  }

  static async #onCooldownClear(event, target) {
    const actor = this.actor;
    const item = actor?.items.get(target.closest('[data-skill-id]')?.dataset.skillId);
    if (item) await setCooldown(actor, item, 0);
  }

  static async #onCooldownClearAll() {
    const actor = this.actor;
    if (!actor) return;
    const cooling = actor.items.filter((item) => item.type === 'skill' && Number(item.getFlag('dogmaliter', 'cooldown')) > 0);
    if (!cooling.length) return;
    await actor.updateEmbeddedDocuments('Item', cooling.map((item) => ({ _id: item.id, ...actor.constructor.deletion('flags.dogmaliter.cooldown') })));
    logNote(actor, game.i18n.format('DOGMALITER.Effects.LogCooldownsCleared', { list: cooling.map((item) => item.name).join(', ') }));
  }
}

/** Set a skill's cooldown (0: ready), and log it. */
async function setCooldown(actor, item, turns) {
  if (!item) return;
  if (turns > 0) await item.setFlag('dogmaliter', 'cooldown', turns);
  else if (item.getFlag('dogmaliter', 'cooldown')) await item.update(actor.constructor.deletion('flags.dogmaliter.cooldown'));
  else return;
  logNote(actor, game.i18n.format('DOGMALITER.Effects.LogCooldownSet', { name: item.name, turns }));
}

/* -------------------------------------------- */
/*  The one manager                             */
/* -------------------------------------------- */

let manager = null;

/** `game.dogmaliter.effectManager`: open, close, toggle the manager (GM). */
export const effectManager = {
  get app() {
    return manager;
  },
  /** Open the manager - on a page ('effects', 'skills', 'character') if given. */
  open(page = null) {
    if (!game.user.isGM) return;
    manager ??= new DogmaLiterEffectManager();
    if (page) manager.showPage(page);
    return manager.render({ force: true });
  },
  /** Open on a page; already showing that page: close. */
  togglePage(page) {
    if (manager?.rendered && manager.page === page) return this.close();
    return this.open(page);
  },
  close() {
    return manager?.close();
  },
  toggle() {
    return manager?.rendered ? this.close() : this.open();
  },
};

/** Call at `init`: the Token controls button and the keybinding. */
export function registerEffectManager() {
  Hooks.on('getSceneControlButtons', (controls) => {
    if (!game.user?.isGM) return;
    const tool = { name: 'dogmaliterEffects', title: 'DOGMALITER.Effects.Title', icon: 'fa-solid fa-wand-magic-sparkles', button: true, visible: true };
    if (Array.isArray(controls)) {
      controls.find((control) => control.name === 'token')?.tools.push({ ...tool, onClick: () => effectManager.toggle() });
      return;
    }
    const tokens = controls.tokens;
    if (!tokens) return;
    tokens.tools.dogmaliterEffects = { ...tool, order: Object.keys(tokens.tools).length, onChange: () => effectManager.toggle() };
  });
  game.keybindings.register('dogmaliter', 'openEffectManager', {
    name: 'DOGMALITER.Effects.Open',
    editable: [],
    restricted: true,
    onDown: () => {
      effectManager.toggle();
      return true;
    },
  });
}

/** Call at `ready`: follow the selection and what changes on the actor. */
export function registerEffectManagerHooks() {
  if (!game.user.isGM) return;
  const refresh = () => manager?.refresh();
  // A token selected on the map is the one shown.
  Hooks.on('controlToken', (token, controlled) => {
    if (controlled && token.actor) manager?.follow(token.id);
    refresh();
  });
  Hooks.on('canvasReady', refresh);
  // The token list: tokens come and go, their effects count.
  for (const hook of ['createToken', 'deleteToken', 'createActiveEffect', 'deleteActiveEffect']) {
    Hooks.on(hook, () => {
      if (manager?.rendered) refresh();
    });
  }
  const shown = (doc) => {
    const actor = manager?.rendered ? manager.actor : null;
    return !!actor && (doc.parent === actor || doc.parent?.uuid === actor.uuid);
  };
  for (const hook of ['createActiveEffect', 'updateActiveEffect', 'deleteActiveEffect', 'createItem', 'updateItem', 'deleteItem']) {
    Hooks.on(hook, (doc) => {
      if (shown(doc)) refresh();
    });
  }
  for (const hook of ['updateCombat', 'deleteCombat', 'createCombatant', 'deleteCombatant', 'updateToken']) Hooks.on(hook, refresh);
  // Values, owners and players: the Character page and the list's bars and marks.
  for (const hook of ['updateActor', 'createActor', 'deleteActor', 'updateUser', 'userConnected']) {
    Hooks.on(hook, () => {
      if (manager?.rendered) refresh();
    });
  }
  // The compendium's skills make the catalog.
  for (const hook of ['createItem', 'updateItem', 'deleteItem']) {
    Hooks.on(hook, (doc) => {
      if (doc.pack) refresh();
    });
  }
}
