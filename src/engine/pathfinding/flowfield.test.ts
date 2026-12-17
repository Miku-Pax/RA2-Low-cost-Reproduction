import { describe, it, expect } from "vitest";
import { buildFlowField, GridFlowField } from "./flowfield";
import type { PassableFn } from "./astar";

function gridPassable(rows: string[]): { passable: PassableFn; w: number; h: number } {
  const h = rows.length;
  const w = rows[0].length;
  const passable: PassableFn = (tx, ty) => {
    if (tx < 0 || ty < 0 || tx >= w || ty >= h) return false;
    return rows[ty][tx] !== "#";
  };
  return { passable, w, h };
}

/** Follow the direction field from a start tile; expect it to reach the goal. */
function walkToGoal(
  field: GridFlowField,
  start: { tx: number; ty: number },
  goal: { tx: number; ty: number },
  maxSteps = 100,
): boolean {
  let { tx, ty } = start;
  for (let i = 0; i < maxSteps; i++) {
    if (tx === goal.tx && ty === goal.ty) return true;
    const d = field.dirAt(tx, ty);
    if (d.x === 0 && d.y === 0) return false;
    tx += Math.sign(Math.round(d.x));
    ty += Math.sign(Math.round(d.y));
  }
  return tx === goal.tx && ty === goal.ty;
}

describe("GridFlowField", () => {
  it("points every reachable tile toward the goal (open field)", () => {
    const { passable, w, h } = gridPassable([
      ".....",
      ".....",
      ".....",
    ]);
    const goal = { tx: 4, ty: 2 };
    const field = buildFlowField(w, h, goal, passable);
    expect(field.costAt(goal.tx, goal.ty)).toBe(0);
    for (let ty = 0; ty < h; ty++) {
      for (let tx = 0; tx < w; tx++) {
        if (tx === goal.tx && ty === goal.ty) continue;
        expect(walkToGoal(field, { tx, ty }, goal)).toBe(true);
      }
    }
  });

  it("routes around obstacles", () => {
    const { passable, w, h } = gridPassable([
      ".#...",
      ".#...",
      ".#...",
      ".....",
    ]);
    const goal = { tx: 4, ty: 0 };
    const field = buildFlowField(w, h, goal, passable);
    expect(walkToGoal(field, { tx: 0, ty: 0 }, goal)).toBe(true);
  });

  it("leaves unreachable tiles with zero direction and Infinity cost", () => {
    const { passable, w, h } = gridPassable([
      "..#..",
      "..#..",
      "..#..",
    ]);
    const goal = { tx: 0, ty: 0 };
    const field = buildFlowField(w, h, goal, passable);
    expect(field.costAt(4, 0)).toBe(Infinity);
    expect(field.dirAt(4, 0)).toEqual({ x: 0, y: 0 });
  });

  it("returns zero for an impassable or out-of-bounds goal", () => {
    const { passable, w, h } = gridPassable(["#.."]);
    const field = buildFlowField(w, h, { tx: 0, ty: 0 }, passable);
    // Goal blocked -> nothing reachable.
    expect(field.dirAt(2, 0)).toEqual({ x: 0, y: 0 });
    expect(field.dirAt(-1, 0)).toEqual({ x: 0, y: 0 });
  });

  it("is deterministic", () => {
    const { passable, w, h } = gridPassable([
      "......",
      ".###..",
      "......",
    ]);
    const a = buildFlowField(w, h, { tx: 5, ty: 2 }, passable);
    const b = buildFlowField(w, h, { tx: 5, ty: 2 }, passable);
    for (let ty = 0; ty < h; ty++) {
      for (let tx = 0; tx < w; tx++) {
        expect(a.dirAt(tx, ty)).toEqual(b.dirAt(tx, ty));
      }
    }
  });
});
