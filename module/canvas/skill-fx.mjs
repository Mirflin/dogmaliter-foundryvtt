/**
 * Drawing a skill's look (module/rules/fx.mjs): the flight from the user's
 * token and the burst where it lands - on the canvas for everyone on the
 * scene, and in the skill editor's preview.
 *
 *   `skillFxData(item, {caster, shot, targets})` - what to draw for one use:
 *        an aimed shot (module/canvas/skill-aim.mjs) - its line, its beam's
 *        hits, its area; or, for an ordinary skill, a flight to each of the
 *        targeted tokens (none: a burst on the user). Null with no look.
 *   `playSkillFx(data)`  draw it here and send it to the others
 *   `runFx(data, {parent, ticker})`  draw it into any PIXI container; returns
 *        `{done: Promise, stop()}`
 *   `FxPreview`  a small stage of its own for the editor: the user, dummies,
 *        the look played over and over
 *
 * The data: `{scene, fx, cell, flights: [{from, to}], sweeps: [{x, y, dir,
 * spread, radius, kind, swings}], bursts: [{x, y, radius, area, flight,
 * sweep, swing, t}]}` - points in pixels, `cell` the grid's size. A sweep is
 * a cone (`kind` 'cone': a wave out to `radius`) or a swing ('slash': `swings`
 * crescent cuts across the sector, back and forth) from (x, y) towards `dir`,
 * `spread` radians wide. A burst with `flight` waits for that flight to come
 * `t` (0..1) of the way; with `sweep`, for the wave to come `t` of its length
 * (a cone) or that swing to come `t` across from its `dir - spread / 2` edge.
 *
 * Pictures: any image; a GIF plays (decoded frame by frame where the browser
 * can - Chrome, Electron, Firefox 133+; else its first frame); a video
 * (webm, mp4) loops, muted.
 */

const SOCKET = 'system.dogmaliter';
const TAU = Math.PI * 2;

/* -------------------------------------------- */
/*  Small helpers                               */
/* -------------------------------------------- */

const hex = (color) => Number.parseInt(String(color || '#ffffff').slice(1), 16);
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => 1 - (1 - t) ** 3;
const rand = (min, max) => min + Math.random() * (max - min);
/** `ease`'s inverse: how far through the time `ease` gets to `t`. */
const unease = (t) => 1 - Math.cbrt(1 - Math.clamp(t, 0, 1));
/** An angle brought into -PI..PI. */
const turn = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

/**
 * The outline of a sector (a cone, a swing) as polygon points: from `origin`
 * out to `radius` across `spread` radians centred on `dir` - or, with
 * `inner`, a band between the two radii.
 */
export function sectorPoints(origin, radius, dir, spread, inner = 0, steps = 0) {
  const n = steps || Math.max(6, Math.ceil(spread / 0.12));
  const points = [];
  for (let i = 0; i <= n; i++) {
    const a = dir - spread / 2 + (spread * i) / n;
    points.push(origin.x + Math.cos(a) * radius, origin.y + Math.sin(a) * radius);
  }
  if (inner > 0) {
    for (let i = n; i >= 0; i--) {
      const a = dir - spread / 2 + (spread * i) / n;
      points.push(origin.x + Math.cos(a) * inner, origin.y + Math.sin(a) * inner);
    }
  } else points.push(origin.x, origin.y);
  return points;
}

/**
 * How long a flight of `distance` px takes at the look's speed, in ms (a cell
 * is 100 px at speed 1: 1.6 px/ms) - also when a user who blinks arrives.
 */
export function flightDuration(fx, distance, cell) {
  const speed = 1.6 * (Number(fx?.speed) || 1) * (cell / 100);
  return Math.clamp(distance / speed, 90, 2600);
}

/** A colour between two (numbers), `t` 0..1. */
function mix(a, b, t) {
  const ch = (c, shift) => (c >> shift) & 255;
  const m = (shift) => Math.round(lerp(ch(a, shift), ch(b, shift), t)) << shift;
  return m(16) | m(8) | m(0);
}

/** A star's points: `n` tips around (x, y). */
function starPoints(x, y, outer, inner, n, turn) {
  const points = [];
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 ? inner : outer;
    const a = turn + (i * Math.PI) / n;
    points.push(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  return points;
}

/* -------------------------------------------- */
/*  Pictures, GIFs, videos                      */
/* -------------------------------------------- */

const assets = new Map();

/** A GIF's frames, through the browser's ImageDecoder: `[{texture, time}]`, or null. */
async function gifFrames(src) {
  if (!('ImageDecoder' in window)) return null;
  const response = await fetch(src);
  if (!response.ok) return null;
  const decoder = new ImageDecoder({ data: await response.arrayBuffer(), type: 'image/gif' });
  await decoder.tracks.ready;
  const count = Math.min(decoder.tracks.selectedTrack?.frameCount ?? 1, 150);
  const frames = [];
  for (let index = 0; index < count; index++) {
    const { image } = await decoder.decode({ frameIndex: index });
    const canvasElement = document.createElement('canvas');
    canvasElement.width = image.displayWidth;
    canvasElement.height = image.displayHeight;
    canvasElement.getContext('2d').drawImage(image, 0, 0);
    frames.push({ texture: PIXI.Texture.from(canvasElement), time: Math.max(20, (image.duration ?? 100000) / 1000) });
    image.close();
  }
  decoder.close();
  return frames;
}

/** A picture / GIF / video to draw: `{texture}` or `{frames}`; null when it cannot be had. Kept once loaded. */
export function loadFxAsset(src) {
  if (!src) return Promise.resolve(null);
  if (!assets.has(src)) {
    assets.set(src, (async () => {
      const ext = src.split('?')[0].split('.').pop().toLowerCase();
      if (ext === 'gif') {
        const frames = await gifFrames(src).catch((error) => console.warn('DogmaLiter | fx: GIF not decoded', error));
        if (frames?.length > 1) return { frames };
      }
      const load = foundry.canvas?.loadTexture ?? globalThis.loadTexture;
      const texture = await Promise.resolve(load ? load(src) : PIXI.Texture.from(src)).catch(() => null);
      if (!texture) return null;
      const video = texture.baseTexture?.resource?.source;
      if (video instanceof HTMLVideoElement) {
        video.loop = true;
        video.muted = true;
        video.play?.().catch(() => {});
        // Its size is known only once its metadata is in.
        if (!video.videoWidth) await new Promise((resolve) => {
          video.addEventListener('loadedmetadata', resolve, { once: true });
          setTimeout(resolve, 1500);
        });
      }
      return { texture };
    })().catch(() => null));
  }
  return assets.get(src);
}

/** A sprite of an asset, centred; a GIF's plays (updated by `runFx`). */
function spriteOf(asset) {
  if (!asset) return null;
  const sprite = asset.frames ? new PIXI.AnimatedSprite(asset.frames) : new PIXI.Sprite(asset.texture);
  sprite.anchor.set(0.5);
  if (asset.frames) {
    sprite.autoUpdate = false;
    sprite.loop = true;
    sprite.play();
  }
  return sprite;
}

/** A sprite `size` px across (its longer side). */
function fit(sprite, size) {
  const longest = Math.max(sprite.texture.width, sprite.texture.height) || size;
  sprite.scale.set(size / longest);
}

/* -------------------------------------------- */
/*  Drawing a use                               */
/* -------------------------------------------- */

/**
 * Draw a use's look into `parent`, on `ticker`.
 * @param {object} data   see the top
 * @param {object} options
 * @param {PIXI.Container} options.parent
 * @param {PIXI.Ticker} options.ticker
 * @returns {{done: Promise<void>, stop: Function}}
 */
export function runFx(data, { parent, ticker }) {
  let stopped = false;
  let finish = () => {};
  const done = new Promise((resolve) => {
    finish = resolve;
  });
  const handle = { done, stop: () => { stopped = true; } };
  (async () => {
    const fx = data.fx;
    const [headAsset, trailAsset, burstAsset] = await Promise.all([loadFxAsset(fx.headImg), loadFxAsset(fx.trailImg), loadFxAsset(fx.burstImg)]);
    if (stopped || parent.destroyed) return finish();
    const scene = new FxScene(data, { headAsset, trailAsset, burstAsset });
    parent.addChild(scene.root);
    const tick = () => {
      if (stopped || parent.destroyed || !scene.step(ticker.deltaMS, ticker.deltaTime)) {
        ticker.remove(tick);
        scene.destroy();
        finish();
      }
    };
    ticker.add(tick);
  })().catch((error) => {
    console.error('DogmaLiter | fx', error);
    finish();
  });
  return handle;
}

/** One use's look as it plays: the flights, the trails, the bursts. */
class FxScene {
  constructor(data, { headAsset, trailAsset, burstAsset }) {
    this.fx = data.fx;
    this.cell = data.cell || 100;
    this.color = hex(this.fx.color);
    this.glow = hex(this.fx.glow);
    this.size = this.cell * 0.16 * this.fx.headSize;
    this.time = 0;
    this.particles = [];
    this.trailAsset = trailAsset;
    this.burstAsset = burstAsset;
    this.root = new PIXI.Container();
    this.root.eventMode = 'none';
    this.stamps = new PIXI.Container();
    this.back = new PIXI.Graphics();
    this.front = new PIXI.Graphics();
    this.sprites = new PIXI.Container();
    if (this.fx.additive) {
      this.back.blendMode = PIXI.BLEND_MODES.ADD;
      this.front.blendMode = PIXI.BLEND_MODES.ADD;
    }
    this.root.addChild(this.stamps, this.back, this.sprites, this.front);
    // The flights: how long each takes, at the look's speed.
    this.flights = (data.flights ?? []).map((flight) => {
      const distance = Math.hypot(flight.to.x - flight.from.x, flight.to.y - flight.from.y);
      const head = spriteOf(headAsset);
      if (head) {
        fit(head, this.cell * 0.6 * this.fx.headSize);
        head.visible = false;
        this.sprites.addChild(head);
      }
      return {
        ...flight,
        distance,
        angle: Math.atan2(flight.to.y - flight.from.y, flight.to.x - flight.from.x),
        duration: flightDuration(this.fx, distance, this.cell),
        head,
        stamped: 0,
        jitter: null,
        jitterAt: -1,
      };
    });
    // The sweeps: a cone's wave takes as long as a flight of its length; a swing, a moment.
    this.sweeps = (data.sweeps ?? []).map((sweep) => {
      const one = sweep.kind === 'slash' ? Math.clamp(300 / (Number(this.fx.speed) || 1), 110, 700) : flightDuration(this.fx, sweep.radius, this.cell);
      return { ...sweep, swings: Math.max(1, sweep.swings || 1), one, every: one * 0.75 };
    });
    // The bursts: when each starts, how big, how long.
    const length = 650 * this.fx.duration * (this.fx.burst === 'mist' ? 1.8 : 1);
    this.bursts = (data.bursts ?? []).map((burst) => {
      const flight = Number.isInteger(burst.flight) ? this.flights[burst.flight] : null;
      const sweep = Number.isInteger(burst.sweep) ? this.sweeps[burst.sweep] : null;
      const at = sweep ? this.#sweepTime(sweep, burst.t ?? 1, burst.swing ?? 0) : flight ? flight.duration * Math.clamp(burst.t ?? 1, 0, 1) : 0;
      const radius = burst.area && burst.radius ? burst.radius : this.cell * 0.55 * this.fx.burstSize;
      const sprite = spriteOf(burstAsset);
      if (sprite) {
        fit(sprite, radius * 2);
        sprite.position.set(burst.x, burst.y);
        sprite.visible = false;
        this.sprites.addChild(sprite);
      }
      return { ...burst, at, radius, length, sprite, started: false };
    });
    const flightsEnd = Math.max(0, ...this.flights.map((flight) => flight.duration + 350));
    const burstsEnd = Math.max(0, ...this.bursts.map((burst) => burst.at + burst.length));
    const sweepsEnd = Math.max(0, ...this.sweeps.map((sweep) => (sweep.swings - 1) * sweep.every + sweep.one + 400));
    this.end = Math.max(flightsEnd, burstsEnd, sweepsEnd) + 700;
  }

  /** One frame; false when it is over. */
  step(ms, frames) {
    this.time += ms;
    this.back.clear();
    this.front.clear();
    for (const flight of this.flights) this.#flight(flight);
    for (const sweep of this.sweeps) {
      if (sweep.kind === 'slash') for (let i = 0; i < sweep.swings; i++) this.#slash(sweep, i);
      else this.#cone(sweep);
    }
    for (const burst of this.bursts) this.#burst(burst);
    this.#particles(ms);
    for (const sprite of this.sprites.children) if (sprite.update) sprite.update(frames);
    for (const stamp of this.stamps.children) {
      stamp.age += ms;
      stamp.alpha = Math.max(0, 1 - stamp.age / stamp.life) * 0.9;
      if (stamp.update) stamp.update(frames);
    }
    for (const stamp of [...this.stamps.children]) if (stamp.age >= stamp.life) stamp.destroy();
    return this.time < this.end || this.particles.length > 0;
  }

  destroy() {
    this.root.destroy({ children: true });
  }

  /* ---------- flights ---------- */

  #flight(flight) {
    const t = Math.min(1, this.time / flight.duration);
    const x = lerp(flight.from.x, flight.to.x, ease(t) * 0.25 + t * 0.75);
    const y = lerp(flight.from.y, flight.to.y, ease(t) * 0.25 + t * 0.75);
    const flying = this.time < flight.duration;
    const after = this.time - flight.duration;
    const { fx } = this;

    // The trail.
    if (fx.trail === 'glow' && after < 350) this.#glowTrail(flight, t, x, y, after > 0 ? 1 - after / 350 : 1);
    if (flying) {
      this.#emitTrail(flight, x, y);
      this.#stampTrail(flight, t);
    }
    // The head.
    if (fx.head === 'bolt') this.#bolt(flight, x, y, after);
    if (flying) {
      if (flight.head) {
        flight.head.visible = true;
        flight.head.position.set(x, y);
        flight.head.rotation = flight.angle;
      } else this.#head(flight, x, y);
    } else if (flight.head) flight.head.visible = false;
  }

  #head(flight, x, y) {
    const g = this.front;
    const s = this.size;
    const a = flight.angle;
    const flicker = 1 + Math.sin(this.time / 40) * 0.08;
    switch (this.fx.head) {
      case 'orb':
        g.beginFill(this.color, 0.16).drawCircle(x, y, s * 2.4 * flicker).endFill();
        g.beginFill(this.color, 0.35).drawCircle(x, y, s * 1.6 * flicker).endFill();
        g.beginFill(this.color, 0.95).drawCircle(x, y, s).endFill();
        g.beginFill(this.glow, 1).drawCircle(x, y, s * 0.55).endFill();
        break;
      case 'shard': {
        const along = (d, side) => [x + Math.cos(a) * d - Math.sin(a) * side, y + Math.sin(a) * d + Math.cos(a) * side];
        g.beginFill(this.color, 0.2).drawCircle(x, y, s * 2.2).endFill();
        g.beginFill(this.color, 0.95).drawPolygon([...along(s * 2.4, 0), ...along(0, s * 0.6), ...along(-s * 1.8, 0), ...along(0, -s * 0.6)]).endFill();
        g.beginFill(this.glow, 1).drawPolygon([...along(s * 1.6, 0), ...along(0, s * 0.25), ...along(-s * 0.9, 0), ...along(0, -s * 0.25)]).endFill();
        break;
      }
      case 'arrow': {
        const along = (d, side) => [x + Math.cos(a) * d - Math.sin(a) * side, y + Math.sin(a) * d + Math.cos(a) * side];
        const [bx, by] = along(-s * 4.5, 0);
        g.lineStyle(Math.max(2, s * 0.28), this.color, 1).moveTo(bx, by).lineTo(x, y).lineStyle(0);
        g.beginFill(this.glow, 1).drawPolygon([...along(s * 1.2, 0), ...along(-s * 0.4, s * 0.55), ...along(-s * 0.4, -s * 0.55)]).endFill();
        g.lineStyle(Math.max(1, s * 0.18), this.glow, 0.9);
        for (const side of [1, -1]) {
          const [fx1, fy1] = along(-s * 4.2, 0);
          const [fx2, fy2] = along(-s * 5, s * 0.6 * side);
          g.moveTo(fx1, fy1).lineTo(fx2, fy2);
        }
        g.lineStyle(0);
        break;
      }
      case 'star': {
        const turn = this.time / 140;
        g.beginFill(this.color, 0.22).drawCircle(x, y, s * 2.6 * flicker).endFill();
        g.beginFill(this.color, 0.9).drawPolygon(starPoints(x, y, s * 2, s * 0.55, 4, turn)).endFill();
        g.beginFill(this.glow, 1).drawPolygon(starPoints(x, y, s * 1.1, s * 0.3, 4, turn + Math.PI / 4)).endFill();
        break;
      }
      default:
        break;
    }
  }

  /** Lightning from the user to the head, flickering; it lingers a moment after. */
  #bolt(flight, x, y, after) {
    if (after > 260) return;
    const fade = after > 0 ? 1 - after / 260 : 1;
    if (!flight.jitter || this.time - flight.jitterAt > 45) {
      const steps = Math.max(4, Math.round(Math.hypot(x - flight.from.x, y - flight.from.y) / (this.cell * 0.35)));
      flight.jitter = Array.from({ length: steps + 1 }, (_, i) => (i === 0 || i === steps ? 0 : rand(-1, 1)));
      flight.jitterAt = this.time;
    }
    const steps = flight.jitter.length - 1;
    const normal = flight.angle + Math.PI / 2;
    const points = flight.jitter.map((j, i) => {
      const k = i / steps;
      const spread = this.cell * 0.22 * this.fx.headSize;
      return [lerp(flight.from.x, x, k) + Math.cos(normal) * j * spread, lerp(flight.from.y, y, k) + Math.sin(normal) * j * spread];
    });
    for (const [width, color, alpha] of [[this.size * 1.6, this.color, 0.25], [this.size * 0.7, this.color, 0.8], [Math.max(1.5, this.size * 0.25), this.glow, 1]]) {
      this.back.lineStyle(width, color, alpha * fade);
      this.back.moveTo(...points[0]);
      for (const point of points.slice(1)) this.back.lineTo(...point);
    }
    this.back.lineStyle(0);
  }

  /** A glowing tail behind the head, tapering. */
  #glowTrail(flight, t, x, y, fade) {
    const tail = Math.max(0, t - 0.3);
    const segments = 8;
    for (let i = 0; i < segments; i++) {
      const k0 = lerp(tail, t, i / segments);
      const k1 = lerp(tail, t, (i + 1) / segments);
      const w = (i + 1) / segments;
      this.back.lineStyle(this.size * 1.4 * w, this.color, 0.4 * w * fade);
      this.back.moveTo(lerp(flight.from.x, flight.to.x, k0), lerp(flight.from.y, flight.to.y, k0));
      this.back.lineTo(lerp(flight.from.x, flight.to.x, k1), lerp(flight.from.y, flight.to.y, k1));
    }
    this.back.lineStyle(0);
  }

  /** Particles left by the head. */
  #emitTrail(flight, x, y) {
    const s = this.size;
    const back = flight.angle + Math.PI;
    const away = (spread, speed) => {
      const a = back + rand(-spread, spread);
      return [Math.cos(a) * speed, Math.sin(a) * speed];
    };
    switch (this.fx.trail) {
      case 'sparks':
        for (let i = 0; i < 2; i++) {
          const [vx, vy] = away(0.7, rand(0.05, 0.2));
          this.particles.push({ x, y, vx, vy, age: 0, life: rand(250, 450), size: s * 0.3, color: Math.random() < 0.5 ? this.glow : this.color, alpha: 1, shape: 'spark', gravity: 0.0002 });
        }
        break;
      case 'embers':
        for (let i = 0; i < 3; i++) {
          const [vx, vy] = away(0.9, rand(0.03, 0.15));
          this.particles.push({ x, y, vx, vy: vy - 0.02, age: 0, life: rand(350, 650), size: s * rand(0.2, 0.4), color: this.glow, fadeTo: this.color, alpha: 1, shape: 'circle', gravity: -0.00008 });
        }
        if (Math.random() < 0.5) this.particles.push({ x, y, vx: 0, vy: -0.01, age: 0, life: 700, size: s * 0.9, grow: 1.6, color: mix(this.color, 0x000000, 0.4), alpha: 0.28, shape: 'soft' });
        break;
      case 'smoke':
        this.particles.push({ x: x + rand(-s, s) * 0.4, y: y + rand(-s, s) * 0.4, vx: rand(-0.01, 0.01), vy: rand(-0.02, 0), age: 0, life: rand(700, 1100), size: s * 1.1, grow: 1.8, color: this.color, alpha: 0.38, shape: 'soft' });
        break;
      case 'frost':
        if (Math.random() < 0.8) {
          const [vx, vy] = away(1.2, rand(0.01, 0.06));
          this.particles.push({ x, y, vx, vy, age: 0, life: rand(500, 900), size: s * rand(0.3, 0.55), color: this.glow, alpha: 1, shape: 'flake', spin: rand(-0.01, 0.01), turn: rand(0, TAU) });
        }
        break;
      default:
        break;
    }
  }

  /** The trail's own picture, left along the way. */
  #stampTrail(flight, t) {
    if (!this.trailAsset) return;
    const gap = this.cell * 0.3 * this.fx.headSize;
    const travelled = flight.distance * t;
    while (flight.stamped + gap <= travelled) {
      flight.stamped += gap;
      const k = flight.stamped / (flight.distance || 1);
      const stamp = spriteOf(this.trailAsset);
      fit(stamp, this.cell * 0.55 * this.fx.headSize);
      stamp.position.set(lerp(flight.from.x, flight.to.x, k), lerp(flight.from.y, flight.to.y, k));
      stamp.rotation = flight.angle;
      stamp.age = 0;
      stamp.life = 550 * this.fx.duration;
      this.stamps.addChild(stamp);
    }
  }

  /* ---------- cones and swings ---------- */

  /** When a sweep gets `t` of the way: a cone's wave out, a swing across (odd swings go back). */
  #sweepTime(sweep, t, swing) {
    if (sweep.kind !== 'slash') return sweep.one * unease(t);
    return swing * sweep.every + sweep.one * unease(swing % 2 ? 1 - t : t);
  }

  /** A cone: a wave from the user out to its length, a bright front, then it fades. */
  #cone(sweep) {
    const p = Math.min(1, this.time / sweep.one);
    const after = this.time - sweep.one;
    const fade = after > 0 ? Math.max(0, 1 - after / 380) : 1;
    if (fade <= 0) return;
    const origin = { x: sweep.x, y: sweep.y };
    const r = Math.max(2, sweep.radius * ease(p));
    const band = Math.min(r, Math.max(this.cell * 0.25, r * 0.22));
    const g = this.back;
    g.beginFill(this.color, 0.16 * fade).drawPolygon(sectorPoints(origin, r, sweep.dir, sweep.spread)).endFill();
    g.beginFill(this.color, 0.45 * fade).drawPolygon(sectorPoints(origin, r, sweep.dir, sweep.spread, r - band)).endFill();
    // The front's bright edge.
    const n = Math.max(6, Math.ceil(sweep.spread / 0.12));
    g.lineStyle(Math.max(2, this.size * 0.5), this.glow, 0.9 * fade);
    for (let i = 0; i <= n; i++) {
      const a = sweep.dir - sweep.spread / 2 + (sweep.spread * i) / n;
      const x = origin.x + Math.cos(a) * r;
      const y = origin.y + Math.sin(a) * r;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.lineStyle(0);
    // What the trail throws off, from the front as it goes.
    if (p < 1) {
      for (let i = 0; i < 3; i++) {
        const a = sweep.dir + rand(-sweep.spread / 2, sweep.spread / 2);
        this.#emitTrail({ angle: a + Math.PI }, origin.x + Math.cos(a) * r, origin.y + Math.sin(a) * r);
      }
    }
  }

  /** One swing: a crescent cut across the sector, thick at the blade, its tail catching up after. */
  #slash(sweep, swing) {
    const u = this.time - swing * sweep.every;
    if (u < 0) return;
    const p = Math.min(1, u / sweep.one);
    const after = u - sweep.one;
    const fade = after > 0 ? Math.max(0, 1 - after / 300) : 1;
    if (fade <= 0) return;
    const back = swing % 2 === 1;
    // Each later swing a little askew, so the cuts cross.
    const tilt = swing ? (back ? 1 : -1) * Math.min(0.15, sweep.spread * 0.05) : 0;
    const a0 = sweep.dir + tilt + ((back ? 1 : -1) * sweep.spread) / 2;
    const a1 = sweep.dir + tilt - ((back ? 1 : -1) * sweep.spread) / 2;
    const R = sweep.radius * (1 - 0.06 * (swing % 3));
    const head = ease(p);
    const length = Math.min(head, 0.55);
    const tail = head - length * (1 - (after > 0 ? Math.min(1, after / 300) : 0));
    const { x, y } = sweep;
    const at = (k, r) => {
      const a = lerp(a0, a1, k);
      return [x + Math.cos(a) * r, y + Math.sin(a) * r];
    };
    const g = this.back;
    const N = 18;
    const arc = (k0, k1, r) => Array.from({ length: N + 1 }, (_, i) => at(lerp(k0, k1, i / N), r)).flat();
    // A soft glow under the cut.
    g.beginFill(this.color, 0.18 * fade);
    g.drawPolygon([...arc(tail, head, R * 1.1), ...arc(head, tail, R * 0.4)]);
    g.endFill();
    // The cut: thick at the blade, thin at its tail.
    for (let i = 0; i < N; i++) {
      const k0 = lerp(tail, head, i / N);
      const k1 = lerp(tail, head, (i + 1) / N);
      const w0 = i / N;
      const w1 = (i + 1) / N;
      g.beginFill(this.color, (0.25 + 0.55 * w1) * fade);
      g.drawPolygon([...at(k0, R), ...at(k1, R), ...at(k1, R * (1 - 0.55 * w1)), ...at(k0, R * (1 - 0.55 * w0))]);
      g.endFill();
    }
    // The blade's bright edge.
    g.lineStyle(Math.max(2.5, this.size * 0.7), this.glow, 0.95 * fade);
    g.moveTo(...at(tail, R));
    for (let i = 1; i <= N; i++) g.lineTo(...at(lerp(tail, head, i / N), R));
    g.lineStyle(0);
    if (p < 1) {
      const [hx, hy] = at(head, R * 0.86);
      this.front.beginFill(this.glow, 0.9).drawCircle(hx, hy, this.size * 0.55).endFill();
      // It moves along the arc: what the trail throws off goes the other way.
      const along = lerp(a0, a1, head) + (a1 > a0 ? 1 : -1) * (Math.PI / 2);
      this.#emitTrail({ angle: along }, hx, hy);
    }
  }

  /* ---------- bursts ---------- */

  #burst(burst) {
    const u = this.time - burst.at;
    if (u < 0) return;
    const q = Math.min(1, u / burst.length);
    const { x, y, radius: R } = burst;
    if (!burst.started) {
      burst.started = true;
      this.#burstParticles(burst);
    }
    if (burst.sprite) {
      burst.sprite.visible = q < 1;
      burst.sprite.alpha = q < 0.1 ? q / 0.1 : q > 0.7 ? (1 - q) / 0.3 : 1;
    }
    if (q >= 1) return;
    const g = this.back;
    const f = 1 - q;
    switch (this.fx.burst) {
      case 'flash':
        g.beginFill(this.color, 0.45 * f).drawCircle(x, y, R * (0.5 + 0.6 * ease(q))).endFill();
        g.beginFill(this.glow, 0.9 * f * f).drawCircle(x, y, R * (0.3 + 0.4 * ease(q))).endFill();
        break;
      case 'ring':
        g.lineStyle(Math.max(2, 7 * f), this.color, 0.95 * f);
        g.beginFill(this.color, 0.3 * f).drawCircle(x, y, R * (0.25 + 0.75 * ease(q))).endFill();
        g.lineStyle(Math.max(1, 3 * f), this.glow, 0.8 * f).drawCircle(x, y, R * (0.15 + 0.6 * ease(q)));
        g.lineStyle(0);
        break;
      case 'explosion': {
        const core = Math.max(0, 1 - q / 0.45);
        g.beginFill(this.color, 0.55 * core).drawCircle(x, y, R * (0.35 + 0.65 * ease(Math.min(1, q / 0.45)))).endFill();
        g.beginFill(this.glow, 0.95 * core * core).drawCircle(x, y, R * (0.2 + 0.45 * ease(Math.min(1, q / 0.45)))).endFill();
        g.lineStyle(Math.max(1.5, 6 * f), this.glow, 0.7 * f).drawCircle(x, y, R * (0.3 + 0.9 * ease(q)));
        g.lineStyle(0);
        break;
      }
      case 'nova': {
        const spikes = 12;
        for (let i = 0; i < spikes; i++) {
          const a = (i / spikes) * TAU + burst.turn;
          const r0 = R * 0.15 * ease(q);
          const r1 = R * (0.35 + 0.65 * ease(q)) * (i % 2 ? 0.75 : 1);
          g.lineStyle(Math.max(1.5, this.size * 0.7 * f), this.color, 0.9 * f);
          g.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0).lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
          g.lineStyle(Math.max(1, this.size * 0.25 * f), this.glow, f);
          g.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0).lineTo(x + Math.cos(a) * r1 * 0.9, y + Math.sin(a) * r1 * 0.9);
        }
        g.lineStyle(0);
        g.beginFill(this.glow, 0.5 * f * f).drawCircle(x, y, R * 0.3).endFill();
        break;
      }
      case 'mist':
        g.beginFill(this.color, 0.14 * Math.sin(Math.PI * Math.min(1, q * 1.4))).drawCircle(x, y, R * 0.95).endFill();
        break;
      case 'sparkle':
        g.beginFill(this.color, 0.22 * f).drawCircle(x, y, R * (0.4 + 0.5 * ease(q))).endFill();
        break;
      case 'slashes':
        this.#cuts(burst, u);
        break;
      case 'radiance': {
        const rays = 10;
        const turn = burst.turn + q * 0.6;
        for (let i = 0; i < rays; i++) {
          const a = (i / rays) * TAU + turn;
          const r = R * 1.1 * ease(Math.min(1, q * 1.6));
          const w = 0.12;
          g.beginFill(this.color, 0.4 * f);
          g.drawPolygon([x, y, x + Math.cos(a - w) * r, y + Math.sin(a - w) * r, x + Math.cos(a + w) * r, y + Math.sin(a + w) * r]);
          g.endFill();
        }
        g.beginFill(this.glow, 0.85 * f).drawCircle(x, y, R * 0.3 * (1 + 0.3 * Math.sin(q * 12))).endFill();
        break;
      }
      default:
        break;
    }
  }

  /**
   * Cuts across the one hit: blades, one after another from all sides - each
   * drawn in a flash, a little bowed, thick in the middle with a bright core,
   * then pulled away from its tail and gone; sparks fly off each.
   */
  #cuts(burst, u) {
    const { x, y, radius: R } = burst;
    const g = this.front;
    const L = R * 2.3;
    const thick = Math.max(3, R * 0.24);
    const first = burst.cuts[0];
    // A quick flash with the first cut.
    const flash = (u - first.at) / (first.life * 0.6);
    if (flash > 0 && flash < 1) g.beginFill(this.glow, 0.35 * (1 - flash)).drawCircle(x, y, R * (0.5 + 0.4 * flash)).endFill();
    for (const cut of burst.cuts) {
      const v = (u - cut.at) / cut.life;
      if (v < 0 || v >= 1) continue;
      const head = ease(Math.min(1, v / 0.22));
      const tail = ease(Math.clamp((v - 0.18) / 0.55, 0, 1));
      const fade = v > 0.55 ? 1 - (v - 0.55) / 0.45 : 1;
      if (head - tail < 0.005) continue;
      const dx = Math.cos(cut.angle);
      const dy = Math.sin(cut.angle);
      const point = (t) => {
        const side = cut.offset + cut.bow * L * Math.sin(Math.PI * t);
        return [x + dx * (t - 0.5) * L - dy * side, y + dy * (t - 0.5) * L + dx * side];
      };
      const blade = (width) => {
        const M = 14;
        const top = [];
        const bottom = [];
        for (let k = 0; k <= M; k++) {
          const [cx, cy] = point(lerp(tail, head, k / M));
          const w = (width * Math.sin((Math.PI * k) / M)) / 2;
          top.push(cx - dy * w, cy + dx * w);
          bottom.unshift(cx + dy * w, cy - dx * w);
        }
        return [...top, ...bottom];
      };
      g.beginFill(this.color, 0.85 * fade).drawPolygon(blade(thick)).endFill();
      g.beginFill(this.glow, fade).drawPolygon(blade(thick * 0.38)).endFill();
      // Sparks off the blade, once it is half drawn.
      if (!cut.sparked && v > 0.12) {
        cut.sparked = true;
        const [mx, my] = point(0.5);
        for (let i = 0; i < 7; i++) {
          const a = cut.angle + (Math.random() < 0.5 ? 1 : -1) * (Math.PI / 2) + rand(-0.6, 0.6);
          const speed = rand(0.08, 0.28) * (R / (this.cell * 0.55));
          this.particles.push({ x: mx + dx * rand(-0.3, 0.3) * L, y: my + dy * rand(-0.3, 0.3) * L, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, age: 0, life: rand(180, 380), size: this.size * rand(0.2, 0.35), color: Math.random() < 0.6 ? this.glow : this.color, alpha: 1, shape: 'spark', drag: 0.993 });
        }
      }
    }
  }

  /** What a burst throws out when it starts. */
  #burstParticles(burst) {
    const { x, y, radius: R, length } = burst;
    burst.turn = rand(0, TAU);
    const s = this.size;
    const out = (count, speedMax, make) => {
      for (let i = 0; i < count; i++) {
        const a = rand(0, TAU);
        const v = rand(speedMax * 0.3, speedMax);
        this.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, ...make() });
      }
    };
    switch (this.fx.burst) {
      case 'slashes': {
        // Five cuts from evenly spread directions, in a crossing order, one after another.
        const n = 5;
        burst.cuts = [0, 2, 4, 1, 3].map((k, i) => ({
          angle: burst.turn + (k * Math.PI) / n + rand(-0.15, 0.15),
          offset: rand(-0.22, 0.22) * R,
          bow: rand(0.06, 0.14) * (Math.random() < 0.5 ? -1 : 1),
          at: (i / n) * length * 0.5 + rand(0, length * 0.04),
          life: length * 0.42,
          sparked: false,
        }));
        break;
      }
      case 'explosion':
        out(28, R / (length * 0.45), () => ({ life: rand(length * 0.4, length * 0.8), size: s * rand(0.25, 0.45), color: this.glow, fadeTo: this.color, alpha: 1, shape: 'spark', drag: 0.996 }));
        out(10, R / (length * 1.4), () => ({ life: rand(length * 0.8, length * 1.3), size: s * 1.3, grow: 1.6, color: mix(this.color, 0x000000, 0.45), alpha: 0.32, shape: 'soft', drag: 0.995 }));
        break;
      case 'nova':
        out(16, R / (length * 0.5), () => ({ life: rand(length * 0.5, length * 0.9), size: s * rand(0.35, 0.6), color: this.glow, alpha: 1, shape: 'flake', spin: rand(-0.02, 0.02), turn: rand(0, TAU), drag: 0.994 }));
        break;
      case 'mist':
        for (let i = 0; i < 18; i++) {
          const a = rand(0, TAU);
          const r = Math.sqrt(Math.random()) * R * 0.75;
          this.particles.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, vx: rand(-0.012, 0.012), vy: rand(-0.012, 0.004), age: -rand(0, length * 0.25), life: rand(length * 0.7, length), size: R * rand(0.22, 0.38), grow: 0.6, color: Math.random() < 0.3 ? this.glow : this.color, alpha: 0.3, shape: 'soft', swell: true });
        }
        break;
      case 'sparkle':
        for (let i = 0; i < 22; i++) {
          const a = rand(0, TAU);
          const r = Math.sqrt(Math.random()) * R * 0.85;
          this.particles.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, vx: rand(-0.005, 0.005), vy: -rand(0.02, 0.06), age: -rand(0, length * 0.3), life: rand(length * 0.5, length * 0.9), size: s * rand(0.4, 0.8), color: Math.random() < 0.6 ? this.glow : this.color, alpha: 1, shape: 'twinkle', turn: rand(0, TAU) });
        }
        break;
      case 'flash':
      case 'ring':
        out(10, R / (length * 0.6), () => ({ life: rand(length * 0.3, length * 0.6), size: s * 0.3, color: this.glow, alpha: 0.9, shape: 'spark', drag: 0.99 }));
        break;
      default:
        break;
    }
  }

  /* ---------- particles ---------- */

  #particles(ms) {
    const g = this.front;
    const alive = [];
    for (const p of this.particles) {
      p.age += ms;
      if (p.age < 0) {
        alive.push(p);
        continue;
      }
      if (p.age >= p.life) continue;
      alive.push(p);
      const k = p.age / p.life;
      if (p.drag) {
        p.vx *= p.drag ** ms;
        p.vy *= p.drag ** ms;
      }
      if (p.gravity) p.vy += p.gravity * ms;
      p.x += p.vx * ms;
      p.y += p.vy * ms;
      if (p.spin) p.turn += p.spin * ms;
      const alpha = p.alpha * (p.swell ? Math.sin(Math.PI * k) : 1 - k);
      const size = p.size * (1 + (p.grow ?? 0) * k);
      const color = p.fadeTo !== undefined ? mix(p.color, p.fadeTo, k) : p.color;
      switch (p.shape) {
        case 'spark': {
          const speed = Math.hypot(p.vx, p.vy) || 0.0001;
          const len = Math.max(size * 1.5, speed * 60);
          g.lineStyle(Math.max(1, size * 0.7), color, alpha);
          g.moveTo(p.x, p.y).lineTo(p.x - (p.vx / speed) * len, p.y - (p.vy / speed) * len);
          g.lineStyle(0);
          break;
        }
        case 'soft':
          g.beginFill(color, alpha * 0.5).drawCircle(p.x, p.y, size).endFill();
          g.beginFill(color, alpha * 0.5).drawCircle(p.x, p.y, size * 0.6).endFill();
          break;
        case 'flake':
          g.beginFill(color, alpha).drawPolygon(starPoints(p.x, p.y, size, size * 0.35, 3, p.turn)).endFill();
          break;
        case 'twinkle': {
          const tw = alpha * (0.55 + 0.45 * Math.sin(p.age / 60 + p.turn));
          g.beginFill(color, tw).drawPolygon(starPoints(p.x, p.y, size, size * 0.25, 4, 0)).endFill();
          break;
        }
        default:
          g.beginFill(color, alpha).drawCircle(p.x, p.y, size).endFill();
      }
    }
    this.particles = alive;
  }
}

/* -------------------------------------------- */
/*  On the canvas                               */
/* -------------------------------------------- */

/**
 * What to draw for one use of a skill, or null with no look (or no canvas).
 * @param {object} fx         the look (cleaned)
 * @param {object} options
 * @param {Token} options.caster
 * @param {object} [options.shot]      an aimed shot (module/canvas/skill-aim.mjs)
 * @param {Token[]} [options.targets]  an ordinary skill's targets' tokens
 */
export function skillFxData(fx, { caster, shot = null, targets = [] }) {
  if (!fx || fx.preset === 'none' || !caster || !canvas?.ready) return null;
  const origin = { x: caster.center.x, y: caster.center.y };
  const scene = canvas.scene?.id ?? null;
  if (shot) return { scene, ...shotFxData(fx, shot, origin, canvas.grid.size) };
  const flights = [];
  const bursts = [];
  if (targets.length) {
    targets.forEach((token, index) => {
      flights.push({ from: origin, to: { x: token.center.x, y: token.center.y } });
      bursts.push({ x: token.center.x, y: token.center.y, flight: index, t: 1 });
    });
  } else {
    bursts.push({ ...origin });
  }
  return { scene, fx, cell: canvas.grid.size, flights, bursts, sweeps: [] };
}

/**
 * What to draw for an aimed shot (module/canvas/skill-aim.mjs `solveShot`) -
 * on the canvas or in the editor's aim preview: its line, its beam's hits,
 * its area, its cone or swing. Whoever it hit needs only a `center`.
 * @param {object} fx       the look (cleaned)
 * @param {object} shot
 * @param {{x, y}} origin   the user's token's middle
 * @param {number} cell     a grid cell in pixels
 */
export function shotFxData(fx, shot, origin, cell) {
  const flights = [];
  const bursts = [];
  const sweeps = [];
  if (shot.mode === 'cone' || shot.mode === 'slash') {
    // A wave or the cuts towards the cursor; a burst on each one hit, as it gets to them (each swing).
    const swings = shot.mode === 'slash' ? shot.swings ?? 1 : 1;
    sweeps.push({ ...origin, dir: shot.dir, spread: shot.spread, radius: shot.radius, kind: shot.mode, swings });
    for (const token of shot.tokens) {
      const { x, y } = token.center;
      if (shot.mode === 'cone') {
        bursts.push({ x, y, sweep: 0, t: Math.hypot(x - origin.x, y - origin.y) / (shot.radius || 1) });
        continue;
      }
      const across = Math.clamp(turn(Math.atan2(y - origin.y, x - origin.x) - shot.dir) / (shot.spread || 1) + 0.5, 0, 1);
      for (let swing = 0; swing < swings; swing++) bursts.push({ x, y, sweep: 0, swing, t: across });
    }
  } else if (shot.mode === 'self') {
    bursts.push({ ...origin, radius: shot.radius, area: true });
  } else if (shot.mode === 'point') {
    flights.push({ from: origin, to: shot.center });
    bursts.push({ ...shot.center, radius: shot.radius, area: true, flight: 0, t: 1 });
  } else {
    flights.push({ from: origin, to: shot.end });
    // A beam bursts on everyone it went through; a projectile where it stopped.
    if (shot.pierce && shot.hits?.length) for (const hit of shot.hits) bursts.push({ x: hit.token.center.x, y: hit.token.center.y, flight: 0, t: hit.t });
    else bursts.push({ ...shot.end, flight: 0, t: 1 });
  }
  return { fx, cell, flights, bursts, sweeps };
}

/** Draw it here, on the canvas, if it is this scene's. */
function drawOnCanvas(data) {
  if (!canvas?.ready || (data.scene && data.scene !== canvas.scene?.id)) return;
  const parent = canvas.controls ?? canvas.interface ?? canvas.stage;
  runFx(data, { parent, ticker: canvas.app.ticker });
}

/** Draw a use's look here and for everyone else on the scene. */
export function playSkillFx(data) {
  if (!data) return;
  drawOnCanvas(data);
  game.socket.emit(SOCKET, { action: 'skillFx', data });
}

/** Call at `ready`: the others' uses. */
export function registerSkillFx() {
  game.socket.on(SOCKET, (message) => {
    if (message?.action === 'skillFx' && message.data) drawOnCanvas(message.data);
  });
}

/* -------------------------------------------- */
/*  The editor's preview                        */
/* -------------------------------------------- */

/** A little stage that plays a look over and over: the user on the left, dummies to hit. */
export class FxPreview {
  static WIDTH = 520;
  static HEIGHT = 220;
  static CELL = 44;

  constructor() {
    this.app = new PIXI.Application({
      width: FxPreview.WIDTH,
      height: FxPreview.HEIGHT,
      backgroundAlpha: 0,
      antialias: true,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
    });
    this.board = new PIXI.Graphics();
    this.layer = new PIXI.Container();
    this.app.stage.addChild(this.board, this.layer);
    this.run = null;
    this.timer = null;
    this.jump = null;
    this.fx = null;
    this.aim = null;
  }

  /** Put the stage into an element (again, after a redraw). */
  mount(element) {
    if (element && this.app.view.parentElement !== element) element.replaceChildren(this.app.view);
  }

  /** Play this look (for this aim) from the start, over and over. */
  show(fx, aim) {
    this.fx = fx;
    this.aim = aim;
    this.#restart();
  }

  stop() {
    clearTimeout(this.timer);
    clearTimeout(this.jump);
    this.timer = null;
    this.jump = null;
    this.run?.stop();
    this.run = null;
  }

  destroy() {
    this.stop();
    this.app.destroy(true, { children: true });
  }

  #restart() {
    this.stop();
    if (!this.fx || this.fx.preset === 'none') {
      this.#drawBoard([], null, { x: 60, y: FxPreview.HEIGHT / 2 });
      return;
    }
    const { data, dummies, area, caster, landing } = this.#layout();
    this.#drawBoard(dummies, area, caster, { mark: landing });
    // A skill that moves the user: they appear where it lands as the flight gets there.
    if (landing) {
      const flight = data.flights[0];
      const at = flightDuration(this.fx, Math.hypot(flight.to.x - flight.from.x, flight.to.y - flight.from.y), data.cell);
      this.jump = setTimeout(() => this.#drawBoard(dummies, area, landing, { ghost: caster }), at);
    }
    const run = runFx(data, { parent: this.layer, ticker: this.app.ticker });
    this.run = run;
    run.done.then(() => {
      if (this.run === run) this.timer = setTimeout(() => this.#restart(), 450);
    });
  }

  /** Where the user, the dummies and the area are, by the aim's mode. */
  #layout() {
    const W = FxPreview.WIDTH;
    const H = FxPreview.HEIGHT;
    const cell = FxPreview.CELL;
    const mode = this.aim?.mode ?? 'target';
    const radius = Math.min(Math.max(1, Number(this.aim?.radius) || 2) * cell, H / 2 - 12);
    let caster = { x: 60, y: H / 2 };
    let dummies = [{ x: W - 70, y: H / 2 }];
    const flights = [];
    const bursts = [];
    const sweeps = [];
    let area = null;
    if (mode === 'cone' || mode === 'slash') {
      // To the right, from a little in; the dummies inside it.
      const slash = mode === 'slash';
      const spread = (Math.clamp(Number(this.aim?.angle) || 90, 10, 360) * Math.PI) / 180;
      const reach = Math.max(0.5, Number(this.aim?.radius) || (slash ? 1.5 : 4)) * cell;
      const R = slash ? Math.min(reach, H / 2 - 10) : Math.min(reach, W - 170);
      caster = slash ? { x: spread > Math.PI ? W / 2 : 190, y: H / 2 } : { x: 90, y: H / 2 };
      const angles = spread >= Math.PI * 1.5 ? [0, 2.1, -2.1] : [-spread / 3, 0, spread / 3];
      dummies = angles.map((a, i) => {
        const r = R * (slash ? 0.78 : [0.9, 0.55, 0.75][i]);
        return { x: caster.x + Math.cos(a) * r, y: caster.y + Math.sin(a) * r };
      });
      area = { ...caster, radius: R, dir: 0, spread };
      const swings = slash ? Math.clamp(Math.round(Number(this.aim?.swings) || 1), 1, 5) : 1;
      sweeps.push({ ...caster, dir: 0, spread, radius: R, kind: mode, swings });
      dummies.forEach((dummy) => {
        const angle = Math.atan2(dummy.y - caster.y, dummy.x - caster.x);
        if (!slash) bursts.push({ ...dummy, sweep: 0, t: Math.hypot(dummy.x - caster.x, dummy.y - caster.y) / R });
        else for (let swing = 0; swing < swings; swing++) bursts.push({ ...dummy, sweep: 0, swing, t: Math.clamp(angle / spread + 0.5, 0, 1) });
      });
    } else if (mode === 'self') {
      caster = { x: W / 2, y: H / 2 };
      dummies = [0.3, 2.2, 4.1].map((a) => ({ x: caster.x + Math.cos(a) * radius * 0.7, y: caster.y + Math.sin(a) * radius * 0.7 }));
      area = { ...caster, radius };
      bursts.push({ ...caster, radius, area: true });
    } else if (mode === 'point') {
      const center = { x: W - 140, y: H / 2 };
      dummies = [-0.5, 1.4, 3.2].map((a) => ({ x: center.x + Math.cos(a) * radius * 0.6, y: center.y + Math.sin(a) * radius * 0.6 }));
      area = { ...center, radius };
      flights.push({ from: caster, to: center });
      bursts.push({ ...center, radius, area: true, flight: 0, t: 1 });
    } else if (mode === 'projectile' && this.aim?.pierce) {
      dummies = [{ x: 230, y: H / 2 - 8 }, { x: 330, y: H / 2 + 10 }, { x: 430, y: H / 2 - 4 }];
      const end = { x: W - 20, y: H / 2 };
      flights.push({ from: caster, to: end });
      for (const dummy of dummies) bursts.push({ ...dummy, flight: 0, t: (dummy.x - caster.x) / (end.x - caster.x) });
    } else {
      flights.push({ from: caster, to: dummies[0] });
      bursts.push({ ...dummies[0], flight: 0, t: 1 });
    }
    // Where the user lands: the beam's end, before the one the projectile hit, the area's middle.
    let landing = null;
    if (this.aim?.move && (mode === 'projectile' || mode === 'point')) {
      const to = flights[0].to;
      landing = mode === 'point' ? { ...to } : { x: to.x - cell * (this.aim?.pierce ? 0.4 : 1), y: to.y };
    }
    return { data: { fx: this.fx, cell, flights, bursts, sweeps }, dummies, area, caster, landing };
  }

  /**
   * The board: a faint grid, the area, the user (light) and the dummies (red);
   * `mark` - where the user will land (an outline), `ghost` - where they were.
   */
  #drawBoard(dummies, area, caster, { mark = null, ghost = null } = {}) {
    const g = this.board;
    const W = FxPreview.WIDTH;
    const H = FxPreview.HEIGHT;
    const cell = FxPreview.CELL;
    g.clear();
    g.beginFill(0x101418, 1).drawRoundedRect(0, 0, W, H, 8).endFill();
    g.lineStyle(1, 0xffffff, 0.06);
    for (let x = cell; x < W; x += cell) g.moveTo(x, 0).lineTo(x, H);
    for (let y = cell / 2; y < H; y += cell) g.moveTo(0, y).lineTo(W, y);
    if (area) {
      g.lineStyle(1.5, 0xffffff, 0.25);
      g.beginFill(0xffffff, 0.03);
      if (area.spread && area.spread < Math.PI * 2 - 0.001) g.drawPolygon(sectorPoints(area, area.radius, area.dir, area.spread));
      else g.drawCircle(area.x, area.y, area.radius);
      g.endFill();
    }
    const token = (point, fill, ring) => {
      g.lineStyle(2, ring, 0.9);
      g.beginFill(fill, 1).drawCircle(point.x, point.y, cell * 0.38).endFill();
    };
    for (const dummy of dummies) token(dummy, 0x3a1f22, 0xc8463f);
    if (mark) {
      g.lineStyle(1.5, 0xffffff, 0.55);
      g.beginFill(0xffffff, 0.05).drawRoundedRect(mark.x - cell * 0.42, mark.y - cell * 0.42, cell * 0.84, cell * 0.84, 7).endFill();
    }
    if (ghost) {
      g.lineStyle(1.5, 0xdce4e8, 0.3);
      g.beginFill(0x2a3338, 0.35).drawCircle(ghost.x, ghost.y, cell * 0.38).endFill();
    }
    token(caster, 0x2a3338, 0xdce4e8);
    g.lineStyle(0);
  }
}
