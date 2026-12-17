import { FIXED_STEP_MS, type EntityId, type Vec2 } from "../../engine/types";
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
import { canPlaceBuilding } from "../sim/production";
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

  // --- Wiring ----------------------------------------------------------------

  private submit(cmds: ReturnType<typeof contextCommand>): void {
    for (const cmd of cmds) this.match.world.submit(cmd);
  }

  private wirePointer(): void {
    const world = this.match.world;
    const pid = this.localPlayerId;
    this.pointer.setHandlers({
      onClick: (screen, mods) => {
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
          this.tryPlaceBuilding(defId);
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

  private tryPlaceBuilding(defId: string): void {
    const world = this.match.world;
    let yardTile: { tx: number; ty: number } | undefined;
    for (const id of world.ecs.query("buildingKind", "owner", "transform")) {
      if (world.ecs.get(id, "owner")!.playerId !== this.localPlayerId) continue;
      if (world.ecs.get(id, "buildingKind")!.defId !== "yard") continue;
      yardTile = world.map.worldToTile(world.ecs.get(id, "transform")!.pos);
      break;
    }
    if (!yardTile) return;
    // Find the first legal tile near the yard and submit a placeBuilding
    // command (the sim charges the cost and applies it next tick, keeping all
    // intent Command-driven per golden rule 2).
    for (let r = 2; r <= 12; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const at = { tx: yardTile.tx + dx, ty: yardTile.ty + dy };
          if (canPlaceBuilding(world, this.localPlayerId, defId, at)) {
            world.submit({ t: "placeBuilding", playerId: this.localPlayerId, defId, at });
            return;
          }
        }
      }
    }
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
