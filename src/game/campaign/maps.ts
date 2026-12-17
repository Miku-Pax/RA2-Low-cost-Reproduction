import type { MapFileFormat } from "../../engine/map/format";

/**
 * Procedurally built campaign maps.
 *
 * Campaign missions need predictable terrain so scripted spawns and area
 * triggers land on buildable ground. Rather than hand-draw ASCII, these helpers
 * emit a {@link MapFileFormat} from a few parameters: an all-land field with
 * optional rock borders, ore patches and water strips. The result is the same
 * compact format the skirmish maps use, so the loader and renderer treat them
 * identically.
 *
 * Deterministic: no randomness; the same arguments always produce the same map.
 */

export interface OrePatch {
  tx: number;
  ty: number;
  /** Half-extent in tiles (patch is (2r+1) square, clipped to bounds). */
  radius: number;
  amount?: number;
}

export interface CampaignMapSpec {
  name: string;
  width: number;
  height: number;
  /** Add an impassable rock border one tile thick. */
  rockBorder?: boolean;
  /** Vertical rock ridges at these x columns (gaps left for a pass). */
  ridges?: Array<{ tx: number; gapTy: number; gapH: number }>;
  ore?: OrePatch[];
  spawns?: Array<{ tx: number; ty: number }>;
}

/** Build a campaign map file from a spec. */
export function buildCampaignMap(spec: CampaignMapSpec): MapFileFormat {
  const { width, height } = spec;
  const grid: string[][] = [];
  for (let ty = 0; ty < height; ty++) {
    const row: string[] = [];
    for (let tx = 0; tx < width; tx++) row.push(".");
    grid.push(row);
  }

  if (spec.rockBorder) {
    for (let tx = 0; tx < width; tx++) {
      grid[0][tx] = "#";
      grid[height - 1][tx] = "#";
    }
    for (let ty = 0; ty < height; ty++) {
      grid[ty][0] = "#";
      grid[ty][width - 1] = "#";
    }
  }

  for (const ridge of spec.ridges ?? []) {
    for (let ty = 0; ty < height; ty++) {
      const inGap = ty >= ridge.gapTy && ty < ridge.gapTy + ridge.gapH;
      if (!inGap && ridge.tx >= 0 && ridge.tx < width) grid[ty][ridge.tx] = "#";
    }
  }

  const resources: Array<[number, number, number]> = [];
  for (const patch of spec.ore ?? []) {
    const amount = patch.amount ?? 700;
    for (let dy = -patch.radius; dy <= patch.radius; dy++) {
      for (let dx = -patch.radius; dx <= patch.radius; dx++) {
        const tx = patch.tx + dx;
        const ty = patch.ty + dy;
        if (tx <= 0 || ty <= 0 || tx >= width - 1 || ty >= height - 1) continue;
        if (grid[ty][tx] !== ".") continue;
        grid[ty][tx] = "o";
        resources.push([tx, ty, amount]);
      }
    }
  }

  return {
    version: 1,
    name: spec.name,
    width,
    height,
    rows: grid.map((r) => r.join("")),
    resources: resources.length > 0 ? resources : undefined,
    spawns: spec.spawns,
  };
}
