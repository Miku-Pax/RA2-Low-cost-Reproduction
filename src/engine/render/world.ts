import { TILE_SIZE, type Player, type TerrainKind, type Vec2 } from "../types";
import type { World } from "../../game/sim/world";
import type { Fog } from "../map/fog";
import { projectiles } from "../../game/sim/projectiles";
import { getUnit, getBuilding } from "../../game/data";
import { Camera } from "./camera";
import { drawSprite, getSpriteProvider } from "./sprites";
import { terrainSpriteKey } from "./terrainSprite";

/**
 * Canvas 2D world renderer. Conforms to the `Renderer` contract in
 * `10-interface-contracts.md`:
 *
 *   interface Renderer { draw(world: World, cam: Camera, alpha: number): void; }
 *
 * Draw order (back to front) per `.tasks/08-render-camera-hud.md`:
 *   1. terrain tiles, culled to the viewport;
 *   2. entities (buildings + units) sorted by world y so lower ones overlap
 *      higher ones;
 *   3. projectiles and transient effects;
 *   4. fog overlay darkening explored-not-visible and hiding unexplored tiles;
 *   5. selection boxes and health bars for selected/owned entities.
 *
 * GOLDEN RULE 1: the renderer only READS world state; it never mutates the sim.
 * The `alpha` interpolation factor is accepted for API parity and future
 * position smoothing; positions are read directly for now (the sim exposes no
 * previous-tick snapshot), so motion is drawn at the latest tick.
 */

/** Terrain base colours used by the placeholder renderer. */
const TERRAIN_COLORS: Record<TerrainKind, string> = {
  land: "#3c5a3c",
  water: "#1f3f66",
  rock: "#4a4a4a",
  ore: "#8a7a2a",
  gem: "#5a3a7a",
  road: "#6a6a5a",
};

export interface RendererOptions {
  /** Player index whose vision drives the fog overlay (the local human). */
  viewerPlayerId: number;
  /** Optional fog of war; when present the overlay is drawn. */
  fog?: Fog;
}

export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  viewerPlayerId: number;
  fog?: Fog;

  constructor(ctx: CanvasRenderingContext2D, opts: RendererOptions) {
    this.ctx = ctx;
    this.viewerPlayerId = opts.viewerPlayerId;
    this.fog = opts.fog;
  }

  draw(world: World, cam: Camera, _alpha: number): void {
    const ctx = this.ctx;
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    cam.setView(w, h);

    ctx.fillStyle = "#101810";
    ctx.fillRect(0, 0, w, h);

    this.drawTerrain(ctx, world, cam);
    this.drawEntities(ctx, world, cam);
    this.drawProjectiles(ctx, world, cam);
    if (this.fog) this.drawFog(ctx, world, cam, this.fog);
    this.drawOverlays(ctx, world, cam);
  }

  /** Draw only the terrain tiles that intersect the viewport. */
  private drawTerrain(ctx: CanvasRenderingContext2D, world: World, cam: Camera): void {
    const map = world.map;
    const topLeft = cam.screenToWorld({ x: 0, y: 0 });
    const botRight = cam.screenToWorld({ x: ctx.canvas.width, y: ctx.canvas.height });
    const minTx = Math.max(0, Math.floor(topLeft.x / TILE_SIZE));
    const minTy = Math.max(0, Math.floor(topLeft.y / TILE_SIZE));
    const maxTx = Math.min(map.width - 1, Math.ceil(botRight.x / TILE_SIZE));
    const maxTy = Math.min(map.height - 1, Math.ceil(botRight.y / TILE_SIZE));
    const size = TILE_SIZE * cam.zoom;
    const provider = getSpriteProvider();

    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        const kind = map.terrainAt(tx, ty);
        const origin = cam.worldToScreen({ x: tx * TILE_SIZE, y: ty * TILE_SIZE });
        const key = terrainSpriteKey(kind);
        if (provider.has(key)) {
          // Blit the generated terrain tile scaled to the cell. +1 on size
          // closes sub-pixel gaps between adjacent tiles at fractional zoom.
          provider.drawTile(ctx, { key, x: origin.x, y: origin.y, w: size + 1, h: size + 1 });
        } else {
          // Flat-colour fallback until the terrain atlas is decoded.
          ctx.fillStyle = TERRAIN_COLORS[kind] ?? TERRAIN_COLORS.land;
          ctx.fillRect(origin.x, origin.y, size + 1, size + 1);
        }
      }
    }
  }

  /**
   * Draw buildings then units, all sorted by ascending world y (painter's).
   * Entities outside the viewport (plus a one-tile margin for sprites that
   * overhang their anchor) are culled so a large battle only pays for what is
   * on screen.
   */
  private drawEntities(ctx: CanvasRenderingContext2D, world: World, cam: Camera): void {
    const view = this.viewBounds(ctx, cam);
    const drawables: Array<{ id: number; y: number }> = [];
    for (const id of world.ecs.query("transform", "selectable")) {
      const tf = world.ecs.get(id, "transform")!;
      if (!inView(tf.pos, view)) continue;
      drawables.push({ id, y: tf.pos.y });
    }
    drawables.sort((a, b) => a.y - b.y || a.id - b.id);

    for (const d of drawables) {
      this.drawEntity(ctx, world, cam, d.id);
    }
  }

  /** World-space viewport rectangle expanded by a margin (one tile each side). */
  private viewBounds(
    ctx: CanvasRenderingContext2D,
    cam: Camera,
  ): { x0: number; y0: number; x1: number; y1: number } {
    const tl = cam.screenToWorld({ x: 0, y: 0 });
    const br = cam.screenToWorld({ x: ctx.canvas.width, y: ctx.canvas.height });
    const m = TILE_SIZE * 2;
    return { x0: tl.x - m, y0: tl.y - m, x1: br.x + m, y1: br.y + m };
  }

  private drawEntity(ctx: CanvasRenderingContext2D, world: World, cam: Camera, id: number): void {
    const tf = world.ecs.get(id, "transform")!;
    const sel = world.ecs.get(id, "selectable");
    const owner = world.ecs.get(id, "owner");
    const player = owner ? world.players[owner.playerId] : undefined;

    const def = defFor(world, id);
    if (!def) return;

    const screen = cam.worldToScreen(tf.pos);
    drawSprite(ctx, {
      key: def.sprite,
      x: screen.x,
      y: screen.y,
      facing: tf.facing,
      scale: cam.zoom,
      color: player?.color ?? "#999999",
      radius: sel?.radius ?? TILE_SIZE * 0.4,
    });
  }

  private drawProjectiles(ctx: CanvasRenderingContext2D, world: World, cam: Camera): void {
    const list = projectiles(world);
    if (list.length === 0) return;
    const view = this.viewBounds(ctx, cam);
    ctx.fillStyle = "#ffe08a";
    for (const p of list) {
      if (p.done) continue;
      if (!inView(p.pos, view)) continue; // cull off-screen shots
      const s = cam.worldToScreen(p.pos);
      const r = Math.max(1.5, 2.5 * cam.zoom);
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Darken explored-not-visible tiles and black out unexplored tiles. */
  private drawFog(ctx: CanvasRenderingContext2D, world: World, cam: Camera, fog: Fog): void {
    const map = world.map;
    const topLeft = cam.screenToWorld({ x: 0, y: 0 });
    const botRight = cam.screenToWorld({ x: ctx.canvas.width, y: ctx.canvas.height });
    const minTx = Math.max(0, Math.floor(topLeft.x / TILE_SIZE));
    const minTy = Math.max(0, Math.floor(topLeft.y / TILE_SIZE));
    const maxTx = Math.min(map.width - 1, Math.ceil(botRight.x / TILE_SIZE));
    const maxTy = Math.min(map.height - 1, Math.ceil(botRight.y / TILE_SIZE));
    const size = TILE_SIZE * cam.zoom;
    const pid = this.viewerPlayerId;

    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        const visible = fog.visible(pid, tx, ty);
        if (visible) continue;
        const explored = fog.explored(pid, tx, ty);
        ctx.fillStyle = explored ? "rgba(0,0,0,0.5)" : "rgba(0,0,0,0.9)";
        const origin = cam.worldToScreen({ x: tx * TILE_SIZE, y: ty * TILE_SIZE });
        ctx.fillRect(origin.x, origin.y, size + 1, size + 1);
      }
    }
  }

  /** Selection rings/boxes and health bars for selected entities. */
  private drawOverlays(ctx: CanvasRenderingContext2D, world: World, cam: Camera): void {
    const view = this.viewBounds(ctx, cam);
    for (const id of world.ecs.query("transform", "selectable")) {
      const sel = world.ecs.get(id, "selectable")!;
      if (!sel.selected) continue;
      const tf = world.ecs.get(id, "transform")!;
      if (!inView(tf.pos, view)) continue;
      const screen = cam.worldToScreen(tf.pos);
      const r = Math.max(5, sel.radius * cam.zoom) + 2;

      // Selection box.
      ctx.strokeStyle = "#8affdf";
      ctx.lineWidth = Math.max(1, cam.zoom);
      ctx.strokeRect(screen.x - r, screen.y - r, r * 2, r * 2);

      // Health bar above the entity.
      const health = world.ecs.get(id, "health");
      if (health) {
        const barW = r * 2;
        const barH = Math.max(2, 3 * cam.zoom);
        const frac = Math.max(0, Math.min(1, health.hp / health.max));
        const bx = screen.x - r;
        const by = screen.y - r - barH - 2;
        ctx.fillStyle = "rgba(0,0,0,0.6)";
        ctx.fillRect(bx, by, barW, barH);
        ctx.fillStyle = healthColor(frac);
        ctx.fillRect(bx, by, barW * frac, barH);
      }
    }
  }
}

/** True when a world point lies within an expanded viewport rectangle. */
function inView(
  p: Vec2,
  view: { x0: number; y0: number; x1: number; y1: number },
): boolean {
  return p.x >= view.x0 && p.x <= view.x1 && p.y >= view.y0 && p.y <= view.y1;
}

/** Resolve a drawable entity's def (unit or building) via its kind component. */
function defFor(world: World, id: number): { sprite: string } | undefined {
  const uk = world.ecs.get(id, "unitKind");
  if (uk) return getUnit(uk.defId);
  const bk = world.ecs.get(id, "buildingKind");
  if (bk) return getBuilding(bk.defId);
  return undefined;
}

/** Green -> yellow -> red health bar colour. */
export function healthColor(frac: number): string {
  if (frac > 0.6) return "#4caf50";
  if (frac > 0.3) return "#e0c040";
  return "#d04040";
}

/** Player colour lookup with a neutral fallback (used by minimap/HUD too). */
export function playerColor(players: Player[], playerId: number): string {
  return players[playerId]?.color ?? "#999999";
}

export type { Vec2 };
