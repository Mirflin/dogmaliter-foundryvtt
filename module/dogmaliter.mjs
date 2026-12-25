// Import document classes.
import { DogmaLiterActor } from './documents/actor.mjs';
import { DogmaLiterItem } from './documents/item.mjs';
import { DogmaLiterTokenDocument } from './documents/token.mjs';
import { registerTokenBars } from './canvas/token.mjs';
import { registerSkillFx } from './canvas/skill-fx.mjs';
import { registerTokenResources, resetLayout as resetHudLayout } from './apps/token-resources.mjs';
// Import sheet classes.
import { DogmaLiterActorSheet } from './sheets/actor-sheet.mjs';
import { DogmaLiterItemSheet } from './sheets/item-sheet.mjs';
import { DogmaLiterSkillSheet } from './sheets/skill-sheet.mjs';
import { loadChatLanguage } from './helpers/chat-language.mjs';
// Import helper/utility classes and constants.
import { preloadHandlebarsTemplates } from './helpers/templates.mjs';
import { DOGMALITER } from './helpers/config.mjs';
import { registerEditorFonts } from './helpers/fonts.mjs';
import { registerSettings } from './helpers/settings.mjs';
import { migrateWorld } from './helpers/migration.mjs';
// The stat check, sound bindings, footsteps, the GM panel.
import { rollReaction, rollStat, syncSystemMacros } from './rolls/system-macros.mjs';
import { registerStatRollConfig, statRollConfig } from './rolls/stat-roll-config.mjs';
import * as chatLines from './rolls/chat-lines.mjs';
import * as charges from './rules/charges.mjs';
import * as actionLog from './rules/action-log.mjs';
import * as skills from './rules/skills.mjs';
import * as outcomes from './rules/outcomes.mjs';
import { fireTrigger, registerTriggerHooks } from './audio/triggers.mjs';
import { registerFootsteps } from './audio/footsteps.mjs';
import { gmPanel, registerGmPanelControls, registerGmPanelHooks } from './apps/gm-panel.mjs';
import { registerSkillLibrary, registerSkillLibraryHooks, skillLibrary } from './apps/skill-library.mjs';
import { effectManager, registerEffectManager, registerEffectManagerHooks } from './apps/effect-manager.mjs';
import { registerHotkeys } from './helpers/hotkeys.mjs';
import { registerPlayersFirst } from './helpers/players-first.mjs';
import { registerCursors } from './helpers/cursors.mjs';
import { registerMusic } from './apps/music.mjs';
import * as talentRules from './rules/talents.mjs';
import * as groups from './rules/groups.mjs';
import * as loot from './rules/loot.mjs';
import * as lootTableRules from './rules/loot-tables.mjs';
import * as containers from './rules/containers.mjs';
import { DogmaLiterLootWindow, registerLootWindow } from './apps/loot-window.mjs';
import { lootTables, registerLootTablesEditor } from './apps/loot-tables.mjs';
import { registerGmRequests } from './helpers/gm-requests.mjs';
import { openTalentEditor } from './apps/talent-editor.mjs';
import { openTalentViewer } from './apps/talent-viewer.mjs';
import { chooseOption, pickSkill } from './apps/talent-pickers.mjs';

/* -------------------------------------------- */
/*  Init Hook                                   */
/* -------------------------------------------- */

Hooks.once('init', function () {
  // Add utility classes to the global game object so that they're more easily
  // accessible in global contexts.
  game.dogmaliter = {
    DogmaLiterActor,
    DogmaLiterItem,
    rollItemMacro,
    rollStat,
    rollReaction,
    /** The stat check's settings from the GM panel (Macros), or null: the macro's own. */
    statRollConfig,
    /** Which chat card lines players' characters and NPCs show (the GM panel's Macros page). */
    chatLines,
    charges,
    actionLog,
    skills,
    outcomes,
    fireTrigger,
    gmPanel,
    skillLibrary,
    effectManager,
    /** The token panels (skills, charges, resources) back in their places. */
    resetHudLayout,
    /** Groups of characters (the GM panel's Groups page). */
    groups,
    /** Items lying on the map, picked up by tokens (module/rules/loot.mjs). */
    loot,
    /** Chests and dead bodies (module/rules/containers.mjs); `openWindow(doc)` shows one. */
    containers: { ...containers, openWindow: (doc) => DogmaLiterLootWindow.open(doc) },
    /** Loot tables (module/rules/loot-tables.mjs); `open()` - the editor. */
    lootTables: { ...lootTableRules, open: () => lootTables.open() },
    // Talent trees (module/rules/talents.mjs).
    talents: {
      ...talentRules,
      /** Open an actor's talent trees: `game.dogmaliter.talents.open(actor)`. */
      open: openTalentViewer,
      /** Open the editor (GM): a tree's id, or nothing for a new tree. */
      edit: openTalentEditor,
      refreshApps: talentRules.refreshTalentApps,
      pickSkill,
    },
  };

  // Add custom constants for configuration.
  CONFIG.DOGMALITER = DOGMALITER;

  // Russian + English fonts for the rich-text editor's Font menu.
  registerEditorFonts();

  registerSettings();
  registerStatRollConfig(() => gmPanel.refresh());
  chatLines.registerChatLines(() => gmPanel.refresh());
  groups.registerGroups(() => gmPanel.refresh());
  loot.registerLoot();
  lootTableRules.registerLootTables(() => {
    lootTables.refresh();
    DogmaLiterLootWindow.refreshAll();
    gmPanel.refresh();
  });
  containers.registerContainers();
  registerLootWindow();
  registerLootTablesEditor();
  registerCursors();
  registerMusic();
  registerFootsteps();
  registerGmPanelControls();
  registerSkillLibrary();
  registerEffectManager();
  registerHotkeys();
  registerPlayersFirst();
  // Learning a rank with options asks in the talents' own window.
  talentRules.setOptionChooser(chooseOption);

  /**
   * Set an initiative formula for the system
   * @type {String}
   */
  CONFIG.Combat.initiative = {
    formula: '1d20',
    decimals: 2,
  };

  // Define custom Document classes
  CONFIG.Actor.documentClass = DogmaLiterActor;
  CONFIG.Item.documentClass = DogmaLiterItem;
  CONFIG.Token.documentClass = DogmaLiterTokenDocument;
  // Health / mana / AP bars stacked above the token.
  registerTokenBars();
  // The selected token's resources above the hotbar.
  registerTokenResources();

  // Active Effects are never copied to the Actor,
  // but will still apply to the Actor from within the Item
  // if the transfer property on the Active Effect is true.
  CONFIG.ActiveEffect.legacyTransferral = false;

  // Register sheet application classes. Foundry v13+ moved these under
  // namespaces (the globals still work there, with a deprecation warning);
  // v12 only has the globals.
  const ActorsCollection = foundry.documents?.collections?.Actors ?? Actors;
  const ItemsCollection = foundry.documents?.collections?.Items ?? Items;
  const CoreActorSheet = foundry.appv1?.sheets?.ActorSheet ?? ActorSheet;
  const CoreItemSheet = foundry.appv1?.sheets?.ItemSheet ?? ItemSheet;
  ActorsCollection.unregisterSheet('core', CoreActorSheet);
  ActorsCollection.registerSheet('dogmaliter', DogmaLiterActorSheet, {
    types: ['character', 'npc'],
    makeDefault: true,
    label: 'DOGMALITER.SheetLabels.Actor',
  });
  ItemsCollection.unregisterSheet('core', CoreItemSheet);
  ItemsCollection.registerSheet('dogmaliter', DogmaLiterItemSheet, {
    makeDefault: true,
    label: 'DOGMALITER.SheetLabels.Item',
  });
  // Skills: a sheet of their own, that shows the skill in full (it is changed in the skill editor).
  ItemsCollection.registerSheet('dogmaliter', DogmaLiterSkillSheet, {
    types: ['skill'],
    makeDefault: true,
    label: 'DOGMALITER.SheetLabels.Skill',
  });

  // Preload Handlebars templates.
  return preloadHandlebarsTemplates();
});

/* -------------------------------------------- */
/*  Handlebars Helpers                          */
/* -------------------------------------------- */

// If you need to add Handlebars helpers, here is a useful example:
Handlebars.registerHelper('toLowerCase', function (str) {
  return str.toLowerCase();
});

/* -------------------------------------------- */
/*  Ready Hook                                  */
/* -------------------------------------------- */

Hooks.once('ready', function () {
  // Wait to register hotbar drop hook on ready so that modules could register earlier if they want to
  Hooks.on('hotbarDrop', (bar, data, slot) => createItemMacro(data, slot));

  registerTriggerHooks();
  registerGmRequests();
  chatLines.registerChatLineFilter();
  loadChatLanguage();
  charges.registerCharges();
  actionLog.registerActionLog();
  skills.registerSkills();
  talentRules.registerTalents();
  outcomes.registerOutcomes();
  registerSkillFx();
  registerGmPanelHooks();
  registerSkillLibraryHooks();
  registerEffectManagerHooks();
  migrateWorld();
  // The editable stat check and reaction macros: made once per world, kept
  // up to date while unedited.
  if (game.users.activeGM?.isSelf) syncSystemMacros();
});

/* -------------------------------------------- */
/*  Hotbar Macros                               */
/* -------------------------------------------- */

/**
 * Create a Macro from an Item drop.
 * Get an existing item macro if one exists, otherwise create a new one.
 * @param {Object} data     The dropped data
 * @param {number} slot     The hotbar slot to use
 * @returns {Promise}
 */
async function createItemMacro(data, slot) {
  // First, determine if this is a valid owned item.
  if (data.type !== 'Item') return;
  if (!data.uuid.includes('Actor.') && !data.uuid.includes('Token.')) {
    return ui.notifications.warn(
      'You can only create macro buttons for owned Items'
    );
  }
  // If it is, retrieve it based on the uuid.
  const item = await Item.fromDropData(data);

  // Create the macro command using the uuid.
  const command = `game.dogmaliter.rollItemMacro("${data.uuid}");`;
  let macro = game.macros.find(
    (m) => m.name === item.name && m.command === command
  );
  if (!macro) {
    macro = await Macro.create({
      name: item.name,
      type: 'script',
      img: item.img,
      command: command,
      flags: { 'dogmaliter.itemMacro': true },
    });
  }
  game.user.assignHotbarMacro(macro, slot);
  return false;
}

/**
 * Create a Macro from an Item drop.
 * Get an existing item macro if one exists, otherwise create a new one.
 * @param {string} itemUuid
 */
function rollItemMacro(itemUuid) {
  // Reconstruct the drop data so that we can load the item.
  const dropData = {
    type: 'Item',
    uuid: itemUuid,
  };
  // Load the item from the uuid.
  Item.fromDropData(dropData).then((item) => {
    // Determine if the item loaded and if it's an owned item.
    if (!item || !item.parent) {
      const itemName = item?.name ?? itemUuid;
      return ui.notifications.warn(
        `Could not find item ${itemName}. You may need to delete and recreate this macro.`
      );
    }

    // Trigger the item roll
    item.roll();
  });
}
