/**
 * Deterministic authoring tool for the bundled skirmish maps.
 *
 * Run with `vite-node src/tools/maps/generate.ts`. It writes one JSON file per
 * map under `src/game/data/maps/`. Maps are built point-symmetrically about the
 * board center so starts are balanced by construction: whatever terrain/ore is
 * placed for one start is mirrored for its opposite. Each start gets a clear
 * 3x3+ base pad (so an MCV can deploy), reachable ore nearby, and the layout
 * leaves a central choke. One map ("Tidal Divide") carries a connected water
 * channel for naval play.
 *
 * This is build-time tooling (no runtime import); the game loads the emitted
 * JSON. Keeping the generator in-repo makes the maps reproducible and reviewable
 * rather than hand-edited blobs.
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import type { MapFileFormat } from "../../engine/map/format";

type Code = "." | "~" | "#" | "o" | "g" | "=";

interface Spawn {
  tx: number;
  ty: number;
}

/** A mutable grid being authored, with helpers for symmetric edits. */
class Grid {
  readonly w: number;
  readonly h: number;
  private readonly cells: Code[];
  private readonly ore = new Map<number, number>();

  constructor(w: number, h: number, fill: Code = ".") {
    this.w = w;
    this.h = h;
    this.cells = new Array(w * h).fill(fill);
  }

  private idx(x: number, y: number): number {
    return y * this.w + x;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }

  set(x: number, y: number, c: Code): void {
    if (this.inBounds(x, y)) this.cells[this.idx(x, y)] = c;
  }

  /** Mark a single ore tile (terrain + amount), no symmetry. */
  setOre(x: number, y: number, amount: number): void {
    if (!this.inBounds(x, y)) return;
    this.cells[this.idx(x, y)] = "o";
    this.ore.set(this.idx(x, y), amount);
  }

  /** Point-symmetric set: place `c` at (x,y) and its 180deg mirror. */
  setSym(x: number, y: number, c: Code): void {
    this.set(x, y, c);
    this.set(this.w - 1 - x, this.h - 1 - y, c);
  }

  rect(x0: number, y0: number, x1: number, y1: number, c: Code): void {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, c);
  }

  /** Symmetric filled rectangle. */
  rectSym(x0: number, y0: number, x1: number, y1: number, c: Code): void {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.setSym(x, y, c);
  }

  /** Place an ore blob of radius `r` centered at (cx,cy), symmetric. */
  oreSym(cx: number, cy: number, r: number, amount: number): void {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > r) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (!this.inBounds(x, y)) continue;
        // Ore sits on traversable ground; mark both terrain and amount.
        this.setSym(x, y, "o");
        this.ore.set(this.idx(x, y), amount);
        this.ore.set(this.idx(this.w - 1 - x, this.h - 1 - y), amount);
      }
    }
  }

  /** Clear a base pad to land so an MCV can deploy, symmetric. */
  padSym(cx: number, cy: number, half: number): void {
    this.rectSym(cx - half, cy - half, cx + half, cy + half, ".");
  }

  toFile(name: string, spawns: Spawn[], version = 1): MapFileFormat {
    const rows: string[] = [];
    for (let y = 0; y < this.h; y++) {
      let row = "";
      for (let x = 0; x < this.w; x++) row += this.cells[this.idx(x, y)];
      rows.push(row);
    }
    const resources: Array<[number, number, number]> = [];
    for (const [i, amt] of [...this.ore.entries()].sort((a, b) => a[0] - b[0])) {
      resources.push([i % this.w, Math.floor(i / this.w), amt]);
    }
    return { version, name, width: this.w, height: this.h, rows, resources, spawns };
  }
}

/** 2-player open duel with a rocky central choke and mirrored ore. */
function tectonicDuel(): MapFileFormat {
  const g = new Grid(32, 24, ".");
  // Rocky ridge down the middle with two gaps (choke points).
  for (let y = 0; y < 24; y++) g.set(15, y, "#"), g.set(16, y, "#");
  g.rect(15, 5, 16, 7, "."); // upper gap
  g.rect(15, 16, 16, 18, "."); // lower gap
  // Scattered rock outcrops for cover, symmetric.
  g.rectSym(8, 10, 9, 13, "#");
  g.oreSym(8, 4, 2, 800);
  g.oreSym(11, 8, 2, 500);
  // Clear base pads LAST so ore/rock never intrudes on the deploy area.
  g.padSym(4, 4, 2);
  const spawns: Spawn[] = [
    { tx: 4, ty: 4 },
    { tx: 27, ty: 19 },
  ];
  return g.toFile("Tectonic Duel", spawns);
}

/** 2-player naval map: a central water channel connects top and bottom lakes. */
function tidalDivide(): MapFileFormat {
  const g = new Grid(32, 24, ".");
  // Vertical navigable water channel through the center (connected region).
  g.rect(14, 0, 17, 23, "~");
  // Widen into lakes at top and bottom so ships have room to maneuver.
  g.rect(11, 0, 20, 4, "~");
  g.rect(11, 19, 20, 23, "~");
  // Two land bridges across the channel act as choke points for land units.
  g.rect(14, 9, 17, 10, ".");
  g.rect(14, 13, 17, 14, ".");
  // Ore on each shore, then clear base pads last.
  g.oreSym(8, 6, 2, 900);
  g.oreSym(10, 12, 2, 500);
  g.padSym(4, 4, 2);
  const spawns: Spawn[] = [
    { tx: 4, ty: 4 },
    { tx: 27, ty: 19 },
  ];
  return g.toFile("Tidal Divide", spawns);
}

/** 2-player canyon: narrow serpentine land path, heavy rock walls. */
function serpentPass(): MapFileFormat {
  const g = new Grid(32, 24, "#");
  // Carve an S-shaped corridor of land.
  g.rect(2, 2, 12, 6, ".");
  g.rect(9, 2, 12, 18, ".");
  g.rect(2, 15, 12, 18, ".");
  // Mirror handled by symmetric construction below for the far half.
  g.rect(19, 5, 29, 8, ".");
  g.rect(19, 5, 22, 21, ".");
  g.rect(19, 17, 29, 21, ".");
  // Central connector (the choke) linking the two halves.
  g.rect(12, 10, 19, 13, ".");
  // Ore then base pads (cleared last so the deploy area stays land).
  g.oreSym(8, 4, 1, 1000);
  g.oreSym(11, 16, 1, 400);
  g.padSym(5, 4, 2);
  const spawns: Spawn[] = [
    { tx: 5, ty: 4 },
    { tx: 26, ty: 19 },
  ];
  return g.toFile("Serpent Pass", spawns);
}

/** 4-player basin: four corner starts around an open center with cross chokes. */
function quartetBasin(): MapFileFormat {
  const g = new Grid(40, 40, ".");
  // Rock cross dividing the map into four quadrants, with central arena + gaps.
  g.rect(19, 0, 20, 39, "#");
  g.rect(0, 19, 39, 20, "#");
  g.rect(16, 16, 23, 23, "."); // central arena
  g.rect(19, 8, 20, 11, "."); // top gap
  g.rect(19, 28, 20, 31, "."); // bottom gap
  g.rect(8, 19, 11, 20, "."); // left gap
  g.rect(28, 19, 31, 20, "."); // right gap
  // Four symmetric base pads + ore (TL/BR mirrored, TR/BL mirrored).
  const pads: Spawn[] = [
    { tx: 5, ty: 5 },
    { tx: 34, ty: 5 },
    { tx: 5, ty: 34 },
    { tx: 34, ty: 34 },
  ];
  // Ore blobs toward the center from each corner.
  for (const p of pads) {
    const cx = p.tx + (p.tx < 20 ? 5 : -5);
    const cy = p.ty + (p.ty < 20 ? 5 : -5);
    oreBlob(g, cx, cy, 2, 700);
  }
  // Clear the base pads LAST so ore never sits on the deploy area.
  for (const p of pads) {
    g.rect(p.tx - 2, p.ty - 2, p.tx + 2, p.ty + 2, ".");
  }
  return g.toFile("Quartet Basin", pads);
}

/** Per-corner ore blob helper for the 4-player map (no symmetry mirroring). */
function oreBlob(g: Grid, cx: number, cy: number, r: number, amount: number): void {
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (Math.abs(dx) + Math.abs(dy) > r) continue;
      g.setOre(cx + dx, cy + dy, amount);
    }
  }
}

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(here, "../../game/data/maps");
mkdirSync(outDir, { recursive: true });

const maps: Array<{ file: string; map: MapFileFormat }> = [
  { file: "tectonic-duel.json", map: tectonicDuel() },
  { file: "tidal-divide.json", map: tidalDivide() },
  { file: "serpent-pass.json", map: serpentPass() },
  { file: "quartet-basin.json", map: quartetBasin() },
];

for (const { file, map } of maps) {
  writeFileSync(resolve(outDir, file), JSON.stringify(map, null, 2) + "\n");
  // eslint-disable-next-line no-console
  console.log(`wrote ${file} (${map.width}x${map.height}, ${map.spawns?.length} spawns)`);
}
