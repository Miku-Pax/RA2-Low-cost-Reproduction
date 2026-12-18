import type { FactionId } from "../../engine/types";
import { FACTIONS, FACTION_IDS } from "../data/factions";
import { MAPS, type MapEntry } from "../data/maps";
import type { Difficulty } from "../ai";
import type { SkirmishConfig, SkirmishPlayerConfig } from "../modes/skirmish";

/**
 * Main-menu / skirmish-setup / results DOM overlay (golden rule 1: DOM only,
 * never touches the sim or canvas). The overlay emits user intent through
 * callbacks the router (main.ts) turns into actions; it holds only its own form
 * state.
 *
 * The pure helpers at the bottom ({@link defaultSetup}, {@link buildSkirmishConfig},
 * {@link STARTING_CREDIT_OPTIONS}) carry the real logic and are unit-tested
 * headlessly; the DOM class is a thin renderer over them.
 */

/**
 * Displayed build version and last-updated date, shown in the main-menu corner.
 * Keep these two constants as the single source of truth so a release only
 * needs to touch this one spot.
 */
export const GAME_VERSION = "v0.2.0";
export const LAST_UPDATED = "2026-12-18";

export const DIFFICULTIES: Difficulty[] = ["easy", "normal", "hard"];

/** Selectable starting-credit presets for the setup screen. */
export const STARTING_CREDIT_OPTIONS = [2000, 5000, 8000, 10000] as const;

/** Mutable form state for the skirmish setup screen. */
export interface SkirmishSetup {
  faction: FactionId;
  difficulty: Difficulty;
  mapId: string;
  startingCredits: number;
}

/** Sensible defaults: player = allies vs a normal AI on the first map. */
export function defaultSetup(): SkirmishSetup {
  return {
    faction: "allies",
    difficulty: "normal",
    mapId: MAPS[0].id,
    startingCredits: 5000,
  };
}

/** Resolve the map entry for a setup, falling back to the first map. */
export function setupMap(setup: SkirmishSetup): MapEntry {
  return MAPS.find((m) => m.id === setup.mapId) ?? MAPS[0];
}

/**
 * Turn a setup selection into a full {@link SkirmishConfig}. Slot 0 is the human
 * (chosen faction); the remaining slots (one per extra start on the map) are AI
 * of the chosen difficulty, each on its own team, alternating factions so a 4p
 * map is not all-mirror. Deterministic: no RNG, seed supplied by the caller.
 */
export function buildSkirmishConfig(setup: SkirmishSetup, seed: number): SkirmishConfig {
  const map = setupMap(setup);
  const slots = Math.max(2, map.players);
  const players: SkirmishPlayerConfig[] = [];
  players.push({ kind: "human", faction: setup.faction, difficulty: setup.difficulty, teamId: 0 });
  for (let i = 1; i < slots; i++) {
    const faction: FactionId = i % 2 === 1 ? opposite(setup.faction) : setup.faction;
    players.push({ kind: "ai", faction, difficulty: setup.difficulty, teamId: i });
  }
  return { map: map.file, seed, startingCredits: setup.startingCredits, players };
}

function opposite(f: FactionId): FactionId {
  return f === "allies" ? "soviets" : "allies";
}

/** Outcome shown on the results screen. */
export interface ResultsInfo {
  won: boolean;
  draw: boolean;
  /** Match duration in whole seconds. */
  durationSec: number;
}

export interface MenuCallbacks {
  /** User confirmed a skirmish setup; start the match. */
  onStartSkirmish?(config: SkirmishConfig, setup: SkirmishSetup): void;
  /** User chose the Campaign entry from the main menu. */
  onCampaign?(): void;
  /** User asked to return to the main menu from the results screen. */
  onBackToMenu?(): void;
}

type Screen = "main" | "setup" | "results";

/**
 * DOM overlay that renders exactly one screen at a time into a full-window
 * container. Mount once; call {@link showMain} / {@link showSetup} /
 * {@link showResults} to switch screens, and {@link hide} while a match runs.
 */
export class Menu {
  readonly root: HTMLElement;
  private setup: SkirmishSetup = defaultSetup();
  private callbacks: MenuCallbacks = {};
  private seedCounter = 1;

  constructor(private readonly doc: Document = document) {
    this.root = doc.createElement("div");
    applyOverlayStyle(this.root);
  }

  setCallbacks(cb: MenuCallbacks): void {
    this.callbacks = cb;
  }

  mount(parent: HTMLElement): void {
    parent.appendChild(this.root);
  }

  hide(): void {
    this.root.style.display = "none";
  }

  private show(screen: Screen): void {
    this.root.style.display = "flex";
    this.render(screen);
  }

  showMain(): void {
    this.show("main");
  }

  showSetup(): void {
    this.show("setup");
  }

  showResults(info: ResultsInfo): void {
    this.root.style.display = "flex";
    this.renderResults(info);
  }

  private render(screen: Screen): void {
    if (screen === "main") this.renderMain();
    else if (screen === "setup") this.renderSetup();
  }

  // --- Screens --------------------------------------------------------------

  private renderMain(): void {
    this.root.replaceChildren();
    const panel = this.panel();
    panel.append(
      this.title("RED TIDE"),
      this.subtitle("Original 2D real-time strategy"),
    );
    panel.appendChild(this.bigButton("Campaign", () => this.callbacks.onCampaign?.()));
    panel.appendChild(this.bigButton("Skirmish", () => this.showSetup()));
    this.root.appendChild(panel);
    this.root.appendChild(this.versionBadge());
  }

  /** Small, unobtrusive version + updated-date badge pinned to the bottom-right. */
  private versionBadge(): HTMLElement {
    const badge = this.doc.createElement("div");
    badge.className = "rt-menu-version";
    badge.style.cssText = [
      "position:absolute",
      "right:12px",
      "bottom:10px",
      "display:flex",
      "flex-direction:column",
      "align-items:flex-end",
      "gap:1px",
      "font-size:11px",
      "line-height:1.3",
      "opacity:0.5",
      "letter-spacing:0.5px",
      "pointer-events:none",
    ].join(";");
    const version = this.doc.createElement("div");
    version.textContent = GAME_VERSION;
    const updated = this.doc.createElement("div");
    updated.textContent = `Updated ${LAST_UPDATED}`;
    badge.append(version, updated);
    return badge;
  }

  private renderSetup(): void {
    this.root.replaceChildren();
    const panel = this.panel();
    panel.append(this.title("Skirmish Setup"));

    // Faction.
    panel.appendChild(
      this.choiceRow(
        "Faction",
        FACTION_IDS.map((f) => ({ value: f, label: FACTIONS[f].name })),
        this.setup.faction,
        (v) => {
          this.setup.faction = v as FactionId;
          this.renderSetup();
        },
      ),
    );

    // Difficulty.
    panel.appendChild(
      this.choiceRow(
        "AI Difficulty",
        DIFFICULTIES.map((d) => ({ value: d, label: cap(d) })),
        this.setup.difficulty,
        (v) => {
          this.setup.difficulty = v as Difficulty;
          this.renderSetup();
        },
      ),
    );

    // Map.
    panel.appendChild(
      this.choiceRow(
        "Map",
        MAPS.map((m) => ({ value: m.id, label: `${m.name} (${m.players}p)` })),
        this.setup.mapId,
        (v) => {
          this.setup.mapId = v;
          this.renderSetup();
        },
      ),
    );

    // Starting credits.
    panel.appendChild(
      this.choiceRow(
        "Starting Credits",
        STARTING_CREDIT_OPTIONS.map((c) => ({ value: String(c), label: `$${c}` })),
        String(this.setup.startingCredits),
        (v) => {
          this.setup.startingCredits = Number(v);
          this.renderSetup();
        },
      ),
    );

    const row = this.doc.createElement("div");
    row.style.cssText = "display:flex;gap:10px;margin-top:14px;";
    row.append(
      this.bigButton("Back", () => this.showMain()),
      this.bigButton("Start Match", () => {
        const config = buildSkirmishConfig(this.setup, this.seedCounter++);
        this.callbacks.onStartSkirmish?.(config, { ...this.setup });
      }),
    );
    panel.appendChild(row);
    this.root.appendChild(panel);
  }

  private renderResults(info: ResultsInfo): void {
    this.root.replaceChildren();
    const panel = this.panel();
    const headline = info.draw ? "Stalemate" : info.won ? "Victory" : "Defeat";
    const color = info.draw ? "#d8d060" : info.won ? "#6fe08f" : "#e06f6f";
    const title = this.title(headline);
    title.style.color = color;
    panel.append(
      title,
      this.subtitle(`Match time ${formatDuration(info.durationSec)}`),
      this.bigButton("Back to Menu", () => this.callbacks.onBackToMenu?.()),
    );
    this.root.appendChild(panel);
  }

  // --- Small DOM builders ---------------------------------------------------

  private panel(): HTMLElement {
    const p = this.doc.createElement("div");
    p.style.cssText = [
      "display:flex",
      "flex-direction:column",
      "gap:10px",
      "min-width:360px",
      "padding:28px 32px",
      "background:rgba(14,20,22,0.96)",
      "border:1px solid #2a4a44",
      "border-radius:8px",
      "box-shadow:0 10px 40px rgba(0,0,0,0.5)",
    ].join(";");
    return p;
  }

  private title(text: string): HTMLElement {
    const h = this.doc.createElement("div");
    h.textContent = text;
    h.style.cssText = "font-size:30px;font-weight:bold;letter-spacing:2px;color:#8affdf;";
    return h;
  }

  private subtitle(text: string): HTMLElement {
    const s = this.doc.createElement("div");
    s.textContent = text;
    s.style.cssText = "font-size:14px;opacity:0.75;margin-bottom:8px;";
    return s;
  }

  private choiceRow(
    label: string,
    options: Array<{ value: string; label: string }>,
    selected: string,
    onPick: (value: string) => void,
  ): HTMLElement {
    const row = this.doc.createElement("div");
    row.style.cssText = "display:flex;flex-direction:column;gap:4px;";
    const lab = this.doc.createElement("div");
    lab.textContent = label;
    lab.style.cssText = "font-size:12px;opacity:0.7;text-transform:uppercase;letter-spacing:1px;";
    const choices = this.doc.createElement("div");
    choices.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;";
    for (const opt of options) {
      const b = this.doc.createElement("button") as HTMLButtonElement;
      b.textContent = opt.label;
      styleChoice(b, opt.value === selected);
      b.addEventListener("click", () => onPick(opt.value));
      choices.appendChild(b);
    }
    row.append(lab, choices);
    return row;
  }

  private bigButton(text: string, onClick: () => void): HTMLButtonElement {
    const b = this.doc.createElement("button") as HTMLButtonElement;
    b.textContent = text;
    b.style.cssText = [
      "flex:1",
      "padding:12px 20px",
      "font-size:16px",
      "background:#1f5c4e",
      "color:#eafff6",
      "border:1px solid #3fa98c",
      "border-radius:5px",
      "cursor:pointer",
      "font-family:inherit",
    ].join(";");
    b.addEventListener("click", onClick);
    return b;
  }
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

export function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, "0")}`;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function applyOverlayStyle(el: HTMLElement): void {
  el.style.cssText = [
    "position:absolute",
    "inset:0",
    "display:flex",
    "align-items:center",
    "justify-content:center",
    "background:radial-gradient(circle at 50% 30%, #12303a, #070d10)",
    "color:#d8e8e0",
    "font-family:Tahoma,Segoe UI,sans-serif",
    "z-index:50",
    "pointer-events:auto",
  ].join(";");
}

function styleChoice(b: HTMLButtonElement, active: boolean): void {
  b.style.cssText = [
    `background:${active ? "#3fa98c" : "#17302b"}`,
    `color:${active ? "#06201a" : "#cfe8df"}`,
    "border:1px solid #3fa98c",
    "border-radius:4px",
    "padding:7px 12px",
    "cursor:pointer",
    "font-family:inherit",
    "font-size:13px",
    active ? "font-weight:bold" : "font-weight:normal",
  ].join(";");
}
