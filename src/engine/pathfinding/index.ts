import type { TileCoord, Vec2 } from "../types";
import type { GameMap } from "../map/tilemap";
import type { Domain } from "../map/terrain";
import { findPath } from "./astar";
import { buildFlowField, type FlowField } from "./flowfield";

/**
 * `Pathfinder` facade per `10-interface-contracts.md`. Stateless with respect
 * to the world: it closes over a `GameMap` and answers path/flow-field queries
 * for a given movement domain.
 */
export interface Pathfinder {
  find(from: TileCoord, to: TileCoord, domain: Domain): Vec2[] | null;
  flowField(goal: TileCoord, domain: Domain): FlowField;
}

export class GridPathfinder implements Pathfinder {
  constructor(private readonly map: GameMap) {}

  find(from: TileCoord, to: TileCoord, domain: Domain): Vec2[] | null {
    return findPath(from, to, (tx, ty) => this.map.passable(tx, ty, domain));
  }

  flowField(goal: TileCoord, domain: Domain): FlowField {
    return buildFlowField(this.map.width, this.map.height, goal, (tx, ty) =>
      this.map.passable(tx, ty, domain),
    );
  }
}

export function createPathfinder(map: GameMap): GridPathfinder {
  return new GridPathfinder(map);
}

export type { FlowField } from "./flowfield";
export { GridFlowField, buildFlowField } from "./flowfield";
export { findPath, type PassableFn } from "./astar";
export {
  steer,
  separation,
  obstacleAvoid,
  DEFAULT_AVOIDANCE,
  type AvoidanceConfig,
  type Neighbor,
} from "./avoidance";
