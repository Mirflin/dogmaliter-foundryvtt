/**
 * Aiming a skill (experimental): `system.aim` of a skill - how its targets
 * are found when it is used.
 *
 *   {mode, range, radius, width, pierce, stopOnHit, includeSelf, affects, walls, color}
 *
 *   mode  `target`      the user's targeted tokens, as always (the default)
 *         `projectile`  the user points at a place; the skill flies there in
 *                       a line from their token and hits the first token it
 *                       touches (`width`: how wide it is, in grid cells); with
 *                       `pierce` it is a beam: it hits everyone its width
 *                       touches along the way
 *         `self`        everyone within `radius` cells of the user's token
 *         `point`       everyone within `radius` cells of a place the user
 *                       points at; with `stopOnHit` it flies there and
 *                       bursts at the first token it touches on the way
 *   range        how far the place may be, in cells from the user's token (0: no limit)
 *   includeSelf  an area also catches the user (else never)
 *   affects      whom it hits: `all`, `enemies` (tokens of another
 *                disposition than the user's), `allies` (the same one)
 *   walls        it flies no further than the first wall in the way
 *   color        the aim and the flight's colour ('' : the default)
 *
 * Whoever is hit plays the part of the targets: the outcomes "on targets",
 * the conditions on targets (one who does not meet them is not affected),
 * "max targets" (the nearest ones). Nobody hit is a miss: the skill is still
 * used. The aim itself, on the canvas: module/canvas/skill-aim.mjs.
 */

/** The default colour of the aim and the flight. */
export const AIM_COLOR = '#ff7a1a';

/** What a skill with no aim has. */
export const AIM_DEFAULTS = { mode: 'target', range: 0, radius: 2, width: 0.5, pierce: false, stopOnHit: true, includeSelf: false, affects: 'all', walls: true, color: '' };

const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};
const half = (value) => Math.round(value * 2) / 2;

/** An aim's fields, cleaned. */
export function cleanAim(aim = {}) {
  const mode = aim?.mode in CONFIG.DOGMALITER.aimModes ? aim.mode : 'target';
  return {
    mode,
    range: Math.max(0, half(num(aim?.range, 0))),
    radius: Math.clamp(half(num(aim?.radius, AIM_DEFAULTS.radius)), 0.5, 100),
    width: Math.clamp(half(num(aim?.width, AIM_DEFAULTS.width)), 0, 10),
    pierce: !!aim?.pierce,
    stopOnHit: aim?.stopOnHit !== false,
    includeSelf: !!aim?.includeSelf,
    affects: aim?.affects in CONFIG.DOGMALITER.aimAffects ? aim.affects : 'all',
    walls: aim?.walls !== false,
    color: /^#[0-9a-f]{6}$/i.test(String(aim?.color ?? '')) ? aim.color : '',
  };
}

/** The skill's aim, cleaned. */
export function aimOf(skill) {
  return cleanAim(skill?.system?.aim ?? {});
}

/** Is the skill aimed on the canvas (not at the targeted tokens)? */
export function isAimed(skill) {
  return aimOf(skill).mode !== 'target';
}

/** Does the aim hit an area (and so have a radius)? */
export const hasArea = (aim) => aim.mode === 'self' || aim.mode === 'point';

/** Does the aim fly from the user's token (and so meet walls)? */
export const flies = (aim) => aim.mode === 'projectile' || aim.mode === 'point';

/** "Снаряд · дальность 6 кл.", "Область вокруг себя · радиус 2 кл." - or '' for an ordinary skill. */
export function aimLabel(skill) {
  const aim = aimOf(skill);
  if (aim.mode === 'target') return '';
  const parts = [game.i18n.localize(aim.mode === 'projectile' && aim.pierce ? 'DOGMALITER.Aim.Beam' : CONFIG.DOGMALITER.aimModes[aim.mode].label)];
  if (aim.mode === 'projectile' && aim.pierce) parts.push(game.i18n.format('DOGMALITER.Aim.WidthShort', { cells: aim.width }));
  if (hasArea(aim)) parts.push(game.i18n.format('DOGMALITER.Aim.RadiusShort', { cells: aim.radius }));
  if (aim.affects !== 'all') parts.push(game.i18n.localize(`DOGMALITER.Aim.AffectsShort.${aim.affects}`));
  if (aim.mode !== 'self') parts.push(aim.range ? game.i18n.format('DOGMALITER.Aim.RangeShort', { cells: aim.range }) : game.i18n.localize('DOGMALITER.Aim.RangeAny'));
  return parts.join(' · ');
}
