import { FIXED_STEP_MS, TILE_SIZE, type EntityId, type Vec2 } from "../../engine/types";
import { Camera } from "../../engine/render/camera";
import { Renderer } from "../../engine/render/world";
import { Minimap, minimapClickToCamera, MinimapLayout, AttackPings } from "../../engine/render/minimap";
import { PointerInput } from "../../engine/input/pointer";
import { nextIdleUnit } from "../../engine/input/idle";
import { createFog } from "../../engine/map/fog";
import { createAudio, type Mixer } from "../../engine/audio/mixer";
import { bindAudio } from "../audio/bindings";
import {
  Selection,
  pickAt,
  pickInRect,
  pickSameKindOnScreen,
  rectFromCorners,
  type Rect,
} from "../../engine/input/selection";
import { ControlGroups, isGroupSlot } from "../../engine/input/controlgroups";
import { Hud } from "../ui/hud";
import { contextCommand, attackMoveCommand, stopCommand, rallyCommand } from "../ui/commands";
import { buildability, buildStatus, canPlaceBuilding } from "../sim/production";
import { getBuilding, getUnit } from "../data";
import type { GameWorld } from "../sim/world";
import type { TileMap } from "../../engine/map/tilemap";

/**
 * The minimum a runtime must expose for {@link MatchView} to drive it. Both the
 * skirmish {@link SkirmishMatch} and the campaign MissionRuntime satisfy this,
 * so the same canvas/input/HUD stack renders both.
 */
export interface MatchLike {
  readonly world: GameWorld;
  readonly map: TileMap;
  readonly localPlayerId: number;
  readonly isOver: boolean;
  /** Advance one fixed sim tick. */
  step(): unknown;
  /** Camera focus in world (pixel) coordinates at mission start. */
  cameraFocus(): Vec2;
}

/**
 * Live-match view + input runtime.
 *
 * This is the render/input/HUD/minimap/audio stack extracted from the FEAT-004
 * demo bootstrap and re-pointed at a {@link SkirmishMatch}. It owns the browser
 * concerns only (canvas, camera, pointer, DOM HUD, audio); it reads the match's
 * `world` and submits player intent as `Command`s, never mutating sim state
 * directly (golden rules 1 & 2). The simulation is advanced by
 * {@link SkirmishMatch.step}, not here.
 *
 * The router (main.ts) creates one `MatchView` per match, calls {@link start}
 * to run it, and {@link dispose} to tear it down on quit / match end.
 */
export class MatchView {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly camera: Camera;
  private readonly renderer: Renderer;
  private readonly fog: ReturnType<typeof createFog>;
  private readonly hud: Hud;
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimap: Minimap;
  private readonly pings: AttackPings;
  private readonly audio: Mixer;
  private readonly audioCues: ReturnType<typeof bindAudio>;
  private readonly selection: Selection;
  private readonly groups: ControlGroups;
  private readonly pointer: PointerInput;

  private readonly localPlayerId: number;
  private rafId = 0;
  private lastFrameMs = 0;
  private accumulatorMs = 0;
  private paused = false;
  private disposed = false;
  private attackMoveArmed = false;
  private minimapDragging = false;
  /**
   * Building placement mode: set to the defId of a Ready building when the
   * player clicks its (Ready) HUD icon. While set, the cursor shows a footprint
   * preview that follows the mouse (green when legal, red otherwise); a left
   * click on a legal tile places it, right-click / Esc cancels. View-side only;
   * placement is submitted as a `placeReadyBuilding` command.
   */
  private placingDefId: string | null = null;
  /** Last entity the idle-unit hotkey centred on, for stable cycling. */
  private lastIdleFocus = 0;

  private readonly disposers: Array<() => void> = [];

  constructor(
    private readonly match: MatchLike,
    host: HTMLElement,
    private readonly onQuit: () => void,
    /** Optional per-frame hook (e.g. campaign objective tracker). */
    private readonly onFrame?: () => void,
  ) {
    const world = match.world;
    this.localPlayerId = match.localPlayerId >= 0 ? match.localPlayerId : 0;

    // Fog is view-side state (revealed from the local player's vision each tick).
    this.fog = createFog(match.map.width, match.map.height);

    this.canvas = document.createElement("canvas");
    this.canvas.style.position = "absolute";
    this.canvas.style.inset = "0";
    host.appendChild(this.canvas);
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");
    this.ctx = ctx;

    this.camera = new Camera();
    this.camera.setBounds(match.map.width, match.map.height);
    // Center on the match's starting focus (local base / mission intro).
    this.camera.centerOn(match.cameraFocus());
    this.camera.setZoom(1.5);

    this.renderer = new Renderer(ctx, { viewerPlayerId: this.localPlayerId, fog: this.fog });

    this.hud = new Hud();
    this.hud.mount(host);
    this.minimapCanvas = document.createElement("canvas");
    this.minimapCanvas.width = 200;
    this.minimapCanvas.height = 200;
    this.minimapCanvas.style.width = "100%";
    this.minimapCanvas.style.height = "100%";
    this.hud.minimapHost.appendChild(this.minimapCanvas);
    this.pings = new AttackPings();
    this.pings.attach(world, this.localPlayerId);
    this.disposers.push(() => this.pings.detach());
    this.minimap = new Minimap(this.minimapCanvas, {
      viewerPlayerId: this.localPlayerId,
      fog: this.fog,
      pings: this.pings,
    });

    this.audio = createAudio(window);
    this.audioCues = bindAudio(world.events, this.audio, { localPlayerId: this.localPlayerId });

    this.wireAlerts(world);

    this.selection = new Selection(world);
    this.groups = new ControlGroups(world);
    this.pointer = new PointerInput(this.canvas, this.camera);
    this.pointer.attach();

    this.wirePointer();
    this.wireHud();
    this.wireMinimap();
    this.wireResize();
    this.revealFog();
  }

  /** Begin the render loop. The caller runs the match; this drives view + ticks. */
  start(): void {
    this.lastFrameMs = performance.now();
    const frame = (nowMs: number): void => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(frame);
      this.tickAndRender(nowMs);
    };
    this.rafId = requestAnimationFrame(frame);
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  /**
   * Reveal a map area for the local player (used by campaign trigger `reveal`
   * actions). Fog is re-derived from unit vision each tick, so this is a
   * one-shot hint that exposes a region the player has not yet scouted.
   */
  revealArea(tx: number, ty: number, radiusTiles: number): void {
    this.fog.reveal(this.localPlayerId, tx, ty, radiusTiles);
  }

  get isPaused(): boolean {
    return this.paused;
  }

  /** Tear down all DOM, listeners and the render loop. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.pointer.detach();
    for (const d of this.disposers) d();
    this.canvas.remove();
    this.hud.root.remove();
  }

  // --- Per-frame -------------------------------------------------------------

  private tickAndRender(nowMs: number): void {
    // Fixed-step accumulator so the sim advances deterministically regardless of
    // frame rate; render interpolates with the leftover alpha.
    const frameMs = Math.min(100, nowMs - this.lastFrameMs);
    this.lastFrameMs = nowMs;
    if (!this.paused && !this.match.isOver) {
      this.accumulatorMs += frameMs;
      while (this.accumulatorMs >= FIXED_STEP_MS) {
        this.match.step();
        this.selection.prune();
        this.groups.pruneAll();
        this.revealFog();
        this.accumulatorMs -= FIXED_STEP_MS;
        if (this.match.isOver) break;
      }
    }
    const alpha = this.paused ? 0 : this.accumulatorMs / FIXED_STEP_MS;
    this.render(alpha);
  }

  private render(alpha: number): void {
    this.pointer.updatePan(FIXED_STEP_MS, { x: this.canvas.width, y: this.canvas.height });
    if (!this.paused) this.pings.tick(FIXED_STEP_MS);
    this.renderer.draw(this.match.world, this.camera, alpha);
    this.drawMarquee();
    this.drawPlacementPreview();
    this.minimap.draw(this.match.world, this.camera);
    this.hud.update(this.match.world, this.localPlayerId, this.selection.toArray());
    this.onFrame?.();
  }

  /** Subscribe to sim events that surface as HUD alerts (UX item 10). */
  private wireAlerts(world: import("../sim/world").GameWorld): void {
    const now = (): number => world.tick * FIXED_STEP_MS;
    const mine = (playerId: number): boolean => playerId === this.localPlayerId;
    this.disposers.push(
      world.events.on("lowPower", ({ playerId }) => {
        if (mine(playerId)) this.hud.raiseAlert("power", "Low power", now());
      }),
      world.events.on("insufficientFunds", ({ playerId }) => {
        if (mine(playerId)) this.hud.raiseAlert("funds", "Insufficient funds", now());
      }),
      world.events.on("underAttack", ({ playerId }) => {
        if (mine(playerId)) this.hud.raiseAlert("attack", "Under attack!", now());
      }),
    );
  }

  private drawMarquee(): void {
    const box = this.pointer.dragBox;
    if (!box) return;
    const r: Rect = rectFromCorners(box.startScreen, box.currentScreen);
    this.ctx.strokeStyle = "rgba(138,255,223,0.9)";
    this.ctx.lineWidth = 1;
    this.ctx.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  }

  /**
   * Draw the building footprint preview that follows the cursor while in
   * placement mode: a translucent grid box, green on a legal tile and red on an
   * illegal one (unbuildable terrain / overlap / outside build radius / fog).
   * Pure view layer; it reads the sim and fog but never mutates them.
   */
  private drawPlacementPreview(): void {
    const defId = this.placingDefId;
    if (!defId) return;
    // Drop placement mode if the building is no longer Ready (e.g. the yard was
    // destroyed, or the item was cancelled from the queue panel).
    const status = buildStatus(this.match.world, this.localPlayerId);
    if (status.defId !== defId || !status.ready) {
      this.placingDefId = null;
      return;
    }
    const def = getBuilding(defId);
    const origin = this.placementOriginTile(defId);
    if (!def || !origin) return;
    const legal = this.placementLegal(defId, origin);
    const ctx = this.ctx;
    const z = this.camera.zoom;
    const cell = TILE_SIZE * z;
    const tl = this.camera.worldToScreen({ x: origin.tx * TILE_SIZE, y: origin.ty * TILE_SIZE });
    const w = def.footprint.w * cell;
    const h = def.footprint.h * cell;

    ctx.save();
    ctx.fillStyle = legal ? "rgba(80,220,120,0.28)" : "rgba(230,70,70,0.28)";
    ctx.strokeStyle = legal ? "rgba(120,255,160,0.95)" : "rgba(255,90,90,0.95)";
    ctx.lineWidth = 2;
    ctx.fillRect(tl.x, tl.y, w, h);
    ctx.strokeRect(tl.x, tl.y, w, h);
    // Per-tile grid lines so the footprint reads as a build grid.
    ctx.lineWidth = 1;
    ctx.strokeStyle = legal ? "rgba(120,255,160,0.5)" : "rgba(255,90,90,0.5)";
    for (let dx = 1; dx < def.footprint.w; dx++) {
      ctx.beginPath();
      ctx.moveTo(tl.x + dx * cell, tl.y);
      ctx.lineTo(tl.x + dx * cell, tl.y + h);
      ctx.stroke();
    }
    for (let dy = 1; dy < def.footprint.h; dy++) {
      ctx.beginPath();
      ctx.moveTo(tl.x, tl.y + dy * cell);
      ctx.lineTo(tl.x + w, tl.y + dy * cell);
      ctx.stroke();
    }
    ctx.restore();
  }

  // --- Wiring ----------------------------------------------------------------

  private submit(cmds: ReturnType<typeof contextCommand>): void {
    for (const cmd of cmds) this.match.world.submit(cmd);
  }

  private wirePointer(): void {
    const world = this.match.world;
    const pid = this.localPlayerId;
    this.pointer.setHandlers({
      onClick: (screen, mods) => {
        // In building placement mode a left click drops the building; it never
        // selects/deselects units.
        if (this.placingDefId) {
          this.tryPlaceAtCursor();
          return;
        }
        const worldPt = this.camera.screenToWorld(screen);
        if (this.attackMoveArmed) {
          this.submit(attackMoveCommand(world, worldPt, this.selection.toArray()));
          this.attackMoveArmed = false;
          this.audioCues.order();
          return;
        }
        const hit = pickAt(world, worldPt);
        const owned = hit !== 0 && world.ecs.get(hit, "owner")?.playerId === pid;
        if (owned) {
          this.selection.apply([hit], mods.shift ? "add" : "replace");
          this.audioCues.select();
        } else if (!mods.shift) {
          this.selection.clear();
        }
      },
      onDoubleClick: (screen, mods) => {
        const worldPt = this.camera.screenToWorld(screen);
        const hit = pickAt(world, worldPt);
        if (hit === 0 || world.ecs.get(hit, "owner")?.playerId !== pid) return;
        const sameKind = pickSameKindOnScreen(world, pid, hit, this.viewportRect());
        this.selection.apply(sameKind, mods.shift ? "add" : "replace");
      },
      onBoxSelect: (rect, mods) => {
        const ids = pickInRect(world, pid, rect);
        this.selection.apply(ids, mods.shift ? "add" : "replace");
        if (ids.length > 0) this.audioCues.select();
      },
      onContext: (screen, mods) => {
        // Right-click cancels building placement mode (building stays Ready).
        if (this.placingDefId) {
          this.cancelPlacement();
          return;
        }
        const worldPt = this.camera.screenToWorld(screen);
        const sel = this.selection.toArray();
        const rally = rallyCommand(world, pid, sel, worldPt);
        if (rally.length > 0) {
          this.submit(rally);
          this.audioCues.order();
          return;
        }
        const hit = pickAt(world, worldPt);
        const cmds = contextCommand(
          world,
          { entity: hit, world: worldPt },
          { playerId: pid, selection: sel, queue: mods.shift },
        );
        this.submit(cmds);
        if (cmds.length > 0) this.audioCues.order();
      },
      onKey: (key, mods) => this.handleKey(key, mods.ctrl, mods.shift),
    });
  }

  private handleKey(key: string, ctrl: boolean, shift: boolean): void {
    const n = Number(key);
    if (isGroupSlot(n)) {
      if (ctrl) {
        if (shift) this.groups.append(n, this.selection.toArray());
        else this.groups.assign(n, this.selection.toArray());
      } else {
        const now = performance.now();
        const doubleTap = this.groups.wasDoubleTap(n, now);
        const members = this.groups.recall(n, now);
        this.selection.set(members);
        if (doubleTap && members.length > 0) this.centerOnEntities(members);
      }
      return;
    }
    const world = this.match.world;
    const sel = this.selection.toArray();
    switch (key) {
      case "a":
        this.attackMoveArmed = true;
        break;
      case "s":
        this.submit(stopCommand(world, sel));
        break;
      case "g":
        // Guard stance; shift+G sets hold-fire (both via setStance command).
        world.submit({ t: "setStance", units: sel, stance: shift ? "holdFire" : "guard" });
        break;
      case "d":
        // Default (aggressive) stance.
        world.submit({ t: "setStance", units: sel, stance: "aggressive" });
        break;
      case "r":
        // Toggle repair on the selection (buildings and damaged units).
        if (sel.length > 0) world.submit({ t: "toggleRepair", entities: sel });
        break;
      case "k": {
        // Sell the single selected owned building for a partial refund.
        const building = sel.find(
          (id) =>
            world.ecs.has(id, "buildingKind") &&
            world.ecs.get(id, "owner")?.playerId === this.localPlayerId,
        );
        if (building !== undefined) world.submit({ t: "sellBuilding", building });
        break;
      }
      case "e":
        this.focusNextIdle(false);
        break;
      case "h":
        this.focusNextIdle(true);
        break;
      case "escape":
        if (this.placingDefId) {
          // Esc first cancels placement mode (building stays Ready).
          this.cancelPlacement();
          break;
        }
        this.selection.clear();
        this.attackMoveArmed = false;
        break;
      case "p":
        this.setPaused(!this.paused);
        break;
    }
  }

  /** Select + centre the next idle unit (or harvester) for the local player. */
  private focusNextIdle(harvestersOnly: boolean): void {
    const next = nextIdleUnit(this.match.world, this.localPlayerId, this.lastIdleFocus, harvestersOnly);
    if (next === 0) return;
    this.lastIdleFocus = next;
    this.selection.set([next]);
    this.centerOnEntities([next]);
  }

  private wireHud(): void {
    const world = this.match.world;
    this.hud.setCallbacks({
      onBuild: (defId) => {
        if (getBuilding(defId)) {
          this.onBuildingIconClick(defId);
          return;
        }
        const unit = getUnit(defId);
        if (!unit) return;
        const factory = this.findFactoryFor(unit.role);
        if (factory) world.submit({ t: "queueProduction", building: factory, defId });
      },
      onCancel: (index) => {
        const building = this.selection.toArray().find((id) => world.ecs.has(id, "production"));
        if (building !== undefined) world.submit({ t: "cancelProduction", building, index });
      },
      onPause: (paused) => {
        this.setPaused(paused);
        world.submit({ t: "pause", paused });
      },
      onMenu: () => this.onQuit(),
    });
  }

  private findFactoryFor(role: string): EntityId | undefined {
    const wants: Record<string, string> = {
      infantry: "infantry",
      vehicle: "vehicle",
      aircraft: "aircraft",
      ship: "ship",
      harvester: "vehicle",
      mcv: "vehicle",
    };
    const kind = wants[role] ?? "infantry";
    const world = this.match.world;
    for (const id of world.ecs.query("production", "owner", "buildingKind")) {
      if (world.ecs.get(id, "owner")!.playerId !== this.localPlayerId) continue;
      const def = getBuilding(world.ecs.get(id, "buildingKind")!.defId);
      if (def?.produces?.includes(kind as never)) return id;
    }
    return undefined;
  }

  /**
   * A building icon was clicked. Three cases, matching the RA flow:
   *   1. the building is READY (finished its drip): enter placement mode so the
   *      player positions it on the map with a footprint preview;
   *   2. the building is already in progress: ignore the click (it is building);
   *   3. otherwise: queue it for construction (drip-charged over its build time)
   *      if allowed, or raise an alert explaining why it cannot start.
   */
  private onBuildingIconClick(defId: string): void {
    const world = this.match.world;
    const nowMs = world.tick * FIXED_STEP_MS;
    const status = buildStatus(world, this.localPlayerId);

    if (status.defId === defId && status.ready) {
      // Re-click a Ready building re-enters placement mode (e.g. after cancel).
      this.placingDefId = defId;
      return;
    }
    if (status.defId === defId && !status.ready) {
      // Already under construction: nothing to do.
      return;
    }

    // Not building this one yet: try to START construction (queue on the yard).
    const verdict = buildability(world, this.localPlayerId, defId);
    if (!verdict.ok) {
      this.hud.raiseAlert("build", verdict.message ?? "Cannot build", nowMs);
      if (verdict.reason === "funds") this.audioCues.insufficientFunds();
      return;
    }
    // All building intent is Command-driven (golden rule 2): the yard hosts the
    // serial construction queue. Target the yard; the sim routes a building defId
    // to `queueBuilding`.
    const yard = this.findYard();
    if (yard === undefined) {
      this.hud.raiseAlert("build", "Needs a Construction Yard", nowMs);
      return;
    }
    world.submit({ t: "queueProduction", building: yard, defId });
  }

  /** The local player's Construction Yard entity, if any. */
  private findYard(): EntityId | undefined {
    const world = this.match.world;
    for (const id of world.ecs.query("buildingKind", "owner")) {
      if (world.ecs.get(id, "owner")!.playerId !== this.localPlayerId) continue;
      if (world.ecs.get(id, "buildingKind")!.defId === "yard") return id;
    }
    return undefined;
  }

  /** Origin tile (top-left of footprint) under the current cursor for `defId`. */
  private placementOriginTile(defId: string): { tx: number; ty: number } | null {
    const def = getBuilding(defId);
    if (!def) return null;
    const worldPt = this.camera.screenToWorld(this.pointer.pointerPos);
    const center = this.match.world.map.worldToTile(worldPt);
    // Center the footprint on the cursor tile (matches the deploy anchor math).
    return {
      tx: center.tx - Math.floor(def.footprint.w / 2),
      ty: center.ty - Math.floor(def.footprint.h / 2),
    };
  }

  /**
   * Is a placement legal for the preview? Combines the sim's placement rules
   * (terrain, overlap, build radius) with a view-side fog check: a building may
   * not be placed on tiles the local player has never explored.
   */
  private placementLegal(defId: string, origin: { tx: number; ty: number }): boolean {
    const world = this.match.world;
    if (!canPlaceBuilding(world, this.localPlayerId, defId, origin)) return false;
    const def = getBuilding(defId);
    if (!def) return false;
    for (let dy = 0; dy < def.footprint.h; dy++) {
      for (let dx = 0; dx < def.footprint.w; dx++) {
        if (!this.fog.explored(this.localPlayerId, origin.tx + dx, origin.ty + dy)) return false;
      }
    }
    return true;
  }

  /** Leave placement mode (building stays Ready and can be re-selected). */
  private cancelPlacement(): void {
    this.placingDefId = null;
  }

  /**
   * Try to place the building currently in placement mode at the cursor. On a
   * legal tile this submits `placeReadyBuilding` (no charge; the cost was paid
   * during the drip), exits placement mode, and gives audio feedback. On an
   * illegal tile it alerts and stays in placement mode. The camera is NOT moved.
   */
  private tryPlaceAtCursor(): void {
    const defId = this.placingDefId;
    if (!defId) return;
    const world = this.match.world;
    const nowMs = world.tick * FIXED_STEP_MS;
    const origin = this.placementOriginTile(defId);
    if (!origin || !this.placementLegal(defId, origin)) {
      this.hud.raiseAlert("build", "Cannot build there", nowMs);
      return;
    }
    world.submit({
      t: "placeReadyBuilding",
      playerId: this.localPlayerId,
      building: this.findYard() ?? 0,
      defId,
      at: origin,
    });
    this.placingDefId = null;
    this.audioCues.order();
  }

  private wireMinimap(): void {
    const localOf = (e: MouseEvent): Vec2 => {
      const rect = this.minimapCanvas.getBoundingClientRect();
      const sx = this.minimapCanvas.width / rect.width;
      const sy = this.minimapCanvas.height / rect.height;
      return { x: (e.clientX - rect.left) * sx, y: (e.clientY - rect.top) * sy };
    };
    const navigate = (e: MouseEvent): void => {
      const layout = new MinimapLayout(
        this.minimapCanvas.width,
        this.minimapCanvas.height,
        this.match.map.width,
        this.match.map.height,
      );
      minimapClickToCamera(layout, localOf(e), this.camera);
    };
    const onDown = (e: MouseEvent): void => {
      this.minimapDragging = true;
      navigate(e);
    };
    const onMove = (e: MouseEvent): void => {
      if (this.minimapDragging) navigate(e);
    };
    const onUp = (): void => {
      this.minimapDragging = false;
    };
    this.minimapCanvas.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    this.disposers.push(() => {
      this.minimapCanvas.removeEventListener("mousedown", onDown);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    });
  }

  private wireResize(): void {
    const resize = (): void => {
      this.canvas.width = window.innerWidth;
      this.canvas.height = window.innerHeight;
      this.camera.setView(this.canvas.width, this.canvas.height);
    };
    window.addEventListener("resize", resize);
    this.disposers.push(() => window.removeEventListener("resize", resize));
    resize();
  }

  private viewportRect(): Rect {
    const tl = this.camera.screenToWorld({ x: 0, y: 0 });
    const br = this.camera.screenToWorld({ x: this.canvas.width, y: this.canvas.height });
    return rectFromCorners(tl, br);
  }

  private centerOnEntities(ids: EntityId[]): void {
    let x = 0;
    let y = 0;
    let n = 0;
    for (const id of ids) {
      const tf = this.match.world.ecs.get(id, "transform");
      if (!tf) continue;
      x += tf.pos.x;
      y += tf.pos.y;
      n++;
    }
    if (n > 0) this.camera.centerOn({ x: x / n, y: y / n });
  }

  private revealFog(): void {
    const world = this.match.world;
    this.fog.clearFrame();
    for (const id of world.ecs.query("transform", "vision", "owner")) {
      if (world.ecs.get(id, "owner")!.playerId !== this.localPlayerId) continue;
      const tf = world.ecs.get(id, "transform")!;
      const vis = world.ecs.get(id, "vision")!;
      const tile = world.map.worldToTile(tf.pos);
      this.fog.reveal(this.localPlayerId, tile.tx, tile.ty, vis.range);
    }
  }
}
