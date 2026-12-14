/**
 * Aiming a skill on the canvas (experimental; module/rules/aim.mjs).
 *
 * `aimSkill(actor, item)` - the user points where the skill goes: from their
 * token (the controlled one of that actor, else its first on the scene) a
 * line to the cursor (a projectile, or what flies to a place) and the area
 * there (or around the token); the range as a faint ring; the tokens it would
 * hit ringed in its colour, and how many at the cursor. Left click (or Enter)
 * lets it go, Esc (or right click) gives up - resolving the hits, or null.
 * The map is not touched meanwhile: clicks on it go to the aim, not to the
 * tokens; the mouse wheel still zooms.
 *
 * What it looks like when it goes: module/canvas/skill-fx.mjs.
 *
 * Hits: a projectile hits the first token its line (with its width) touches
 * - a beam (`pierce`), every one; an area, every token it touches; a cone or
 * a swing, every token its sector (towards the cursor) touches - with
 * `walls`, not one behind a wall. The
 * user's own token never (an area: unless `includeSelf`). With `affects`
 * only the enemies (another disposition than the user's token) or the
 * allies (the same). Hidden tokens only for the GM; a player only hits what
 * they can see. With `walls`, nothing flies through a wall. The skill's "max
 * targets": the nearest that many.
 *
 * A skill that moves the user (`move`): where their token lands is worked
 * out with the hits (`shot.landing`: `{x, y}` its new top-left, `center`,
 * `cells` from where it stands - or null) and shown as its outline; going
 * back along the line from the end, the first place the token fits snapped
 * to the grid, with no other token there and, with `walls`, no wall between.
 */

import { AIM_COLOR, aimOf, flies, hasArea, isSector, moves } from '../rules/aim.mjs';
import { maxTargets } from '../rules/outcomes.mjs';
import { fxOf } from '../rules/fx.mjs';
import { sectorPoints } from './skill-fx.mjs';

/** The colour as a number for PIXI. */
const colorOf = (aim) => Number.parseInt((aim.color || AIM_COLOR).slice(1), 16);

/** The actor's token to aim from: the controlled one, else its first on the scene. */
export function casterToken(actor) {
  if (!canvas?.ready || !actor) return null;
  const controlled = canvas.tokens.controlled.find((token) => token.actor?.uuid === actor.uuid);
  return controlled ?? actor.getActiveTokens?.(false, false)?.[0] ?? null;
}

/**
 * The tokens that can be hit: on the canvas, with an actor, seen by this
 * user - and, with `affects`, on the other side from the user (enemies) or
 * on the same (allies), by their disposition.
 */
function candidates(caster, affects = 'all') {
  const side = caster?.document?.disposition;
  return canvas.tokens.placeables.filter((token) => {
    if (!token.actor || !(game.user.isGM || (!token.document.hidden && token.visible))) return false;
    if (affects === 'all' || token === caster) return true;
    const same = token.document.disposition === side;
    return affects === 'allies' ? same : !same;
  });
}

/** A token's size for being hit by a line: a circle a little inside its square. */
const bodyRadius = (token) => (Math.min(token.w, token.h) / 2) * 0.85;

/** The point on segment a-b closest to p, and where along it (0..1). */
function closestOnSegment(a, b, p) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length ? Math.clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / length, 0, 1) : 0;
  return { t, x: a.x + t * dx, y: a.y + t * dy };
}

/** Tokens a line from a to b touches (`width` px wide), nearest first: `[{token, t, point}]`. */
function hitsOnLine(a, b, width, skip, pool) {
  const hits = [];
  for (const token of pool) {
    if (token === skip) continue;
    const center = token.center;
    const near = closestOnSegment(a, b, center);
    if (Math.hypot(center.x - near.x, center.y - near.y) <= bodyRadius(token) + width / 2) hits.push({ token, t: near.t, point: { x: near.x, y: near.y } });
  }
  return hits.sort((x, y) => x.t - y.t);
}

/** Tokens a circle touches (a little inside their square), nearest first. */
function hitsInCircle(center, radius, skip, pool) {
  const hits = [];
  for (const token of pool) {
    if (token === skip) continue;
    const inset = Math.min(token.w, token.h) * 0.15;
    const left = token.x + inset;
    const top = token.y + inset;
    const right = token.x + token.w - inset;
    const bottom = token.y + token.h - inset;
    const dx = Math.max(left - center.x, 0, center.x - right);
    const dy = Math.max(top - center.y, 0, center.y - bottom);
    if (Math.hypot(dx, dy) <= radius) hits.push({ token, d: Math.hypot(token.center.x - center.x, token.center.y - center.y) });
  }
  return hits.sort((x, y) => x.d - y.d).map((hit) => hit.token);
}

/** An angle brought into -PI..PI. */
const turn = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

/**
 * Tokens a sector touches - from `origin`, `radius` px long, centred on
 * `dir`, `spread` radians wide (a token counts by a circle a little inside
 * its square) - nearest first; with `walls`, none behind a wall.
 */
function hitsInSector(origin, radius, dir, spread, skip, pool, blocked) {
  const hits = [];
  for (const token of pool) {
    if (token === skip) continue;
    const center = token.center;
    const d = Math.hypot(center.x - origin.x, center.y - origin.y);
    const body = bodyRadius(token);
    if (d > radius + body) continue;
    // Right next to the user: always in; else its angle, widened by its size.
    if (d > body) {
      const off = Math.abs(turn(Math.atan2(center.y - origin.y, center.x - origin.x) - dir));
      if (off > spread / 2 + Math.asin(Math.min(1, body / d))) continue;
    }
    if (blocked?.(origin, center)) continue;
    hits.push({ token, d });
  }
  return hits.sort((a, b) => a.d - b.d).map((hit) => hit.token);
}

/** Where something flying from a to b stops at the first wall (or b). */
function wallStop(a, b) {
  try {
    const backend = CONFIG.Canvas.polygonBackends?.move;
    const hit = backend?.testCollision?.(a, b, { type: 'move', mode: 'closest' });
    if (hit && Number.isFinite(hit.x)) return { x: hit.x, y: hit.y };
  } catch (error) {
    console.debug('DogmaLiter | aim: wall test failed', error);
  }
  return { x: b.x, y: b.y };
}

/** Is there a wall between a and b (for moving)? */
function wallBetween(a, b) {
  try {
    return !!CONFIG.Canvas.polygonBackends?.move?.testCollision?.(a, b, { type: 'move', mode: 'any' });
  } catch (error) {
    console.debug('DogmaLiter | aim: wall test failed', error);
    return false;
  }
}

/** Would the user's token at top-left `pos` overlap another token? */
function occupied(caster, pos) {
  const pad = 2;
  const left = pos.x + pad;
  const top = pos.y + pad;
  const right = pos.x + caster.w - pad;
  const bottom = pos.y + caster.h - pad;
  return canvas.tokens.placeables.some((token) => {
    if (token === caster) return false;
    const { x, y } = token.document;
    return x < right && x + token.w > left && y < bottom && y + token.h > top;
  });
}

/**
 * Where the user's token lands for a shot ending at `end`: going back from
 * there to the token, the first place (snapped to the grid) it fits.
 * @returns {{x: number, y: number, center: {x, y}, cells: number}|null}  null: nowhere (or where it stands)
 */
function landing(aim, caster, origin, end) {
  const cell = canvas.grid.size;
  const dx = end.x - origin.x;
  const dy = end.y - origin.y;
  const length = Math.hypot(dx, dy);
  if (!length) return null;
  const step = Math.max(4, cell / 4);
  // Snapping may take it a little past the range: half a cell at most.
  const limit = aim.range ? aim.range * cell + cell / 2 : Infinity;
  const here = { x: caster.document.x, y: caster.document.y };
  const tried = new Set();
  for (let d = length; d > 0; d -= step) {
    const point = { x: origin.x + (dx * d) / length, y: origin.y + (dy * d) / length };
    const raw = { x: point.x - caster.w / 2, y: point.y - caster.h / 2 };
    const pos = caster.getSnappedPosition?.(raw) ?? raw;
    const key = `${Math.round(pos.x)},${Math.round(pos.y)}`;
    if (tried.has(key)) continue;
    tried.add(key);
    // Back where it stands: nowhere to go.
    if (Math.abs(pos.x - here.x) < 1 && Math.abs(pos.y - here.y) < 1) return null;
    const center = { x: pos.x + caster.w / 2, y: pos.y + caster.h / 2 };
    const far = Math.hypot(center.x - origin.x, center.y - origin.y);
    if (far > limit || occupied(caster, pos)) continue;
    if (aim.walls && wallBetween(origin, center)) continue;
    return { x: pos.x, y: pos.y, center, cells: Math.round((far / cell) * 10) / 10 };
  }
  return null;
}

/**
 * What the aim hits with the cursor at `cursor` - on the canvas.
 * @returns {{mode, origin, end, center, radius, width, color, tokens: Token[]}}
 *   in canvas pixels; `end` where the line stops, `center` the area's middle
 */
function solve(aim, caster, cursor, max) {
  return solveShot(aim, caster, cursor, {
    cell: canvas.grid.size,
    pool: candidates(caster, aim.affects),
    max,
    stopAt: wallStop,
    blocked: wallBetween,
    land: (origin, end) => landing(aim, caster, origin, end),
  });
}

/**
 * What the aim hits - anywhere: on the canvas, or the editor's preview
 * (module/canvas/aim-preview.mjs). `caster` and the `pool` are anything
 * with `center`, `x`, `y`, `w`, `h` (tokens, or dummies); the pool may hold
 * the caster (hit only by an area with `includeSelf`).
 * @param {object} aim      cleaned
 * @param {object} caster
 * @param {{x, y}} cursor
 * @param {object} options
 * @param {number} options.cell       a grid cell in pixels
 * @param {object[]} options.pool     who may be hit (already narrowed by `affects`)
 * @param {number} [options.max]      the skill's max targets (0: any)
 * @param {Function} [options.stopAt]   (a, b) => where a flight from a to b stops at a wall
 * @param {Function} [options.blocked]  (a, b) => is there a wall between them
 * @param {Function} [options.land]     (origin, end) => where the user lands, or null
 */
export function solveShot(aim, caster, cursor, { cell, pool, max = 0, stopAt = null, blocked = null, land = null }) {
  const origin = { x: caster.center.x, y: caster.center.y };
  const radius = aim.radius * cell;
  const width = Math.max(2, aim.width * cell);
  const shot = { mode: aim.mode, pierce: aim.mode === 'projectile' && aim.pierce, origin, end: origin, center: null, radius: hasArea(aim) ? radius : 0, width, color: aim.color || AIM_COLOR, tokens: [], hits: [] };
  const skip = aim.includeSelf ? null : caster;
  if (isSector(aim)) {
    // A cone or a swing: towards the cursor (to the right with it on the token).
    shot.dir = Math.hypot(cursor.x - origin.x, cursor.y - origin.y) > 1 ? Math.atan2(cursor.y - origin.y, cursor.x - origin.x) : 0;
    shot.spread = (aim.angle * Math.PI) / 180;
    shot.radius = radius;
    shot.swings = aim.mode === 'slash' ? aim.swings : 1;
    shot.tokens = hitsInSector(origin, radius, shot.dir, shot.spread, caster, pool, aim.walls ? blocked : null);
  } else if (aim.mode === 'self') {
    shot.center = origin;
    shot.tokens = hitsInCircle(origin, radius, skip, pool);
  } else {
    // The place pointed at - no further than the range, nor than a wall.
    let end = { x: cursor.x, y: cursor.y };
    const range = aim.range * cell;
    const distance = Math.hypot(end.x - origin.x, end.y - origin.y);
    if (range && distance > range) end = { x: origin.x + ((end.x - origin.x) / distance) * range, y: origin.y + ((end.y - origin.y) / distance) * range };
    if (aim.walls && stopAt) end = stopAt(origin, end);
    const line = aim.mode === 'projectile' || aim.stopOnHit ? hitsOnLine(origin, end, aim.mode === 'projectile' ? width : 2, caster, pool) : [];
    if (shot.pierce) {
      // A beam: all the way, through everyone it touches.
      shot.end = end;
      shot.hits = line;
    } else if (aim.mode === 'projectile') {
      shot.end = line[0] ? line[0].point : end;
      shot.hits = line.slice(0, 1);
    } else {
      shot.end = line[0] ? line[0].point : end;
      shot.center = shot.end;
      shot.tokens = hitsInCircle(shot.center, radius, skip, pool);
    }
    if (aim.mode === 'projectile') shot.tokens = shot.hits.map((hit) => hit.token);
  }
  if (max && shot.tokens.length > max) {
    shot.tokens = shot.tokens.slice(0, max);
    shot.hits = shot.hits.filter((hit) => shot.tokens.includes(hit.token));
  }
  shot.moves = moves(aim);
  shot.landing = shot.moves && land ? land(origin, shot.center ?? shot.end) : null;
  return shot;
}

/** Draw a shot's aim: on the canvas, or the editor's preview (with its own `cell`). */
export function drawAim(graphics, shot, aim, caster, cell = canvas.grid.size) {
  const color = colorOf(aim);
  graphics.clear();
  // The range: a faint ring around the token.
  if (aim.range && aim.mode !== 'self' && !isSector(aim)) {
    graphics.lineStyle(2, color, 0.35);
    graphics.drawCircle(shot.origin.x, shot.origin.y, aim.range * cell);
  }
  // The line it flies along.
  if (flies(aim)) {
    graphics.lineStyle(aim.mode === 'projectile' ? shot.width : 3, color, aim.mode === 'projectile' ? 0.3 : 0.55);
    graphics.moveTo(shot.origin.x, shot.origin.y);
    graphics.lineTo(shot.end.x, shot.end.y);
    graphics.lineStyle(0);
    graphics.beginFill(color, 0.9);
    graphics.drawCircle(shot.end.x, shot.end.y, Math.max(4, shot.width / 3));
    graphics.endFill();
  }
  // A cone or a swing.
  if (shot.spread) {
    graphics.lineStyle(3, color, 0.9);
    graphics.beginFill(color, 0.14);
    if (shot.spread >= Math.PI * 2 - 0.001) graphics.drawCircle(shot.origin.x, shot.origin.y, shot.radius);
    else graphics.drawPolygon(sectorPoints(shot.origin, shot.radius, shot.dir, shot.spread));
    graphics.endFill();
  }
  // The area.
  if (shot.center) {
    graphics.lineStyle(3, color, 0.9);
    graphics.beginFill(color, 0.14);
    graphics.drawCircle(shot.center.x, shot.center.y, shot.radius);
    graphics.endFill();
  }
  // Who it hits.
  for (const token of shot.tokens) {
    graphics.lineStyle(4, color, 1);
    graphics.drawCircle(token.center.x, token.center.y, Math.max(token.w, token.h) / 2 + 4);
  }
  // The user's token.
  graphics.lineStyle(2, 0xffffff, 0.6);
  graphics.drawCircle(caster.center.x, caster.center.y, Math.max(caster.w, caster.h) / 2 + 2);
  // Where it lands: its outline there - or a cross at the end, with nowhere to go.
  if (shot.moves) {
    const to = shot.landing;
    if (to) {
      graphics.lineStyle(3, 0xffffff, 0.9);
      graphics.beginFill(color, 0.22);
      graphics.drawRoundedRect(to.x + 3, to.y + 3, caster.w - 6, caster.h - 6, Math.min(caster.w, caster.h) / 6);
      graphics.endFill();
      graphics.lineStyle(2, 0xffffff, 0.45);
      graphics.moveTo(caster.center.x, caster.center.y);
      graphics.lineTo(to.center.x, to.center.y);
    } else {
      const at = shot.center ?? shot.end;
      const size = cell * 0.2;
      graphics.lineStyle(4, 0xffffff, 0.85);
      graphics.moveTo(at.x - size, at.y - size).lineTo(at.x + size, at.y + size);
      graphics.moveTo(at.x + size, at.y - size).lineTo(at.x - size, at.y + size);
    }
    graphics.lineStyle(0);
  }
}

/** The words at the cursor: how many it hits, and how to let go or give up. */
function hintText(shot) {
  const lines = [game.i18n.format('DOGMALITER.Aim.Hits', { count: shot.tokens.length })];
  if (shot.moves) lines.push(shot.landing ? game.i18n.format('DOGMALITER.Aim.MoveTo', { cells: shot.landing.cells }) : game.i18n.localize('DOGMALITER.Aim.MoveNowhere'));
  lines.push(game.i18n.localize('DOGMALITER.Aim.Controls'));
  return lines.join('\n');
}

/** The aim with no colour of its own takes its look's (its glow, for a dark one). */
export function withLookColor(aim, look) {
  if (!aim.color && look && look.preset !== 'none') return { ...aim, color: look.additive ? look.color : look.glow };
  return aim;
}

let aiming = null;

/**
 * Aim the skill: resolves the shot when the user lets it go, null when they
 * give up (or there is nothing to aim from).
 * @param {Actor} actor
 * @param {Item} item
 * @returns {Promise<object|null>}
 */
export function aimSkill(actor, item) {
  const aim = withLookColor(aimOf(item), fxOf(item));
  const caster = casterToken(actor);
  if (!caster) {
    ui.notifications.warn(game.i18n.format('DOGMALITER.Aim.NoToken', { name: item.name }));
    return Promise.resolve(null);
  }
  // One aim at a time: a new one gives up the old.
  aiming?.cancel();
  const max = maxTargets(item);
  return new Promise((resolve) => {
    const layer = canvas.controls ?? canvas.interface ?? canvas.stage;
    const container = new PIXI.Container();
    container.eventMode = 'none';
    const graphics = new PIXI.Graphics();
    const label = new PIXI.Text('', {
      fontFamily: 'Signika, sans-serif',
      fontSize: 15,
      fill: 0xffffff,
      stroke: 0x000000,
      strokeThickness: 4,
      lineJoin: 'round',
      align: 'left',
    });
    container.addChild(graphics, label);
    layer.addChild(container);
    const view = canvas.app.view;
    let cursor = canvas.mousePosition ? { x: canvas.mousePosition.x, y: canvas.mousePosition.y } : { ...caster.center };
    let shot = solve(aim, caster, cursor, max);
    let frame = null;
    const redraw = () => {
      frame = null;
      if (!caster.center) return;
      shot = solve(aim, caster, cursor, max);
      drawAim(graphics, shot, aim, caster);
      const scale = 1 / (canvas.stage.scale.x || 1);
      label.scale.set(scale);
      label.text = hintText(shot);
      label.position.set(cursor.x + 18 * scale, cursor.y + 14 * scale);
    };
    redraw();

    const onBoard = (event) => event.target === view;
    const stop = (event) => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
    };
    const onMove = (event) => {
      const rect = view.getBoundingClientRect();
      cursor = canvas.canvasCoordinatesFromClient({ x: event.clientX - rect.left, y: event.clientY - rect.top });
      if (!frame) frame = requestAnimationFrame(redraw);
    };
    const onDown = (event) => {
      if (!onBoard(event)) return;
      stop(event);
      if (event.button === 0) finish(true);
      else if (event.button === 2) finish(false);
    };
    // The rest of a click on the map: not for the tokens.
    const swallow = (event) => {
      if (onBoard(event)) stop(event);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') {
        stop(event);
        finish(false);
      } else if (event.key === 'Enter') {
        stop(event);
        finish(true);
      }
    };
    const swallowed = ['pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu'];
    const teardown = Hooks.on('canvasTearDown', () => finish(false));
    function finish(go) {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      for (const type of swallowed) window.removeEventListener(type, swallow, true);
      Hooks.off('canvasTearDown', teardown);
      if (frame) cancelAnimationFrame(frame);
      container.destroy({ children: true });
      aiming = null;
      if (!go) return resolve(null);
      shot = solve(aim, caster, cursor, max);
      resolve({ ...shot, caster, scene: canvas.scene?.id ?? null });
    }
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    for (const type of swallowed) window.addEventListener(type, swallow, true);
    aiming = { cancel: () => finish(false) };
  });
}
