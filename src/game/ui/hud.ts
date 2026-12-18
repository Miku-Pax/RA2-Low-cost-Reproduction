import { FIXED_STEP_MS, type EntityId } from "../../engine/types";
import type { World } from "../../game/sim/world";
import { getBuilding, getUnit, buildingsForFaction, unitsForFaction } from "../../game/data";
import type { BuildingDef, ProducibleKind, UnitDef } from "../../game/data/schema";
import { isBrownout } from "../../game/sim/economy";
import { buildability, buildStatus } from "../../game/sim/production";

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

type TabId = "buildings" | "infantry" | "vehicles" | "aircraft";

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
      if (t.id === this.activeTab) b.style.background = "#3a5";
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

  private renderPalette(
    world: World,
    playerId: number,
    faction: World["players"][number]["faction"],
  ): void {
    this.paletteEl.replaceChildren();
    if (this.activeTab === "buildings") {
      // Status of the single building in the serial construction queue (if any),
      // used to drive the in-progress and Ready affordances on the icons.
      const status = buildStatus(world, playerId);
      for (const def of buildingsForFaction(faction)) {
        // Buildings are gated by the shared buildability check so a button is
        // only live when the build can actually start (or when it is the icon
        // that is building / Ready); otherwise it greys out AND disables, and
        // its tooltip explains why (prereq / funds / busy / no yard).
        const verdict = buildability(world, playerId, def.id);
        const building = status.defId === def.id;
        this.paletteEl.appendChild(
          this.paletteButton(def.id, def.name, def.cost, {
            enabled: verdict.ok,
            disabledReason: verdict.message,
            progress: building && !status.ready ? status.progress : undefined,
            ready: building && status.ready,
          }),
        );
      }
      return;
    }
    const tab = UNIT_TABS.find((t) => t.id === this.activeTab);
    if (!tab) return;
    for (const def of unitsForFaction(faction)) {
      if (def.role !== tab.role) continue;
      this.paletteEl.appendChild(this.paletteButton(def.id, def.name, def.cost, { enabled: true }));
    }
  }

  private paletteButton(
    defId: string,
    name: string,
    cost: number,
    opts: {
      enabled: boolean;
      disabledReason?: string;
      /** Build progress 0..1 while this building is under construction. */
      progress?: number;
      /** True when this building has finished building and awaits placement. */
      ready?: boolean;
    },
  ): HTMLButtonElement {
    const { enabled, disabledReason, progress, ready } = opts;
    const b = this.el("button") as HTMLButtonElement;
    styleButton(b);
    b.style.position = "relative";
    b.style.overflow = "hidden";
    // Tall enough for a two-line (wrapped) name plus the cost/status line so
    // long names like "Advanced Power Plant" are never clipped in the 2-col grid.
    b.style.minHeight = "46px";
    b.style.padding = "4px 4px";
    b.style.fontSize = "11px";
    b.style.lineHeight = "1.1";

    // Progress fill (left-to-right) painted behind the label while building.
    if (progress !== undefined) {
      const fill = this.el("div");
      fill.style.cssText =
        "position:absolute;left:0;top:0;bottom:0;background:rgba(80,160,255,0.45);pointer-events:none;";
      fill.style.width = `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`;
      b.appendChild(fill);
    }

    // Two stacked lines: the full name (wraps / shrinks to fit) and a status
    // line that always shows the price, build %, or a bold READY prompt.
    const label = this.el("div");
    label.style.cssText =
      "position:relative;pointer-events:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;width:100%;height:100%;";

    const nameEl = this.el("div");
    nameEl.textContent = name;
    nameEl.style.cssText =
      "font-size:10px;line-height:1.1;text-align:center;white-space:normal;overflow-wrap:anywhere;word-break:break-word;";

    const statusEl = this.el("div");
    if (ready) {
      statusEl.textContent = "READY \u25B6";
      statusEl.style.cssText = "font-size:11px;font-weight:bold;color:#ffd54a;letter-spacing:0.5px;";
    } else if (progress !== undefined) {
      statusEl.textContent = `${Math.round(progress * 100)}%`;
      statusEl.style.cssText = "font-size:11px;opacity:0.9;";
    } else {
      statusEl.textContent = `$${cost}`;
      statusEl.style.cssText = "font-size:11px;opacity:0.85;";
    }
    label.append(nameEl, statusEl);
    b.appendChild(label);

    if (ready) {
      // Highlight the Ready building so the player sees it can be placed.
      b.style.opacity = "1";
      b.style.borderColor = "#ffd54a";
      b.style.boxShadow = "0 0 6px 1px rgba(255,213,74,0.8)";
      b.style.background = "#4a5a2a";
      b.disabled = false;
      b.title = "Ready - click to place";
    } else if (enabled) {
      b.style.opacity = "1";
      b.disabled = false;
      b.title = progress !== undefined ? "Building..." : defId;
    } else {
      // Genuinely disabled: greyed, non-interactive, tooltip explains why. We
      // also set `disabled` so the browser blocks the click entirely (the prior
      // opacity-only gating was easy to miss / override).
      b.style.opacity = "0.4";
      b.style.borderColor = "#555";
      b.style.background = "#2a2a2a";
      b.style.cursor = "not-allowed";
      b.disabled = true;
      b.title = disabledReason ?? "Unavailable";
    }
    b.addEventListener("click", () => {
      if (b.disabled) return;
      this.callbacks.onBuild?.(defId);
    });
    return b;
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

function applySidebarStyle(el: HTMLElement): void {
  el.style.cssText = [
    "position:absolute",
    "top:0",
    "right:0",
    "width:220px",
    "height:100%",
    "box-sizing:border-box",
    "padding:8px",
    "background:rgba(16,22,24,0.92)",
    "border-left:2px solid #2a3a3a",
    "color:#d8d8c8",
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
    "background:#263",
    "color:#e8e8d8",
    "border:1px solid #3a5",
    "border-radius:3px",
    "padding:4px 6px",
    "cursor:pointer",
    "font-family:inherit",
  ].join(";");
}
