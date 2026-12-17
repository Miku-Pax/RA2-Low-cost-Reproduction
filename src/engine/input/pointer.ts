import type { Vec2 } from "../types";
import { Camera } from "../render/camera";
import { CLICK_SLOP, rectFromCorners, type Rect } from "./selection";

/**
 * Pointer and keyboard capture for the world view.
 *
 * Owns the low-level browser events (mouse down/move/up, wheel, key down/up)
 * and converts them into higher-level gestures the HUD consumes:
 *   - left drag  -> a drag-box selection (or a click when under the slop);
 *   - right click -> a context command (handled by the HUD via a callback);
 *   - wheel      -> zoom about the cursor;
 *   - arrow keys / WASD and screen-edge push -> camera pan;
 *   - modifier state (shift/ctrl) exposed for add/subtract + waypoint queueing.
 *
 * The class is DOM-facing by necessity; the geometry it relies on
 * ({@link rectFromCorners}, camera conversions) is pure and separately tested.
 * It never touches the sim; it only reports gestures and moves the camera.
 */

export interface DragBox {
  startScreen: Vec2;
  currentScreen: Vec2;
}

/** Callbacks the HUD registers to react to gestures. */
export interface PointerHandlers {
  /** A left-click that did not become a drag-box (screen point). */
  onClick?(screen: Vec2, mods: Modifiers): void;
  /** A left double-click (screen point); fires in addition to onClick. */
  onDoubleClick?(screen: Vec2, mods: Modifiers): void;
  /** A completed drag-box selection (world-space rect). */
  onBoxSelect?(rect: Rect, mods: Modifiers): void;
  /** A right-click context action (screen point). */
  onContext?(screen: Vec2, mods: Modifiers): void;
  /** A key press (already-lowercased key name) with modifiers. */
  onKey?(key: string, mods: Modifiers): void;
}

export interface Modifiers {
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
}

/** Pixels from a window edge within which the camera edge-scrolls. */
export const EDGE_MARGIN = 24;
/** Camera pan speed in screen pixels per second. */
export const PAN_SPEED = 900;
/** Wheel zoom step multiplier per notch. */
export const ZOOM_STEP = 1.1;
/** Max gap between two clicks to count as a double-click. */
export const DOUBLE_CLICK_MS = 300;

export class PointerInput {
  private readonly el: HTMLElement;
  readonly camera: Camera;
  private handlers: PointerHandlers = {};

  private dragging = false;
  private drag: DragBox | null = null;
  private lastClick: { x: number; y: number; atMs: number } | null = null;
  private readonly pointer: Vec2 = { x: 0, y: 0 };
  private readonly keys = new Set<string>();
  private readonly listeners: Array<() => void> = [];

  constructor(el: HTMLElement, camera: Camera) {
    this.el = el;
    this.camera = camera;
  }

  setHandlers(handlers: PointerHandlers): void {
    this.handlers = handlers;
  }

  /** Current drag-box (if any) for the renderer to draw a marquee. */
  get dragBox(): DragBox | null {
    return this.drag;
  }

  private mods(e: MouseEvent | KeyboardEvent): Modifiers {
    return { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey };
  }

  private localPoint(e: MouseEvent): Vec2 {
    const rect = this.el.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  /** Attach DOM listeners. Call once; {@link detach} removes them. */
  attach(): void {
    const el = this.el;
    const add = <K extends keyof HTMLElementEventMap>(
      target: HTMLElement | Window,
      type: K | string,
      fn: (e: Event) => void,
      opts?: AddEventListenerOptions,
    ): void => {
      target.addEventListener(type, fn as EventListener, opts);
      this.listeners.push(() => target.removeEventListener(type, fn as EventListener, opts));
    };

    add(el, "contextmenu", (e) => e.preventDefault());
    add(el, "mousedown", (e) => this.onMouseDown(e as MouseEvent));
    add(window, "mousemove", (e) => this.onMouseMove(e as MouseEvent));
    add(window, "mouseup", (e) => this.onMouseUp(e as MouseEvent));
    add(el, "wheel", (e) => this.onWheel(e as WheelEvent), { passive: false });
    add(window, "keydown", (e) => this.onKeyDown(e as KeyboardEvent));
    add(window, "keyup", (e) => this.onKeyUp(e as KeyboardEvent));
  }

  detach(): void {
    for (const off of this.listeners) off();
    this.listeners.length = 0;
  }

  private onMouseDown(e: MouseEvent): void {
    const p = this.localPoint(e);
    this.pointer.x = p.x;
    this.pointer.y = p.y;
    if (e.button === 0) {
      this.dragging = true;
      this.drag = { startScreen: { ...p }, currentScreen: { ...p } };
    } else if (e.button === 2) {
      this.handlers.onContext?.(p, this.mods(e));
    }
  }

  private onMouseMove(e: MouseEvent): void {
    const p = this.localPoint(e);
    this.pointer.x = p.x;
    this.pointer.y = p.y;
    if (this.dragging && this.drag) this.drag.currentScreen = { ...p };
  }

  private onMouseUp(e: MouseEvent): void {
    if (e.button !== 0 || !this.dragging || !this.drag) return;
    this.dragging = false;
    const start = this.drag.startScreen;
    const end = this.localPoint(e);
    const mods = this.mods(e);
    const moved = Math.hypot(end.x - start.x, end.y - start.y);
    if (moved <= CLICK_SLOP) {
      this.handlers.onClick?.(end, mods);
      const now = performance.now();
      const prev = this.lastClick;
      if (prev && now - prev.atMs <= DOUBLE_CLICK_MS && Math.hypot(end.x - prev.x, end.y - prev.y) <= CLICK_SLOP) {
        this.handlers.onDoubleClick?.(end, mods);
        this.lastClick = null;
      } else {
        this.lastClick = { x: end.x, y: end.y, atMs: now };
      }
    } else {
      const w0 = this.camera.screenToWorld(start);
      const w1 = this.camera.screenToWorld(end);
      this.handlers.onBoxSelect?.(rectFromCorners(w0, w1), mods);
    }
    this.drag = null;
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const factor = e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
    this.camera.zoomBy(factor, this.localPoint(e));
  }

  private onKeyDown(e: KeyboardEvent): void {
    const key = e.key.toLowerCase();
    this.keys.add(key);
    this.handlers.onKey?.(key, this.mods(e));
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.key.toLowerCase());
  }

  /**
   * Advance camera panning for a frame of `dtMs`, driven by held keys and the
   * screen edge. Call once per rendered frame. `viewportSize` lets edge-scroll
   * know where the edges are.
   */
  updatePan(dtMs: number, viewportSize: Vec2): void {
    let dx = 0;
    let dy = 0;
    if (this.keys.has("arrowleft") || this.keys.has("a")) dx -= 1;
    if (this.keys.has("arrowright") || this.keys.has("d")) dx += 1;
    if (this.keys.has("arrowup") || this.keys.has("w")) dy -= 1;
    if (this.keys.has("arrowdown") || this.keys.has("s")) dy += 1;

    // Screen-edge push.
    if (this.pointer.x <= EDGE_MARGIN) dx -= 1;
    else if (this.pointer.x >= viewportSize.x - EDGE_MARGIN) dx += 1;
    if (this.pointer.y <= EDGE_MARGIN) dy -= 1;
    else if (this.pointer.y >= viewportSize.y - EDGE_MARGIN) dy += 1;

    if (dx === 0 && dy === 0) return;
    const dist = (PAN_SPEED * dtMs) / 1000;
    const len = Math.hypot(dx, dy) || 1;
    this.camera.panByScreen((dx / len) * dist, (dy / len) * dist);
  }

  /** Current pointer position in element-local screen pixels. */
  get pointerPos(): Vec2 {
    return { x: this.pointer.x, y: this.pointer.y };
  }
}
