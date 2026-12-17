import type { MapFileFormat } from "../../../engine/map/format";
import tectonicDuel from "./tectonic-duel.json";
import tidalDivide from "./tidal-divide.json";
import serpentPass from "./serpent-pass.json";
import quartetBasin from "./quartet-basin.json";

/**
 * Registry of bundled skirmish maps. The menu lists these; the match bootstrap
 * loads the chosen one. Each entry carries the raw map file plus the player
 * count derived from its spawn points so the setup screen can show it.
 */

export interface MapEntry {
  id: string;
  name: string;
  /** Number of start locations (players the map supports). */
  players: number;
  file: MapFileFormat;
}

function entry(id: string, file: MapFileFormat): MapEntry {
  return { id, name: file.name, players: file.spawns?.length ?? 0, file };
}

export const MAPS: MapEntry[] = [
  entry("tectonic-duel", tectonicDuel as MapFileFormat),
  entry("tidal-divide", tidalDivide as MapFileFormat),
  entry("serpent-pass", serpentPass as MapFileFormat),
  entry("quartet-basin", quartetBasin as MapFileFormat),
];

export function getMap(id: string): MapEntry | undefined {
  return MAPS.find((m) => m.id === id);
}
