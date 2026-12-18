import { TILE_SIZE } from "../types";

/**
 * Sprite atlas registry and draw helpers.
 *
 * Systems never import image files directly (golden rule 4): they resolve a
 * `sprite` string key (e.g. "unit/allies/rifleman") through this registry. A
 * {@link SpriteProvider} knows how to draw a resolved sprite for a given frame.
 *
 * Until the art pipeline (FEAT-006) lands, {@link PlaceholderProvider} draws
 * simple coloured shapes keyed by faction and role so `npm run dev` shows
 * recognisable terrain/units/buildings. When the real atlas arrives it can
 * implement the same {@link SpriteProvider} interface and be swapped in with no
 * change to the renderer.
 *
 * 8-direction frame selection: a unit's `transform.facing` is an integer 0..7
 * (0 = east, counter-clockwise per the grid convention in `math/grid.ts`). The
 * provider receives that frame index so directional art can pick the matching
 * row; the placeholder uses it to orient a facing marker.
 */

/** A drawable sprite request. */
export interface SpriteDrawOptions {
  /** Atlas key, e.g. "unit/allies/rifleman" or "building/neutral/yard". */
  key: string;
  /** Centre position in screen (canvas) pixels. */
  x: number;
  y: number;
  /** 8-direction frame index (0..7); 0 for non-directional sprites. */
  facing: number;
  /** Render scale (camera zoom). */
  scale: number;
  /** Owning player's colour, used to tint placeholder art. */
  color: string;
  /** Logical radius in world pixels (selection radius) for sizing placeholders. */
  radius: number;
}

/** A top-left-anchored tile blit request (terrain). */
export interface TileDrawOptions {
  /** Atlas key, e.g. "terrain/grass". */
  key: string;
  /** Top-left destination corner in screen (canvas) pixels. */
  x: number;
  y: number;
  /** Destination width/height in screen pixels (tile size * zoom). */
  w: number;
  h: number;
}

/** A resolved icon frame for a HUD thumbnail: the atlas image + source rect. */
export interface IconFrameSource {
  image: CanvasImageSource;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  ready: boolean;
}

/** Something that can draw a resolved sprite onto a 2D context. */
export interface SpriteProvider {
  draw(ctx: CanvasRenderingContext2D, opts: SpriteDrawOptions): void;
  /** True once the provider can resolve `key` (real atlases may lazy-load). */
  has(key: string): boolean;
  /**
   * Blit a single non-directional frame top-left anchored and scaled to fill a
   * destination rect (used for terrain tiles). The renderer only calls this
   * after {@link has} reports true, so a provider that cannot blit tiles may
   * leave it a no-op.
   */
  drawTile(ctx: CanvasRenderingContext2D, opts: TileDrawOptions): void;
  /**
   * Optional (additive): resolve a sprite key to its icon frame (facing 0 for
   * directional sprites) for a DOM HUD thumbnail. Returns `undefined` when the
   * key is unknown. The placeholder provider omits this.
   */
  iconFrame?(key: string): IconFrameSource | undefined;
  /**
   * Optional (additive): register a callback fired when an atlas image finishes
   * decoding, so a HUD can repaint icons that began as placeholders.
   */
  onReady?(cb: () => void): void;
}

/** Kind of sprite a key refers to, derived from its `<kind>/...` prefix. */
export type SpriteKind = "unit" | "building" | "unknown";

export function spriteKind(key: string): SpriteKind {
  if (key.startsWith("unit/")) return "unit";
  if (key.startsWith("building/")) return "building";
  return "unknown";
}

/** Map an integer 0..7 facing onto a unit direction vector (east = 0, CCW). */
export function facingToVector(facing: number): { x: number; y: number } {
  const f = ((Math.round(facing) % 8) + 8) % 8;
  const angle = (f * Math.PI) / 4;
  // atan2 in grid.ts uses +y downward, so match that sign convention here.
  return { x: Math.cos(angle), y: Math.sin(angle) };
}

/**
 * Placeholder sprite provider: draws coloured shapes so the game is legible
 * before real art exists. Units are circles with a facing wedge; buildings are
 * rounded rectangles sized to their footprint. The owner colour tints the fill
 * and a role glyph hints at the unit type.
 */
export class PlaceholderProvider implements SpriteProvider {
  has(key: string): boolean {
    // The placeholder can draw unit/building markers, but it has no terrain
    // tiles: report false for terrain keys so the renderer keeps its flat-colour
    // terrain fallback until the real atlas is decoded.
    if (key.startsWith("terrain/")) return false;
    return true;
  }

  /** The placeholder has no tile art; terrain uses the flat-colour fallback. */
  drawTile(_ctx: CanvasRenderingContext2D, _opts: TileDrawOptions): void {
    // no-op
  }

  draw(ctx: CanvasRenderingContext2D, opts: SpriteDrawOptions): void {
    const kind = spriteKind(opts.key);
    if (kind === "building") {
      this.drawBuilding(ctx, opts);
    } else {
      this.drawUnit(ctx, opts);
    }
  }

  private drawUnit(ctx: CanvasRenderingContext2D, opts: SpriteDrawOptions): void {
    const r = Math.max(4, opts.radius * opts.scale);
    ctx.save();
    ctx.translate(opts.x, opts.y);

    // Body.
    ctx.fillStyle = opts.color;
    ctx.strokeStyle = "rgba(0,0,0,0.6)";
    ctx.lineWidth = Math.max(1, opts.scale);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Facing wedge.
    const dir = facingToVector(opts.facing);
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = Math.max(1.5, opts.scale * 1.2);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(dir.x * r, dir.y * r);
    ctx.stroke();

    ctx.restore();
  }

  private drawBuilding(ctx: CanvasRenderingContext2D, opts: SpriteDrawOptions): void {
    // Buildings use radius as a half-extent hint; fall back to one tile.
    const half = Math.max(TILE_SIZE * 0.6, opts.radius) * opts.scale;
    ctx.save();
    ctx.translate(opts.x, opts.y);
    ctx.fillStyle = opts.color;
    ctx.strokeStyle = "rgba(0,0,0,0.7)";
    ctx.lineWidth = Math.max(1, opts.scale);
    ctx.beginPath();
    ctx.rect(-half, -half, half * 2, half * 2);
    ctx.fill();
    ctx.stroke();
    // Inner highlight so buildings read differently from units.
    ctx.fillStyle = "rgba(255,255,255,0.18)";
    ctx.fillRect(-half * 0.6, -half * 0.6, half * 1.2, half * 0.4);
    ctx.restore();
  }
}

/**
 * The active sprite provider. Starts as the placeholder; a later feature calls
 * {@link setSpriteProvider} to install the real atlas-backed provider.
 */
let activeProvider: SpriteProvider = new PlaceholderProvider();

export function getSpriteProvider(): SpriteProvider {
  return activeProvider;
}

export function setSpriteProvider(provider: SpriteProvider): void {
  activeProvider = provider;
}

/** Convenience: draw via the active provider. */
export function drawSprite(ctx: CanvasRenderingContext2D, opts: SpriteDrawOptions): void {
  activeProvider.draw(ctx, opts);
}
