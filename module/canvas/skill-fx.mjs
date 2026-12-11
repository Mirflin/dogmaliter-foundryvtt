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
 * The data: `{scene, fx, cell, flights: [{from, to}], bursts: [{x, y,
 * radius, area, flight, t}]}` - points in pixels, `cell` the grid's size; a
 * burst with `flight` waits for that flight to come `t` (0..1) of the way.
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
    // The flights: how long each takes, at the look's speed (a cell is 100 px at speed 1: 1.6 px/ms).
    const speed = 1.6 * this.fx.speed * (this.cell / 100);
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
        duration: Math.clamp(distance / speed, 90, 2600),
        head,
        stamped: 0,
        jitter: null,
        jitterAt: -1,
      };
    });
    // The bursts: when each starts, how big, how long.
    const length = 650 * this.fx.duration * (this.fx.burst === 'mist' ? 1.8 : 1);
    this.bursts = (data.bursts ?? []).map((burst) => {
      const flight = Number.isInteger(burst.flight) ? this.flights[burst.flight] : null;
      const at = flight ? flight.duration * Math.clamp(burst.t ?? 1, 0, 1) : 0;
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
    this.end = Math.max(flightsEnd, burstsEnd) + 700;
  }

  /** One frame; false when it is over. */
  step(ms, frames) {
    this.time += ms;
    this.back.clear();
    this.front.clear();
    for (const flight of this.flights) this.#flight(flight);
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
  const flights = [];
  const bursts = [];
  if (shot) {
    if (shot.mode === 'self') {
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
  } else if (targets.length) {
    targets.forEach((token, index) => {
      flights.push({ from: origin, to: { x: token.center.x, y: token.center.y } });
      bursts.push({ x: token.center.x, y: token.center.y, flight: index, t: 1 });
    });
  } else {
    bursts.push({ ...origin });
  }
  return { scene: canvas.scene?.id ?? null, fx, cell: canvas.grid.size, flights, bursts };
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
    this.timer = null;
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
    const { data, dummies, area, caster } = this.#layout();
    this.#drawBoard(dummies, area, caster);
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
    let area = null;
    if (mode === 'self') {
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
    return { data: { fx: this.fx, cell, flights, bursts }, dummies, area, caster };
  }

  /** The board: a faint grid, the area, the user (light) and the dummies (red). */
  #drawBoard(dummies, area, caster) {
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
      g.beginFill(0xffffff, 0.03).drawCircle(area.x, area.y, area.radius).endFill();
    }
    const token = (point, fill, ring) => {
      g.lineStyle(2, ring, 0.9);
      g.beginFill(fill, 1).drawCircle(point.x, point.y, cell * 0.38).endFill();
    };
    for (const dummy of dummies) token(dummy, 0x3a1f22, 0xc8463f);
    token(caster, 0x2a3338, 0xdce4e8);
    g.lineStyle(0);
  }
}
