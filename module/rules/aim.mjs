/**
 * Aiming a skill (experimental): `system.aim` of a skill - how its targets
 * are found when it is used.
 *
 *   {mode, range, radius, width, pierce, stopOnHit, includeSelf, affects, walls, move, angle, swings, color}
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
 *         `cone`        everyone in a cone from the user's token towards
 *                       where the user points: `radius` cells long, `angle`
 *                       degrees wide
 *         `slash`       a swing (cuts) in front of the user's token, towards
 *                       where the user points: everyone within `radius`
 *                       cells (its reach) and `angle` degrees; `swings` -
 *                       how many cuts are seen (1-5; each bursts on whoever
 *                       it hits, the outcomes still apply once)
 *   range        how far the place may be, in cells from the user's token (0: no limit)
 *   includeSelf  an area also catches the user (else never)
 *   affects      whom it hits: `all`, `enemies` (tokens of another
 *                disposition than the user's), `allies` (the same one)
 *   walls        it flies no further than the first wall in the way (a
 *                cone or a swing: does not reach behind a wall)
 *   move         (what flies: a projectile, a beam, an area at a place) the
 *                user's token blinks to where it ends: the end of the beam,
 *                just before the token a projectile stopped at, the area's
 *                middle - into the nearest free cell before that on the
 *                line (no other token there, no wall in between when it
 *                minds walls); none free: it stays. Out of combat too.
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
export const AIM_DEFAULTS = { mode: 'target', range: 0, radius: 2, width: 0.5, pierce: false, stopOnHit: true, includeSelf: false, affects: 'all', walls: true, move: false, angle: 90, swings: 1, color: '' };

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
    move: !!aim?.move,
    angle: Math.clamp(Math.round(num(aim?.angle, AIM_DEFAULTS.angle)), 10, 360),
    swings: Math.clamp(Math.round(num(aim?.swings, 1)), 1, 5),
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

/** Is the aim a cone or a swing - a sector of a circle around the user's token? */
export const isSector = (aim) => aim.mode === 'cone' || aim.mode === 'slash';

/** What a cone and a swing start with (the editor, on switching to one). */
export const SECTOR_DEFAULTS = { cone: { radius: 4, angle: 60 }, slash: { radius: 1.5, angle: 120 } };

/** Does the aim fly from the user's token (and so meet walls)? */
export const flies = (aim) => aim.mode === 'projectile' || aim.mode === 'point';

/** Does using the skill move the user's token to where it ends? */
export const moves = (aim) => !!aim.move && flies(aim);

/** "Снаряд · дальность 6 кл.", "Область вокруг себя · радиус 2 кл." - or '' for an ordinary skill. */
export function aimLabel(skill) {
  const aim = aimOf(skill);
  if (aim.mode === 'target') return '';
  const parts = [game.i18n.localize(aim.mode === 'projectile' && aim.pierce ? 'DOGMALITER.Aim.Beam' : CONFIG.DOGMALITER.aimModes[aim.mode].label)];
  if (aim.mode === 'projectile' && aim.pierce) parts.push(game.i18n.format('DOGMALITER.Aim.WidthShort', { cells: aim.width }));
  if (hasArea(aim)) parts.push(game.i18n.format('DOGMALITER.Aim.RadiusShort', { cells: aim.radius }));
  if (aim.mode === 'slash' && aim.swings > 1) parts.push(game.i18n.format('DOGMALITER.Aim.SwingsShort', { count: aim.swings }));
  if (isSector(aim)) {
    parts.push(`${aim.angle}°`);
    parts.push(game.i18n.format(aim.mode === 'cone' ? 'DOGMALITER.Aim.LengthShort' : 'DOGMALITER.Aim.ReachShort', { cells: aim.radius }));
  }
  if (moves(aim)) parts.push(game.i18n.localize('DOGMALITER.Aim.MoveShort'));
  if (aim.affects !== 'all') parts.push(game.i18n.localize(`DOGMALITER.Aim.AffectsShort.${aim.affects}`));
  if (aim.mode !== 'self' && !isSector(aim)) parts.push(aim.range ? game.i18n.format('DOGMALITER.Aim.RangeShort', { cells: aim.range }) : game.i18n.localize('DOGMALITER.Aim.RangeAny'));
  return parts.join(' · ');
}
