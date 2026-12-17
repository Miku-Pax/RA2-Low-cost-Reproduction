import { TILE_SIZE, type TerrainKind, type Vec2 } from "../types";
import type { World } from "../../game/sim/world";
import type { Fog } from "../map/fog";
import { Camera } from "./camera";

/**
 * Minimap: a downscaled view of the terrain with unit blips and the current
 * camera viewport rectangle. Clicking or dragging maps a minimap pixel to a
 * world point and re-centres the camera there.
 *
 * The coordinate math is factored into {@link MinimapLayout} (pure functions)
 * so screen<->world conversion is unit-testable without a canvas. Rendering and
 * fog use the same layout. Fog is respected: blips and terrain for tiles the
 * viewer has never explored are hidden, and explored-not-visible tiles dim.
 */

/** Terrain colours for the minimap (slightly brighter than the world view). */
const MINIMAP_TERRAIN: Record<TerrainKind, string> = {
  land: "#4a6e4a",
  water: "#27507f",
  rock: "#5a5a5a",
  ore: "#b8a23a",
  gem: "#7a50a0",
  road: "#808070",
};

/**
 * Pure layout math for a minimap of `pixelW` x `pixelH` showing a map of
 * `tilesW` x `tilesH`. Preserves the map aspect ratio and letterboxes within
 * the minimap box, so a non-square map does not distort.
 */
export class MinimapLayout {
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly drawW: number;
  readonly drawH: number;

  constructor(
    readonly pixelW: number,
    readonly pixelH: number,
    readonly tilesW: number,
    readonly tilesH: number,
  ) {
    const worldW = tilesW * TILE_SIZE;
    const worldH = tilesH * TILE_SIZE;
    this.scale = Math.min(pixelW / worldW, pixelH / worldH);
    this.drawW = worldW * this.scale;
    this.drawH = worldH * this.scale;
    this.offsetX = (pixelW - this.drawW) / 2;
    this.offsetY = (pixelH - this.drawH) / 2;
  }

  /** World point -> minimap pixel (relative to the minimap's top-left). */
  worldToMinimap(p: Vec2): Vec2 {
    return {
      x: this.offsetX + p.x * this.scale,
      y: this.offsetY + p.y * this.scale,
    };
  }

  /** Minimap pixel -> world point, clamped to the map bounds. */
  minimapToWorld(p: Vec2): Vec2 {
    const worldW = this.tilesW * TILE_SIZE;
    const worldH = this.tilesH * TILE_SIZE;
    const x = (p.x - this.offsetX) / this.scale;
    const y = (p.y - this.offsetY) / this.scale;
    return {
      x: Math.max(0, Math.min(worldW, x)),
      y: Math.max(0, Math.min(worldH, y)),
    };
  }

  /** True if a minimap pixel falls inside the drawn map area. */
  contains(p: Vec2): boolean {
    return (
      p.x >= this.offsetX &&
      p.x <= this.offsetX + this.drawW &&
      p.y >= this.offsetY &&
      p.y <= this.offsetY + this.drawH
    );
  }
}

export interface MinimapOptions {
  viewerPlayerId: number;
  fog?: Fog;
}

export class Minimap {
  private readonly ctx: CanvasRenderingContext2D;
  viewerPlayerId: number;
  fog?: Fog;

  constructor(canvas: HTMLCanvasElement, opts: MinimapOptions) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("minimap: 2D context unavailable");
    this.ctx = ctx;
    this.viewerPlayerId = opts.viewerPlayerId;
    this.fog = opts.fog;
  }

  get canvas(): HTMLCanvasElement {
    return this.ctx.canvas;
  }

  /** Build the layout for the current canvas size and map. */
  layout(world: World): MinimapLayout {
    return new MinimapLayout(
      this.ctx.canvas.width,
      this.ctx.canvas.height,
      world.map.width,
      world.map.height,
    );
  }

  /** Draw terrain, blips and the camera viewport rectangle. */
  draw(world: World, cam: Camera): void {
    const ctx = this.ctx;
    const L = this.layout(world);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);

    this.drawTerrain(world, L);
    this.drawBlips(world, L);
    this.drawViewport(cam, L);
  }

  private drawTerrain(world: World, L: MinimapLayout): void {
    const ctx = this.ctx;
    const cell = TILE_SIZE * L.scale;
    const pid = this.viewerPlayerId;
    for (let ty = 0; ty < world.map.height; ty++) {
      for (let tx = 0; tx < world.map.width; tx++) {
        if (this.fog && !this.fog.explored(pid, tx, ty)) continue;
        const kind = world.map.terrainAt(tx, ty);
        const p = L.worldToMinimap({ x: tx * TILE_SIZE, y: ty * TILE_SIZE });
        ctx.fillStyle = MINIMAP_TERRAIN[kind] ?? MINIMAP_TERRAIN.land;
        ctx.fillRect(p.x, p.y, cell + 1, cell + 1);
        if (this.fog && !this.fog.visible(pid, tx, ty)) {
          ctx.fillStyle = "rgba(0,0,0,0.45)";
          ctx.fillRect(p.x, p.y, cell + 1, cell + 1);
        }
      }
    }
  }

  private drawBlips(world: World, L: MinimapLayout): void {
    const ctx = this.ctx;
    const pid = this.viewerPlayerId;
    for (const id of world.ecs.query("transform", "owner")) {
      const tf = world.ecs.get(id, "transform")!;
      const tile = world.map.worldToTile(tf.pos);
      // Hide enemy blips sitting in fog; always show the viewer's own units.
      const owner = world.ecs.get(id, "owner")!;
      if (this.fog && owner.playerId !== pid && !this.fog.visible(pid, tile.tx, tile.ty)) {
        continue;
      }
      const player = world.players[owner.playerId];
      const p = L.worldToMinimap(tf.pos);
      const isBuilding = world.ecs.has(id, "buildingKind");
      ctx.fillStyle = player?.color ?? "#ccc";
      const s = isBuilding ? 3 : 2;
      ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
    }
  }

  private drawViewport(cam: Camera, L: MinimapLayout): void {
    const ctx = this.ctx;
    const halfW = cam.view.width / 2 / cam.zoom;
    const halfH = cam.view.height / 2 / cam.zoom;
    const tl = L.worldToMinimap({ x: cam.pos.x - halfW, y: cam.pos.y - halfH });
    const br = L.worldToMinimap({ x: cam.pos.x + halfW, y: cam.pos.y + halfH });
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = 1;
    ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
  }
}

/**
 * Translate a minimap click (in minimap-local pixels) into a world point and
 * centre the camera there. Returns the world point, or null if the click fell
 * outside the drawn map area. Pure aside from mutating the passed camera.
 */
export function minimapClickToCamera(
  layout: MinimapLayout,
  localPoint: Vec2,
  cam: Camera,
): Vec2 | null {
  if (!layout.contains(localPoint)) return null;
  const world = layout.minimapToWorld(localPoint);
  cam.centerOn(world);
  return world;
}
