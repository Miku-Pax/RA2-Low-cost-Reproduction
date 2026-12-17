import { TILE_SIZE, type Vec2 } from "../types";

/**
 * 2D camera for the world view. Conforms to the `Camera` contract in
 * `10-interface-contracts.md`:
 *
 *   interface Camera { pos: Vec2; zoom: number;
 *     screenToWorld(p: Vec2): Vec2; worldToScreen(p: Vec2): Vec2; }
 *
 * `pos` is the world-space point shown at the centre of the viewport. `zoom`
 * is a scale factor (pixels drawn per world pixel): >1 magnifies, <1 shrinks.
 * The camera owns no canvas; it is pure geometry so the math is unit-testable
 * without a DOM. The renderer supplies the current viewport size each frame and
 * uses {@link worldToScreen} / {@link screenToWorld} for all conversions.
 *
 * Panning and zooming clamp against the map bounds so the view never scrolls
 * off the playable area. When the map is smaller than the viewport on an axis
 * the camera centres on the map along that axis instead of clamping.
 */
export interface CameraView {
  width: number;
  height: number;
}

export interface CameraBounds {
  /** Map width in tiles. */
  widthTiles: number;
  /** Map height in tiles. */
  heightTiles: number;
}

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 3;

export class Camera {
  pos: Vec2;
  zoom: number;

  /** Current viewport size in device pixels; updated by the renderer each frame. */
  view: CameraView = { width: 1, height: 1 };
  /** Map extent used to clamp the view; updated when the map changes. */
  bounds: CameraBounds = { widthTiles: 1, heightTiles: 1 };

  constructor(pos: Vec2 = { x: 0, y: 0 }, zoom = 1) {
    this.pos = { x: pos.x, y: pos.y };
    this.zoom = zoom;
  }

  /** Set the viewport size (called by the renderer when the canvas resizes). */
  setView(width: number, height: number): void {
    this.view = { width, height };
    this.clamp();
  }

  /** Set the map extent used for clamping. */
  setBounds(widthTiles: number, heightTiles: number): void {
    this.bounds = { widthTiles, heightTiles };
    this.clamp();
  }

  /** World-space width/height of the map in pixels. */
  private worldSize(): Vec2 {
    return { x: this.bounds.widthTiles * TILE_SIZE, y: this.bounds.heightTiles * TILE_SIZE };
  }

  /** World -> screen (viewport) coordinates. */
  worldToScreen(p: Vec2): Vec2 {
    return {
      x: (p.x - this.pos.x) * this.zoom + this.view.width / 2,
      y: (p.y - this.pos.y) * this.zoom + this.view.height / 2,
    };
  }

  /** Screen (viewport) -> world coordinates. */
  screenToWorld(p: Vec2): Vec2 {
    return {
      x: (p.x - this.view.width / 2) / this.zoom + this.pos.x,
      y: (p.y - this.view.height / 2) / this.zoom + this.pos.y,
    };
  }

  /** Pan by a screen-space delta (e.g. edge scroll or arrow keys). */
  panByScreen(dx: number, dy: number): void {
    this.pos.x += dx / this.zoom;
    this.pos.y += dy / this.zoom;
    this.clamp();
  }

  /** Pan by a world-space delta. */
  panByWorld(dx: number, dy: number): void {
    this.pos.x += dx;
    this.pos.y += dy;
    this.clamp();
  }

  /** Centre the camera on a world point (used by minimap clicks, group recall). */
  centerOn(p: Vec2): void {
    this.pos.x = p.x;
    this.pos.y = p.y;
    this.clamp();
  }

  /**
   * Zoom by a multiplicative factor while keeping the given screen anchor point
   * fixed in world space (zoom-to-cursor). Omitting `anchor` zooms about the
   * viewport centre.
   */
  zoomBy(factor: number, anchor?: Vec2): void {
    const pivot = anchor ?? { x: this.view.width / 2, y: this.view.height / 2 };
    const before = this.screenToWorld(pivot);
    this.zoom = clampZoom(this.zoom * factor);
    const after = this.screenToWorld(pivot);
    // Shift so the world point under the pivot stays put.
    this.pos.x += before.x - after.x;
    this.pos.y += before.y - after.y;
    this.clamp();
  }

  /** Set absolute zoom, clamped to the allowed range. */
  setZoom(zoom: number): void {
    this.zoom = clampZoom(zoom);
    this.clamp();
  }

  /**
   * Clamp {@link pos} so the viewport stays within the map. The half-extent of
   * the view in world units is `view/2/zoom`. When the map is smaller than the
   * view on an axis the camera centres the map on that axis.
   */
  clamp(): void {
    const world = this.worldSize();
    const halfW = this.view.width / 2 / this.zoom;
    const halfH = this.view.height / 2 / this.zoom;

    if (world.x <= halfW * 2) {
      this.pos.x = world.x / 2;
    } else {
      this.pos.x = Math.max(halfW, Math.min(world.x - halfW, this.pos.x));
    }
    if (world.y <= halfH * 2) {
      this.pos.y = world.y / 2;
    } else {
      this.pos.y = Math.max(halfH, Math.min(world.y - halfH, this.pos.y));
    }
  }
}

export function clampZoom(zoom: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
}

export function createCamera(pos?: Vec2, zoom?: number): Camera {
  return new Camera(pos, zoom);
}
