/**
 * The skill editor's aim preview (the Aiming section): a little board like
 * the look's preview - the user (light), enemies (red) and allies (blue) -
 * with the aim drawn just as it is on the canvas (module/canvas/skill-aim.mjs),
 * following a cursor that moves by itself and ringing whoever it would hit.
 * At each stop the skill goes: the aim goes away, the look plays
 * (module/canvas/skill-fx.mjs), a skill that moves the user blinks them
 * there; then on to the next place, over and over.
 *
 * The board is scaled to the aim: a cell is as big as lets the whole of it
 * (its range, its area, its cone) be seen.
 */

import { cleanAim, isSector } from '../rules/aim.mjs';
import { drawAim, solveShot, withLookColor } from './skill-aim.mjs';
import { flightDuration, runFx, shotFxData } from './skill-fx.mjs';

const W = 520;
const H = 220;
/** How long the cursor takes to the next place, and how long it stays there. */
const MOVE = 1300;
const HOLD = 1500;

const ENEMY = 0xc8463f;
const ALLY = 0x4f9fd8;

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const lerp = (a, b, t) => a + (b - a) * t;

/** A dummy (or the user): what solveShot and drawAim need of a token. */
function body(x, y, size, side) {
  return { x: x - size / 2, y: y - size / 2, w: size, h: size, center: { x, y }, side };
}

export class AimPreview {
  constructor() {
    this.app = new PIXI.Application({
      width: W,
      height: H,
      backgroundAlpha: 0,
      antialias: true,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
    });
    this.board = new PIXI.Graphics();
    this.aimLayer = new PIXI.Graphics();
    this.fxLayer = new PIXI.Container();
    this.marks = new PIXI.Graphics();
    this.label = new PIXI.Text('', {
      fontFamily: 'Signika, sans-serif',
      fontSize: 12,
      fill: 0xffffff,
      stroke: 0x000000,
      strokeThickness: 3,
      lineJoin: 'round',
    });
    this.app.stage.addChild(this.board, this.aimLayer, this.fxLayer, this.marks, this.label);
    this.aim = null;
    this.fx = null;
    this.max = 0;
    this.key = '';
    this.time = 0;
    this.run = null;
    this.tick = () => this.#step(this.app.ticker.deltaMS);
    this.app.ticker.add(this.tick);
  }

  /** Put the stage into an element (again, after a redraw). */
  mount(element) {
    if (element && this.app.view.parentElement !== element) element.replaceChildren(this.app.view);
  }

  /**
   * Show this aim with this look (and the skill's max targets). Anything about
   * the aim changed lays the board out again and starts from the first place.
   */
  show(aim, fx, max = 0) {
    const next = cleanAim(aim);
    this.fx = fx;
    this.max = Math.max(0, Number(max) || 0);
    this.aim = withLookColor(next, fx);
    const key = JSON.stringify([next, this.max]);
    if (key !== this.key) {
      this.key = key;
      this.#layout();
    }
    this.app.ticker.start();
  }

  /** Pause (the section is not shown). */
  stop() {
    this.app.ticker.stop();
  }

  destroy() {
    this.run?.stop();
    this.app.ticker.remove(this.tick);
    this.app.destroy(true, { children: true });
  }

  /* -------------------------------------------- */

  /** The cell's size, the user, the dummies and the places the cursor goes, for this aim. */
  #layout() {
    const aim = this.aim;
    const sector = isSector(aim);
    const wide = aim.mode === 'self' || aim.mode === 'slash' || (aim.mode === 'cone' && aim.angle > 180);
    // How many cells the aim needs across and down.
    let across;
    let down;
    if (aim.mode === 'projectile') [across, down] = [(aim.range || 9) + 2, 4];
    else if (aim.mode === 'point') [across, down] = [(aim.range || 6) + aim.radius + 2, Math.max(4, aim.radius * 2 + 1)];
    else if (wide) [across, down] = [aim.radius * 2 + 3, aim.radius * 2 + 1.5];
    else {
      const half = Math.min(aim.angle / 2, 90) * (Math.PI / 180);
      [across, down] = [aim.radius + 2, Math.max(3, 2 * aim.radius * Math.sin(half) + 1)];
    }
    const cell = Math.clamp(Math.min(W / across, H / down), 12, 44);
    this.cell = cell;
    const size = cell * 0.8;
    const home = wide ? { x: W / 2, y: H / 2 } : { x: Math.max(cell * 1.2, 26), y: H / 2 };
    this.home = home;
    this.caster = body(home.x, home.y, size, 'ally');

    // The dummies: across the board for what goes outwards, around the user for the rest.
    let places;
    if (wide) {
      const r = aim.radius * cell;
      places = [[0.55, 0.35, 'enemy'], [0.85, 2.6, 'enemy'], [0.7, 4.4, 'ally'], [1.5, 5.6, 'enemy'], [1.35, 1.6, 'enemy'], [0.9, -0.6, 'enemy']]
        .map(([k, a, side]) => [home.x + Math.cos(a) * r * k, home.y + Math.sin(a) * r * k, side]);
    } else {
      places = [[0.3, 0.5, 'enemy'], [0.45, 0.22, 'ally'], [0.56, 0.66, 'enemy'], [0.72, 0.4, 'enemy'], [0.86, 0.72, 'ally'], [0.9, 0.24, 'enemy']]
        .map(([fx, fy, side]) => [W * fx, H * fy, side]);
    }
    const inside = ([x, y]) => x > size / 2 && x < W - size / 2 && y > size / 2 && y < H - size / 2;
    const apart = (x, y, list) => list.every((d) => Math.hypot(d.center.x - x, d.center.y - y) > size * 1.05);
    this.dummies = [];
    for (const place of places) {
      if (!inside(place) || !apart(place[0], place[1], [this.caster, ...this.dummies])) continue;
      this.dummies.push(body(place[0], place[1], size, place[2]));
    }

    // Where the cursor goes: at the dummies, across the board, or (an area around the user) nowhere.
    if (aim.mode === 'self') this.stops = [home, home];
    else if (sector) {
      const reach = Math.max(aim.radius * cell, cell);
      this.stops = (wide ? [0, 2.3, -1.9] : [0, -0.45, 0.4]).map((a) => ({ x: home.x + Math.cos(a) * reach, y: home.y + Math.sin(a) * reach }));
    } else this.stops = [{ x: W * 0.57, y: H * 0.64 }, { x: W * 0.95, y: H * 0.44 }, { x: W * 0.78, y: H * 0.2 }];

    this.#drawBoard();
    // A look still playing cleans itself up on its next frame.
    this.run?.stop();
    this.run = null;
    this.time = 0;
    this.leg = -1;
  }

  /** The board: a faint grid and the dummies (the user is drawn each frame: they may blink). */
  #drawBoard() {
    const g = this.board;
    const cell = this.cell;
    g.clear();
    g.beginFill(0x101418, 1).drawRoundedRect(0, 0, W, H, 8).endFill();
    g.lineStyle(1, 0xffffff, 0.06);
    for (let x = this.home.x % cell; x < W; x += cell) g.moveTo(x, 0).lineTo(x, H);
    for (let y = this.home.y % cell; y < H; y += cell) g.moveTo(0, y).lineTo(W, y);
    for (const dummy of this.dummies) {
      const ring = dummy.side === 'enemy' ? ENEMY : ALLY;
      g.lineStyle(2, ring, 0.9);
      g.beginFill(dummy.side === 'enemy' ? 0x3a1f22 : 0x1d2c3a, 1).drawCircle(dummy.center.x, dummy.center.y, dummy.w * 0.48).endFill();
    }
    g.lineStyle(0);
  }

  /** Who the aim may hit, by its `affects` (the user among them, for an area that catches them). */
  #pool() {
    const affects = this.aim.affects;
    const others = this.dummies.filter((d) => affects === 'all' || (affects === 'enemies' ? d.side === 'enemy' : d.side === 'ally'));
    return [this.caster, ...others];
  }

  /** Where the user lands at the end of the shot: back along the line, the first place clear of the dummies. */
  #land(origin, end) {
    const dx = end.x - origin.x;
    const dy = end.y - origin.y;
    const length = Math.hypot(dx, dy);
    const size = this.caster.w;
    for (let d = length; d > size * 0.5; d -= this.cell / 4) {
      const x = origin.x + (dx * d) / length;
      const y = origin.y + (dy * d) / length;
      if (x < size / 2 || x > W - size / 2 || y < size / 2 || y > H - size / 2) continue;
      if (this.dummies.some((dummy) => Math.hypot(dummy.center.x - x, dummy.center.y - y) < size * 0.95)) continue;
      return { x: x - size / 2, y: y - size / 2, center: { x, y }, cells: Math.round((d / this.cell) * 10) / 10 };
    }
    return null;
  }

  /** One frame: the cursor on its way or at a stop; the skill goes when it gets there. */
  #step(ms) {
    if (!this.aim || !this.stops?.length) return;
    this.time += ms;
    const n = this.stops.length;
    const leg = Math.floor(this.time / (MOVE + HOLD));
    const u = this.time - leg * (MOVE + HOLD);
    const from = this.stops[(leg + n - 1) % n];
    const to = this.stops[leg % n];
    const moving = u < MOVE;
    const cursor = moving ? { x: lerp(from.x, to.x, ease(u / MOVE)), y: lerp(from.y, to.y, ease(u / MOVE)) } : to;
    const shot = solveShot(this.aim, this.caster, cursor, {
      cell: this.cell,
      pool: this.#pool(),
      max: this.max,
      land: (origin, end) => this.#land(origin, end),
    });
    const looks = this.fx && this.fx.preset !== 'none';
    // A new stop: the skill goes.
    if (!moving && this.leg !== leg) {
      this.leg = leg;
      this.shot = shot;
      if (looks) {
        this.run?.stop();
        this.run = runFx(shotFxData(this.fx, shot, shot.origin, this.cell), { parent: this.fxLayer, ticker: this.app.ticker });
      }
      const end = shot.center ?? shot.end;
      this.jumpAt = shot.landing ? u + (looks ? flightDuration(this.fx, Math.hypot(end.x - shot.origin.x, end.y - shot.origin.y), this.cell) : 0) : Infinity;
    }
    const fired = !moving && this.leg === leg;
    // The aim while it moves (and, with no look to play, while it stays).
    this.aimLayer.clear();
    if (!fired || !looks) drawAim(this.aimLayer, shot, this.aim, this.caster, this.cell);
    // The user: where they stand - or, blinked, where they landed (a ghost left behind).
    const g = this.marks;
    g.clear();
    const landed = fired && this.shot?.landing && u >= this.jumpAt;
    const at = landed ? this.shot.landing.center : this.home;
    if (landed) {
      g.lineStyle(1.5, 0xdce4e8, 0.3);
      g.beginFill(0x2a3338, 0.35).drawCircle(this.home.x, this.home.y, this.caster.w * 0.48).endFill();
    }
    g.lineStyle(2, 0xdce4e8, 0.9);
    g.beginFill(0x2a3338, 1).drawCircle(at.x, at.y, this.caster.w * 0.48).endFill();
    // The cursor, and how many it would hit.
    if (this.aim.mode !== 'self' && !fired) {
      g.lineStyle(1.5, 0xffffff, 0.9);
      g.moveTo(cursor.x - 6, cursor.y).lineTo(cursor.x + 6, cursor.y);
      g.moveTo(cursor.x, cursor.y - 6).lineTo(cursor.x, cursor.y + 6);
    }
    g.lineStyle(0);
    this.label.visible = !fired;
    if (!fired) {
      this.label.text = game.i18n.format('DOGMALITER.Aim.Hits', { count: shot.tokens.length });
      const x = this.aim.mode === 'self' ? this.home.x + this.caster.w * 0.6 : cursor.x + 10;
      const y = this.aim.mode === 'self' ? this.home.y - this.caster.w : cursor.y + 8;
      this.label.position.set(Math.min(x, W - this.label.width - 4), Math.min(Math.max(y, 2), H - this.label.height - 2));
    }
  }
}
