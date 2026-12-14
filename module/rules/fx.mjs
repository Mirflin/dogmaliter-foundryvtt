/**
 * A skill's look when used (`system.fx`): what flies from the user's token
 * (its head and the trail it leaves) and what bursts where it lands - drawn
 * on the canvas for everyone (module/canvas/skill-fx.mjs).
 *
 *   {preset, color, glow, additive,
 *    head, headImg, headSize, speed,
 *    trail, trailImg,
 *    burst, burstImg, burstSize, duration}
 *
 *   preset     the preset it was made from (FX_PRESETS), `custom` once changed,
 *              `none`: nothing is shown
 *   color      the main colour; `glow` the bright one (the core, sparks)
 *   additive   light adds up (fire, magic); off: plain paint (shadow, smoke)
 *   head       what flies: orb, shard, arrow, bolt (lightning from the
 *              user to it), star, none; `headImg` a picture / GIF / video
 *              instead, turned along the flight; `headSize` ×, `speed` ×
 *   trail      what it leaves: glow, sparks, embers, smoke, frost, none;
 *              `trailImg` a picture / GIF / video left along the way
 *   burst      where it lands: flash, ring, explosion, nova, mist, sparkle,
 *              radiance, slashes (cuts across the one hit), none; `burstImg` a picture / GIF / video there
 *              (the size of the area, or of `burstSize` × a cell);
 *              `duration` × how long it lasts
 *
 * An aimed skill with no look of its own (made before looks) has the
 * default; an ordinary one, none.
 */

/** Every field of a look, as the default preset has it. */
const BASE = {
  color: '#ff7a1a',
  glow: '#ffe0b0',
  additive: true,
  head: 'orb',
  headImg: '',
  headSize: 1,
  speed: 1,
  trail: 'glow',
  trailImg: '',
  burst: 'ring',
  burstImg: '',
  burstSize: 1,
  duration: 1,
};

/** The ready looks - a fantasy set; the labels and icons are in CONFIG.DOGMALITER.fxPresets. */
export const FX_PRESETS = {
  none: {},
  default: { ...BASE },
  fireball: { ...BASE, color: '#ff4a12', glow: '#ffd36b', head: 'orb', headSize: 1.35, speed: 0.85, trail: 'embers', burst: 'explosion', duration: 1.1 },
  frost: { ...BASE, color: '#43b4ff', glow: '#eafaff', head: 'shard', headSize: 1.1, speed: 1.3, trail: 'frost', burst: 'nova' },
  lightning: { ...BASE, color: '#6f9dff', glow: '#ffffff', head: 'bolt', headSize: 1, speed: 3, trail: 'none', burst: 'flash', duration: 0.7 },
  arcane: { ...BASE, color: '#a24dff', glow: '#f3d9ff', head: 'star', headSize: 1.1, speed: 1, trail: 'glow', burst: 'ring', duration: 1 },
  arrow: { ...BASE, color: '#a8834f', glow: '#f3e6cc', additive: false, head: 'arrow', headSize: 1, speed: 2, trail: 'glow', burst: 'flash', burstSize: 0.5, duration: 0.6 },
  poison: { ...BASE, color: '#58b82a', glow: '#d6ff8c', head: 'orb', headSize: 1, speed: 0.8, trail: 'smoke', burst: 'mist', duration: 1.5 },
  holy: { ...BASE, color: '#ffcf40', glow: '#fffbea', head: 'star', headSize: 1.2, speed: 1.1, trail: 'sparks', burst: 'radiance', duration: 1.2 },
  shadow: { ...BASE, color: '#2a1140', glow: '#9a6cff', additive: false, head: 'orb', headSize: 1.2, speed: 0.9, trail: 'smoke', burst: 'mist', duration: 1.3 },
  heal: { ...BASE, color: '#33d17a', glow: '#eafff2', head: 'none', headSize: 1, speed: 1.2, trail: 'sparks', burst: 'sparkle', duration: 1.3 },
  blades: { ...BASE, color: '#3aa8f0', glow: '#ffffff', additive: false, head: 'none', headSize: 1, speed: 3, trail: 'sparks', burst: 'slashes', burstSize: 1.2, duration: 1.2 },
};

const HEADS = ['orb', 'shard', 'arrow', 'bolt', 'star', 'none'];
const TRAILS = ['glow', 'sparks', 'embers', 'smoke', 'frost', 'none'];
const BURSTS = ['flash', 'ring', 'explosion', 'nova', 'mist', 'sparkle', 'radiance', 'slashes', 'none'];
export const FX_HEADS = HEADS;
export const FX_TRAILS = TRAILS;
export const FX_BURSTS = BURSTS;

const color = (value, fallback) => (/^#[0-9a-f]{6}$/i.test(String(value ?? '')) ? String(value).toLowerCase() : fallback);
const times = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.clamp(Math.round(n * 20) / 20, 0.25, 4) : fallback;
};
const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);
const path = (value) => String(value ?? '').trim();

/**
 * A look, cleaned: its preset's fields where it has none of its own.
 * @param {object} fx
 * @param {boolean} aimed   the skill is aimed: no preset at all means the default (else none)
 */
export function cleanFx(fx = {}, aimed = false) {
  const known = fx?.preset === 'custom' || fx?.preset in FX_PRESETS;
  const preset = known ? fx.preset : aimed ? 'default' : 'none';
  const base = FX_PRESETS[preset] && preset !== 'none' ? FX_PRESETS[preset] : BASE;
  return {
    preset,
    color: color(fx?.color, base.color),
    glow: color(fx?.glow, base.glow),
    additive: typeof fx?.additive === 'boolean' ? fx.additive : base.additive,
    head: oneOf(fx?.head, HEADS, base.head),
    headImg: path(fx?.headImg ?? base.headImg),
    headSize: times(fx?.headSize, base.headSize),
    speed: times(fx?.speed, base.speed),
    trail: oneOf(fx?.trail, TRAILS, base.trail),
    trailImg: path(fx?.trailImg ?? base.trailImg),
    burst: oneOf(fx?.burst, BURSTS, base.burst),
    burstImg: path(fx?.burstImg ?? base.burstImg),
    burstSize: times(fx?.burstSize, base.burstSize),
    duration: times(fx?.duration, base.duration),
  };
}

/** A preset's look, ready to edit. */
export function presetFx(preset) {
  if (preset === 'none') return { ...cleanFx({}, false), preset: 'none' };
  return cleanFx({ ...(FX_PRESETS[preset] ?? BASE), preset: preset in FX_PRESETS ? preset : 'default' }, true);
}

/** The skill's look (none if it has none). */
export function fxOf(skill) {
  return cleanFx(skill?.system?.fx ?? {}, String(skill?.system?.aim?.mode ?? 'target') !== 'target');
}

/** Does using the skill show anything? */
export function hasFx(skill) {
  return fxOf(skill).preset !== 'none';
}

/** "Огненный шар", "Свой" - the look's name, or '' with none. */
export function fxLabel(skill) {
  const fx = fxOf(skill);
  if (fx.preset === 'none') return '';
  if (fx.preset === 'custom') return game.i18n.localize('DOGMALITER.Fx.Custom');
  return game.i18n.localize(CONFIG.DOGMALITER.fxPresets[fx.preset]?.label ?? 'DOGMALITER.Fx.Custom');
}
