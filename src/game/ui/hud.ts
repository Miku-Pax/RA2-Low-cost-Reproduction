import { FIXED_STEP_MS, type EntityId } from "../../engine/types";
import type { World } from "../../game/sim/world";
import { getBuilding, getUnit, buildingsForFaction, unitsForFaction } from "../../game/data";
import type { BuildingDef, ProducibleKind, UnitDef } from "../../game/data/schema";
import { isBrownout } from "../../game/sim/economy";
import { buildability, buildStatus, unitBuildState } from "../../game/sim/production";

/**
 * DOM overlay HUD (golden rule 1: separate from the canvas, reads world only and
 * emits intent via callbacks the host turns into `Command`s). It renders:
 *   - credits readout and a power bar (produced vs consumed, brownout warning);
 *   - a build palette with tabs buildings / infantry / vehicles / aircraft;
 *   - the production queue of the active factory with progress + counts;
 *   - a host element for the minimap canvas;
 *   - a selection info panel;
 *   - pause and menu buttons.
 *
 * The HUD holds no sim state: {@link update} re-reads the world each frame and
 * repaints the dynamic bits. Build/queue/pause clicks fire callbacks so the host
 * (main bootstrap) submits the matching command.
 */

/** Build-palette tab -> producible kind (buildings handled specially). */
const UNIT_TABS: Array<{ id: string; label: string; role: UnitDef["role"] }> = [
  { id: "infantry", label: "Infantry", role: "infantry" },
  { id: "vehicles", label: "Vehicles", role: "vehicle" },
  { id: "aircraft", label: "Aircraft", role: "aircraft" },
];

export interface HudCallbacks {
  /** A build-palette entry was clicked (defId of a unit or building). */
  onBuild?(defId: string): void;
  /** A production queue slot was clicked to cancel it. */
  onCancel?(index: number): void;
  /** The pause button was toggled. */
  onPause?(paused: boolean): void;
  /** The menu button was clicked. */
  onMenu?(): void;
}

/**
 * A resolved atlas icon frame for a build-palette thumbnail: the decoded atlas
 * image and the source rectangle (facing 0 for directional unit sprites). The
 * HUD blits this into a small per-button canvas. `ready` is false until the
 * atlas image finishes decoding; the HUD shows a neutral placeholder until then
 * and repaints when the provider signals readiness.
 */
export interface IconFrame {
  image: CanvasImageSource;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  ready: boolean;
}

/**
 * Supplies build-palette icons from the generated atlas. Returns `undefined`
 * when the key is unknown. Decoupled from the renderer internals so the HUD
 * stays DOM-only; the host (MatchView) wires the atlas provider in.
 */
export type IconResolver = (spriteKey: string) => IconFrame | undefined;

type TabId = "buildings" | "infantry" | "vehicles" | "aircraft";

/** A cached build-palette button and the sub-elements {@link Hud} mutates. */
interface PaletteEntry {
  button: HTMLButtonElement;
  /** Progress fill painted behind the label while building. */
  fill: HTMLElement;
  /** Status line: price or live build %. */
  statusEl: HTMLElement;
  /** The sprite thumbnail canvas (when the environment supports 2D canvas). */
  icon?: HTMLCanvasElement;
  /** Atlas sprite key the icon shows, used to (re)paint when the atlas decodes. */
  spriteKey?: string;
  /** True once the icon has been painted from a decoded atlas frame. */
  iconPainted: boolean;
  /** Signature of the last applied visible state, to skip no-op DOM writes. */
  state: string;
}

export class Hud {
  readonly root: HTMLElement;
  readonly minimapHost: HTMLElement;
  private readonly creditsEl: HTMLElement;
  private readonly powerFillEl: HTMLElement;
  private readonly powerTextEl: HTMLElement;
  private readonly tabsEl: HTMLElement;
  private readonly paletteEl: HTMLElement;
  private readonly queueEl: HTMLElement;
  private readonly selectionEl: HTMLElement;
  private readonly alertsEl: HTMLElement;
  private readonly pauseBtn: HTMLButtonElement;
  /** Active alerts keyed by kind -> expiry sim-time (ms). */
  private readonly alerts = new Map<string, { text: string; untilMs: number }>();

  private callbacks: HudCallbacks = {};
  private activeTab: TabId = "buildings";
  private paused = false;
  /**
   * The building defId the view currently has in manual placement mode, or null
   * when not placing. Set via {@link setPlacing} by the host (MatchView) so the
   * palette can show a PLACING affordance on that icon. Null-safe and additive;
   * it never rebuilds or re-mounts buttons, so the button for the placed defId
   * stays present and clickable (regression: "button disappears" bug).
   */
  private placingDefId: string | null = null;
  /** Optional atlas icon source for build-palette thumbnails (host-wired). */
  private iconResolver: IconResolver | null = null;

  /**
   * Cached palette buttons keyed by defId. Buttons are created ONCE and reused
   * every frame; {@link update} only mutates their dynamic bits (progress fill,
   * status text, disabled/highlight state). This avoids the per-frame
   * `replaceChildren()` rebuild that detached live DOM nodes mid-click and made
   * clicks miss. The click listener is attached once at creation and reads the
   * live `defId`, so it never goes stale.
   */
  private readonly paletteCache = new Map<string, PaletteEntry>();
  /**
   * The ordered list of defIds currently mounted in the palette, and the tab
   * they belong to. When the tab changes we re-mount the matching cached
   * buttons (creating any missing ones); within a tab the mounted set is stable
   * so no DOM is added/removed per frame.
   */
  private paletteMounted: { tab: TabId; defIds: string[] } | null = null;

  constructor(private readonly doc: Document = document) {
    this.root = this.el("div", "rt-hud");
    applySidebarStyle(this.root);

    // Resource line.
    const resLine = this.el("div", "rt-hud-res");
    resLine.style.cssText = "display:flex;justify-content:space-between;font-weight:bold;";
    this.creditsEl = this.el("span");
    this.creditsEl.textContent = "0";
    const menuBtn = this.el("button", "rt-hud-menu") as HTMLButtonElement;
    menuBtn.textContent = "Menu";
    styleButton(menuBtn);
    menuBtn.addEventListener("click", () => this.callbacks.onMenu?.());
    this.pauseBtn = this.el("button", "rt-hud-pause") as HTMLButtonElement;
    this.pauseBtn.textContent = "Pause";
    styleButton(this.pauseBtn);
    this.pauseBtn.addEventListener("click", () => {
      this.paused = !this.paused;
      this.pauseBtn.textContent = this.paused ? "Resume" : "Pause";
      this.callbacks.onPause?.(this.paused);
    });
    const btnRow = this.el("div");
    btnRow.style.cssText = "display:flex;gap:4px;";
    btnRow.append(this.pauseBtn, menuBtn);
    resLine.append(this.creditsEl, btnRow);

    // Alerts banner (low power / low funds / under attack).
    this.alertsEl = this.el("div", "rt-hud-alerts");
    this.alertsEl.style.cssText =
      "display:flex;flex-direction:column;gap:2px;min-height:0;font-size:12px;font-weight:bold;";

    // Power bar.
    const powerWrap = this.el("div", "rt-hud-power");
    powerWrap.style.cssText = "position:relative;height:16px;background:#223;border:1px solid #334;";
    this.powerFillEl = this.el("div");
    this.powerFillEl.style.cssText = "position:absolute;inset:0;width:0%;background:#4caf50;";
    this.powerTextEl = this.el("div");
    this.powerTextEl.style.cssText =
      "position:absolute;inset:0;text-align:center;font-size:11px;line-height:16px;";
    powerWrap.append(this.powerFillEl, this.powerTextEl);

    // Minimap host.
    this.minimapHost = this.el("div", "rt-hud-minimap");
    this.minimapHost.style.cssText =
      "width:100%;aspect-ratio:1/1;background:#000;border:1px solid #334;";

    // Build palette tabs + grid.
    this.tabsEl = this.el("div", "rt-hud-tabs");
    this.tabsEl.style.cssText = "display:flex;gap:2px;";
    this.paletteEl = this.el("div", "rt-hud-palette");
    this.paletteEl.style.cssText =
      "display:grid;grid-template-columns:repeat(2,1fr);gap:3px;max-height:220px;overflow:auto;";

    // Production queue.
    const queueTitle = this.el("div");
    queueTitle.textContent = "Production";
    queueTitle.style.cssText = "font-size:12px;opacity:0.8;margin-top:4px;";
    this.queueEl = this.el("div", "rt-hud-queue");
    this.queueEl.style.cssText = "display:flex;flex-wrap:wrap;gap:3px;min-height:20px;";

    // Selection panel.
    const selTitle = this.el("div");
    selTitle.textContent = "Selection";
    selTitle.style.cssText = "font-size:12px;opacity:0.8;margin-top:4px;";
    this.selectionEl = this.el("div", "rt-hud-selection");
    this.selectionEl.style.cssText = "font-size:12px;min-height:40px;";

    this.root.append(
      resLine,
      this.alertsEl,
      powerWrap,
      this.minimapHost,
      this.tabsEl,
      this.paletteEl,
      queueTitle,
      this.queueEl,
      selTitle,
      this.selectionEl,
    );

    this.buildTabs();
  }

  setCallbacks(cb: HudCallbacks): void {
    this.callbacks = cb;
  }

  /**
   * Tell the HUD which building defId is in manual placement mode (or `null`
   * when none). The matching palette button shows a PLACING affordance; it is
   * never removed or re-mounted, so it stays visible and clickable throughout
   * placement (clicking it again, or Esc, cancels). Additive and null-safe.
   */
  setPlacing(defId: string | null): void {
    this.placingDefId = defId;
  }

  /**
   * Install the build-palette icon source. Each palette button then shows a
   * small sprite thumbnail of what it produces. Safe to call before or after
   * the atlas images decode: {@link paintPaletteIcons} repaints any still-blank
   * icons, so the host can also call it from the provider's ready callback.
   */
  setIconResolver(resolver: IconResolver): void {
    this.iconResolver = resolver;
    this.paintPaletteIcons();
  }

  /**
   * (Re)paint any palette-button icons whose atlas frame is now decoded. A no-op
   * when there is no resolver or no canvas support (jsdom-style test env). Call
   * this when the atlas provider signals an image finished loading so icons that
   * started as placeholders fill in.
   */
  paintPaletteIcons(): void {
    if (!this.iconResolver) return;
    for (const entry of this.paletteCache.values()) {
      if (entry.iconPainted || !entry.icon || !entry.spriteKey) continue;
      this.paintIcon(entry);
    }
  }

  /** Draw one cached button's thumbnail from the atlas; null-safe in tests. */
  private paintIcon(entry: PaletteEntry): void {
    const { icon, spriteKey } = entry;
    if (!icon || !spriteKey || !this.iconResolver) return;
    const ctx = typeof icon.getContext === "function" ? icon.getContext("2d") : null;
    if (!ctx) return; // jsdom-like env: no 2D context, keep the placeholder box.
    const frame = this.iconResolver(spriteKey);
    if (!frame || !frame.ready) return; // not decoded yet; repaint later.
    ctx.clearRect(0, 0, icon.width, icon.height);
    // Fit the source frame into the icon box, centred, preserving aspect.
    const scale = Math.min(icon.width / frame.sw, icon.height / frame.sh);
    const dw = frame.sw * scale;
    const dh = frame.sh * scale;
    const dx = (icon.width - dw) / 2;
    const dy = (icon.height - dh) / 2;
    try {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(frame.image, frame.sx, frame.sy, frame.sw, frame.sh, dx, dy, dw, dh);
      entry.iconPainted = true;
    } catch {
      // A partially-decoded image can throw; leave the placeholder and retry.
    }
  }

  /**
   * Raise a transient alert (UX item 10). `kind` de-dupes repeated alerts of
   * the same type (e.g. a stream of `underAttack` events shows one banner). The
   * banner clears automatically `durationMs` after the latest raise, measured
   * in sim time supplied to {@link update}.
   */
  raiseAlert(kind: string, text: string, nowMs: number, durationMs = 4000): void {
    this.alerts.set(kind, { text, untilMs: nowMs + durationMs });
  }

  private renderAlerts(nowMs: number): void {
    let changed = false;
    for (const [kind, a] of this.alerts) {
      if (a.untilMs <= nowMs) {
        this.alerts.delete(kind);
        changed = true;
      }
    }
    // Repaint only when the set changed to avoid per-frame DOM churn.
    if (!changed && this.alertsEl.childElementCount === this.alerts.size) return;
    this.alertsEl.replaceChildren();
    for (const a of this.alerts.values()) {
      const row = this.el("div");
      row.textContent = a.text;
      row.style.color = "#ff6a6a";
      this.alertsEl.appendChild(row);
    }
  }

  /** Attach the HUD overlay to a parent element. */
  mount(parent: HTMLElement): void {
    parent.appendChild(this.root);
  }

  private el(tag: string, className?: string): HTMLElement {
    const e = this.doc.createElement(tag);
    if (className) e.className = className;
    return e;
  }

  private buildTabs(): void {
    const tabs: Array<{ id: TabId; label: string }> = [
      { id: "buildings", label: "Build" },
      { id: "infantry", label: "Inf" },
      { id: "vehicles", label: "Veh" },
      { id: "aircraft", label: "Air" },
    ];
    this.tabsEl.replaceChildren();
    for (const t of tabs) {
      const b = this.el("button") as HTMLButtonElement;
      b.textContent = t.label;
      styleButton(b);
      b.style.flex = "1";
      if (t.id === this.activeTab) {
        b.style.background = `linear-gradient(180deg,#8affdf,#2e7c6a)`;
        b.style.color = "#07140f";
        b.style.borderColor = SKIN.accent;
      }
      b.addEventListener("click", () => {
        this.activeTab = t.id;
        this.buildTabs();
      });
      this.tabsEl.appendChild(b);
    }
  }

  /** Repaint the HUD from the current world for the given player + selection. */
  update(world: World, playerId: number, selection: EntityId[]): void {
    const player = world.players[playerId];
    if (!player) return;

    this.renderAlerts(world.tick * FIXED_STEP_MS);
    this.creditsEl.textContent = `$${Math.floor(player.credits)}`;

    const produced = player.power.produced;
    const consumed = player.power.consumed;
    const frac = consumed > 0 ? Math.min(1, produced / consumed) : 1;
    this.powerFillEl.style.width = `${Math.round(frac * 100)}%`;
    this.powerFillEl.style.background = isBrownout(player) ? "#d04040" : "#4caf50";
    this.powerTextEl.textContent = `Power ${produced} / ${consumed}`;

    this.renderPalette(world, playerId, player.faction);
    this.renderQueue(world, selection);
    this.renderSelection(world, selection);
  }

  /**
   * Repaint the build palette WITHOUT rebuilding DOM every frame. The set of
   * buttons for a tab is mounted once (and re-mounted only when the tab
   * changes); each frame we just mutate the dynamic bits of cached buttons via
   * {@link updatePaletteButton}. This keeps every button element stable so a
   * click is never lost to a mid-frame `replaceChildren()` detaching the node.
   */
  private renderPalette(
    world: World,
    playerId: number,
    faction: World["players"][number]["faction"],
  ): void {
    // Resolve the ordered defId list for the active tab.
    const defs: Array<{ id: string; name: string; cost: number }> = [];
    if (this.activeTab === "buildings") {
      for (const def of buildingsForFaction(faction)) {
        defs.push({ id: def.id, name: def.name, cost: def.cost });
      }
    } else {
      const tab = UNIT_TABS.find((t) => t.id === this.activeTab);
      if (tab) {
        for (const def of unitsForFaction(faction)) {
          if (def.role === tab.role) defs.push({ id: def.id, name: def.name, cost: def.cost });
        }
      }
    }

    // (Re)mount the button set only when the tab (hence the defId list) changes.
    const defIds = defs.map((d) => d.id);
    const mounted = this.paletteMounted;
    const sameSet =
      mounted !== null &&
      mounted.tab === this.activeTab &&
      mounted.defIds.length === defIds.length &&
      mounted.defIds.every((id, i) => id === defIds[i]);
    if (!sameSet) {
      const nodes: HTMLButtonElement[] = [];
      for (const d of defs) nodes.push(this.ensurePaletteButton(d.id, d.name, d.cost).button);
      this.paletteEl.replaceChildren(...nodes);
      this.paletteMounted = { tab: this.activeTab, defIds };
    }

    // Per-frame: update the dynamic state of each mounted button only.
    if (this.activeTab === "buildings") {
      // Status of the single building in the serial construction queue (if any),
      // used to drive the in-progress affordance on the icons.
      const status = buildStatus(world, playerId);
      for (const d of defs) {
        const verdict = buildability(world, playerId, d.id);
        const isThis = status.defId === d.id;
        const ready = isThis && status.ready;
        this.updatePaletteButton(d.id, d.cost, {
          enabled: verdict.ok,
          disabledReason: verdict.message,
          // A READY building parks at progress 1 awaiting placement; don't draw
          // it as an in-progress fill, show the READY/PLACING affordance instead.
          progress: isThis && !ready ? status.progress : undefined,
          ready,
          placing: this.placingDefId === d.id,
        });
      }
    } else {
      // Unit tabs (Inf/Veh/Air): mirror the building affordance. Grey out units
      // the player cannot produce (no factory / missing prereq / too poor) and
      // show a live progress fill for the unit currently at the head of its
      // factory's queue, just like the building tab.
      for (const d of defs) {
        const verdict = unitBuildState(world, playerId, d.id);
        this.updatePaletteButton(d.id, d.cost, {
          enabled: verdict.ok,
          disabledReason: verdict.message,
          progress: verdict.progress,
        });
      }
    }
  }

  /**
   * Create (once) and cache a palette button plus its mutable sub-elements. The
   * click listener is attached here a single time; it reads the captured
   * `defId` and the live `disabled` flag, so it keeps working for the whole
   * match without being re-bound each frame.
   */
  private ensurePaletteButton(defId: string, name: string, cost: number): PaletteEntry {
    const existing = this.paletteCache.get(defId);
    if (existing) return existing;

    const button = this.el("button") as HTMLButtonElement;
    styleButton(button);
    button.style.position = "relative";
    button.style.overflow = "hidden";
    // Tall enough for the sprite thumbnail row plus a wrapped name and the
    // cost/status line, so long names like "Advanced Power Plant" are not
    // clipped in the 2-col grid.
    button.style.minHeight = "62px";
    button.style.padding = "4px 4px";
    button.style.fontSize = "11px";
    button.style.lineHeight = "1.1";

    // Progress fill (left-to-right) painted behind the label while building.
    const fill = this.el("div");
    fill.style.cssText =
      "position:absolute;left:0;top:0;bottom:0;background:rgba(80,160,255,0.45);pointer-events:none;width:0%;display:none;";
    button.appendChild(fill);

    // Content column: sprite thumbnail, then name, then status line.
    const label = this.el("div");
    label.style.cssText =
      "position:relative;pointer-events:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;width:100%;height:100%;";

    // Sprite thumbnail (a small canvas we blit an atlas frame into). It starts
    // as a neutral placeholder and is painted once the atlas image decodes.
    const spriteKey = this.spriteKeyFor(defId);
    const { host: iconHost, canvas: icon } = this.makeIconHost();

    const nameEl = this.el("div");
    nameEl.textContent = name;
    nameEl.style.cssText =
      "font-size:10px;line-height:1.1;text-align:center;white-space:normal;overflow-wrap:anywhere;word-break:break-word;";
    const statusEl = this.el("div");
    statusEl.textContent = `$${cost}`;
    statusEl.style.cssText = "font-size:11px;opacity:0.85;";
    label.append(iconHost, nameEl, statusEl);
    button.appendChild(label);

    button.addEventListener("click", () => {
      if (button.disabled) return;
      this.callbacks.onBuild?.(defId);
    });

    const entry: PaletteEntry = {
      button,
      fill,
      statusEl,
      icon,
      spriteKey,
      iconPainted: false,
      state: "",
    };
    this.paletteCache.set(defId, entry);
    // Attempt an immediate paint; harmless (and a no-op) if the atlas or the
    // 2D context is not yet available.
    this.paintIcon(entry);
    return entry;
  }

  /** Resolve the atlas sprite key a palette entry's icon should show. */
  private spriteKeyFor(defId: string): string | undefined {
    return getBuilding(defId)?.sprite ?? getUnit(defId)?.sprite;
  }

  /**
   * Build the icon slot: a fixed 32x32 placeholder box containing a canvas we
   * blit an atlas frame into. Null-safe for jsdom-style environments where
   * `createElement("canvas")` yields a bare element without a real 2D context -
   * the placeholder box still renders and nothing throws.
   */
  private makeIconHost(): { host: HTMLElement; canvas?: HTMLCanvasElement } {
    const host = this.el("div");
    host.style.cssText =
      "position:relative;width:34px;height:34px;flex:0 0 auto;border:1px solid rgba(120,140,160,0.5);" +
      "background:linear-gradient(145deg,#3a4452,#222a34);border-radius:2px;box-sizing:border-box;";
    const el = this.doc.createElement("canvas") as HTMLCanvasElement;
    // Only treat it as a usable canvas when it exposes a 2D context getter.
    const canvas = typeof el.getContext === "function" ? el : undefined;
    if (canvas) {
      canvas.width = 32;
      canvas.height = 32;
      canvas.style.cssText =
        "position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated;pointer-events:none;";
      host.appendChild(canvas);
    }
    return { host, canvas };
  }

  /**
   * Update only the dynamic bits of a cached palette button: the progress fill,
   * the status line (price or build %), and the enabled/disabled styling +
   * tooltip. A short `state` signature is cached per button so we skip writes
   * when nothing changed, keeping per-frame DOM churn to zero in the common
   * case.
   */
  private updatePaletteButton(
    defId: string,
    cost: number,
    opts: {
      enabled: boolean;
      disabledReason?: string;
      /** Build progress 0..1 while this building is under construction. */
      progress?: number;
      /** True when this building finished and is parked READY awaiting placement. */
      ready?: boolean;
      /** True when the view currently has this building in placement mode. */
      placing?: boolean;
    },
  ): void {
    const entry = this.paletteCache.get(defId);
    if (!entry) return;
    const { enabled, disabledReason, progress, ready, placing } = opts;
    const pct = progress !== undefined ? Math.round(Math.min(1, Math.max(0, progress)) * 100) : -1;
    // Signature of the visible state; skip all DOM writes when unchanged.
    const sig = `${enabled ? 1 : 0}|${pct}|${ready ? 1 : 0}|${placing ? 1 : 0}|${disabledReason ?? ""}`;
    if (entry.state === sig) return;
    entry.state = sig;

    const { button, fill, statusEl } = entry;
    if (ready) {
      // Parked READY (or actively placing): the icon stays live and labelled so
      // the player knows to click it and position the building.
      fill.style.display = "none";
      fill.style.width = "0%";
      statusEl.textContent = placing ? "PLACING" : "READY";
      statusEl.style.opacity = "1";
      statusEl.style.color = "#8affdf";
    } else if (progress !== undefined) {
      fill.style.display = "block";
      fill.style.width = `${pct}%`;
      statusEl.textContent = `${pct}%`;
      statusEl.style.opacity = "0.9";
      statusEl.style.color = "";
    } else {
      fill.style.display = "none";
      fill.style.width = "0%";
      statusEl.textContent = `$${cost}`;
      statusEl.style.opacity = "0.85";
      statusEl.style.color = "";
    }

    if (ready) {
      // READY / PLACING: keep the icon fully live and clickable (click to enter
      // placement, click again or Esc to cancel). Never disabled, never removed.
      button.style.opacity = "1";
      button.style.borderColor = SKIN.accent;
      button.style.boxShadow = placing
        ? "inset 0 0 10px rgba(138,255,223,0.75)"
        : "inset 0 0 8px rgba(138,255,223,0.55)";
      button.style.background = `linear-gradient(180deg,#3d6f63,#1e4b42)`;
      button.style.cursor = "pointer";
      button.disabled = false;
      button.title = placing ? "Placing: click map to build, Esc to cancel" : "Ready - click to place";
    } else if (progress !== undefined) {
      // The building currently under construction: keep its icon live and show
      // it is working (clicking it is a no-op; it auto-lands when ready).
      button.style.opacity = "1";
      button.style.borderColor = SKIN.accent;
      button.style.boxShadow = "inset 0 0 6px rgba(138,255,223,0.35)";
      button.style.background = `linear-gradient(180deg,#355a52,#1e3b35)`;
      button.style.cursor = "pointer";
      button.disabled = false;
      button.title = "Building...";
    } else if (enabled) {
      button.style.opacity = "1";
      button.style.borderColor = SKIN.steelEdge;
      button.style.boxShadow = "inset 0 1px 0 rgba(255,255,255,0.18),inset 0 -1px 0 rgba(0,0,0,0.35)";
      button.style.background = `linear-gradient(180deg,${SKIN.steelTop},${SKIN.steelBottom})`;
      button.style.cursor = "pointer";
      button.disabled = false;
      button.title = defId;
    } else {
      // Genuinely disabled: greyed, non-interactive, tooltip explains why. We
      // also set `disabled` so the browser blocks the click entirely.
      button.style.opacity = "0.4";
      button.style.borderColor = "#3b434d";
      button.style.background = `linear-gradient(180deg,#2a313a,#1a2028)`;
      button.style.boxShadow = "";
      button.style.cursor = "not-allowed";
      button.disabled = true;
      button.title = disabledReason ?? "Unavailable";
    }
  }

  /** Render the production queue of the first selected producing building. */
  private renderQueue(world: World, selection: EntityId[]): void {
    this.queueEl.replaceChildren();
    const building = selection.find((id) => world.ecs.has(id, "production"));
    if (building === undefined) return;
    const prod = world.ecs.get(building, "production")!;
    // Collapse consecutive same-def items into a count badge.
    prod.queue.forEach((item, index) => {
      const def = getUnit(item.defId) ?? getBuilding(item.defId);
      const slot = this.el("button") as HTMLButtonElement;
      const pct = def && def.buildTimeMs > 0 ? Math.round((item.spentMs / def.buildTimeMs) * 100) : 0;
      slot.textContent = `${def?.name ?? item.defId} ${index === 0 ? `${pct}%` : ""}`.trim();
      styleButton(slot);
      slot.style.fontSize = "11px";
      slot.title = "Click to cancel";
      slot.addEventListener("click", () => this.callbacks.onCancel?.(index));
      this.queueEl.appendChild(slot);
    });
  }

  private renderSelection(world: World, selection: EntityId[]): void {
    this.selectionEl.replaceChildren();
    if (selection.length === 0) {
      this.selectionEl.textContent = "Nothing selected";
      return;
    }
    // Group by def name with counts.
    const counts = new Map<string, number>();
    for (const id of selection) {
      const name = this.nameFor(world, id);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    for (const [name, n] of counts) {
      const row = this.el("div");
      row.textContent = n > 1 ? `${name} x${n}` : name;
      this.selectionEl.appendChild(row);
    }
    // Single selection: show hp.
    if (selection.length === 1) {
      const health = world.ecs.get(selection[0], "health");
      if (health) {
        const row = this.el("div");
        row.style.opacity = "0.8";
        row.textContent = `HP ${Math.ceil(health.hp)} / ${health.max}`;
        this.selectionEl.appendChild(row);
      }
    }
  }

  private nameFor(world: World, id: EntityId): string {
    const uk = world.ecs.get(id, "unitKind");
    if (uk) return getUnit(uk.defId)?.name ?? uk.defId;
    const bk = world.ecs.get(id, "buildingKind");
    if (bk) return getBuilding(bk.defId)?.name ?? bk.defId;
    return `#${id}`;
  }
}

/** Producible kinds exposed by a building (used by the host to validate builds). */
export function producesKinds(def: BuildingDef): ProducibleKind[] {
  return def.produces ?? [];
}

/**
 * RA2-style sidebar skin palette. These mirror the UI-atlas chrome colours
 * (steel plate with a single cool accent) so the DOM HUD reads as one piece
 * with the canvas art. Original colours; no EA assets.
 */
const SKIN = {
  panelTop: "#2b3440",
  panelBottom: "#141a22",
  edge: "#5a6a7e",
  accent: "#8affdf",
  steelTop: "#6a7686",
  steelBottom: "#3a4452",
  steelEdge: "#8a98aa",
  steelDark: "#222a34",
  text: "#dce3ea",
} as const;

function applySidebarStyle(el: HTMLElement): void {
  el.style.cssText = [
    "position:absolute",
    "top:0",
    "right:0",
    "width:224px",
    "height:100%",
    "box-sizing:border-box",
    "padding:8px",
    `background:linear-gradient(180deg,${SKIN.panelTop},${SKIN.panelBottom})`,
    `border-left:2px solid ${SKIN.edge}`,
    "box-shadow:inset 2px 0 0 rgba(138,255,223,0.12)",
    `color:${SKIN.text}`,
    "font-family:Tahoma,Segoe UI,sans-serif",
    "font-size:13px",
    "display:flex",
    "flex-direction:column",
    "gap:6px",
    "pointer-events:auto",
    "z-index:10",
  ].join(";");
}

function styleButton(b: HTMLButtonElement): void {
  b.style.cssText = [
    `background:linear-gradient(180deg,${SKIN.steelTop},${SKIN.steelBottom})`,
    `color:${SKIN.text}`,
    `border:1px solid ${SKIN.steelEdge}`,
    "border-radius:3px",
    "padding:4px 6px",
    "cursor:pointer",
    "font-family:inherit",
    "box-shadow:inset 0 1px 0 rgba(255,255,255,0.18),inset 0 -1px 0 rgba(0,0,0,0.35)",
  ].join(";");
}
