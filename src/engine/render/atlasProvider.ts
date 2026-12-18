/**
 * Atlas-backed {@link SpriteProvider}: the real art, replacing the placeholder.
 *
 * It consumes the frame maps + PNGs emitted by `npm run genart`. A sprite key
 * (e.g. "unit/allies/rifleman") resolves to an {@link AtlasSprite}; the 0..7
 * `facing` picks the frame for directional unit sprites. Each frame is blitted
 * centred on the requested screen position and scaled to the camera zoom.
 *
 * Images load asynchronously. Until an atlas image is decoded, {@link has}
 * reports false for its keys and {@link draw} falls back to a plain coloured
 * marker so nothing disappears mid-load. The sim is never touched (render reads
 * world only).
 */

import type { AtlasFrameMap, AtlasSprite } from "./atlas";
import { frameForFacing } from "./atlas";
import type { SpriteDrawOptions, SpriteProvider, TileDrawOptions } from "./sprites";

/** An atlas image + its frame map + decode state. */
interface LoadedAtlas {
  map: AtlasFrameMap;
  image: HTMLImageElement;
  ready: boolean;
}

/** How an image is supplied (browser uses HTMLImageElement from a URL). */
export interface AtlasSource {
  map: AtlasFrameMap;
  /** Resolved URL of the atlas PNG (Vite `?url` import). */
  url: string;
}

export class AtlasProvider implements SpriteProvider {
  private readonly atlases: LoadedAtlas[] = [];
  /** sprite key -> owning atlas, for O(1) lookup. */
  private readonly index = new Map<string, LoadedAtlas>();

  constructor(sources: AtlasSource[]) {
    for (const src of sources) this.addSource(src);
  }

  private addSource(src: AtlasSource): void {
    const image = new Image();
    const loaded: LoadedAtlas = { map: src.map, image, ready: false };
    image.onload = () => {
      loaded.ready = true;
    };
    image.src = src.url;
    this.atlases.push(loaded);
    for (const key of Object.keys(src.map.sprites)) this.index.set(key, loaded);
  }

  /** True once the owning atlas image is decoded and the key is mapped. */
  has(key: string): boolean {
    const atlas = this.index.get(key);
    return atlas !== undefined && atlas.ready;
  }

  draw(ctx: CanvasRenderingContext2D, opts: SpriteDrawOptions): void {
    const atlas = this.index.get(opts.key);
    if (!atlas || !atlas.ready) {
      this.drawFallback(ctx, opts);
      return;
    }
    const sprite: AtlasSprite = atlas.map.sprites[opts.key];
    const frame = frameForFacing(sprite, opts.facing);
    const dw = frame.w * opts.scale;
    const dh = frame.h * opts.scale;
    ctx.drawImage(
      atlas.image,
      frame.x,
      frame.y,
      frame.w,
      frame.h,
      opts.x - dw / 2,
      opts.y - dh / 2,
      dw,
      dh,
    );
  }

  /**
   * Blit a single non-directional frame top-left anchored, scaled to fill the
   * destination rect. Used by the world renderer for terrain tiles. No-op when
   * the owning atlas is not yet decoded (the renderer only calls this after
   * {@link has}, so the flat-colour fallback covers the pre-decode window).
   */
  drawTile(ctx: CanvasRenderingContext2D, opts: TileDrawOptions): void {
    const atlas = this.index.get(opts.key);
    if (!atlas || !atlas.ready) return;
    const sprite: AtlasSprite = atlas.map.sprites[opts.key];
    const frame = sprite.frames[0];
    ctx.drawImage(
      atlas.image,
      frame.x,
      frame.y,
      frame.w,
      frame.h,
      opts.x,
      opts.y,
      opts.w,
      opts.h,
    );
  }

  /** A simple coloured marker shown before the atlas image finishes decoding. */
  private drawFallback(ctx: CanvasRenderingContext2D, opts: SpriteDrawOptions): void {
    const r = Math.max(4, opts.radius * opts.scale);
    ctx.save();
    ctx.fillStyle = opts.color;
    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    ctx.arc(opts.x, opts.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
