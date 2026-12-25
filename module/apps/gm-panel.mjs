/**
 * The GM panel: one window for running the game. Its pages are listed on the
 * left, as the skill editor's sections are (the Scene page's own sections
 * under it); at the bottom of that list, the scene, the pause and who is
 * online.
 *
 *   Scene    - the scene being viewed: switch / activate it, pause, pull the
 *              players over; global light, darkness, token vision, fog,
 *              weather; every light, door and ambient sound.
 *   Groups   - groups of characters (module/rules/groups.mjs): name them,
 *              add / take out actors (or the tokens selected), see them
 *              together - resources added up, who is online, who is on the
 *              scene - select their tokens, put the whole group on the map.
 *   Regions  - draw a new region; every region of the scene: rename,
 *              recolour, show on the map, switch off, delete; its behaviors
 *              (add, switch off, configure, delete), footsteps set up in
 *              place.
 *   Sounds   - quick-sound buttons, the sound bindings (module/audio/
 *              triggers.mjs) and the scene's footstep regions
 *              (module/audio/footsteps.mjs).
 *   Music    - Foundry's playlists managed in one place (module/apps/
 *              music.mjs): folders, playlists, uploading tracks, what is
 *              playing now.
 *   Log      - the action log (module/rules/action-log.mjs).
 *   Talents  - the talent trees (module/rules/talents.mjs): create, edit,
 *              copy, export / import, delete; every character's talent
 *              points ("5" sets, "+2" / "-1" changes), which trees they
 *              have, open their trees, reset a tree.
 *   Macros   - the system's macros (stat check, reaction): open, run, put
 *              the file's text back; the attributes new actors start with.
 *   Hotkeys  - which key opens which window or page (module/helpers/
 *              hotkeys.mjs): Foundry's own keybindings, set here.
 *   Settings - the system's world settings in one place: whose cursors are
 *              shown (module/helpers/cursors.mjs), which token panels
 *              players get, how long the log is,
 *              the Actors sidebar's order, footsteps, groups put down
 *              hidden; this GM's own panels back in place; Foundry's own
 *              settings and controls.
 *
 * Players' characters and every token - values, effects, skills, who plays
 * them - are in the effect manager (module/apps/effect-manager.mjs).
 * Skills have a window of their own: module/apps/skill-library.mjs.
 *
 * Opened from the Token controls (the sliders button) or a keybinding (unset
 * by default: Configure Controls -> DogmaLiter). Only the GM sees either.
 * The panel redraws itself as the world changes - except while a text field
 * in it is being typed in: then it waits until that field is left.
 */

import { SYSTEM_ID } from '../helpers/settings.mjs';
import { clearLog, getLog } from '../rules/action-log.mjs';
import { blankBinding, getBindings, runBinding, setBindings } from '../audio/triggers.mjs';
import { FOOTSTEPS, footstepBehaviors } from '../audio/footsteps.mjs';
import { SYSTEM_MACROS, ensureSystemMacro, isSystemMacro, macroState, resetSystemMacro, systemMacro } from '../rolls/system-macros.mjs';
import * as statRoll from '../rolls/stat-roll-config.mjs';
import * as chatLines from '../rolls/chat-lines.mjs';
import { HOTKEY_GROUPS, bindingConflicts, bindingLabel, hotkeyBindings, setHotkey } from '../helpers/hotkeys.mjs';
import { playersFirst } from '../helpers/players-first.mjs';
import * as talents from '../rules/talents.mjs';
import { openTalentEditor } from './talent-editor.mjs';
import { openTalentViewer } from './talent-viewer.mjs';
import * as dialogs from '../helpers/dialogs.mjs';
import * as groups from '../rules/groups.mjs';
import { LOG_LIMITS, logLimit } from '../rules/action-log.mjs';
import { MUSIC_ACTIONS, MusicPage } from './music.mjs';
import * as containers from '../rules/containers.mjs';
import { getTable } from '../rules/loot-tables.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const TEMPLATES = 'systems/dogmaliter/templates/apps/gm-panel';

const fromUuidSyncImpl = foundry.utils.fromUuidSync ?? globalThis.fromUuidSync;

/** The pages, in the order of the list on the left. */
export const TABS = [
  { id: 'scene', icon: 'fa-solid fa-map', label: 'DOGMALITER.Panel.TabScene' },
  { id: 'groups', icon: 'fa-solid fa-people-group', label: 'DOGMALITER.Panel.TabGroups' },
  { id: 'regions', icon: 'fa-solid fa-draw-polygon', label: 'DOGMALITER.Panel.TabRegions' },
  { id: 'chests', icon: 'fa-solid fa-box-open', label: 'DOGMALITER.Panel.TabChests' },
  { id: 'sounds', icon: 'fa-solid fa-volume-high', label: 'DOGMALITER.Panel.TabSounds' },
  { id: 'music', icon: 'fa-solid fa-music', label: 'DOGMALITER.Panel.TabMusic' },
  { id: 'log', icon: 'fa-solid fa-list-ul', label: 'DOGMALITER.Panel.TabLog' },
  { id: 'talents', icon: 'fa-solid fa-sitemap', label: 'DOGMALITER.Panel.TabTalents' },
  { id: 'macros', icon: 'fa-solid fa-code', label: 'DOGMALITER.Panel.TabMacros' },
  { id: 'hotkeys', icon: 'fa-solid fa-keyboard', label: 'DOGMALITER.Panel.TabHotkeys' },
  { id: 'settings', icon: 'fa-solid fa-gear', label: 'DOGMALITER.Panel.TabSettings' },
];

/**
 * The Settings page's switches: the world setting each one writes, and how.
 * `kind`: 'bool' (a checkbox), 'choice' (a select of `choices`: value ->
 * lang key), 'number' (within `min` / `max`), 'part' (one key of an object
 * setting, a checkbox).
 */
const SETTINGS = {
  cursorsPlayers: { kind: 'choice', choices: { all: 'DOGMALITER.Settings.CursorsAll', gm: 'DOGMALITER.Settings.CursorsGm', none: 'DOGMALITER.Settings.CursorsNone' } },
  cursorGm: { kind: 'bool' },
  hudPanels: { kind: 'part' },
  logLimit: { kind: 'number', ...LOG_LIMITS },
  playersFirstSidebar: { kind: 'bool' },
  footstepsEnabled: { kind: 'bool' },
  groupPlaceHidden: { kind: 'bool' },
};

/** The Scene page's sub-pages. The ones with a list have a search field. */
const SCENE_SECTIONS = [
  { id: 'scenes', icon: 'fa-solid fa-map', label: 'DOGMALITER.Panel.SectionScenes' },
  { id: 'controls', icon: 'fa-solid fa-sliders', label: 'DOGMALITER.Panel.SectionControls' },
  { id: 'lights', icon: 'fa-solid fa-lightbulb', label: 'DOGMALITER.Panel.SectionLights' },
  { id: 'doors', icon: 'fa-solid fa-door-closed', label: 'DOGMALITER.Panel.SectionDoors' },
  { id: 'sounds', icon: 'fa-solid fa-music', label: 'DOGMALITER.Panel.SectionSounds' },
];

/** World events that change something the panel shows. */
const REFRESH_HOOKS = [
  'canvasReady', 'updateScene', 'createScene', 'deleteScene', 'pauseGame',
  'createAmbientLight', 'updateAmbientLight', 'deleteAmbientLight',
  'createAmbientSound', 'updateAmbientSound', 'deleteAmbientSound',
  'createWall', 'updateWall', 'deleteWall',
  'createToken', 'updateToken', 'deleteToken',
  'updateActor', 'createActor', 'deleteActor', 'createActiveEffect', 'updateActiveEffect', 'deleteActiveEffect',
  'updateUser', 'userConnected',
  'createRegion', 'updateRegion', 'deleteRegion',
  'createTile', 'updateTile', 'deleteTile',
  'createRegionBehavior', 'updateRegionBehavior', 'deleteRegionBehavior',
  'createMacro', 'updateMacro', 'deleteMacro',
  'createItem', 'updateItem', 'deleteItem',
  'createPlaylist', 'updatePlaylist', 'deletePlaylist',
  'createPlaylistSound', 'updatePlaylistSound', 'deletePlaylistSound',
  'createFolder', 'updateFolder', 'deleteFolder',
];

/** Pull users to a scene - Scene#pullUsers is v13+. */
function pullUsers(scene, users) {
  if (scene.pullUsers) return scene.pullUsers(users);
  for (const user of users) if (user.active) game.socket.emit('pullToScene', scene.id, user.id);
}

/** The names of the scene's regions a point lies in - to tell lights and doors apart, and to find them. */
function regionsAt(scene, point) {
  return scene.regions.contents
    .filter((region) => region.polygonTree?.testPoint?.(point))
    .map((region) => region.name)
    .join(', ');
}

const lower = (name) => String(name ?? '').trim().toLowerCase();

export class DogmaLiterGmPanel extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @override */
  static DEFAULT_OPTIONS = {
    id: 'dogmaliter-gm-panel',
    classes: ['dogmaliter', 'dl-panel', 'dl-gm-panel'],
    window: { title: 'DOGMALITER.Panel.Title', icon: 'fa-solid fa-sliders', resizable: true },
    position: { width: 940, height: 720 },
    actions: {
      panelTab: DogmaLiterGmPanel.#onTab,
      sceneSection: DogmaLiterGmPanel.#onSceneSection,
      viewScene: DogmaLiterGmPanel.#onViewScene,
      activateScene: DogmaLiterGmPanel.#onActivateScene,
      togglePause: DogmaLiterGmPanel.#onTogglePause,
      pullAll: DogmaLiterGmPanel.#onPullAll,
      globalLight: DogmaLiterGmPanel.#onGlobalLight,
      tokenVision: DogmaLiterGmPanel.#onTokenVision,
      darknessPreset: DogmaLiterGmPanel.#onDarknessPreset,
      resetFog: DogmaLiterGmPanel.#onResetFog,
      lightsAll: DogmaLiterGmPanel.#onLightsAll,
      lightToggle: DogmaLiterGmPanel.#onLightToggle,
      lightPan: DogmaLiterGmPanel.#onLightPan,
      soundsAll: DogmaLiterGmPanel.#onSoundsAll,
      soundToggle: DogmaLiterGmPanel.#onSoundToggle,
      soundPan: DogmaLiterGmPanel.#onSoundPan,
      doorState: DogmaLiterGmPanel.#onDoorState,
      doorsAll: DogmaLiterGmPanel.#onDoorsAll,
      doorPan: DogmaLiterGmPanel.#onDoorPan,
      openSheet: DogmaLiterGmPanel.#onOpenSheet,
      logClear: DogmaLiterGmPanel.#onLogClear,
      footstepsEnabled: DogmaLiterGmPanel.#onFootstepsEnabled,
      footstepToggle: DogmaLiterGmPanel.#onFootstepToggle,
      footstepOpen: DogmaLiterGmPanel.#onFootstepOpen,
      footstepRefresh: DogmaLiterGmPanel.#onFootstepRefresh,
      bindingAdd: DogmaLiterGmPanel.#onBindingAdd,
      bindingDelete: DogmaLiterGmPanel.#onBindingDelete,
      bindingPick: DogmaLiterGmPanel.#onBindingPick,
      bindingTest: DogmaLiterGmPanel.#onBindingTest,
      systemMacroOpen: DogmaLiterGmPanel.#onSystemMacroOpen,
      systemMacroRun: DogmaLiterGmPanel.#onSystemMacroRun,
      hotkeyCapture: DogmaLiterGmPanel.#onHotkeyCapture,
      hotkeyRemove: DogmaLiterGmPanel.#onHotkeyRemove,
      openEffectManager: DogmaLiterGmPanel.#onOpenEffectManager,
      systemMacroReset: DogmaLiterGmPanel.#onSystemMacroReset,
      templateAdd: DogmaLiterGmPanel.#onTemplateAdd,
      statRollAdd: DogmaLiterGmPanel.#onStatRollAdd,
      statRollForget: DogmaLiterGmPanel.#onStatRollForget,
      statRollReset: DogmaLiterGmPanel.#onStatRollReset,
      chatLinesCard: DogmaLiterGmPanel.#onChatLinesCard,
      statRollItemAdd: DogmaLiterGmPanel.#onStatRollItemAdd,
      statRollItemCopy: DogmaLiterGmPanel.#onStatRollItemCopy,
      statRollItemDelete: DogmaLiterGmPanel.#onStatRollItemDelete,
      statRollItemMove: DogmaLiterGmPanel.#onStatRollItemMove,
      templateDelete: DogmaLiterGmPanel.#onTemplateDelete,
      templateApply: DogmaLiterGmPanel.#onTemplateApply,
      regionTool: DogmaLiterGmPanel.#onRegionTool,
      regionPan: DogmaLiterGmPanel.#onRegionPan,
      regionActive: DogmaLiterGmPanel.#onRegionActive,
      regionOpen: DogmaLiterGmPanel.#onRegionOpen,
      regionDelete: DogmaLiterGmPanel.#onRegionDelete,
      behaviorAdd: DogmaLiterGmPanel.#onBehaviorAdd,
      behaviorToggle: DogmaLiterGmPanel.#onBehaviorToggle,
      behaviorOpen: DogmaLiterGmPanel.#onBehaviorOpen,
      behaviorDelete: DogmaLiterGmPanel.#onBehaviorDelete,
      behaviorPick: DogmaLiterGmPanel.#onBehaviorPick,
      talentCreate: DogmaLiterGmPanel.#onTalentCreate,
      talentImport: DogmaLiterGmPanel.#onTalentImport,
      talentEdit: DogmaLiterGmPanel.#onTalentEdit,
      talentDuplicate: DogmaLiterGmPanel.#onTalentDuplicate,
      talentExport: DogmaLiterGmPanel.#onTalentExport,
      talentDelete: DogmaLiterGmPanel.#onTalentDelete,
      talentOpen: DogmaLiterGmPanel.#onTalentOpen,
      talentReset: DogmaLiterGmPanel.#onTalentReset,
      talentPointsAdd: DogmaLiterGmPanel.#onTalentPointsAdd,
      talentGiveAll: DogmaLiterGmPanel.#onTalentGiveAll,
      talentFold: DogmaLiterGmPanel.#onTalentFold,
      talentFoldAll: DogmaLiterGmPanel.#onTalentFoldAll,
      groupCreate: DogmaLiterGmPanel.#onGroupCreate,
      groupDelete: DogmaLiterGmPanel.#onGroupDelete,
      groupPlace: DogmaLiterGmPanel.#onGroupPlace,
      groupSelect: DogmaLiterGmPanel.#onGroupSelect,
      groupAddSelected: DogmaLiterGmPanel.#onGroupAddSelected,
      groupRemove: DogmaLiterGmPanel.#onGroupRemove,
      groupPan: DogmaLiterGmPanel.#onGroupPan,
      chestPrompt: DogmaLiterGmPanel.#onChestPrompt,
      chestPromptAll: DogmaLiterGmPanel.#onChestPromptAll,
      chestOpen: DogmaLiterGmPanel.#onChestOpen,
      chestPan: DogmaLiterGmPanel.#onChestPan,
      chestLock: DogmaLiterGmPanel.#onChestLock,
      chestKey: DogmaLiterGmPanel.#onChestKey,
      chestGenerate: DogmaLiterGmPanel.#onChestGenerate,
      chestVisible: DogmaLiterGmPanel.#onChestVisible,
      chestSettings: DogmaLiterGmPanel.#onChestSettings,
      ...Object.fromEntries(MUSIC_ACTIONS.map((name) => [name, function (event, target) {
        return this.music.act(name, event, target);
      }])),
      settingsHudReset: DogmaLiterGmPanel.#onSettingsHudReset,
      settingsFoundry: DogmaLiterGmPanel.#onSettingsFoundry,
      settingsControls: DogmaLiterGmPanel.#onSettingsControls,
    },
  };

  /** @override */
  static PARTS = {
    nav: { template: `${TEMPLATES}/nav.hbs` },
    scene: { template: `${TEMPLATES}/scene.hbs`, scrollable: [''] },
    groups: { template: `${TEMPLATES}/groups.hbs`, scrollable: [''] },
    regions: { template: `${TEMPLATES}/regions.hbs`, scrollable: [''] },
    chests: { template: `${TEMPLATES}/chests.hbs`, scrollable: [''] },
    sounds: { template: `${TEMPLATES}/sounds.hbs`, scrollable: [''] },
    log: { template: `${TEMPLATES}/log.hbs`, scrollable: [''] },
    talents: { template: `${TEMPLATES}/talents.hbs`, scrollable: [''] },
    macros: { template: `${TEMPLATES}/macros.hbs`, scrollable: [''] },
    hotkeys: { template: `${TEMPLATES}/hotkeys.hbs`, scrollable: [''] },
    settings: { template: `${TEMPLATES}/settings.hbs`, scrollable: [''] },
    music: { template: `${TEMPLATES}/music.hbs`, scrollable: ['.dl-mus-tree', '.dl-mus-tracks'] },
  };

  /** The page shown. */
  #tab = 'scene';

  /** The hotkey row waiting for a key: its action id ('namespace.action'), or null. */
  #capturing = null;

  /** Show a page (and a section of the Scene page), from outside: a hotkey, say. */
  showPage(tab, section = null) {
    if (TABS.some((t) => t.id === tab)) this.#tab = tab;
    if (section && SCENE_SECTIONS.some((s) => s.id === section)) this.#sceneSection = section;
    if (this.rendered) this.#showTab();
  }

  /** The Scene page's sub-page shown. */
  #sceneSection = 'controls';

  /** The Log page's kind filter: '' (all), charge, attribute, resource, talent, note. */
  #logKind = '';

  /** What is typed in each sub-page's search field. */
  #search = {};

  /** The Talents page's characters whose trees are shown (the rest are folded). */
  #talentsOpen = new Set();

  /** A redraw came while a field was being typed in. */
  #refreshPending = false;

  /** Redraw soon - many changes often come at once. */
  refresh = foundry.utils.debounce(() => {
    if (!this.rendered) return;
    const focused = document.activeElement;
    // Any field, a select too: redrawing a select whose list is open closes
    // the list and loses the choice. A select, slider, checkbox or radio gives
    // the focus up once it is changed (see #onChange), so the redraw follows.
    if (focused && this.element.contains(focused) && focused.matches('input, select, textarea')) {
      this.#refreshPending = true;
      return;
    }
    this.render();
  }, 150);

  /* -------------------------------------------- */
  /*  Context                                     */
  /* -------------------------------------------- */

  /** The Music page's state and doings (module/apps/music.mjs). */
  music = new MusicPage(this);

  /** The page shown. */
  get page() {
    return this.#tab;
  }

  /** The scene the panel works on: the one the GM is looking at. */
  get scene() {
    return canvas.scene ?? game.scenes.current ?? null;
  }

  /** @override */
  async _preparePartContext(partId, context, options) {
    // A copy: every part is handed the same context object.
    context = { ...(await super._preparePartContext(partId, context, options)) };
    context.active = this.#tab === partId;
    switch (partId) {
      case 'nav':
        Object.assign(context, this.#navContext());
        break;
      case 'scene':
        Object.assign(context, this.#sceneContext());
        break;
      case 'macros':
        Object.assign(context, await this.#macrosContext());
        break;
      case 'hotkeys':
        Object.assign(context, this.#hotkeysContext());
        break;
      case 'log':
        Object.assign(context, this.#logContext());
        break;
      case 'regions':
        Object.assign(context, this.#regionsContext());
        break;
      case 'chests':
        Object.assign(context, this.#chestsContext());
        break;
      case 'sounds':
        Object.assign(context, this.#soundsContext());
        break;
      case 'talents':
        Object.assign(context, this.#talentsContext());
        break;
      case 'groups':
        Object.assign(context, this.#groupsContext());
        break;
      case 'settings':
        Object.assign(context, this.#settingsContext());
        break;
      case 'music':
        Object.assign(context, this.music.context(), { search: this.#search });
        break;
    }
    return context;
  }

  #sceneContext() {
    const scene = this.scene;
    if (!scene) return { hasScene: false };
    const environment = scene.environment ?? {};
    const lights = scene.lights.contents.map((light, index) => ({
      id: light.id,
      label: light.name || game.i18n.format('DOGMALITER.Panel.LightN', { n: index + 1 }),
      where: regionsAt(scene, light),
      on: !light.hidden,
      color: light.config.color?.css ?? light.config.color ?? '',
      dim: light.config.dim,
      bright: light.config.bright,
    }));
    const sounds = scene.sounds.contents.map((sound, index) => ({
      id: sound.id,
      label: sound.name || sound.path?.split('/').pop() || game.i18n.format('DOGMALITER.Panel.SoundN', { n: index + 1 }),
      where: regionsAt(scene, sound),
      on: !sound.hidden,
    }));
    const { DOOR, SECRET } = CONST.WALL_DOOR_TYPES;
    const { OPEN, LOCKED } = CONST.WALL_DOOR_STATES;
    const doors = scene.walls.contents
      .filter((wall) => [DOOR, SECRET].includes(wall.door))
      .map((wall, index) => {
        const [x0, y0, x1, y1] = wall.c;
        return {
          id: wall.id,
          label: game.i18n.format('DOGMALITER.Panel.DoorN', { n: index + 1 }),
          where: regionsAt(scene, { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }),
          secret: wall.door === SECRET,
          open: wall.ds === OPEN,
          locked: wall.ds === LOCKED,
        };
      });
    const weather = Object.entries(CONFIG.weatherEffects ?? {}).map(([id, effect]) => ({
      id,
      label: game.i18n.localize(effect.label),
      selected: scene.weather === id,
    }));
    const darkness = environment.darknessLevel ?? scene.darkness ?? 0;
    const counts = {
      scenes: game.scenes.size,
      lights: lights.length,
      doors: doors.length,
      sounds: sounds.length,
    };
    return {
      hasScene: true,
      sceneId: scene.id,
      sceneName: scene.name,
      sections: SCENE_SECTIONS.map((section) => ({
        ...section,
        count: counts[section.id],
        active: section.id === this.#sceneSection,
      })),
      search: this.#search,
      scenes: game.scenes.contents
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((s) => ({ id: s.id, name: s.name, thumb: s.thumb, active: s.active, viewed: s.id === scene.id })),
      paused: game.paused,
      globalLight: !!environment.globalLight?.enabled,
      tokenVision: scene.tokenVision,
      darkness,
      darknessPct: Math.round(darkness * 100),
      weather,
      noWeather: !scene.weather,
      lights,
      lightsOn: lights.filter((light) => light.on).length,
      sounds,
      soundsOn: sounds.filter((sound) => sound.on).length,
      doors,
      doorsOpen: doors.filter((door) => door.open).length,
    };
  }

  /** The list of pages on the left: each with how many things it has; the scene's state at the bottom. */
  #navContext() {
    const scene = this.scene;
    const counts = {
      regions: scene?.regions.size ?? 0,
      chests: containers.chestsOf(scene).length,
      sounds: getBindings().length,
      log: getLog().length,
      talents: talents.getTrees().length,
      music: game.playlists.size,
      groups: groups.getGroups().length,
      macros: Object.keys(SYSTEM_MACROS).length,
      hotkeys: HOTKEY_GROUPS.flatMap((group) => group.keys).filter((key) => hotkeyBindings(key).length).length,
    };
    const sceneCounts = {
      scenes: game.scenes.size,
      lights: scene?.lights.size ?? 0,
      doors: scene?.walls.filter((wall) => wall.door).length ?? 0,
      sounds: scene?.sounds.size ?? 0,
    };
    const players = game.users.filter((user) => !user.isGM);
    return {
      pages: TABS.map((tab) => ({
        ...tab,
        current: tab.id === this.#tab,
        count: counts[tab.id] ?? 0,
        sections: tab.id === 'scene' && scene
          ? SCENE_SECTIONS.map((section) => ({
            ...section,
            count: sceneCounts[section.id] ?? 0,
            current: this.#tab === 'scene' && section.id === this.#sceneSection,
          }))
          : [],
      })),
      status: {
        scene: scene?.name ?? game.i18n.localize('DOGMALITER.Panel.NoScene'),
        active: !!scene?.active,
        paused: game.paused,
        online: players.filter((user) => user.active).length,
        players: players.length,
      },
    };
  }

  /**
   * The Groups page: each group, its members (resources, who plays them,
   * online, on this scene) and their resources added up.
   */
  #groupsContext() {
    const scene = this.scene;
    const onScene = (actor) => scene?.tokens.filter((token) => token.actorId === actor.id) ?? [];
    const list = groups.getGroups().map((group) => {
      const members = groups.membersOf(group).map((actor) => {
        const owners = game.users.filter((user) => !user.isGM && actor.testUserPermission(user, 'OWNER'));
        const tokens = onScene(actor);
        const resources = (actor.resourceList ?? []).filter((r) => r.enabled).map((r) => ({
          key: r.key,
          label: game.i18n.localize(r.label),
          color: r.color,
          value: r.value,
          max: r.max,
          pct: r.pct,
          low: r.max > 0 && r.pct <= 25,
        }));
        return {
          id: actor.id,
          uuid: actor.uuid,
          name: actor.name,
          img: actor.img,
          player: actor.hasPlayerOwner,
          owners: owners.map((user) => user.name).join(', '),
          online: owners.some((user) => user.active),
          onScene: tokens.length,
          tokenId: tokens[0]?.id ?? null,
          effects: actor.effects?.size ?? 0,
          resources,
          down: resources.some((r) => r.key === 'health' && r.max > 0 && r.value <= 0),
        };
      });
      // The resources added up, in the order they first appear.
      const totals = new Map();
      for (const member of members) {
        for (const r of member.resources) {
          const total = totals.get(r.key) ?? { key: r.key, label: r.label, color: r.color, value: 0, max: 0 };
          total.value += Number(r.value) || 0;
          total.max += Number(r.max) || 0;
          totals.set(r.key, total);
        }
      }
      const players = members.filter((m) => m.player);
      return {
        ...group,
        members,
        count: members.length,
        totals: [...totals.values()].map((total) => ({
          ...total,
          pct: total.max > 0 ? Math.clamp(Math.round((total.value / total.max) * 100), 0, 100) : 0,
        })),
        players: players.length,
        online: players.filter((m) => m.online).length,
        onScene: members.filter((m) => m.onScene).length,
        down: members.filter((m) => m.down).length,
        candidates: groups.candidatesFor(group).map((actor) => ({ id: actor.id, name: actor.name, player: actor.hasPlayerOwner })),
      };
    });
    return {
      groups: list,
      selectedCount: canvas.ready ? canvas.tokens.controlled.filter((token) => token.actor).length : 0,
      sceneName: scene?.name ?? '',
      search: this.#search,
    };
  }

  /** The Settings page: every switch with its value now. */
  #settingsContext() {
    const get = (key) => game.settings.get(SYSTEM_ID, key);
    const choices = (key) => Object.entries(SETTINGS[key].choices).map(([value, label]) => ({ value, label, selected: get(key) === value }));
    const hud = get('hudPanels') ?? {};
    return {
      settings: {
        cursorsPlayers: choices('cursorsPlayers'),
        cursorGm: get('cursorGm'),
        hudPanels: ['resources', 'skills', 'charges'].map((key) => ({
          key,
          on: hud[key] !== false,
          label: `DOGMALITER.Settings.Hud.${key}`,
          hint: `DOGMALITER.Settings.Hud.${key}Hint`,
        })),
        logLimit: logLimit(),
        logLimits: LOG_LIMITS,
        logCount: getLog().length,
        playersFirstSidebar: get('playersFirstSidebar'),
        footstepsEnabled: get('footstepsEnabled'),
        groupPlaceHidden: get('groupPlaceHidden'),
      },
    };
  }

  /** A switch of the Settings page changed: write its world setting. */
  async #saveSetting(input) {
    const key = input.dataset.setting;
    const spec = SETTINGS[key];
    if (!spec) return;
    let value;
    switch (spec.kind) {
      case 'bool':
        value = input.checked;
        break;
      case 'choice':
        if (!(input.value in spec.choices)) return;
        value = input.value;
        break;
      case 'number': {
        const number = Number(input.value);
        if (!Number.isFinite(number)) return this.refresh();
        value = Math.clamp(Math.round(number), spec.min, spec.max);
        input.value = value;
        break;
      }
      case 'part':
        value = { ...(game.settings.get(SYSTEM_ID, key) ?? {}), [input.dataset.part]: input.checked };
        break;
    }
    await game.settings.set(SYSTEM_ID, key, value);
    this.refresh();
  }

  /** The Macros page: the system's macros, and the attributes new actors start with. */
  async #macrosContext() {
    const macros = [];
    for (const [key, { name, img }] of Object.entries(SYSTEM_MACROS)) {
      macros.push({ key, name, img, ...(await macroState(key)) });
    }
    return {
      systemMacros: macros,
      defaultAttributes: game.settings.get(SYSTEM_ID, 'defaultAttributes').map((attribute) => ({
        ...attribute,
        group: attribute.group || (attribute.main ? 'main' : ''),
      })),
      attributeGroups: {
        '': 'DOGMALITER.Sheet.GroupNone',
        ...Object.fromEntries(Object.entries(CONFIG.DOGMALITER.attributeGroups).map(([key, group]) => [key, group.label])),
      },
      statRoll: this.#statRollContext(),
      chatLines: chatLines.chatLinesContext(),
    };
  }

  /**
   * The stat check's settings (module/rolls/stat-roll-config.mjs): every
   * attribute name with what the check does with it, and the numbers.
   */
  #statRollContext() {
    const config = statRoll.getStatRollConfig();
    const lower = (name) => name.trim().toLowerCase();
    // Names some actor or the template has - those cannot be "forgotten".
    const inUse = new Set([
      ...game.settings.get(SYSTEM_ID, 'defaultAttributes').map((a) => lower(a.name ?? '')),
      ...game.actors.contents.flatMap((actor) => (actor.attributeList ?? []).map((a) => lower(a.name ?? ''))),
    ]);
    const rows = statRoll.knownAttributeNames(config).map((name) => {
      const kind = statRoll.kindOf(config, name);
      return { name, kind, isStat: kind === 'stat', isAttack: kind === 'attack', isHidden: kind === 'hidden', unused: !inUse.has(lower(name)) };
    });
    const count = (kind) => rows.filter((row) => row.kind === kind).length;
    // An edited world macro without the panel's settings in it ignores them.
    const macro = systemMacro('statRoll');
    const dice = (selected) => statRoll.DIE_FACES.map((faces) => ({ value: faces, selected: faces === selected }));
    const options = (values, selected, prefix) => values.map((value) => ({ value, label: `${prefix}.${value}`, selected: value === selected }));
    const preview = (expression, faces, kind) => {
      const result = statRoll.previewFormula(expression, faces, kind);
      return result.ok
        ? { ok: true, text: game.i18n.format(kind === 'hit' ? 'DOGMALITER.StatRoll.PreviewHit' : 'DOGMALITER.StatRoll.Preview', { faces, low: result.low, high: result.high }) }
        : { ok: false, text: game.i18n.format('DOGMALITER.StatRoll.PreviewError', { error: result.error }) };
    };
    const last = (list, index) => index === list.length - 1;
    return {
      ...config,
      rows,
      counts: { stat: count('stat'), attack: count('attack'), hidden: count('hidden') },
      formulas: config.formulas.map((formula, index, list) => ({
        ...formula,
        index: index + 1,
        isDefault: index === list.findIndex((f) => !f.attributes.length),
        attributesText: formula.attributes.join(', '),
        dice: dice(formula.die),
        preview: preview(formula.expression, formula.die, 'stat'),
        first: index === 0,
        last: last(list, index),
        canDelete: list.length > 1,
      })),
      hit: { ...config.hit, dice: dice(config.hit.die), preview: preview(config.hit.expression, config.hit.die, 'hit') },
      crits: config.crits.map((crit, index, list) => ({
        ...crit,
        index: index + 1,
        namesText: crit.names.join(', '),
        isAttribute: crit.source === 'attribute',
        ons: options(['attack', 'stat', 'any'], crit.on, 'DOGMALITER.StatRoll.On'),
        dies: options(['stat', 'hit'], crit.die, 'DOGMALITER.StatRoll.DieOpt'),
        sources: options(['attribute', 'fixed'], crit.source, 'DOGMALITER.StatRoll.Source'),
        resetOns: options(['none', 'attack', 'any'], crit.resetOn, 'DOGMALITER.StatRoll.ResetOn'),
        namesPlaceholder: `DOGMALITER.StatRoll.NamesAll.${crit.on}`,
        first: index === 0,
        last: last(list, index),
      })),
      ignored: config.enabled && !!macro && !macro.command.includes('statRollConfig'),
    };
  }

  /** A field of the stat check's settings was changed. */
  async #saveStatRoll(input) {
    const field = input.dataset.field;
    const value = (() => {
      switch (input.dataset.type) {
        case 'bool': return input.checked;
        case 'names': return statRoll.cleanNames(input.value);
        case 'number': {
          const number = Number(input.value);
          return input.value.trim() === '' || !Number.isFinite(number) ? undefined : number;
        }
        default: return input.type === 'checkbox' ? input.checked : input.value;
      }
    })();
    if (value === undefined) return this.refresh();
    switch (input.dataset.change) {
      case 'statRollKind':
        return statRoll.setKind(input.dataset.name, input.value);
      case 'statRollItem':
        return statRoll.setItemField(input.dataset.list, input.closest('[data-item-id]')?.dataset.itemId, field, value);
      default:
        if (field in statRoll.STAT_ROLL_DEFAULTS) return statRoll.saveStatRollConfig({ [field]: value });
    }
  }

  /** The Hotkeys page: every window and page a key can open, with its keys. */
  #hotkeysContext() {
    return {
      capturing: this.#capturing,
      groups: HOTKEY_GROUPS.map((group) => ({
        ...group,
        keys: group.keys.map((key) => {
          const id = `${key.namespace}.${key.action}`;
          const bindings = hotkeyBindings(key).map((binding, index) => ({
            index,
            label: bindingLabel(binding),
            conflicts: bindingConflicts(binding, id).join(', '),
          }));
          return { ...key, id, bindings, capturing: this.#capturing === id, unset: !bindings.length };
        }),
      })),
    };
  }

  #logContext() {
    const today = new Date().toDateString();
    const entries = getLog()
      .reverse()
      .map((entry) => {
        const date = new Date(entry.time);
        const from = Number(entry.from);
        const to = Number(entry.to);
        const numeric = entry.field === 'value' && entry.from !== '' && entry.to !== '' && Number.isFinite(from) && Number.isFinite(to);
        const delta = numeric ? to - from : 0;
        return {
          ...entry,
          when: date.toDateString() === today ? date.toLocaleTimeString() : date.toLocaleString(),
          what: game.i18n.format(`DOGMALITER.Log.Field.${entry.field}`, {
            from: entry.from,
            to: entry.field === 'enabled' ? game.i18n.localize(entry.to === 'true' ? 'DOGMALITER.Log.On' : 'DOGMALITER.Log.Off') : entry.to,
          }),
          delta: delta ? (delta > 0 ? `+${delta}` : `${delta}`) : '',
          // A line with no change behind it: a macro's note, a talent learnt or reset.
          isNote: entry.kind === 'note' || entry.kind === 'talent',
          up: delta > 0,
          search: [entry.actor, entry.user, entry.label, entry.reason].join(' '),
        };
      });
    return {
      entries,
      search: this.#search,
      kinds: ['', 'charge', 'attribute', 'resource', 'talent', 'note'].map((kind) => ({
        kind,
        label: `DOGMALITER.Log.Kind.${kind || 'all'}`,
        selected: kind === this.#logKind,
      })),
    };
  }

  #talentsContext() {
    const trees = talents.getTrees();
    const owners = (actor) => game.users.filter((u) => !u.isGM && actor.testUserPermission(u, 'OWNER')).map((u) => u.name);
    const assigned = new Set(trees.flatMap((tree) => tree.actors));
    const learntIn = (actor, treeId) => Object.values(talents.ranksIn(actor, treeId)).filter((rank) => rank > 0).length;
    // Players' characters, and any actor that has a tree or progress in one.
    const actors = game.actors.contents
      .filter((actor) => actor.hasPlayerOwner || assigned.has(actor.id) || talents.treeIdsWithProgress(actor).length)
      .sort(playersFirst)
      .map((actor) => ({
        uuid: actor.uuid,
        name: actor.name,
        img: actor.img,
        owners: owners(actor).join(', '),
        shared: talents.pointsIn(actor, 'shared'),
        trees: trees.map((tree) => ({
          id: tree.id,
          name: tree.name,
          assigned: tree.actors.includes(actor.id),
          own: tree.pool === 'own',
          points: talents.pointsIn(actor, tree.id),
          spent: talents.spentIn(actor, tree.id),
          learnt: learntIn(actor, tree.id),
        })),
        orphans: talents.treeIdsWithProgress(actor)
          .filter((id) => !trees.some((tree) => tree.id === id))
          .map((id) => ({ id, spent: talents.spentIn(actor, id), learnt: learntIn(actor, id) })),
      }))
      .map((actor) => {
        // Folded, the card shows only how many trees it has and what was spent.
        const mine = actor.trees.filter((tree) => tree.assigned);
        return {
          ...actor,
          open: this.#talentsOpen.has(actor.uuid),
          assignedCount: mine.length,
          assignedNames: mine.map((tree) => tree.name).join(', '),
          spentTotal: [...actor.trees, ...actor.orphans].reduce((sum, tree) => sum + tree.spent, 0),
        };
      });
    return {
      talentTrees: trees.map((tree) => {
        // Points spent in the tree by every character, and by whom (most first).
        const spentBy = game.actors.contents
          .map((actor) => ({ name: actor.name, spent: talents.spentIn(actor, tree.id) }))
          .filter((entry) => entry.spent > 0)
          .sort((a, b) => b.spent - a.spent);
        return {
        id: tree.id,
        name: tree.name,
        nodes: tree.nodes.length,
        spent: spentBy.reduce((sum, entry) => sum + entry.spent, 0),
        spentBy: spentBy.map((entry) => `${entry.name}: ${entry.spent}`).join(', '),
        own: tree.pool === 'own',
        actorCount: tree.actors.filter((id) => game.actors.has(id)).length,
        actorNames: tree.actors.map((id) => game.actors.get(id)?.name).filter(Boolean).join(', '),
        };
      }),
      talentActors: actors,
      talentAllOpen: actors.length > 0 && actors.every((actor) => actor.open),
      talentSearch: this.#search.talents ?? '',
    };
  }

  #soundsContext() {
    const triggers = CONFIG.DOGMALITER.triggers;
    const bindings = getBindings().map((binding) => {
      const trigger = triggers[binding.trigger] ?? {};
      return {
        ...binding,
        hasFilter: !!trigger.filter,
        filterLabel: trigger.filter ?? '',
        // Neither a sound nor a macro: the binding does nothing.
        empty: !binding.sound && !binding.macro,
      };
    });
    // The system's own macros (the stat check, the reaction) are left out: a
    // binding that ran one would open another roll in the middle of a roll.
    const macroChoices = Object.fromEntries(
      game.macros.contents
        .filter((macro) => !isSystemMacro(macro))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((macro) => [macro.uuid, macro.name])
    );
    const footsteps = footstepBehaviors(this.scene).map((behavior) => ({
      uuid: behavior.uuid,
      regionName: behavior.parent.name,
      name: behavior.name,
      src: behavior.system.src,
      wildcard: !!behavior.system.src?.includes('*'),
      count: behavior.system.sounds.length,
      on: !behavior.disabled,
    }));
    return {
      board: bindings
        .filter((binding) => binding.trigger === 'manual' && (binding.sound || binding.macro))
        .map((binding) => ({ id: binding.id, label: binding.filter || binding.sound.split('/').pop() || '?' })),
      bindings,
      triggerChoices: Object.fromEntries(Object.entries(triggers).map(([id, trigger]) => [id, trigger.label])),
      audienceChoices: CONFIG.DOGMALITER.audiences,
      macroChoices,
      footstepsEnabled: game.settings.get(SYSTEM_ID, 'footstepsEnabled'),
      footsteps,
    };
  }

  /** The Chests page: the scene's chests - what they hold, locked, the table they roll - and the prompt's switch. */
  #chestsContext() {
    const scene = this.scene;
    const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
    const chests = containers.chestsOf(scene).map((doc) => {
      const kind = containers.kindOf(doc);
      const entries = containers.entriesOf(doc);
      const { locked, key } = containers.lockOf(doc);
      const table = getTable(containers.sourceTable(doc));
      return {
        uuid: doc.uuid,
        name: containers.sourceName(doc),
        img: containers.sourceImg(doc),
        region: kind === 'region',
        where: kind === 'region' ? doc.parent.name : t('DOGMALITER.Panel.ChestTile'),
        // Players see a hidden tile, a disabled behavior as nothing.
        shown: kind === 'region' ? !doc.disabled : !doc.hidden,
        prompt: containers.promptOf(doc),
        locked,
        lockHint: locked ? (key ? t('DOGMALITER.Container.NeedsKey', { key }) : t('DOGMALITER.Container.Locked')) : t('DOGMALITER.Container.Unlocked'),
        count: entries.reduce((sum, entry) => sum + entry.quantity, 0),
        preview: entries.slice(0, 4).map((entry) => (entry.quantity > 1 ? `${entry.name} ×${entry.quantity}` : entry.name)).join(', ') + (entries.length > 4 ? '…' : ''),
        table: table?.name || (table ? t('DOGMALITER.LootTables.Unnamed') : ''),
        hasTable: !!table,
      };
    });
    return { hasScene: !!scene, chests, prompts: chests.filter((chest) => chest.prompt).length };
  }

  static #chest(target) {
    return containers.sourceFrom(target.closest('[data-chest-uuid]')?.dataset.chestUuid);
  }

  /** One chest's prompt on or off. */
  static #onChestPrompt(event, target) {
    const doc = DogmaLiterGmPanel.#chest(target);
    if (doc) containers.setPrompt(doc, !containers.promptOf(doc));
  }

  /** Every chest of the scene: the prompt on (data-on="1") or off. */
  static async #onChestPromptAll(event, target) {
    const on = target.dataset.on === '1';
    for (const doc of containers.chestsOf(this.scene)) {
      if (containers.promptOf(doc) !== on) await containers.setPrompt(doc, on);
    }
  }

  static #onChestOpen(event, target) {
    const doc = DogmaLiterGmPanel.#chest(target);
    if (doc) game.dogmaliter.containers.openWindow(doc);
  }

  static #onChestPan(event, target) {
    const doc = DogmaLiterGmPanel.#chest(target);
    if (doc) containers.panTo(doc);
  }

  static #onChestLock(event, target) {
    const doc = DogmaLiterGmPanel.#chest(target);
    if (doc) containers.setLock(doc, { locked: !containers.lockOf(doc).locked });
  }

  static #onChestKey(event, target) {
    const doc = DogmaLiterGmPanel.#chest(target);
    if (doc) containers.configureLock(doc);
  }

  static #onChestGenerate(event, target) {
    const doc = DogmaLiterGmPanel.#chest(target);
    if (doc) containers.generate(doc);
  }

  /** Shown to players or not: a tile's hidden, a behavior's disabled. */
  static #onChestVisible(event, target) {
    const doc = DogmaLiterGmPanel.#chest(target);
    if (!doc) return;
    if (containers.kindOf(doc) === 'region') doc.update({ disabled: !doc.disabled });
    else doc.update({ hidden: !doc.hidden });
  }

  static #onChestSettings(event, target) {
    const doc = DogmaLiterGmPanel.#chest(target);
    if (!doc) return;
    if (containers.kindOf(doc) === 'region') doc.sheet?.render(true);
    else containers.configureChestTile(doc);
  }

  #regionsContext() {
    const scene = this.scene;
    if (!scene) return { hasScene: false };
    const typeLabel = (type) => game.i18n.localize(CONFIG.RegionBehavior.typeLabels?.[type] ?? type);
    // Footsteps first, the rest by name.
    const types = Object.keys(CONFIG.RegionBehavior.dataModels).sort(
      (a, b) => (b === FOOTSTEPS) - (a === FOOTSTEPS) || typeLabel(a).localeCompare(typeLabel(b))
    );
    const regions = scene.regions.contents
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((region) => ({
        id: region.id,
        name: region.name,
        color: region.color?.css ?? region.color ?? '#ffffff',
        canHide: 'hidden' in region._source,
        active: !region.hidden,
        tokens: [...(region.tokens ?? [])].map((token) => token.name).join(', '),
        behaviors: region.behaviors.contents.map((behavior) => ({
          id: behavior.id,
          name: behavior.name,
          label: typeLabel(behavior.type),
          icon: CONFIG.RegionBehavior.typeIcons?.[behavior.type] ?? 'fa-solid fa-cube',
          on: !behavior.disabled,
          footsteps: behavior.type === FOOTSTEPS ? behavior.system : null,
        })),
      }));
    return {
      hasScene: true,
      regions,
      behaviorTypes: Object.fromEntries(types.map((type) => [type, typeLabel(type)])),
    };
  }

  /* -------------------------------------------- */
  /*  Fields                                      */
  /* -------------------------------------------- */

  /** @override - listeners on the window itself, which stays across redraws. */
  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    this.music.attach(this.element);
    this.element.addEventListener('change', (event) => this.#onChange(event));
    this.element.addEventListener('input', (event) => {
      if (event.target.dataset.change !== 'darkness') return;
      const output = event.target.parentElement.querySelector('output');
      if (output) output.textContent = `${Math.round(Number(event.target.value) * 100)}%`;
    });
    this.element.addEventListener('input', (event) => {
      const section = event.target.dataset.search;
      if (!section) return;
      this.#search[section] = event.target.value;
      this.#applySearch();
    });
    this.element.addEventListener('focusout', () => {
      if (!this.#refreshPending) return;
      this.#refreshPending = false;
      this.refresh();
    });
  }

  /** @override */
  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#applySearch();
  }

  /** Hide the list rows that do not match their sub-page's search text (name, or a region they are in). */
  #applySearch() {
    for (const list of this.element.querySelectorAll('[data-search-list]')) {
      const wanted = (this.#search[list.dataset.searchList] ?? '').trim().toLowerCase();
      for (const row of list.querySelectorAll('[data-search-text]')) {
        // The Log page also filters by kind.
        const wrongKind = !!this.#logKind && 'kind' in row.dataset && row.dataset.kind !== this.#logKind;
        row.hidden = wrongKind || (!!wanted && !row.dataset.searchText.toLowerCase().includes(wanted));
      }
    }
  }

  /** A field marked `data-change` was changed. */
  async #onChange(event) {
    const input = event.target;
    const scene = this.scene;
    // Done with it: let the redraw that waits for the focus to leave go ahead.
    if (input.matches('select, input[type="range"], input[type="checkbox"], input[type="radio"], input[type="color"]')) {
      queueMicrotask(() => input.blur());
    }
    if (input.dataset.change?.startsWith('music')) return this.music.change(input);
    switch (input.dataset.change) {
      case 'darkness':
        return scene?.update({ 'environment.darknessLevel': Number(input.value) }, { animateDarkness: 1500 });
      case 'weather':
        return scene?.update({ weather: input.value });
      case 'logKind':
        this.#logKind = input.value;
        return this.#applySearch();
      case 'binding':
        return this.#saveBinding(input.closest('[data-binding-id]'));
      case 'template':
        return this.#saveTemplate();
      case 'talentPoints':
        return this.#changeTalentPoints(input);
      case 'talentAssign':
        return this.#assignTalentTree(input);
      case 'regionName':
        if (input.value.trim()) return DogmaLiterGmPanel.#region(input, scene)?.update({ name: input.value.trim() });
        return;
      case 'regionColor':
        return DogmaLiterGmPanel.#region(input, scene)?.update({ color: input.value });
      case 'setting':
        return this.#saveSetting(input);
      case 'statRoll':
      case 'statRollKind':
      case 'statRollItem':
        return this.#saveStatRoll(input);
      case 'chatLine':
        return chatLines.setLineShown(input.dataset.group, input.dataset.line, input.checked);
      case 'groupName':
        return groups.renameGroup(input.closest('[data-group-id]')?.dataset.groupId, input.value);
      case 'groupAdd': {
        const id = input.closest('[data-group-id]')?.dataset.groupId;
        if (id && input.value) await groups.addMembers(id, [input.value]);
        return;
      }
      case 'behaviorField': {
        const value = ['range', 'number'].includes(input.type) ? Number(input.value) : input.value;
        return DogmaLiterGmPanel.#behavior(input, scene)?.update({ [input.dataset.field]: value });
      }
    }
  }

  /** Talent points typed in: "5" sets, "+2" / "-1" changes. */
  async #changeTalentPoints(input) {
    const actor = DogmaLiterGmPanel.#actorOf(input);
    const raw = input.value.trim().replace(/\s+/g, '');
    if (!actor || !raw || !Number.isFinite(Number(raw))) return;
    input.value = await talents.setPoints(actor, input.dataset.pool, Number(raw), { relative: /^[+-]/.test(raw) });
  }

  /**
   * Give a tree to a character, or take it away. Taking away a tree they
   * learnt talents in asks whether to reset it (points back, bonuses and
   * skills taken back) or leave what they learnt.
   */
  async #assignTalentTree(input) {
    const actor = DogmaLiterGmPanel.#actorOf(input);
    const treeId = input.closest('[data-tree-id]')?.dataset.treeId;
    if (!actor || !treeId) return;
    if (!input.checked && talents.spentIn(actor, treeId) > 0) {
      const choice = await dialogs.wait({
        window: { title: game.i18n.localize('DOGMALITER.Talents.UnassignTitle') },
        content: `<p>${game.i18n.format('DOGMALITER.Talents.UnassignText', {
          actor: foundry.utils.escapeHTML(actor.name),
          tree: foundry.utils.escapeHTML(talents.getTree(treeId)?.name ?? ''),
        })}</p>`,
        buttons: [
          { action: 'reset', label: 'DOGMALITER.Talents.UnassignReset', icon: 'fa-solid fa-rotate-left', default: true },
          { action: 'keep', label: 'DOGMALITER.Talents.UnassignKeep', icon: 'fa-solid fa-box-archive' },
          { action: 'cancel', label: 'DOGMALITER.Skills.Cancel', icon: 'fa-solid fa-xmark' },
        ],
        rejectClose: false,
      });
      if (choice !== 'reset' && choice !== 'keep') {
        input.checked = true;
        return;
      }
      if (choice === 'reset') await talents.resetTree(actor, treeId);
    }
    await talents.assign(treeId, actor.id, input.checked);
  }

  /** Write one binding row's fields to the setting. */
  async #saveBinding(row) {
    if (!row) return;
    const bindings = getBindings();
    const binding = bindings.find((b) => b.id === row.dataset.bindingId);
    if (!binding) return;
    for (const field of row.querySelectorAll('[name]')) {
      binding[field.name] = field.type === 'range' ? Number(field.value) : field.value;
    }
    await setBindings(bindings);
  }

  /** Write the "attributes of new actors" rows to the setting. */
  async #saveTemplate() {
    const rows = this.element.querySelectorAll('.dl-template-row[data-index]');
    const list = [...rows].map((row) => ({
      name: row.querySelector('[name="name"]').value.trim(),
      value: row.querySelector('[name="value"]').value.trim(),
      max: row.querySelector('[name="max"]').value.trim(),
      group: row.querySelector('[name="group"]')?.value ?? '',
    }));
    await game.settings.set(SYSTEM_ID, 'defaultAttributes', list);
  }

  /** The region of the row a control is in. */
  static #region(element, scene) {
    return scene?.regions.get(element.closest('[data-region-id]')?.dataset.regionId) ?? null;
  }

  /** The behavior of the row a control is in. */
  static #behavior(element, scene) {
    return DogmaLiterGmPanel.#region(element, scene)?.behaviors.get(element.closest('[data-behavior-id]')?.dataset.behaviorId) ?? null;
  }

  /** The actor of the card a control is in. */
  static #actorOf(element) {
    const card = element.closest('[data-token-uuid], [data-actor-uuid]');
    if (!card) return null;
    if (card.dataset.tokenUuid) return fromUuidSyncImpl(card.dataset.tokenUuid)?.actor ?? null;
    return fromUuidSyncImpl(card.dataset.actorUuid);
  }

  /* -------------------------------------------- */
  /*  Actions: scene                              */
  /* -------------------------------------------- */

  /** Show another page (and, from the Scene page's items, one of its sections) - the pages are all there; only the list is redrawn. */
  static #onTab(event, target) {
    this.#tab = target.dataset.tab;
    if (target.dataset.section) this.#sceneSection = target.dataset.section;
    this.#cancelCapture();
    this.#showTab();
  }

  /** Show another section of the Scene page. */
  static #onSceneSection(event, target) {
    this.#tab = 'scene';
    this.#sceneSection = target.dataset.section;
    this.#showTab();
  }

  /** The page and the Scene page's section shown, as #tab / #sceneSection say. */
  #showTab() {
    for (const element of this.element.querySelectorAll('section.dl-tab[data-tab]')) {
      element.classList.toggle('active', element.dataset.tab === this.#tab);
    }
    for (const element of this.element.querySelectorAll('.dl-subsection[data-section]')) {
      element.classList.toggle('active', element.dataset.section === this.#sceneSection);
    }
    this.render({ parts: ['nav'] });
  }

  static #selectedScene(target) {
    return game.scenes.get(target.closest('[data-scene-id]')?.dataset.sceneId);
  }

  static #onViewScene(event, target) {
    DogmaLiterGmPanel.#selectedScene(target)?.view();
  }

  static #onActivateScene(event, target) {
    DogmaLiterGmPanel.#selectedScene(target)?.activate();
  }

  static #onTogglePause() {
    // v13+ takes an options object; v12 a "push" boolean.
    const broadcast = (game.release?.generation ?? 12) >= 13 ? { broadcast: true } : true;
    game.togglePause(!game.paused, broadcast);
  }

  static #onPullAll() {
    if (this.scene) pullUsers(this.scene, game.users.filter((user) => !user.isSelf));
  }

  static #onGlobalLight() {
    const scene = this.scene;
    scene?.update({ 'environment.globalLight.enabled': !scene.environment.globalLight.enabled });
  }

  static #onTokenVision() {
    const scene = this.scene;
    scene?.update({ tokenVision: !scene.tokenVision });
  }

  static #onDarknessPreset(event, target) {
    this.scene?.update({ 'environment.darknessLevel': Number(target.dataset.value) }, { animateDarkness: 1500 });
  }

  static async #onResetFog() {
    const confirmed = await dialogs.confirm({
      window: { title: game.i18n.localize('DOGMALITER.Panel.ResetFog') },
      content: `<p>${game.i18n.localize('DOGMALITER.Panel.ResetFogConfirm')}</p>`,
    });
    if (confirmed) canvas.fog.reset();
  }

  static #onLightsAll(event, target) {
    const scene = this.scene;
    if (!scene) return;
    const hidden = target.dataset.on !== '1';
    const updates = scene.lights.filter((light) => light.hidden !== hidden).map((light) => ({ _id: light.id, hidden }));
    if (updates.length) scene.updateEmbeddedDocuments('AmbientLight', updates);
  }

  static #onLightToggle(event, target) {
    const light = this.scene?.lights.get(target.closest('[data-light-id]')?.dataset.lightId);
    light?.update({ hidden: !light.hidden });
  }

  static #onLightPan(event, target) {
    const light = this.scene?.lights.get(target.closest('[data-light-id]')?.dataset.lightId);
    if (!light || !canvas.ready) return;
    canvas.animatePan({ x: light.x, y: light.y, duration: 300 });
    canvas.ping?.({ x: light.x, y: light.y });
  }

  static #onSoundsAll(event, target) {
    const scene = this.scene;
    if (!scene) return;
    const hidden = target.dataset.on !== '1';
    const updates = scene.sounds.filter((sound) => sound.hidden !== hidden).map((sound) => ({ _id: sound.id, hidden }));
    if (updates.length) scene.updateEmbeddedDocuments('AmbientSound', updates);
  }

  static #onSoundToggle(event, target) {
    const sound = this.scene?.sounds.get(target.closest('[data-sound-id]')?.dataset.soundId);
    sound?.update({ hidden: !sound.hidden });
  }

  static #onSoundPan(event, target) {
    const sound = this.scene?.sounds.get(target.closest('[data-sound-id]')?.dataset.soundId);
    if (sound) DogmaLiterGmPanel.#panTo({ x: sound.x, y: sound.y });
  }

  /** Set a door to closed / open / locked (CONST.WALL_DOOR_STATES), from data-state. */
  static #onDoorState(event, target) {
    const wall = this.scene?.walls.get(target.closest('[data-wall-id]')?.dataset.wallId);
    wall?.update({ ds: Number(target.dataset.state) });
  }

  /** Every door to one state. Opening leaves locked doors locked. */
  static #onDoorsAll(event, target) {
    const scene = this.scene;
    if (!scene) return;
    const ds = Number(target.dataset.state);
    const { NONE } = CONST.WALL_DOOR_TYPES;
    const { LOCKED, OPEN } = CONST.WALL_DOOR_STATES;
    const updates = scene.walls
      .filter((wall) => wall.door !== NONE && wall.ds !== ds && !(ds === OPEN && wall.ds === LOCKED))
      .map((wall) => ({ _id: wall.id, ds }));
    if (updates.length) scene.updateEmbeddedDocuments('Wall', updates);
  }

  static #onDoorPan(event, target) {
    const wall = this.scene?.walls.get(target.closest('[data-wall-id]')?.dataset.wallId);
    if (!wall) return;
    const [x0, y0, x1, y1] = wall.c;
    DogmaLiterGmPanel.#panTo({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 });
  }

  /** Centre the view on a point and ping it. */
  static #panTo(point) {
    if (!canvas.ready) return;
    canvas.animatePan({ ...point, duration: 300 });
    canvas.ping?.(point);
  }

  /* -------------------------------------------- */
  /*  Actions: players and tokens                 */
  /* -------------------------------------------- */

  static #onOpenSheet(event, target) {
    DogmaLiterGmPanel.#actorOf(target)?.sheet.render(true);
  }

  /** The effect manager - where the characters' values, effects and skills are. */
  static #onOpenEffectManager(event, target) {
    game.dogmaliter.effectManager.open(target.dataset.page || null);
  }

  /** Empty the action log, after asking. */
  static async #onLogClear() {
    const confirmed = await dialogs.confirm({
      window: { title: game.i18n.localize('DOGMALITER.Log.Clear') },
      content: `<p>${game.i18n.localize('DOGMALITER.Log.ClearConfirm')}</p>`,
    });
    if (confirmed) await clearLog();
  }

  /* -------------------------------------------- */
  /*  Actions: sounds                             */
  /* -------------------------------------------- */

  static #onFootstepsEnabled() {
    game.settings.set(SYSTEM_ID, 'footstepsEnabled', !game.settings.get(SYSTEM_ID, 'footstepsEnabled'));
  }

  static #footstep(target) {
    return fromUuidSyncImpl(target.closest('[data-behavior-uuid]')?.dataset.behaviorUuid);
  }

  static #onFootstepToggle(event, target) {
    const behavior = DogmaLiterGmPanel.#footstep(target);
    behavior?.update({ disabled: !behavior.disabled });
  }

  static #onFootstepOpen(event, target) {
    DogmaLiterGmPanel.#footstep(target)?.sheet.render(true);
  }

  static async #onFootstepRefresh(event, target) {
    const behavior = DogmaLiterGmPanel.#footstep(target);
    if (!behavior) return;
    await behavior.system.refreshFiles();
    ui.notifications.info(
      game.i18n.format('DOGMALITER.Footsteps.Refreshed', { count: behavior.system.sounds.length })
    );
  }

  static async #onBindingAdd() {
    await setBindings([...getBindings(), blankBinding()]);
  }

  static async #onBindingDelete(event, target) {
    const id = target.closest('[data-binding-id]')?.dataset.bindingId;
    await setBindings(getBindings().filter((binding) => binding.id !== id));
  }

  static #onBindingPick(event, target) {
    const row = target.closest('[data-binding-id]');
    const input = row?.querySelector('[name="sound"]');
    if (!input) return;
    const Picker = foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;
    new Picker({
      type: 'audio',
      current: input.value,
      callback: (path) => {
        input.value = path;
        this.#saveBinding(row);
      },
    }).render(true);
  }

  /** Play a binding now: the "test" button of a row, and the quick-sound buttons. */
  static #onBindingTest(event, target) {
    const id = target.closest('[data-binding-id]')?.dataset.bindingId;
    const binding = getBindings().find((b) => b.id === id);
    if (!binding) return;
    if (!binding.sound && !binding.macro) {
      return ui.notifications.warn(game.i18n.localize('DOGMALITER.Panel.BindingEmpty'));
    }
    runBinding(binding, { trigger: binding.trigger, values: binding.filter ? [binding.filter] : [] });
  }

  /* -------------------------------------------- */
  /*  Actions: the stat check macro               */
  /* -------------------------------------------- */

  /** Open a system macro (data-macro: its key) in Foundry's macro editor, creating it if the world has none. */
  static async #onSystemMacroOpen(event, target) {
    (await ensureSystemMacro(target.dataset.macro))?.sheet.render(true);
  }

  /** Run a system macro, as its button on the sheet does. */
  static async #onSystemMacroRun(event, target) {
    const macro = await ensureSystemMacro(target.dataset.macro);
    macro?.execute();
  }

  /** Put the system's text back into a system macro, after asking. */
  static async #onSystemMacroReset(event, target) {
    const key = target.dataset.macro;
    const name = SYSTEM_MACROS[key]?.name;
    if (!name) return;
    const confirmed = await dialogs.confirm({
      window: { title: game.i18n.localize('DOGMALITER.Panel.StatMacroReset') },
      content: `<p>${game.i18n.format('DOGMALITER.Panel.StatMacroResetConfirm', { name: foundry.utils.escapeHTML(name) })}</p>`,
    });
    if (!confirmed) return;
    await resetSystemMacro(key);
    ui.notifications.info(game.i18n.format('DOGMALITER.Panel.StatMacroResetDone', { name }));
  }

  /* -------------------------------------------- */
  /*  Actions: the stat check's settings          */
  /* -------------------------------------------- */

  /** A name no actor has yet, into the list as what its select says. */
  static async #onStatRollAdd(event, target) {
    const box = target.closest('[data-stat-roll-add]');
    const input = box?.querySelector('input[name="name"]');
    const name = input?.value.trim();
    if (!name) return input?.focus();
    await statRoll.setKind(name, box.querySelector('select[name="kind"]')?.value ?? 'attack');
  }

  /** A name nobody has: out of the lists (it would be a stat, if it ever appears). */
  static #onStatRollForget(event, target) {
    return statRoll.setKind(target.closest('[data-name]')?.dataset.name, 'stat');
  }

  /** A new formula / crit rule (data-list). */
  static #onStatRollItemAdd(event, target) {
    return statRoll.addItem(target.dataset.list);
  }

  static #onStatRollItemCopy(event, target) {
    return statRoll.addItem(target.dataset.list, target.closest('[data-item-id]')?.dataset.itemId);
  }

  static async #onStatRollItemDelete(event, target) {
    const item = target.closest('[data-item-id]');
    if (!item) return;
    const confirmed = await dialogs.confirm({
      window: { title: game.i18n.localize('DOGMALITER.StatRoll.Delete') },
      content: `<p>${game.i18n.format('DOGMALITER.StatRoll.DeleteConfirm', { name: foundry.utils.escapeHTML(item.dataset.itemName ?? '') })}</p>`,
    });
    if (confirmed) await statRoll.deleteItem(target.dataset.list, item.dataset.itemId);
  }

  static #onStatRollItemMove(event, target) {
    return statRoll.moveItem(target.dataset.list, target.closest('[data-item-id]')?.dataset.itemId, Number(target.dataset.by));
  }

  static async #onStatRollReset() {
    const confirmed = await dialogs.confirm({
      window: { title: game.i18n.localize('DOGMALITER.StatRoll.Reset') },
      content: `<p>${game.i18n.localize('DOGMALITER.StatRoll.ResetConfirm')}</p>`,
    });
    if (confirmed) await statRoll.resetStatRollConfig();
  }

  /** A whole card's lines on or off for one group (data-card, data-group, data-shown). */
  static #onChatLinesCard(event, target) {
    return chatLines.setCardShown(target.dataset.group, target.dataset.card, target.dataset.shown === 'true');
  }

  /* -------------------------------------------- */
  /*  Actions: attributes of new actors           */
  /* -------------------------------------------- */

  static async #onTemplateAdd() {
    const list = game.settings.get(SYSTEM_ID, 'defaultAttributes');
    await game.settings.set(SYSTEM_ID, 'defaultAttributes', [...list, { name: '', value: '0', max: '' }]);
  }

  static async #onTemplateDelete(event, target) {
    const index = Number(target.closest('[data-index]')?.dataset.index);
    const list = game.settings.get(SYSTEM_ID, 'defaultAttributes').filter((_, i) => i !== index);
    await game.settings.set(SYSTEM_ID, 'defaultAttributes', list);
  }

  /** Give every actor in the world the attributes of the list it does not have yet. */
  static async #onTemplateApply() {
    const confirmed = await dialogs.confirm({
      window: { title: game.i18n.localize('DOGMALITER.Panel.TemplateApply') },
      content: `<p>${game.i18n.localize('DOGMALITER.Panel.TemplateApplyConfirm')}</p>`,
    });
    if (!confirmed) return;
    let added = 0;
    for (const actor of game.actors) added += await actor.addMissingAttributes();
    ui.notifications.info(game.i18n.format('DOGMALITER.Panel.TemplateApplied', { count: added }));
  }

  /* -------------------------------------------- */
  /*  Actions: hotkeys                            */
  /* -------------------------------------------- */

  /** Wait for a key for this row (again: stop waiting). The next key pressed - with Ctrl / Shift / Alt - is added. */
  static #onHotkeyCapture(event, target) {
    const id = target.closest('[data-hotkey]')?.dataset.hotkey;
    if (!id) return;
    if (this.#capturing === id) return this.#cancelCapture(true);
    this.#cancelCapture();
    this.#capturing = id;
    this.#keyListener = (e) => this.#onCaptureKey(e);
    window.addEventListener('keydown', this.#keyListener, { capture: true });
    this.render({ parts: ['hotkeys'] });
  }

  /** Take a key off a row. */
  static async #onHotkeyRemove(event, target) {
    const id = target.closest('[data-hotkey]')?.dataset.hotkey;
    const key = HOTKEY_GROUPS.flatMap((group) => group.keys).find((k) => `${k.namespace}.${k.action}` === id);
    if (!key) return;
    const bindings = hotkeyBindings(key).filter((_, i) => i !== Number(target.dataset.index));
    await setHotkey(key, bindings);
    this.render({ parts: ['hotkeys', 'nav'] });
  }

  /** The waiting keydown listener. */
  #keyListener = null;

  /** Stop waiting for a key. */
  #cancelCapture(redraw = false) {
    if (this.#keyListener) window.removeEventListener('keydown', this.#keyListener, { capture: true });
    this.#keyListener = null;
    const was = this.#capturing;
    this.#capturing = null;
    if (redraw && was && this.rendered) this.render({ parts: ['hotkeys'] });
  }

  /** A key while a row waits: Esc stops waiting; a modifier alone waits on; any other key is added. */
  async #onCaptureKey(event) {
    const { KeyboardManager } = foundry.helpers.interaction;
    if (Object.values(KeyboardManager.MODIFIER_CODES).flat().includes(event.code)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const id = this.#capturing;
    if (event.code === 'Escape' || !id) return this.#cancelCapture(true);
    if (KeyboardManager.PROTECTED_KEYS.includes(event.code)) {
      ui.notifications.warn(game.i18n.format('DOGMALITER.Hotkeys.Protected', { key: event.code }));
      return;
    }
    const key = HOTKEY_GROUPS.flatMap((group) => group.keys).find((k) => `${k.namespace}.${k.action}` === id);
    this.#cancelCapture();
    if (!key) return;
    const modifiers = [];
    if (event.ctrlKey || event.metaKey) modifiers.push(KeyboardManager.MODIFIER_KEYS.CONTROL);
    if (event.shiftKey) modifiers.push(KeyboardManager.MODIFIER_KEYS.SHIFT);
    if (event.altKey) modifiers.push(KeyboardManager.MODIFIER_KEYS.ALT);
    const binding = { key: event.code, modifiers };
    const same = (b) => b.key === binding.key && [...(b.modifiers ?? [])].sort().join() === [...modifiers].sort().join();
    const bindings = hotkeyBindings(key);
    if (!bindings.some(same)) await setHotkey(key, [...bindings, binding]);
    if (this.rendered) this.render({ parts: ['hotkeys', 'nav'] });
  }

  /** @override */
  async _onClose(options) {
    this.#cancelCapture();
    this.music.detach();
    return super._onClose?.(options);
  }

  /* -------------------------------------------- */
  /*  Actions: regions                            */
  /* -------------------------------------------- */

  /** Switch to the Regions layer with a drawing tool: the GM draws on the map. */
  static #onRegionTool(event, target) {
    if (!canvas.ready) return;
    const tool = target.dataset.tool;
    if (ui.controls.activate) ui.controls.activate({ control: 'regions', tool });
    else canvas.regions.activate();
    ui.notifications.info(game.i18n.localize('DOGMALITER.Panel.RegionDrawHint'));
  }

  /** Show the region: centre the view on it and select it on the Regions layer. */
  static async #onRegionPan(event, target) {
    const region = DogmaLiterGmPanel.#region(target, this.scene);
    const bounds = region?.bounds ?? region?.object?.bounds;
    if (!bounds || !canvas.ready) return;
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    if (ui.controls.activate) await ui.controls.activate({ control: 'regions', tool: 'select' });
    else canvas.regions.activate();
    region.object?.control({ releaseOthers: true });
    canvas.animatePan({ ...center, duration: 300 });
    canvas.ping?.(center);
  }

  /** On / off: a hidden region's behaviors do nothing. */
  static #onRegionActive(event, target) {
    const region = DogmaLiterGmPanel.#region(target, this.scene);
    region?.update({ hidden: !region.hidden });
  }

  static #onRegionOpen(event, target) {
    DogmaLiterGmPanel.#region(target, this.scene)?.sheet.render(true);
  }

  static async #onRegionDelete(event, target) {
    const region = DogmaLiterGmPanel.#region(target, this.scene);
    if (!region) return;
    const confirmed = await dialogs.confirm({
      window: { title: game.i18n.localize('DOGMALITER.Panel.RegionDelete') },
      content: `<p>${game.i18n.format('DOGMALITER.Panel.DeleteConfirm', { name: foundry.utils.escapeHTML(region.name) })}</p>`,
    });
    if (confirmed) await region.delete();
  }

  /** Add a behavior of the type picked next to the button. Anything but footsteps opens its configuration. */
  static async #onBehaviorAdd(event, target) {
    const region = DogmaLiterGmPanel.#region(target, this.scene);
    const type = target.closest('.dl-row')?.querySelector('select')?.value;
    if (!region || !type) return;
    const name = game.i18n.localize(CONFIG.RegionBehavior.typeLabels?.[type] ?? type);
    const [behavior] = await region.createEmbeddedDocuments('RegionBehavior', [{ type, name }]);
    if (behavior && type !== FOOTSTEPS) behavior.sheet.render(true);
  }

  static #onBehaviorToggle(event, target) {
    const behavior = DogmaLiterGmPanel.#behavior(target, this.scene);
    behavior?.update({ disabled: !behavior.disabled });
  }

  static #onBehaviorOpen(event, target) {
    DogmaLiterGmPanel.#behavior(target, this.scene)?.sheet.render(true);
  }

  static async #onBehaviorDelete(event, target) {
    const behavior = DogmaLiterGmPanel.#behavior(target, this.scene);
    if (!behavior) return;
    const confirmed = await dialogs.confirm({
      window: { title: game.i18n.localize('DOGMALITER.Panel.BehaviorDelete') },
      content: `<p>${game.i18n.format('DOGMALITER.Panel.DeleteConfirm', { name: foundry.utils.escapeHTML(behavior.name) })}</p>`,
    });
    if (confirmed) await behavior.delete();
  }

  /** Pick the footstep sound file. */
  static #onBehaviorPick(event, target) {
    const behavior = DogmaLiterGmPanel.#behavior(target, this.scene);
    if (!behavior) return;
    const Picker = foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;
    new Picker({
      type: 'audio',
      current: behavior.system.src ?? '',
      callback: (path) => behavior.update({ 'system.src': path }),
    }).render(true);
  }

  /* -------------------------------------------- */
  /*  Actions: talents                            */
  /* -------------------------------------------- */

  static #onTalentCreate() {
    openTalentEditor(null);
  }

  static #onTalentEdit(event, target) {
    openTalentEditor(talentTreeOf(target));
  }

  static #onTalentDuplicate(event, target) {
    return talents.duplicateTree(talentTreeOf(target));
  }

  static #onTalentExport(event, target) {
    const tree = talents.getTree(talentTreeOf(target));
    if (tree) talents.exportTree(tree);
  }

  /** A tree from a JSON file (exported from this or another world). */
  static async #onTalentImport() {
    const text = await dialogs.wait({
      window: { title: game.i18n.localize('DOGMALITER.Talents.Import'), icon: 'fa-solid fa-file-import' },
      content: `<div class="form-group"><label>${game.i18n.localize('DOGMALITER.Talents.ImportFile')}</label>
        <input type="file" name="file" accept=".json,application/json"></div>`,
      buttons: [
        {
          action: 'import',
          label: 'DOGMALITER.Talents.Import',
          icon: 'fa-solid fa-file-import',
          default: true,
          callback: async (e, button) => {
            const file = button.form.elements.file.files?.[0];
            return file ? file.text() : null;
          },
        },
        { action: 'cancel', label: 'DOGMALITER.Skills.Cancel', icon: 'fa-solid fa-xmark' },
      ],
      rejectClose: false,
    });
    if (typeof text !== 'string' || text === 'cancel' || text === 'import') return;
    try {
      const tree = await talents.importTree(text);
      ui.notifications.info(game.i18n.format('DOGMALITER.Talents.Imported', { name: tree.name }));
    } catch (error) {
      console.error(error);
      ui.notifications.error(game.i18n.localize('DOGMALITER.Talents.ImportFailed'));
    }
  }

  /** Delete a tree - and, if ticked, reset every actor's progress in it first. */
  static async #onTalentDelete(event, target) {
    const tree = talents.getTree(talentTreeOf(target));
    if (!tree) return;
    const learners = game.actors.filter((actor) => talents.spentIn(actor, tree.id) > 0);
    const reset = await dialogs.wait({
      window: { title: game.i18n.localize('DOGMALITER.Talents.DeleteTree') },
      content: `<p>${game.i18n.format('DOGMALITER.Talents.DeleteTreeConfirm', { name: foundry.utils.escapeHTML(tree.name) })}</p>
        ${learners.length ? `<label class="dl-check"><input type="checkbox" name="reset" checked> ${game.i18n.format('DOGMALITER.Talents.DeleteTreeReset', { count: learners.length })}</label>` : ''}`,
      buttons: [
        { action: 'delete', label: 'DOGMALITER.Talents.Delete', icon: 'fa-solid fa-trash', callback: (e, button) => !!button.form.elements.reset?.checked },
        { action: 'cancel', label: 'DOGMALITER.Skills.Cancel', icon: 'fa-solid fa-xmark', default: true },
      ],
      rejectClose: false,
    });
    if (typeof reset !== 'boolean') return;
    if (reset) for (const actor of learners) await talents.resetTree(actor, tree.id);
    foundry.applications.instances.get(`dogmaliter-talent-editor-${tree.id}`)?.close({ discard: true });
    await talents.deleteTree(tree.id);
  }

  static #onTalentOpen(event, target) {
    openTalentViewer(DogmaLiterGmPanel.#actorOf(target), talentTreeOf(target));
  }

  /** Forget a tree for one actor: points back, bonuses and skills taken back. */
  static async #onTalentReset(event, target) {
    const actor = DogmaLiterGmPanel.#actorOf(target);
    const treeId = talentTreeOf(target);
    if (!actor || !treeId) return;
    const confirmed = await dialogs.confirm({
      window: { title: game.i18n.localize('DOGMALITER.Talents.Reset') },
      content: `<p>${game.i18n.format('DOGMALITER.Talents.ResetConfirm', {
        actor: foundry.utils.escapeHTML(actor.name),
        tree: foundry.utils.escapeHTML(talents.getTree(treeId)?.name ?? game.i18n.localize('DOGMALITER.Talents.DeletedTree')),
      })}</p>`,
    });
    if (confirmed) await talents.resetTree(actor, treeId);
  }

  static #onTalentPointsAdd(event, target) {
    const actor = DogmaLiterGmPanel.#actorOf(target);
    const amount = Number(target.dataset.amount) * (event.shiftKey ? 5 : 1);
    if (actor) return talents.setPoints(actor, target.dataset.pool, amount, { relative: true });
  }

  /** Show or fold a character's trees. Only the card changes - no redraw. */
  static #onTalentFold(event, target) {
    const card = target.closest('[data-actor-uuid]');
    const uuid = card?.dataset.actorUuid;
    if (!uuid) return;
    const open = !this.#talentsOpen.has(uuid);
    if (open) this.#talentsOpen.add(uuid);
    else this.#talentsOpen.delete(uuid);
    DogmaLiterGmPanel.#showFold(card, open);
    this.#syncFoldAll();
  }

  /** Show every character's trees, or fold them all. */
  static #onTalentFoldAll() {
    const cards = [...this.element.querySelectorAll('section[data-tab="talents"] [data-actor-uuid]')];
    const open = !cards.every((card) => this.#talentsOpen.has(card.dataset.actorUuid));
    for (const card of cards) {
      if (open) this.#talentsOpen.add(card.dataset.actorUuid);
      else this.#talentsOpen.delete(card.dataset.actorUuid);
      DogmaLiterGmPanel.#showFold(card, open);
    }
    this.#syncFoldAll();
  }

  static #showFold(card, open) {
    card.classList.toggle('is-open', open);
    card.querySelector('.dl-tt-actor-trees')?.toggleAttribute('hidden', !open);
    const button = card.querySelector('[data-action="talentFold"]');
    if (!button) return;
    button.setAttribute('aria-expanded', String(open));
    const label = game.i18n.localize(open ? 'DOGMALITER.Talents.Fold' : 'DOGMALITER.Talents.Unfold');
    button.setAttribute('aria-label', label);
    button.dataset.tooltip = label;
  }

  /** The "show all / fold all" button follows the cards. */
  #syncFoldAll() {
    const button = this.element.querySelector('[data-action="talentFoldAll"]');
    if (!button) return;
    const cards = [...this.element.querySelectorAll('section[data-tab="talents"] [data-actor-uuid]')];
    const allOpen = cards.length > 0 && cards.every((card) => this.#talentsOpen.has(card.dataset.actorUuid));
    button.querySelector('i')?.setAttribute('class', `fa-solid ${allOpen ? 'fa-angles-up' : 'fa-angles-down'}`);
    button.querySelector('span').textContent = game.i18n.localize(allOpen ? 'DOGMALITER.Talents.FoldAll' : 'DOGMALITER.Talents.UnfoldAll');
  }

  /** Give (or take) points to every listed character that has a tree - into the shared pool. */
  static async #onTalentGiveAll() {
    const amount = Math.round(Number(this.element.querySelector('[data-talent-give]')?.value) || 0);
    if (!amount) return;
    const trees = talents.getTrees();
    const actors = game.actors.filter((actor) => trees.some((tree) => tree.actors.includes(actor.id)));
    if (!actors.length) return ui.notifications.warn(game.i18n.localize('DOGMALITER.Talents.NoActors'));
    for (const actor of actors) await talents.setPoints(actor, 'shared', amount, { relative: true });
    ui.notifications.info(game.i18n.format('DOGMALITER.Talents.GivenAll', { amount, count: actors.length }));
  }

  /* -------------------------------------------- */
  /*  Actions: settings                           */
  /* -------------------------------------------- */

  /** This GM's own token panels back in their places. */
  static async #onSettingsHudReset() {
    await game.dogmaliter.resetHudLayout();
    ui.notifications.info(game.i18n.localize('DOGMALITER.Settings.HudResetDone'));
  }

  /** Foundry's own settings window. */
  static #onSettingsFoundry() {
    game.settings.sheet?.render(true);
  }

  /** Foundry's Configure Controls. */
  static #onSettingsControls() {
    const Config = foundry.applications?.sidebar?.apps?.ControlsConfig ?? globalThis.KeybindingsConfig;
    if (Config) new Config().render(true);
  }

  /* -------------------------------------------- */
  /*  Actions: groups                             */
  /* -------------------------------------------- */

  /** The actors of the tokens selected on the map. */
  static #selectedActors() {
    if (!canvas.ready) return [];
    return [...new Set(canvas.tokens.controlled.map((token) => token.actor?.id).filter(Boolean))];
  }

  /** A new group - of the tokens selected, if any. */
  static async #onGroupCreate(event, target) {
    const actorIds = target.dataset.fromSelected ? DogmaLiterGmPanel.#selectedActors() : [];
    await groups.createGroup(null, actorIds);
  }

  static async #onGroupDelete(event, target) {
    const group = groups.getGroup(groupOf(target));
    if (!group) return;
    const confirmed = await dialogs.confirm({
      window: { title: game.i18n.localize('DOGMALITER.Groups.Delete'), icon: 'fa-solid fa-trash' },
      content: `<p>${game.i18n.format('DOGMALITER.Groups.DeleteConfirm', { name: foundry.utils.escapeHTML?.(group.name) ?? group.name })}</p>`,
    });
    if (confirmed) await groups.deleteGroup(group.id);
  }

  /** Put the group on the map: the windows go, a click on the map places it. */
  static async #onGroupPlace(event, target) {
    await groups.placeGroup(groupOf(target));
  }

  /** Select the group's tokens on this scene. */
  static #onGroupSelect(event, target) {
    if (!canvas.ready) return;
    const ids = new Set(groups.getGroup(groupOf(target))?.actorIds ?? []);
    const tokens = canvas.tokens.placeables.filter((token) => ids.has(token.actor?.id));
    if (!tokens.length) return ui.notifications.warn(game.i18n.localize('DOGMALITER.Groups.NoneOnScene'));
    canvas.tokens.releaseAll();
    for (const token of tokens) token.control({ releaseOthers: false });
    const xs = tokens.map((token) => token.center.x);
    const ys = tokens.map((token) => token.center.y);
    DogmaLiterGmPanel.#panTo({ x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 });
  }

  /** Add the actors of the tokens selected. */
  static async #onGroupAddSelected(event, target) {
    const actorIds = DogmaLiterGmPanel.#selectedActors();
    if (!actorIds.length) return ui.notifications.warn(game.i18n.localize('DOGMALITER.Groups.NoSelection'));
    await groups.addMembers(groupOf(target), actorIds);
  }

  static async #onGroupRemove(event, target) {
    await groups.removeMember(groupOf(target), target.closest('[data-member-id]')?.dataset.memberId);
  }

  /** Show a member's token on the map (and select it). */
  static #onGroupPan(event, target) {
    const token = canvas.tokens?.get(target.closest('[data-token-id]')?.dataset.tokenId);
    if (!token) return;
    token.control({ releaseOthers: true });
    DogmaLiterGmPanel.#panTo(token.center);
  }
}

/** The group of the card a control is in. */
function groupOf(element) {
  return element.closest('[data-group-id]')?.dataset.groupId ?? null;
}

/** The tree of the row a control is in. */
function talentTreeOf(element) {
  return element.closest('[data-tree-id]')?.dataset.treeId ?? null;
}

/* -------------------------------------------- */
/*  The one panel                               */
/* -------------------------------------------- */

let panel = null;

/** `game.dogmaliter.gmPanel`: open, close, toggle and refresh the GM panel. */
export const gmPanel = {
  get app() {
    return panel;
  },
  /**
   * Open the panel - on a page (and a section of the Scene page) if given.
   * @param {string} [page]      'scene', 'groups', 'regions', 'sounds', 'log', 'talents', 'macros', 'hotkeys', 'settings'
   * @param {string} [section]   the Scene page's: 'scenes', 'controls', 'lights', 'doors', 'sounds'
   */
  open(page = null, section = null) {
    if (!game.user.isGM) return;
    panel ??= new DogmaLiterGmPanel();
    if (page) panel.showPage(page, section);
    return panel.render({ force: true });
  },
  close() {
    return panel?.close();
  },
  /** Open on a page; already showing that page: close. */
  togglePage(page) {
    if (panel?.rendered && panel.page === page) return this.close();
    return this.open(page);
  },
  toggle() {
    return panel?.rendered ? this.close() : this.open();
  },
  refresh() {
    panel?.refresh();
  },
};

/** Call at `init`: the Token controls button. */
export function registerGmPanelControls() {
  Hooks.on('getSceneControlButtons', (controls) => {
    if (!game.user?.isGM) return;
    const tool = {
      name: 'dogmaliterPanel',
      title: 'DOGMALITER.Panel.Title',
      icon: 'fa-solid fa-sliders',
      button: true,
      visible: true,
    };
    // v13+: a record of controls, each with a record of tools. v12: arrays.
    if (Array.isArray(controls)) {
      controls.find((control) => control.name === 'token')?.tools.push({ ...tool, onClick: () => gmPanel.toggle() });
      return;
    }
    const tokens = controls.tokens;
    if (!tokens) return;
    tokens.tools.dogmaliterPanel = { ...tool, order: Object.keys(tokens.tools).length, onChange: () => gmPanel.toggle() };
  });
}

/** Call at `ready`: redraw the panel when what it shows changes. */
export function registerGmPanelHooks() {
  if (!game.user.isGM) return;
  for (const hook of REFRESH_HOOKS) Hooks.on(hook, () => gmPanel.refresh());
  // The Groups page counts the tokens selected.
  Hooks.on('controlToken', () => {
    if (panel?.page === 'groups') gmPanel.refresh();
  });
}
