import type { FactionId } from "../../engine/types";
import type { MissionDef } from "./mission";
import { alliesM1 } from "./allies/m1";
import { alliesM2 } from "./allies/m2";
import { alliesM3 } from "./allies/m3";
import { sovietsM1 } from "./soviets/m1";
import { sovietsM2 } from "./soviets/m2";
import { sovietsM3 } from "./soviets/m3";

/**
 * Campaign registry + progression persistence.
 *
 * The campaign is two three-mission arcs (Western Pact and Red Union). This
 * module exposes the ordered mission lists and a small, pure progression model
 * ({@link CampaignProgress}) persisted to localStorage so completing a mission
 * unlocks the next. The persistence helpers accept an injected `Storage` so the
 * logic is unit-testable without a browser.
 */

export const ALLIED_CAMPAIGN: MissionDef[] = [alliesM1, alliesM2, alliesM3];
export const SOVIET_CAMPAIGN: MissionDef[] = [sovietsM1, sovietsM2, sovietsM3];

export const CAMPAIGNS: Record<FactionId, MissionDef[]> = {
  allies: ALLIED_CAMPAIGN,
  soviets: SOVIET_CAMPAIGN,
};

/** Every mission across both factions (for lookup by id). */
export const ALL_MISSIONS: MissionDef[] = [...ALLIED_CAMPAIGN, ...SOVIET_CAMPAIGN];

export function getMission(id: string): MissionDef | undefined {
  return ALL_MISSIONS.find((m) => m.id === id);
}

export function campaignFor(faction: FactionId): MissionDef[] {
  return CAMPAIGNS[faction];
}

// ---------------------------------------------------------------------------
// Progression
// ---------------------------------------------------------------------------

const STORAGE_KEY = "redtide.campaign.v1";

/** Persisted progress: the set of completed mission ids. */
export interface CampaignProgress {
  completed: string[];
}

export function emptyProgress(): CampaignProgress {
  return { completed: [] };
}

/**
 * Load progress from a Storage (defaults to window.localStorage). Returns empty
 * progress when nothing is stored or the stored blob is malformed, so a corrupt
 * save never blocks the menu.
 */
export function loadProgress(storage: Storage | undefined = defaultStorage()): CampaignProgress {
  if (!storage) return emptyProgress();
  const raw = storage.getItem(STORAGE_KEY);
  if (!raw) return emptyProgress();
  try {
    const parsed = JSON.parse(raw) as Partial<CampaignProgress>;
    const completed = Array.isArray(parsed.completed)
      ? parsed.completed.filter((x): x is string => typeof x === "string")
      : [];
    return { completed: [...new Set(completed)] };
  } catch {
    return emptyProgress();
  }
}

/** Persist progress to a Storage. No-op when storage is unavailable. */
export function saveProgress(
  progress: CampaignProgress,
  storage: Storage | undefined = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Quota or privacy-mode failures are non-fatal; progress stays in memory.
  }
}

/** Mark a mission complete and persist. Returns the updated progress. */
export function markCompleted(
  missionId: string,
  storage: Storage | undefined = defaultStorage(),
): CampaignProgress {
  const progress = loadProgress(storage);
  if (!progress.completed.includes(missionId)) progress.completed.push(missionId);
  saveProgress(progress, storage);
  return progress;
}

/** Is a mission complete in the given progress? */
export function isCompleted(progress: CampaignProgress, missionId: string): boolean {
  return progress.completed.includes(missionId);
}

/**
 * Is a mission unlocked? The first mission of each faction is always unlocked;
 * every later mission unlocks once the previous mission in its faction arc is
 * complete.
 */
export function isUnlocked(progress: CampaignProgress, mission: MissionDef): boolean {
  const arc = CAMPAIGNS[mission.faction];
  const index = arc.findIndex((m) => m.id === mission.id);
  if (index <= 0) return true;
  return isCompleted(progress, arc[index - 1].id);
}

/**
 * The next mission a player should play in a faction arc: the first incomplete,
 * unlocked mission, or undefined when the arc is finished.
 */
export function nextMission(
  progress: CampaignProgress,
  faction: FactionId,
): MissionDef | undefined {
  const arc = CAMPAIGNS[faction];
  for (const m of arc) {
    if (!isCompleted(progress, m.id)) return m;
  }
  return undefined;
}

function defaultStorage(): Storage | undefined {
  try {
    return typeof localStorage !== "undefined" ? localStorage : undefined;
  } catch {
    return undefined;
  }
}
