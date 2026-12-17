export type { World, WorldOptions } from "./world";
export { GameWorld, createWorld } from "./world";
export type { Command } from "./commands";
export { CommandQueue, createCommandQueue } from "./commands";
export type { EventBus, SimEvents, SimEventName, Listener } from "./eventbus";
export { TypedEventBus, createEventBus } from "./eventbus";
export type { SaveGame } from "./save";
export { serialize, deserialize, SAVE_VERSION } from "./save";

// Core simulation systems (FEAT-003).
export { Sim, createSim, applyCommand, deployUnit } from "./step";
export {
  addCredits,
  grantCredits,
  spendCredits,
  canAfford,
  depositOre,
  creditCapacity,
  recomputePower,
  brownoutFactor,
  isBrownout,
  stepEconomy,
  BASE_CREDIT_CAP,
  REFINERY_STORAGE,
  SILO_STORAGE,
  MIN_BROWNOUT_FACTOR,
} from "./economy";
export {
  stepHarvesters,
  findNearestOre,
  findNearestRefinery,
} from "./harvester";
export {
  stepProduction,
  queueProduction,
  cancelProduction,
  placeBuilding,
  canPlaceBuilding,
  chargedFor,
  BUILD_RADIUS_TILES,
} from "./production";
export { stepMovement, assignFormation, setMoveGoal } from "./movement";
export {
  stepCombat,
  setStance,
  getStance,
  setAttackMove,
  attackMoveDest,
  acquireTarget,
  areEnemies,
  hasLineOfSight,
  type Stance,
} from "./combat";
export {
  stepProjectiles,
  spawnProjectile,
  projectiles,
  type Projectile,
} from "./projectiles";
export { applyDamage, heal, multiplierFor, pendingDeaths, type DamageResult } from "./damage";
export { processDeaths } from "./death";
