import type { FactionId } from "../../engine/types";
import { FACTIONS } from "../data/factions";
import type { MissionDef } from "../campaign/mission";
import type { MissionState, Objective } from "../campaign/triggers";
import {
  CAMPAIGNS,
  isCompleted,
  isUnlocked,
  loadProgress,
  type CampaignProgress,
} from "../campaign";

/**
 * Campaign UI: faction/mission select, pre-mission briefing, an in-mission
 * objective tracker overlay, and the success/fail screen. Golden rule 1: DOM
 * only, reads the mission state, emits intent through callbacks the router
 * (main.ts) turns into actions.
 *
 * Progression is read from localStorage via the campaign module so completed
 * missions show a checkmark and the next unlocks. The pure parts (which
 * missions are unlocked/complete) live in `campaign/index.ts` and are tested
 * there; this class is a thin renderer.
 */

export interface BriefingCallbacks {
  /** Player chose to start a mission from the select/briefing screen. */
  onStartMission?(mission: MissionDef): void;
  /** Player asked to return to the main menu. */
  onBackToMenu?(): void;
  /** Player advanced from a results screen (replay / next / menu). */
  onContinue?(): void;
}

export class CampaignUi {
  readonly root: HTMLElement;
  private callbacks: BriefingCallbacks = {};
  private faction: FactionId = "allies";

  constructor(private readonly doc: Document = document) {
    this.root = doc.createElement("div");
    applyOverlayStyle(this.root);
  }

  setCallbacks(cb: BriefingCallbacks): void {
    this.callbacks = cb;
  }

  mount(parent: HTMLElement): void {
    parent.appendChild(this.root);
  }

  hide(): void {
    this.root.style.display = "none";
  }

  /** Show the faction + mission select screen. */
  showSelect(faction: FactionId = this.faction): void {
    this.faction = faction;
    this.root.style.display = "flex";
    this.renderSelect(loadProgress());
  }

  /** Show the pre-mission briefing for a mission. */
  showBriefing(mission: MissionDef): void {
    this.root.style.display = "flex";
    this.renderBriefing(mission);
  }

  /** Show the mission success/fail screen. */
  showResults(mission: MissionDef, won: boolean, durationSec: number): void {
    this.root.style.display = "flex";
    this.renderResults(mission, won, durationSec);
  }

  // --- Screens --------------------------------------------------------------

  private renderSelect(progress: CampaignProgress): void {
    this.root.replaceChildren();
    const panel = this.panel();
    panel.append(this.title("Campaign"));

    // Faction toggle.
    const tabs = this.doc.createElement("div");
    tabs.style.cssText = "display:flex;gap:8px;margin-bottom:6px;";
    for (const f of ["allies", "soviets"] as FactionId[]) {
      const b = this.choiceButton(FACTIONS[f].name, f === this.faction);
      b.addEventListener("click", () => this.showSelect(f));
      tabs.appendChild(b);
    }
    panel.appendChild(tabs);

    // Mission list for the active faction.
    for (const mission of CAMPAIGNS[this.faction]) {
      const unlocked = isUnlocked(progress, mission);
      const done = isCompleted(progress, mission.id);
      const row = this.doc.createElement("button") as HTMLButtonElement;
      const mark = done ? "\u2714 " : unlocked ? "" : "\u{1F512} ";
      row.textContent = `${mark}${mission.order}. ${mission.name}`;
      styleBigButton(row);
      row.disabled = !unlocked;
      row.style.opacity = unlocked ? "1" : "0.5";
      row.style.textAlign = "left";
      if (unlocked) {
        row.addEventListener("click", () => this.showBriefing(mission));
      }
      panel.appendChild(row);
    }

    panel.appendChild(this.bigButton("Back", () => this.callbacks.onBackToMenu?.()));
    this.root.appendChild(panel);
  }

  private renderBriefing(mission: MissionDef): void {
    this.root.replaceChildren();
    const panel = this.panel();
    panel.append(
      this.title(mission.name),
      this.subtitle(`${FACTIONS[mission.faction].name} — Mission ${mission.order}`),
    );
    for (const para of mission.briefing) {
      const p = this.doc.createElement("div");
      p.textContent = para;
      p.style.cssText = "font-size:13px;line-height:1.5;opacity:0.9;max-width:460px;";
      panel.appendChild(p);
    }

    const objTitle = this.doc.createElement("div");
    objTitle.textContent = "Objectives";
    objTitle.style.cssText = "font-size:12px;text-transform:uppercase;letter-spacing:1px;opacity:0.7;margin-top:8px;";
    panel.appendChild(objTitle);
    for (const o of mission.objectives) {
      const row = this.doc.createElement("div");
      row.textContent = `• ${o.text}${o.optional ? " (optional)" : ""}`;
      row.style.cssText = "font-size:13px;";
      panel.appendChild(row);
    }

    const btns = this.doc.createElement("div");
    btns.style.cssText = "display:flex;gap:10px;margin-top:14px;";
    btns.append(
      this.bigButton("Back", () => this.showSelect(mission.faction)),
      this.bigButton("Begin Mission", () => this.callbacks.onStartMission?.(mission)),
    );
    panel.appendChild(btns);
    this.root.appendChild(panel);
  }

  private renderResults(mission: MissionDef, won: boolean, durationSec: number): void {
    this.root.replaceChildren();
    const panel = this.panel();
    const title = this.title(won ? "Mission Accomplished" : "Mission Failed");
    title.style.color = won ? "#6fe08f" : "#e06f6f";
    panel.append(
      title,
      this.subtitle(`${mission.name} — ${formatDuration(durationSec)}`),
      this.bigButton("Continue", () => this.callbacks.onContinue?.()),
    );
    this.root.appendChild(panel);
  }

  // --- Small DOM builders ---------------------------------------------------

  private panel(): HTMLElement {
    const p = this.doc.createElement("div");
    p.style.cssText = [
      "display:flex",
      "flex-direction:column",
      "gap:8px",
      "min-width:380px",
      "max-width:520px",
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
    h.style.cssText = "font-size:28px;font-weight:bold;letter-spacing:2px;color:#8affdf;";
    return h;
  }

  private subtitle(text: string): HTMLElement {
    const s = this.doc.createElement("div");
    s.textContent = text;
    s.style.cssText = "font-size:14px;opacity:0.75;margin-bottom:4px;";
    return s;
  }

  private choiceButton(text: string, active: boolean): HTMLButtonElement {
    const b = this.doc.createElement("button") as HTMLButtonElement;
    b.textContent = text;
    b.style.cssText = [
      `background:${active ? "#3fa98c" : "#17302b"}`,
      `color:${active ? "#06201a" : "#cfe8df"}`,
      "border:1px solid #3fa98c",
      "border-radius:4px",
      "padding:7px 14px",
      "cursor:pointer",
      "font-family:inherit",
      "flex:1",
    ].join(";");
    return b;
  }

  private bigButton(text: string, onClick: () => void): HTMLButtonElement {
    const b = this.doc.createElement("button") as HTMLButtonElement;
    b.textContent = text;
    styleBigButton(b);
    b.addEventListener("click", onClick);
    return b;
  }
}

/**
 * In-mission objective tracker overlay. A compact panel pinned to the top-left
 * that lists objectives with a status glyph and surfaces the latest mission
 * message. Reads {@link MissionState} each frame; emits nothing.
 */
export class ObjectiveTracker {
  readonly root: HTMLElement;
  private readonly listEl: HTMLElement;
  private readonly messageEl: HTMLElement;
  private lastMessageCount = 0;

  constructor(private readonly doc: Document = document) {
    this.root = doc.createElement("div");
    this.root.style.cssText = [
      "position:absolute",
      "top:8px",
      "left:8px",
      "min-width:200px",
      "max-width:280px",
      "padding:8px 10px",
      "background:rgba(14,20,22,0.82)",
      "border:1px solid #2a4a44",
      "border-radius:5px",
      "color:#d8e8e0",
      "font-family:Tahoma,Segoe UI,sans-serif",
      "font-size:12px",
      "z-index:20",
      "pointer-events:none",
    ].join(";");
    const title = doc.createElement("div");
    title.textContent = "Objectives";
    title.style.cssText = "font-weight:bold;text-transform:uppercase;letter-spacing:1px;opacity:0.8;margin-bottom:4px;";
    this.listEl = doc.createElement("div");
    this.messageEl = doc.createElement("div");
    this.messageEl.style.cssText = "margin-top:6px;font-style:italic;opacity:0.9;color:#cfe8df;";
    this.root.append(title, this.listEl, this.messageEl);
  }

  mount(parent: HTMLElement): void {
    parent.appendChild(this.root);
  }

  dispose(): void {
    this.root.remove();
  }

  /** Repaint the tracker from the current mission state. */
  update(state: MissionState): void {
    this.listEl.replaceChildren();
    for (const o of state.objectives) {
      const row = this.doc.createElement("div");
      row.textContent = `${glyph(o)} ${o.text}`;
      row.style.color = objectiveColor(o);
      this.listEl.appendChild(row);
    }
    // Surface the newest message when one arrives.
    if (state.messages.length !== this.lastMessageCount) {
      this.lastMessageCount = state.messages.length;
      const latest = state.messages[state.messages.length - 1];
      this.messageEl.textContent = latest ? latest.text : "";
    }
  }
}

function glyph(o: Objective): string {
  if (o.status === "complete") return "\u2714";
  if (o.status === "failed") return "\u2716";
  return "\u25A1";
}

function objectiveColor(o: Objective): string {
  if (o.status === "complete") return "#6fe08f";
  if (o.status === "failed") return "#e06f6f";
  return "#d8e8e0";
}

export function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, "0")}`;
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

function styleBigButton(b: HTMLButtonElement): void {
  b.style.cssText = [
    "flex:1",
    "padding:11px 18px",
    "font-size:15px",
    "background:#1f5c4e",
    "color:#eafff6",
    "border:1px solid #3fa98c",
    "border-radius:5px",
    "cursor:pointer",
    "font-family:inherit",
  ].join(";");
}
