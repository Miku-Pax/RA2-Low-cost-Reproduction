import { FIXED_STEP_MS, TILE_SIZE, type EntityId, type TileCoord, type Vec2 } from "../../engine/types";
import { Camera } from "../../engine/render/camera";
import { Renderer } from "../../engine/render/world";
import { getSpriteProvider, type SpriteProvider } from "../../engine/render/sprites";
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
import { buildability, buildStatus, playerYard } from "../sim/production";
import { canPlaceForView, placementOrigin, type Footprint } from "./placement";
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

/** Duration of the building-landing pop-in animation, milliseconds. */
const LANDING_MS = 900;

/** One active building-landing effect (view-only, wall-clock timed). */
interface LandingFx {
  /** `performance.now()` at the moment the building landed. */
  startMs: number;
  /** Total effect length in milliseconds. */
  durationMs: number;
}

/** Lifetimes (ms) for the combat-feedback effects driven by projectile impact. */
const IMPACT_MS = 320;
const BEAM_MS = 260;

/**
 * One active combat-feedback effect (view-only, wall-clock timed). An `impact`
 * is a shell/bullet hit burst at the target; a `beam` is an energy line from
 * attacker to target. Both are started from the sim's `projectileImpact` event
 * and read the sim only (positions snapshotted when the event fired).
 */
interface CombatFx {
  kind: "impact" | "beam";
  startMs: number;
  durationMs: number;
  /** Impact / target point in world pixels. */
  to: Vec2;
  /** Beam origin (attacker) in world pixels; undefined for impacts. */
  from?: Vec2;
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
   * Active manual building-placement mode (FEAT-004), or null when not placing.
   * Entered by clicking a READY build-palette icon; a footprint-sized preview
   * follows the cursor (green when legal, red when not), left-click on a legal
   * tile submits a `placeReadyBuilding` command and exits, right-click or Esc
   * cancels. View-only intent; the sim is never mutated here (golden rule 1).
   */
  private placement: { defId: string; footprint: Footprint } | null = null;
  /**
   * CSS `cursor` values built from the UI atlas cursor sprites once decoded
   * (`url(data:...) hotx hoty, fallback`). Empty until the atlas is ready; the
   * canvas keeps the native cursor until then. `applyCursor` swaps between the
   * default and attack cursors as the attack-move affordance arms/disarms.
   */
  private cursorCss: { default: string; attack: string } | null = null;
  /** Last entity the idle-unit hotkey centred on, for stable cycling. */
  private lastIdleFocus = 0;
  /**
   * Active building-landing animations keyed by entity id. Each is a short
   * view-only effect (scale pop-in, flash, highlight ring) played when a
   * finished building auto-lands near the base. Driven by the sim's
   * `buildingAutoPlaced` event; it reads the sim but never mutates it, so the
   * simulation stays deterministic (golden rule 1).
   */
  private readonly landings = new Map<EntityId, LandingFx>();

  /**
   * Active combat-feedback effects (impact bursts + energy beams) started from
   * the sim's `projectileImpact` event. View-only and wall-clock timed, so they
   * read the sim but never mutate it and do not affect determinism.
   */
  private readonly combatFx: CombatFx[] = [];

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
    this.wireHudIcons();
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
    this.wireBuildFeedback(world);
    this.wireCombatFx(world);

    this.selection = new Selection(world);
    this.groups = new ControlGroups(world);
    this.pointer = new PointerInput(this.canvas, this.camera);
    this.pointer.attach();

    this.wirePointer();
    this.wireHud();
    this.wireMinimap();
    this.wireResize();
    this.wireCursor();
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
    this.updateHover();
    this.renderer.draw(this.match.world, this.camera, alpha);
    this.drawMarquee();
    this.drawCombatFx();
    this.drawLandings();
    this.drawPlacementPreview();
    this.minimap.draw(this.match.world, this.camera, this.selection.toArray());
    this.hud.update(this.match.world, this.localPlayerId, this.selection.toArray());
    this.onFrame?.();
  }

  /**
   * Resolve the entity under the pointer and hand its id to the renderer so it
   * can show a name label on hover. Reuses the existing {@link pickAt} logic;
   * reads the sim only and sets the id via the renderer's public field, so the
   * frozen `draw(world, cam, alpha)` signature is untouched.
   */
  private updateHover(): void {
    const worldPt = this.camera.screenToWorld(this.pointer.pointerPos);
    this.renderer.hoveredEntityId = pickAt(this.match.world, worldPt);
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

  /**
   * Surface finished-building feedback for the local player (buildings now land
   * automatically near the base). On a landing we start a view-only pop-in
   * animation at the new building, raise a clear "<Name> built" HUD alert, and
   * play the build-complete cue so the player immediately sees and hears where
   * the structure appeared. If the base is too full to land, we raise an equally
   * clear "No space to place <Name>" alert instead of failing silently.
   */
  private wireBuildFeedback(world: import("../sim/world").GameWorld): void {
    const now = (): number => world.tick * FIXED_STEP_MS;
    const mine = (playerId: number): boolean => playerId === this.localPlayerId;
    const nameOf = (defId: string): string => getBuilding(defId)?.name ?? defId;
    this.disposers.push(
      // FEAT-004: human buildings no longer auto-place. When one finishes it
      // PARKS in the READY state (FEAT-003) and emits `buildingReady`. Surface a
      // "ready - click to place" alert + cue. The CAMERA MUST NOT MOVE here (the
      // player explicitly demanded it); there is no centerOnEntities call.
      world.events.on("buildingReady", ({ playerId, defId }) => {
        if (!mine(playerId)) return;
        this.hud.raiseAlert("build", `${nameOf(defId)} ready - click to place`, now());
        this.audioCues.buildComplete();
      }),
      // A building actually landed (the player placed it, or AI placed theirs).
      // For the local player raise a "<Name> placed" alert and start the pop-in
      // effect. Still NO camera move.
      world.events.on("buildingPlaced", ({ id, playerId }) => {
        if (!mine(playerId)) return;
        this.landings.set(id, { startMs: performance.now(), durationMs: LANDING_MS });
        const defId = world.ecs.get(id, "buildingKind")?.defId ?? "";
        this.hud.raiseAlert("build", `${nameOf(defId)} placed`, now());
      }),
      // AI-only path (buildings placed near the AI base) can still report a
      // no-space failure; keep surfacing it for the local player if it ever
      // applies to them.
      world.events.on("buildPlacementBlocked", ({ playerId, defId }) => {
        if (!mine(playerId)) return;
        this.hud.raiseAlert("build", `No space to place ${nameOf(defId)}`, now());
      }),
      // Drop a landing effect if its building dies while still animating.
      world.events.on("entityDied", ({ id }) => this.landings.delete(id)),
    );
  }

  /**
   * Surface combat feedback from the sim's `projectileImpact` event: a compact
   * impact burst at every hit, and an energy beam from attacker to target for
   * beam-kind weapons (so the generated `effect/impact` and `effect/beam` atlas
   * art reaches the screen). Positions are snapshotted at event time (both
   * entities are still alive when `projectileImpact` fires, matching the ping
   * tracker); the effects are wall-clock animated and read-only, so sim
   * determinism is untouched (golden rule 1).
   */
  private wireCombatFx(world: import("../sim/world").GameWorld): void {
    const posOf = (id: EntityId): Vec2 | undefined => {
      const tf = world.ecs.get(id, "transform");
      return tf ? { x: tf.pos.x, y: tf.pos.y } : undefined;
    };
    this.disposers.push(
      world.events.on("projectileImpact", ({ target, attacker, kind }) => {
        const to = posOf(target);
        if (!to) return;
        const nowMs = performance.now();
        this.combatFx.push({ kind: "impact", startMs: nowMs, durationMs: IMPACT_MS, to });
        if (kind === "beam") {
          const from = posOf(attacker);
          if (from) this.combatFx.push({ kind: "beam", startMs: nowMs, durationMs: BEAM_MS, to, from });
        }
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
   * Draw the landing animation for any building that just auto-placed: an
   * expanding/fading highlight ring over the footprint plus a short-lived "dust"
   * burst and a bright border that pulses then settles. Purely cosmetic view
   * layer driven by wall-clock time (`performance.now`), so it reads the sim but
   * never mutates it and does not affect determinism. Finished effects are
   * pruned here so the map stays empty.
   */
  private drawLandings(): void {
    if (this.landings.size === 0) return;
    const world = this.match.world;
    const ctx = this.ctx;
    const z = this.camera.zoom;
    const nowMs = performance.now();
    for (const [id, fx] of this.landings) {
      const t = (nowMs - fx.startMs) / fx.durationMs;
      if (t >= 1) {
        this.landings.delete(id);
        continue;
      }
      const tf = world.ecs.get(id, "transform");
      const bk = world.ecs.get(id, "buildingKind");
      if (!tf || !bk) {
        this.landings.delete(id);
        continue;
      }
      const def = getBuilding(bk.defId);
      const fpW = (def?.footprint.w ?? 1) * TILE_SIZE;
      const fpH = (def?.footprint.h ?? 1) * TILE_SIZE;
      const center = this.camera.worldToScreen(tf.pos);
      const halfW = (fpW * z) / 2;
      const halfH = (fpH * z) / 2;
      // Ease-out for the pop; alpha fades across the whole effect.
      const ease = 1 - (1 - t) * (1 - t);
      const alpha = 1 - t;

      ctx.save();
      // Expanding dust/flash ring around the footprint.
      const ringPad = halfW * 0.4 + ease * halfW * 0.8;
      ctx.globalAlpha = 0.55 * alpha;
      ctx.strokeStyle = "#ffe9a0";
      ctx.lineWidth = Math.max(2, 3 * z) * alpha;
      ctx.strokeRect(
        center.x - halfW - ringPad,
        center.y - halfH - ringPad,
        (halfW + ringPad) * 2,
        (halfH + ringPad) * 2,
      );
      // Bright settling border hugging the footprint.
      ctx.globalAlpha = 0.9 * alpha;
      ctx.strokeStyle = "#fff6c8";
      ctx.lineWidth = Math.max(2, 2.5 * z);
      ctx.strokeRect(center.x - halfW, center.y - halfH, halfW * 2, halfH * 2);
      // A soft flash fill early in the effect.
      ctx.globalAlpha = 0.35 * alpha * (1 - ease);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(center.x - halfW, center.y - halfH, halfW * 2, halfH * 2);
      // Baked ground-dust puff from the effects atlas (when decoded): a couple
      // of kick-up clouds along the lower footprint edge, fading with the pop.
      const provider = getSpriteProvider();
      if (provider.has("effect/dust")) {
        ctx.globalAlpha = 0.8 * alpha;
        const dustSize = TILE_SIZE * z;
        const corners = [-0.6, 0.0, 0.6];
        for (const fx2 of corners) {
          const dx = center.x + fx2 * halfW - dustSize / 2;
          const dy = center.y + halfH - dustSize / 2;
          provider.drawTile(ctx, { key: "effect/dust", x: dx, y: dy, w: dustSize, h: dustSize });
        }
      }
      ctx.restore();
    }
  }

  /**
   * Draw active combat-feedback effects: an `effect/impact` burst at each hit
   * and an `effect/beam` energy line from attacker to target for beam weapons.
   * Both blit the generated effects atlas (via the active sprite provider) and
   * fade out over their lifetime. Wall-clock timed and read-only; finished
   * effects are pruned here. Falls back to simple primitives before the effects
   * atlas decodes so feedback never disappears mid-load.
   */
  private drawCombatFx(): void {
    if (this.combatFx.length === 0) return;
    const ctx = this.ctx;
    const z = this.camera.zoom;
    const nowMs = performance.now();
    const provider = getSpriteProvider();
    const hasImpact = provider.has("effect/impact");
    const hasBeam = provider.has("effect/beam");

    for (let i = this.combatFx.length - 1; i >= 0; i--) {
      const fx = this.combatFx[i];
      const t = (nowMs - fx.startMs) / fx.durationMs;
      if (t >= 1) {
        this.combatFx.splice(i, 1);
        continue;
      }
      const alpha = 1 - t;
      const to = this.camera.worldToScreen(fx.to);
      ctx.save();
      if (fx.kind === "beam" && fx.from) {
        const from = this.camera.worldToScreen(fx.from);
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const len = Math.hypot(dx, dy);
        const width = Math.max(4, 7 * z);
        ctx.globalAlpha = 0.85 * alpha;
        if (hasBeam && len > 0.5) {
          // Blit the vertical beam cell stretched to the segment: translate to
          // the midpoint, rotate so the cell's +y runs along the beam.
          const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
          ctx.translate(mid.x, mid.y);
          ctx.rotate(Math.atan2(dy, dx) - Math.PI / 2);
          provider.drawTile(ctx, {
            key: "effect/beam",
            x: -width / 2,
            y: -len / 2,
            w: width,
            h: len,
          });
        } else {
          ctx.strokeStyle = "#c8ecff";
          ctx.lineWidth = Math.max(2, 3 * z);
          ctx.beginPath();
          ctx.moveTo(from.x, from.y);
          ctx.lineTo(to.x, to.y);
          ctx.stroke();
        }
      } else {
        // Impact burst scaled up slightly over its short life.
        const size = (TILE_SIZE * z) * (0.7 + 0.5 * t);
        ctx.globalAlpha = alpha;
        if (hasImpact) {
          provider.drawTile(ctx, {
            key: "effect/impact",
            x: to.x - size / 2,
            y: to.y - size / 2,
            w: size,
            h: size,
          });
        } else {
          ctx.fillStyle = "#ffd27a";
          ctx.beginPath();
          ctx.arc(to.x, to.y, Math.max(2, size * 0.25), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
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
        // Manual building placement takes priority over selection (like
        // attack-move): a left-click on a legal tile places the READY building.
        if (this.placement) {
          this.tryPlaceAt(worldPt);
          return;
        }
        if (this.attackMoveArmed) {
          this.submit(attackMoveCommand(world, worldPt, this.selection.toArray()));
          this.setAttackMoveArmed(false);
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
        // Right-click cancels placement rather than issuing a move/rally order.
        if (this.placement) {
          this.exitPlacement();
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
        this.setAttackMoveArmed(true);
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
        // Esc first cancels placement mode (and consumes the event) so it does
        // not also clear the selection in that case.
        if (this.placement) {
          this.exitPlacement();
          break;
        }
        this.selection.clear();
        this.setAttackMoveArmed(false);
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

  /**
   * Feed the build-palette thumbnails from the active sprite provider. The
   * atlas provider resolves a sprite key (facing 0 for directional units) to
   * an atlas image + source rect; the HUD blits it into a small canvas. We also
   * repaint when an atlas image finishes decoding so icons fill in once ready.
   * All reads only (golden rule 1); no sim access.
   */
  private wireHudIcons(): void {
    const provider = getSpriteProvider();
    if (typeof provider.iconFrame !== "function") return;
    const resolve = provider.iconFrame.bind(provider);
    this.hud.setIconResolver((spriteKey) => resolve(spriteKey));
    if (typeof provider.onReady === "function") {
      provider.onReady(() => this.hud.paintPaletteIcons());
    }
  }

  /**
   * Build custom RA2-style cursors from the UI atlas (`ui/cursor-default`,
   * `ui/cursor-attack`) and apply them to the canvas. Each cursor sprite frame
   * is blitted into a small offscreen canvas and turned into a `url(data:...)`
   * CSS cursor with a sensible hotspot. The build is deferred until the atlas
   * image decodes (via `onReady`); until then the native cursor is used. All
   * reads only; no sim access.
   */
  private wireCursor(): void {
    const provider = getSpriteProvider();
    if (typeof provider.iconFrame !== "function") return;
    const build = (): void => {
      if (this.disposed) return;
      const css = this.buildCursors(provider);
      if (css) {
        this.cursorCss = css;
        this.applyCursor();
      }
    };
    build();
    if (typeof provider.onReady === "function") provider.onReady(build);
  }

  /**
   * Resolve the default/attack cursor sprites to CSS `cursor` strings, or null
   * if the frames are not decoded yet. The arrow's hotspot sits at its tip
   * (top-left); the attack reticle's hotspot is centred.
   */
  private buildCursors(provider: SpriteProvider): { default: string; attack: string } | null {
    const toCss = (key: string, hotX: number, hotY: number, fallback: string): string | null => {
      const frame = provider.iconFrame?.(key);
      if (!frame || !frame.ready) return null;
      const canvas = document.createElement("canvas");
      if (typeof canvas.getContext !== "function") return null;
      canvas.width = frame.sw;
      canvas.height = frame.sh;
      const cctx = canvas.getContext("2d");
      if (!cctx) return null;
      try {
        cctx.drawImage(frame.image, frame.sx, frame.sy, frame.sw, frame.sh, 0, 0, frame.sw, frame.sh);
        return `url(${canvas.toDataURL("image/png")}) ${hotX} ${hotY}, ${fallback}`;
      } catch {
        return null;
      }
    };
    const def = toCss("ui/cursor-default", 4, 3, "default");
    const atk = toCss("ui/cursor-attack", 12, 12, "crosshair");
    if (!def || !atk) return null;
    return { default: def, attack: atk };
  }

  /** Apply the correct custom cursor for the current mode (attack-move armed?). */
  private applyCursor(): void {
    if (!this.cursorCss) return;
    this.canvas.style.cursor = this.attackMoveArmed ? this.cursorCss.attack : this.cursorCss.default;
  }

  /** Arm/disarm attack-move and swap the canvas cursor to match. */
  private setAttackMoveArmed(armed: boolean): void {
    this.attackMoveArmed = armed;
    this.applyCursor();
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
   * A building icon was clicked. Two cases, matching the auto-placement flow:
   *   1. the building is already in the serial queue (under construction, or
   *      parked waiting for space): ignore the click. It finishes and lands by
   *      itself, so there is nothing for the player to position;
   *   2. otherwise: queue it for construction (drip-charged over its build time)
   *      if allowed, or raise an alert explaining why it cannot start.
   */
  private onBuildingIconClick(defId: string): void {
    const world = this.match.world;
    const nowMs = world.tick * FIXED_STEP_MS;
    const status = buildStatus(world, this.localPlayerId);

    if (status.defId === defId) {
      // This building occupies the serial queue. If it is parked READY, a click
      // toggles manual placement mode (RA2): enter it, or cancel if already in
      // it for this defId. While still under construction (not ready) a click is
      // a no-op.
      if (status.ready) {
        if (this.placement && this.placement.defId === defId) this.exitPlacement();
        else this.enterPlacement(defId);
      }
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

  /**
   * Enter manual placement mode for a READY building. Records the defId +
   * footprint so the per-frame preview and the left-click gate know what to
   * draw/place. Tells the HUD so the palette icon shows the PLACING affordance
   * (the button is never removed, fixing the "button disappears" bug). The
   * CAMERA IS NOT MOVED.
   */
  private enterPlacement(defId: string): void {
    const def = getBuilding(defId);
    if (!def) return;
    this.placement = { defId, footprint: { w: def.footprint.w, h: def.footprint.h } };
    this.hud.setPlacing(defId);
  }

  /** Exit placement mode without placing (cancel / after a successful place). */
  private exitPlacement(): void {
    if (!this.placement) return;
    this.placement = null;
    this.hud.setPlacing(null);
  }

  /**
   * Attempt to place the READY building at the tile under a world point. On a
   * legal tile this submits a `placeReadyBuilding` command (building = the local
   * player's yard, no charge) and exits placement mode; on an illegal tile it
   * stays in placement mode and raises a short "cannot place here" cue. All
   * placement intent is Command-driven (golden rule 2); the camera is not moved.
   */
  private tryPlaceAt(worldPt: Vec2): void {
    const placement = this.placement;
    if (!placement) return;
    const world = this.match.world;
    const origin = placementOrigin(placement.defId, worldPt);
    if (!origin) return;
    const legal = canPlaceForView(world, this.fog, this.localPlayerId, placement.defId, origin);
    if (!legal) {
      this.hud.raiseAlert("build", "Cannot place here", world.tick * FIXED_STEP_MS, 1500);
      return;
    }
    const yard = playerYard(world, this.localPlayerId);
    if (yard === 0) {
      this.exitPlacement();
      return;
    }
    world.submit({
      t: "placeReadyBuilding",
      playerId: this.localPlayerId,
      building: yard,
      defId: placement.defId,
      at: origin,
    });
    this.audioCues.order();
    this.exitPlacement();
  }

  /** The footprint origin tile currently under the pointer while placing. */
  private hoveredPlacementOrigin(): TileCoord | undefined {
    if (!this.placement) return undefined;
    const worldPt = this.camera.screenToWorld(this.pointer.pointerPos);
    return placementOrigin(this.placement.defId, worldPt);
  }

  /**
   * Draw the manual-placement preview: a footprint-sized, semi-transparent
   * rectangle at the tile under the cursor, GREEN when the placement is legal
   * (sim `canPlaceBuilding` + every footprint tile revealed) and RED when not.
   * Uses the same `camera.worldToScreen` blit path as {@link drawLandings} and
   * reads the sim/fog only (golden rule 1).
   */
  private drawPlacementPreview(): void {
    if (!this.placement) return;
    const origin = this.hoveredPlacementOrigin();
    if (!origin) return;
    const world = this.match.world;
    const { footprint } = this.placement;
    const legal = canPlaceForView(world, this.fog, this.localPlayerId, this.placement.defId, origin);

    const ctx = this.ctx;
    const z = this.camera.zoom;
    // Top-left world corner of the footprint origin tile.
    const topLeft = this.camera.worldToScreen({
      x: origin.tx * TILE_SIZE,
      y: origin.ty * TILE_SIZE,
    });
    const w = footprint.w * TILE_SIZE * z;
    const h = footprint.h * TILE_SIZE * z;

    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = legal ? "#49e06a" : "#e04949";
    ctx.fillRect(topLeft.x, topLeft.y, w, h);
    ctx.globalAlpha = 0.95;
    ctx.lineWidth = Math.max(2, 2 * z);
    ctx.strokeStyle = legal ? "#8affa0" : "#ff8a8a";
    ctx.strokeRect(topLeft.x, topLeft.y, w, h);
    // Per-tile grid so the player reads the footprint size at a glance.
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 1;
    for (let gx = 1; gx < footprint.w; gx++) {
      const x = topLeft.x + gx * TILE_SIZE * z;
      ctx.beginPath();
      ctx.moveTo(x, topLeft.y);
      ctx.lineTo(x, topLeft.y + h);
      ctx.stroke();
    }
    for (let gy = 1; gy < footprint.h; gy++) {
      const y = topLeft.y + gy * TILE_SIZE * z;
      ctx.beginPath();
      ctx.moveTo(topLeft.x, y);
      ctx.lineTo(topLeft.x + w, y);
      ctx.stroke();
    }
    ctx.restore();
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
