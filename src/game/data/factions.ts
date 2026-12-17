/**
 * Faction definitions: display name, colour, starting loadout, and the build
 * tree roots used by validation and the HUD.
 *
 * Names and flavour are ORIGINAL. The two playable factions are the Western
 * Pact ("Allies") and the Red Union ("Soviets"); roles mirror the classic
 * genre lineup so play feels familiar without any trademarked content.
 */

import type { FactionId } from "../../engine/types";

export interface FactionDef {
  id: FactionId;
  /** Original faction display name. */
  name: string;
  /** Short original flavour label. */
  banner: string;
  /** Default player colour (hex). */
  color: string;
  /** Unit ids the faction starts a skirmish with (plus a deployed yard). */
  startingUnits: string[];
  /** Building id a freshly deployed base begins from. */
  baseRoot: string;
  /** The superweapon building ids that complete this faction's tech tree. */
  superweapons: string[];
}

export const FACTIONS: Record<FactionId, FactionDef> = {
  allies: {
    id: "allies",
    name: "Western Pact",
    banner: "Allied Command",
    color: "#2f6fd6",
    startingUnits: ["base-crawler", "allies-warp-harvester", "allies-rifleman", "allies-rifleman"],
    baseRoot: "yard",
    superweapons: ["allies-rift-gate"],
  },
  soviets: {
    id: "soviets",
    name: "Red Union",
    banner: "Union Vanguard",
    color: "#d63333",
    startingUnits: ["base-crawler", "soviets-ore-crawler", "soviets-trooper", "soviets-trooper"],
    baseRoot: "yard",
    superweapons: ["soviets-atlas-missile", "soviets-aegis-field"],
  },
};

export const FACTION_IDS: FactionId[] = ["allies", "soviets"];
