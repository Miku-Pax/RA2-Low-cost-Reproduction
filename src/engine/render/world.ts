import { TILE_SIZE, type Player, type TerrainKind, type Vec2 } from "../types";
import type { World } from "../../game/sim/world";
import type { Fog } from "../map/fog";
import { projectiles } from "../../game/sim/projectiles";
import { getUnit, getBuilding } from "../../game/data";
import { Camera } from "./camera";
import { drawSprite, getSpriteProvider } from "./sprites";
import { terrainSpriteKey } from "./terrainSprite";
import {
  accentFactionColor,
  factionColor,
  footprintHalfExtentPx,
  labelText,
  badgeGlyph,
  shouldAccentBuilding,
  shouldDrawPersistentBar,
  shouldShowLabel,
  type OverlayDef,
} from "./overlays";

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
  /**
   * Entity currently under the pointer, or 0 for none. Set by the view
   * (matchview) each frame BEFORE {@link draw}; the renderer reads it to show a
   * name label on hover. Threading it through a public field keeps the frozen
   * `draw(world, cam, alpha)` signature intact. The renderer never writes it.
   */
  hoveredEntityId = 0;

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
    const radius = sel?.radius ?? TILE_SIZE * 0.4;
    const ownerColor = player?.color ?? "#999999";
    const isBuilding = world.ecs.has(id, "buildingKind");

    // Buildings frame their real footprint (2x2 ~48px, 3x3 ~72px world), not a
    // single-tile box sized from the selection radius, so the owner outline and
    // the faction accent extend to the building's visible edges. Units keep the
    // radius-based ground ellipse.
    const fp = isBuilding
      ? footprintHalfExtentPx(def.footprint, cam.zoom, radius * cam.zoom)
      : { halfW: radius * cam.zoom, halfH: radius * cam.zoom };

    // Owner ring / base plate UNDER the sprite so mine-vs-enemy-vs-faction is
    // always visible without selecting (player colour, not the baked faction
    // art). Two players of the same faction are told apart by this colour.
    this.drawOwnerMarker(ctx, screen.x, screen.y, fp.halfW, fp.halfH, radius * cam.zoom, ownerColor, isBuilding);

    // Faction-accent trim for SHARED (neutral) buildings. The atlas has one
    // neutral frame per shared building, so the body is identical for both
    // sides; here we overlay an owner-faction accent (cool steel-blue for
    // Western Pact, warm olive/red for Red Union) so the SAME barracks / war
    // factory / refinery reads as its owner's side. Faction-specific structures
    // already bake their palette into the frame and are skipped. The under-sprite
    // part is drawn here; a corner chip is stamped AFTER the sprite below so the
    // accent is never fully occluded by the opaque building body. Reads sim only.
    const accent =
      isBuilding && player && shouldAccentBuilding(def)
        ? accentFactionColor(player.faction)
        : undefined;
    if (accent) {
      this.drawFactionAccentBase(ctx, screen.x, screen.y, fp.halfW, fp.halfH, accent);
    }

    drawSprite(ctx, {
      key: def.sprite,
      x: screen.x,
      y: screen.y,
      facing: tf.facing,
      scale: cam.zoom,
      color: ownerColor,
      radius,
    });

    // Faction corner chip ON TOP of the sprite so a shared building's side
    // always reads even when the body covers the under-sprite trim band.
    if (accent) {
      this.drawFactionAccentOverlay(ctx, screen.x, screen.y, fp.halfW, fp.halfH, accent);
    }
  }

  /**
   * Draw the always-on owner marker beneath an entity: a translucent ground
   * ring/disc for units, a rounded footprint outline for buildings, both in the
   * owning player's colour. Read-only; never touches sim state.
   */
  private drawOwnerMarker(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    halfW: number,
    halfH: number,
    rPx: number,
    color: string,
    isBuilding: boolean,
  ): void {
    ctx.save();
    if (isBuilding) {
      // Frame the building's real footprint (per-axis half extents) so the
      // outline hugs the visible body rather than a one-tile box.
      const hw = Math.max(6, halfW);
      const hh = Math.max(6, halfH);
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = Math.max(1.5, 2 * (Math.min(hw, hh) / 24));
      const corner = Math.max(2, Math.min(hw, hh) * 0.2);
      roundRectPath(ctx, cx - hw, cy - hh, hw * 2, hh * 2, corner);
      ctx.stroke();
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = color;
      ctx.fill();
    } else {
      const r = Math.max(4, rPx);
      // Flattened ground ellipse so units read as standing on the ground.
      ctx.translate(cx, cy + r * 0.25);
      ctx.scale(1, 0.5);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = Math.max(1.2, r * 0.12);
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Under-sprite faction accent for a SHARED (neutral) building: an owner-
   * faction edge frame sized to the building's real FOOTPRINT (not the one-tile
   * selection radius) so it reaches the body's visible edges, plus corner ticks
   * framing the top. Inset just inside the player-colour owner outline so both
   * channels stay legible (player colour = whose, faction accent = which side).
   * Painted before the sprite; the opaque body may still cover the top band for
   * tall silhouettes, so {@link drawFactionAccentOverlay} stamps an on-top chip
   * that always reads. Read-only.
   */
  private drawFactionAccentBase(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    halfW: number,
    halfH: number,
    color: string,
  ): void {
    const hw = Math.max(6, halfW);
    const hh = Math.max(6, halfH);
    // Inset one notch inside the owner outline so the rings do not overlap.
    const inset = Math.max(1.5, Math.min(hw, hh) * 0.14);
    const x0 = cx - hw + inset;
    const x1 = cx + hw - inset;
    const yTop = cy - hh + inset;
    const band = Math.max(2, Math.min(hw, hh) * 0.22);
    ctx.save();
    // Top trim band spanning the footprint width.
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.9;
    ctx.fillRect(x0, yTop, x1 - x0, band);
    // Corner ticks dropping down the two top corners for a framed read.
    const tick = Math.max(3, Math.min(hw, hh) * 0.5);
    ctx.lineWidth = Math.max(1.5, Math.min(hw, hh) * 0.16);
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(x0 + ctx.lineWidth / 2, yTop);
    ctx.lineTo(x0 + ctx.lineWidth / 2, yTop + tick);
    ctx.moveTo(x1 - ctx.lineWidth / 2, yTop);
    ctx.lineTo(x1 - ctx.lineWidth / 2, yTop + tick);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * On-top faction accent for a SHARED (neutral) building: a small owner-
   * faction chip in the bottom-right corner of the footprint, drawn AFTER the
   * sprite so the side always reads even when the opaque building body covers
   * the under-sprite trim band. Kept small and corner-anchored so it does not
   * clutter the silhouette. Read-only.
   */
  private drawFactionAccentOverlay(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    halfW: number,
    halfH: number,
    color: string,
  ): void {
    const hw = Math.max(6, halfW);
    const hh = Math.max(6, halfH);
    const inset = Math.max(1.5, Math.min(hw, hh) * 0.14);
    // Chip scales with the footprint but is capped so big buildings are not
    // dominated by it; a short L-shaped tab hugging the bottom-right corner.
    const chip = Math.max(5, Math.min(hw, hh) * 0.42);
    const x1 = cx + hw - inset;
    const y1 = cy + hh - inset;
    ctx.save();
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = color;
    // Solid corner chip with a dark keyline so it reads on any body colour.
    ctx.fillRect(x1 - chip, y1 - chip, chip, chip);
    ctx.strokeStyle = "rgba(0,0,0,0.65)";
    ctx.lineWidth = 1;
    ctx.strokeRect(x1 - chip + 0.5, y1 - chip + 0.5, chip - 1, chip - 1);
    ctx.restore();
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

  /**
   * World-space identifiability overlays, drawn front-most:
   *   - a persistent slim health bar + faction colour strip + type badge above
   *     every VISIBLE entity (fog-respecting), not only selected ones;
   *   - a selection bracket + its health bar for selected entities (unchanged
   *     behaviour so selection never regresses);
   *   - a name label for selected or hovered entities (and a compact always-on
   *     label at high zoom).
   */
  private drawOverlays(ctx: CanvasRenderingContext2D, world: World, cam: Camera): void {
    const view = this.viewBounds(ctx, cam);
    for (const id of world.ecs.query("transform", "selectable")) {
      const tf = world.ecs.get(id, "transform")!;
      if (!inView(tf.pos, view)) continue;
      const sel = world.ecs.get(id, "selectable")!;
      const screen = cam.worldToScreen(tf.pos);
      const r = Math.max(5, sel.radius * cam.zoom) + 2;
      const visible = this.entityVisible(world, tf.pos);
      const def = defFor(world, id);

      // Persistent info bar: only for entities the viewer can currently see
      // (fog-respecting) and only when large enough on screen to avoid clutter.
      if (visible && def && shouldDrawPersistentBar(sel.radius * cam.zoom)) {
        this.drawPersistentBar(ctx, screen.x, screen.y, r, cam.zoom, world, id, def);
      }

      // Selection bracket + its health bar, on top of the always-on owner ring.
      if (sel.selected) {
        this.drawSelectionBracket(ctx, screen.x, screen.y, r, cam.zoom);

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

      // Name label on selection or hover (and at high zoom). Only for entities
      // the viewer can see, so fogged enemies stay hidden.
      if (
        def &&
        visible &&
        shouldShowLabel({
          selected: sel.selected,
          hovered: id === this.hoveredEntityId,
          zoom: cam.zoom,
        })
      ) {
        this.drawNameLabel(ctx, screen.x, screen.y - r, labelText(def), def.faction);
      }
    }
  }

  /**
   * Draw the persistent slim health bar, faction colour strip and a small type
   * badge above an entity. The health bar reuses {@link healthColor}; the strip
   * uses the FIXED faction colour (distinct from the owner ring's player
   * colour); the badge glyph encodes the building category / unit role.
   */
  private drawPersistentBar(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rPx: number,
    zoom: number,
    world: World,
    id: number,
    def: DrawableDef,
  ): void {
    const barW = rPx * 2;
    const barH = Math.max(2, 2.5 * zoom);
    const bx = cx - rPx;
    const by = cy - rPx - barH - 2;

    // Health bar (skip if no health component; still draw faction strip/badge).
    const health = world.ecs.get(id, "health");
    if (health) {
      const frac = Math.max(0, Math.min(1, health.hp / health.max));
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.fillRect(bx, by, barW, barH);
      ctx.fillStyle = healthColor(frac);
      ctx.fillRect(bx, by, barW * frac, barH);
    }

    // Faction colour strip directly below the health bar.
    const stripH = Math.max(1.5, 1.8 * zoom);
    const sy = by + barH + 1;
    ctx.fillStyle = factionColor(def.faction);
    ctx.fillRect(bx, sy, barW, stripH);

    // Type badge in the top-left corner of the bar: a small dark chip with a
    // category/role glyph so the kind reads without selecting.
    const badge = Math.max(6, 7 * zoom);
    const gx = bx - 1;
    const gy = by - badge - 1;
    ctx.fillStyle = "rgba(0,0,0,0.7)";
    ctx.fillRect(gx, gy, badge, badge);
    ctx.strokeStyle = factionColor(def.faction);
    ctx.lineWidth = 1;
    ctx.strokeRect(gx + 0.5, gy + 0.5, badge - 1, badge - 1);
    ctx.fillStyle = "#f2f2f2";
    ctx.font = `bold ${Math.max(6, Math.round(badge * 0.8))}px monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(badgeGlyph(def), gx + badge / 2, gy + badge / 2 + 0.5);
  }

  /**
   * Draw the selection marquee. Prefers the generated `ui/select-bracket`
   * atlas chrome (four corner brackets in one cell) blitted to the selection
   * box; falls back to a plain accent rectangle until the UI atlas decodes so
   * selection never visually regresses.
   */
  private drawSelectionBracket(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    zoom: number,
  ): void {
    const provider = getSpriteProvider();
    if (provider.has("ui/select-bracket")) {
      provider.drawTile(ctx, { key: "ui/select-bracket", x: cx - r, y: cy - r, w: r * 2, h: r * 2 });
      return;
    }
    ctx.strokeStyle = "#8affdf";
    ctx.lineWidth = Math.max(1, zoom);
    ctx.strokeRect(cx - r, cy - r, r * 2, r * 2);
  }

  /**
   * Crisp name text with a dark outline/backing, centred above the entity. When
   * the entity belongs to a playable faction and the UI atlas is decoded, the
   * matching faction badge (`ui/badge-allies` / `ui/badge-soviets`) is blitted
   * to the left of the text so the side reads at a glance on the label itself.
   */
  private drawNameLabel(
    ctx: CanvasRenderingContext2D,
    cx: number,
    topY: number,
    text: string,
    faction: OverlayDef["faction"],
  ): void {
    ctx.save();
    ctx.font = "bold 12px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";

    const provider = getSpriteProvider();
    const badgeKey =
      faction === "allies"
        ? "ui/badge-allies"
        : faction === "soviets"
          ? "ui/badge-soviets"
          : undefined;
    const badge = 14;
    const badgeGap = 3;
    const showBadge = badgeKey !== undefined && provider.has(badgeKey);

    const metrics = ctx.measureText(text);
    const padX = 4;
    const badgeW = showBadge ? badge + badgeGap : 0;
    const bw = metrics.width + padX * 2 + badgeW;
    const bh = 15;
    const by = topY - 8;
    const left = cx - bw / 2;
    // Dark backing for contrast against any terrain.
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    roundRectPath(ctx, left, by - bh, bw, bh, 3);
    ctx.fill();
    // Faction badge chip at the left edge of the label.
    if (showBadge && badgeKey) {
      const bx = left + padX - 1;
      const bgy = by - bh + (bh - badge) / 2;
      provider.drawTile(ctx, { key: badgeKey, x: bx, y: bgy, w: badge, h: badge });
    }
    // Text is centred in the remaining space to the right of the badge.
    const textCx = cx + badgeW / 2;
    // Outline then fill the text so it stays legible on light tiles.
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(0,0,0,0.85)";
    ctx.strokeText(text, textCx, by - 2);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(text, textCx, by - 2);
    ctx.restore();
  }

  /** True when the given world position lies on a tile the viewer can see. */
  private entityVisible(world: World, pos: Vec2): boolean {
    if (!this.fog) return true;
    const tile = world.map.worldToTile(pos);
    return this.fog.visible(this.viewerPlayerId, tile.tx, tile.ty);
  }
}

/** Trace a rounded-rectangle path (no fill/stroke); caller fills or strokes. */
function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** True when a world point lies within an expanded viewport rectangle. */
function inView(
  p: Vec2,
  view: { x0: number; y0: number; x1: number; y1: number },
): boolean {
  return p.x >= view.x0 && p.x <= view.x1 && p.y >= view.y0 && p.y <= view.y1;
}

/** The render-time view of a drawable entity's def (unit or building). */
type DrawableDef = { sprite: string } & OverlayDef;

/** Resolve a drawable entity's def (unit or building) via its kind component. */
function defFor(world: World, id: number): DrawableDef | undefined {
  const uk = world.ecs.get(id, "unitKind");
  if (uk) {
    const u = getUnit(uk.defId);
    if (!u) return undefined;
    return { sprite: u.sprite, name: u.name, faction: u.faction, role: u.role };
  }
  const bk = world.ecs.get(id, "buildingKind");
  if (bk) {
    const b = getBuilding(bk.defId);
    if (!b) return undefined;
    return {
      sprite: b.sprite,
      name: b.name,
      faction: b.faction,
      category: b.category,
      footprint: b.footprint,
    };
  }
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
