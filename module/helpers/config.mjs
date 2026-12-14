export const DOGMALITER = {};

/**
 * Resources: numbers with a max under `system.<key>` (template.json), which
 * is what a token bar can show. Unlike the free-form attributes, each one can
 * be switched off for an actor (`system.<key>.enabled`): it then leaves the
 * sheet, the GM panel and the token's bars (module/documents/token.mjs).
 */
DOGMALITER.resources = {
  health: { label: 'DOGMALITER.Resource.health', color: '#c8463f' },
  mana: { label: 'DOGMALITER.Resource.mana', color: '#3f7ccc' },
  ap: { label: 'DOGMALITER.Resource.ap', color: '#c99a2e' },
};

/**
 * Charges: attributes (with a max) that an action spends - the stat check's
 * attack spends "Атака", the reaction macro "Блок" or "Уворот". With none
 * left the action is refused. Once they run out they come back +1 at the
 * start of each of the character's combat turns, as many times as the max
 * (module/rules/charges.mjs). Keys are what code and flags use; `name` is
 * the attribute's name on the sheet.
 */
DOGMALITER.charges = {
  attack: { name: 'Атака', icon: 'fa-solid fa-hand-fist', color: '#c8463f' },
  block: { name: 'Блок', icon: 'fa-solid fa-shield-halved', color: '#3f7ccc' },
  dodge: { name: 'Уворот', icon: 'fa-solid fa-person-running', color: '#3fa96b' },
};

/**
 * What using a skill can cost (module/rules/skills.mjs): a resource, a
 * charge, or any attribute by name (`attribute`, with the cost's `name`).
 */
DOGMALITER.skillCosts = {
  health: { label: 'DOGMALITER.Resource.health' },
  mana: { label: 'DOGMALITER.Resource.mana' },
  ap: { label: 'DOGMALITER.Resource.ap' },
  attack: { label: 'DOGMALITER.Skills.CostAttack' },
  block: { label: 'DOGMALITER.Skills.CostBlock' },
  dodge: { label: 'DOGMALITER.Skills.CostDodge' },
  attribute: { label: 'DOGMALITER.Skills.CostAttribute' },
};

/**
 * The groups of the sheet's Attributes page, top to bottom: the main
 * characteristics, the attack types (those of the stat check's "attack
 * type"), the combat charges (Атака, Блок, Уворот), then everything else.
 * An attribute's group is picked on the GM panel (`defaultAttributes`).
 */
DOGMALITER.attributeGroups = {
  main: { label: 'DOGMALITER.Sheet.MainAttributes', icon: 'fa-solid fa-thumbtack', color: '#16a3a8' },
  attack: { label: 'DOGMALITER.Sheet.AttackAttributes', icon: 'fa-solid fa-hand-fist', color: '#d9534f' },
  combat: { label: 'DOGMALITER.Sheet.CombatAttributes', icon: 'fa-solid fa-shield-halved', color: '#e0a03a' },
};

/**
 * How long an attribute a skill costs stays spent: until the end of the
 * combat (out of combat it is not spent at all), or for good.
 */
DOGMALITER.costDurations = {
  combat: 'DOGMALITER.Skills.DurationCombat',
  permanent: 'DOGMALITER.Skills.DurationPermanent',
};

/**
 * What else using a skill does - in a started combat only
 * (module/rules/outcomes.mjs): an effect for some turns, an attribute raised
 * (or given) for some turns, or skills taken out of their cooldown.
 */
DOGMALITER.outcomeTypes = {
  effect: { label: 'DOGMALITER.Outcome.TypeEffect', icon: 'fa-solid fa-wand-sparkles' },
  attribute: { label: 'DOGMALITER.Outcome.TypeAttribute', icon: 'fa-solid fa-arrow-up-right-dots' },
  resetCooldown: { label: 'DOGMALITER.Outcome.TypeResetCooldown', icon: 'fa-solid fa-arrows-rotate' },
};

/** Who a skill's outcome is for: its user, the tokens they target, or both. */
DOGMALITER.outcomeTargets = {
  self: 'DOGMALITER.Outcome.TargetSelf',
  targets: 'DOGMALITER.Outcome.TargetTargets',
  both: 'DOGMALITER.Outcome.TargetBoth',
};

/** Which skills a "reset cooldown" outcome takes out of their cooldown. */
DOGMALITER.outcomeScopes = {
  all: 'DOGMALITER.Outcome.ScopeAll',
  tag: 'DOGMALITER.Outcome.ScopeTag',
  name: 'DOGMALITER.Outcome.ScopeName',
};

/**
 * A skill's kind (module/rules/skills.mjs): an active one is used - from the
 * bar of skills bottom left and from the sheet; a passive one is only shown
 * on the sheet's Skills page, never used.
 */
DOGMALITER.skillKinds = {
  active: { label: 'DOGMALITER.Skills.KindActive', icon: 'fa-solid fa-bolt' },
  passive: { label: 'DOGMALITER.Skills.KindPassive', icon: 'fa-solid fa-feather' },
};

/**
 * A skill's conditions (module/rules/outcomes.mjs): an effect someone must
 * have - or must not have - for the skill to be used. Whose: the user's own,
 * or every one of their targets'.
 */
DOGMALITER.conditionWho = {
  self: 'DOGMALITER.Condition.WhoSelf',
  targets: 'DOGMALITER.Condition.WhoTargets',
};

/**
 * What a passive skill does (module/rules/passives.mjs): an attribute raised
 * while it is had, or something about the character's other skills.
 */
DOGMALITER.passiveTypes = {
  attribute: { label: 'DOGMALITER.Passive.Type.attribute', icon: 'fa-solid fa-arrow-up-right-dots' },
  effectTurns: { label: 'DOGMALITER.Passive.Type.effectTurns', icon: 'fa-solid fa-hourglass-start' },
  maxStacks: { label: 'DOGMALITER.Passive.Type.maxStacks', icon: 'fa-solid fa-layer-group' },
  cooldown: { label: 'DOGMALITER.Passive.Type.cooldown', icon: 'fa-solid fa-hourglass-half' },
  roll: { label: 'DOGMALITER.Passive.Type.roll', icon: 'fa-solid fa-dice-d20' },
  statCheck: { label: 'DOGMALITER.Passive.Type.statCheck', icon: 'fa-solid fa-chart-simple' },
};

/** Which of the character's skills a passive reaches. */
DOGMALITER.passiveScopes = {
  all: 'DOGMALITER.Passive.Scope.all',
  tag: 'DOGMALITER.Passive.Scope.tag',
  name: 'DOGMALITER.Passive.Scope.name',
};

/**
 * What using the skill does to a condition's effect (module/rules/outcomes.mjs):
 * nothing, takes it off whole, or takes off the stacks the condition asks for.
 */
DOGMALITER.conditionConsume = {
  none: 'DOGMALITER.Condition.ConsumeNone',
  all: 'DOGMALITER.Condition.ConsumeAll',
  stacks: 'DOGMALITER.Condition.ConsumeStacks',
  count: 'DOGMALITER.Condition.ConsumeCount',
};

/**
 * An attribute outcome (module/rules/outcomes.mjs): changed for some turns (a
 * skill effect), or at once - the stored value itself, for good.
 */
DOGMALITER.outcomeTiming = {
  turns: 'DOGMALITER.Outcome.TimingTurns',
  instant: 'DOGMALITER.Outcome.TimingInstant',
};

/**
 * How a skill finds its targets (module/rules/aim.mjs, experimental): the
 * targeted tokens; a projectile flying to a place; an area around the user;
 * an area at a place.
 */
DOGMALITER.aimModes = {
  target: { label: 'DOGMALITER.Aim.Mode.target', hint: 'DOGMALITER.Aim.ModeHint.target', icon: 'fa-solid fa-crosshairs' },
  projectile: { label: 'DOGMALITER.Aim.Mode.projectile', hint: 'DOGMALITER.Aim.ModeHint.projectile', icon: 'fa-solid fa-location-arrow' },
  self: { label: 'DOGMALITER.Aim.Mode.self', hint: 'DOGMALITER.Aim.ModeHint.self', icon: 'fa-solid fa-circle-dot' },
  point: { label: 'DOGMALITER.Aim.Mode.point', hint: 'DOGMALITER.Aim.ModeHint.point', icon: 'fa-solid fa-burst' },
  cone: { label: 'DOGMALITER.Aim.Mode.cone', hint: 'DOGMALITER.Aim.ModeHint.cone', icon: 'fa-solid fa-bullhorn' },
  slash: { label: 'DOGMALITER.Aim.Mode.slash', hint: 'DOGMALITER.Aim.ModeHint.slash', icon: 'fa-solid fa-sword' },
};

/** Whom an aimed skill hits: everyone, or only those on the other side (enemies) / the same side (allies) as the user - by their tokens' disposition. */
DOGMALITER.aimAffects = {
  all: 'DOGMALITER.Aim.Affects.all',
  enemies: 'DOGMALITER.Aim.Affects.enemies',
  allies: 'DOGMALITER.Aim.Affects.allies',
};

/** A skill's look (module/rules/fx.mjs): the ready ones, a fantasy set. */
DOGMALITER.fxPresets = {
  none: { label: 'DOGMALITER.Fx.Preset.none', icon: 'fa-solid fa-ban' },
  default: { label: 'DOGMALITER.Fx.Preset.default', icon: 'fa-solid fa-circle' },
  fireball: { label: 'DOGMALITER.Fx.Preset.fireball', icon: 'fa-solid fa-fire' },
  frost: { label: 'DOGMALITER.Fx.Preset.frost', icon: 'fa-solid fa-snowflake' },
  lightning: { label: 'DOGMALITER.Fx.Preset.lightning', icon: 'fa-solid fa-bolt' },
  arcane: { label: 'DOGMALITER.Fx.Preset.arcane', icon: 'fa-solid fa-hat-wizard' },
  arrow: { label: 'DOGMALITER.Fx.Preset.arrow', icon: 'fa-solid fa-location-arrow' },
  poison: { label: 'DOGMALITER.Fx.Preset.poison', icon: 'fa-solid fa-skull-crossbones' },
  holy: { label: 'DOGMALITER.Fx.Preset.holy', icon: 'fa-solid fa-sun' },
  shadow: { label: 'DOGMALITER.Fx.Preset.shadow', icon: 'fa-solid fa-moon' },
  heal: { label: 'DOGMALITER.Fx.Preset.heal', icon: 'fa-solid fa-heart' },
  blades: { label: 'DOGMALITER.Fx.Preset.blades', icon: 'fa-solid fa-swords' },
};

/** What flies, what it leaves, what bursts (module/rules/fx.mjs). */
DOGMALITER.fxHeads = {
  orb: 'DOGMALITER.Fx.Head.orb',
  shard: 'DOGMALITER.Fx.Head.shard',
  arrow: 'DOGMALITER.Fx.Head.arrow',
  bolt: 'DOGMALITER.Fx.Head.bolt',
  star: 'DOGMALITER.Fx.Head.star',
  none: 'DOGMALITER.Fx.Head.none',
};
DOGMALITER.fxTrails = {
  glow: 'DOGMALITER.Fx.Trail.glow',
  sparks: 'DOGMALITER.Fx.Trail.sparks',
  embers: 'DOGMALITER.Fx.Trail.embers',
  smoke: 'DOGMALITER.Fx.Trail.smoke',
  frost: 'DOGMALITER.Fx.Trail.frost',
  none: 'DOGMALITER.Fx.Trail.none',
};
DOGMALITER.fxBursts = {
  flash: 'DOGMALITER.Fx.Burst.flash',
  ring: 'DOGMALITER.Fx.Burst.ring',
  explosion: 'DOGMALITER.Fx.Burst.explosion',
  nova: 'DOGMALITER.Fx.Burst.nova',
  mist: 'DOGMALITER.Fx.Burst.mist',
  sparkle: 'DOGMALITER.Fx.Burst.sparkle',
  radiance: 'DOGMALITER.Fx.Burst.radiance',
  slashes: 'DOGMALITER.Fx.Burst.slashes',
  none: 'DOGMALITER.Fx.Burst.none',
};

/** Has the effect (at least N stacks of it), or has none of it. */
DOGMALITER.conditionOps = {
  has: 'DOGMALITER.Condition.OpHas',
  lacks: 'DOGMALITER.Condition.OpLacks',
};

/**
 * A stacking effect put on again (module/rules/outcomes.mjs): its turns start
 * over at the full duration, or the full duration is added to what is left.
 */
DOGMALITER.stackExtend = {
  reset: 'DOGMALITER.Outcome.ExtendReset',
  add: 'DOGMALITER.Outcome.ExtendAdd',
};

/** How a skill's requirement compares the attribute with its number. */
DOGMALITER.requirementOps = {
  '>=': '≥',
  '>': '>',
  '<=': '≤',
  '<': '<',
  '=': '=',
  '!=': '≠',
};

/**
 * The attributes a new actor starts with. Only the first value: the GM
 * changes the list on the GM panel (the `defaultAttributes` setting).
 * `group`: where the sheet's Attributes page puts it (by name) - see
 * `attributeGroups`.
 */
DOGMALITER.defaultAttributes = [
  { name: 'Сила', value: '0', max: '', group: 'main' },
  { name: 'Ловкость', value: '0', max: '', group: 'main' },
  { name: 'Интеллект', value: '0', max: '', group: 'main' },
  { name: 'Выносливость', value: '0', max: '', group: 'main' },
  { name: 'Заметность', value: '0', max: '' },
  { name: 'Ударная сила', value: '0', max: '', group: 'attack' },
  { name: 'Фехтование', value: '0', max: '', group: 'attack' },
  { name: 'Владение', value: '0', max: '', group: 'attack' },
  { name: 'Меткость', value: '0', max: '', group: 'attack' },
  { name: 'Рукопашный бой', value: '0', max: '', group: 'attack' },
  { name: 'Класс брони', value: '0', max: '' },
  { name: 'Очки движения', value: '0', max: '' },
  { name: 'Время путешествия', value: '0', max: '' },
  { name: 'Регенерация', value: '0', max: '' },
  { name: 'Шанс крита', value: '20', max: '' },
  { name: 'Атака', value: '2', max: '2', group: 'combat' },
  { name: 'Блок', value: '2', max: '2', group: 'combat' },
  { name: 'Уворот', value: '2', max: '2', group: 'combat' },
];

/**
 * What a sound binding can be tied to (module/audio/triggers.mjs). `filter`
 * is the label of the binding's "which one" field, for triggers that have
 * one: the attribute, the attack type, the character. Empty there = any.
 */
DOGMALITER.triggers = {
  manual: { label: 'DOGMALITER.Trigger.manual', filter: 'DOGMALITER.Trigger.FilterButton' },
  statRoll: { label: 'DOGMALITER.Trigger.statRoll', filter: 'DOGMALITER.Trigger.FilterAttribute' },
  nat20: { label: 'DOGMALITER.Trigger.nat20', filter: 'DOGMALITER.Trigger.FilterAttribute' },
  nat1: { label: 'DOGMALITER.Trigger.nat1', filter: 'DOGMALITER.Trigger.FilterAttribute' },
  attack: { label: 'DOGMALITER.Trigger.attack', filter: 'DOGMALITER.Trigger.FilterAttack' },
  attackMiss: { label: 'DOGMALITER.Trigger.attackMiss', filter: 'DOGMALITER.Trigger.FilterAttack' },
  attackNear: { label: 'DOGMALITER.Trigger.attackNear', filter: 'DOGMALITER.Trigger.FilterAttack' },
  attackMid: { label: 'DOGMALITER.Trigger.attackMid', filter: 'DOGMALITER.Trigger.FilterAttack' },
  attackHit: { label: 'DOGMALITER.Trigger.attackHit', filter: 'DOGMALITER.Trigger.FilterAttack' },
  crit: { label: 'DOGMALITER.Trigger.crit', filter: 'DOGMALITER.Trigger.FilterAttack' },
  block: { label: 'DOGMALITER.Trigger.block', filter: 'DOGMALITER.Trigger.FilterActor' },
  dodge: { label: 'DOGMALITER.Trigger.dodge', filter: 'DOGMALITER.Trigger.FilterActor' },
  skill: { label: 'DOGMALITER.Trigger.skill', filter: 'DOGMALITER.Trigger.FilterSkill' },
  talent: { label: 'DOGMALITER.Trigger.talent', filter: 'DOGMALITER.Trigger.FilterTalent' },
  combatStart: { label: 'DOGMALITER.Trigger.combatStart' },
  combatTurn: { label: 'DOGMALITER.Trigger.combatTurn', filter: 'DOGMALITER.Trigger.FilterActor' },
  combatEnd: { label: 'DOGMALITER.Trigger.combatEnd' },
  custom: { label: 'DOGMALITER.Trigger.custom', filter: 'DOGMALITER.Trigger.FilterName' },
};

/** Who hears a binding's sound. */
DOGMALITER.audiences = {
  all: 'DOGMALITER.Audience.all',
  self: 'DOGMALITER.Audience.self',
  gm: 'DOGMALITER.Audience.gm',
};
