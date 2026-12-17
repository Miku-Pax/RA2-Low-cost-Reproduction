/**
 * Browser-side atlas loader: imports the generated frame maps + PNG URLs and
 * installs a real {@link AtlasProvider} in place of the placeholder.
 *
 * The JSON frame maps are bundled directly (small); the PNGs are imported as
 * URLs (`?url`) so Vite fingerprints and serves them without inlining the
 * bytes. Call {@link installAtlasProvider} once during bootstrap.
 */

import type { AtlasFrameMap } from "./atlas";
import { AtlasProvider, type AtlasSource } from "./atlasProvider";
import { setSpriteProvider } from "./sprites";

import terrainMap from "../../assets/atlases/terrain.json";
import buildingsMap from "../../assets/atlases/buildings.json";
import unitsMap from "../../assets/atlases/units.json";
import effectsMap from "../../assets/atlases/effects.json";
import uiMap from "../../assets/atlases/ui.json";

import terrainUrl from "../../assets/atlases/terrain.png?url";
import buildingsUrl from "../../assets/atlases/buildings.png?url";
import unitsUrl from "../../assets/atlases/units.png?url";
import effectsUrl from "../../assets/atlases/effects.png?url";
import uiUrl from "../../assets/atlases/ui.png?url";

/** Build the atlas sources from the bundled frame maps + PNG URLs. */
export function atlasSources(): AtlasSource[] {
  return [
    { map: terrainMap as AtlasFrameMap, url: terrainUrl },
    { map: buildingsMap as AtlasFrameMap, url: buildingsUrl },
    { map: unitsMap as AtlasFrameMap, url: unitsUrl },
    { map: effectsMap as AtlasFrameMap, url: effectsUrl },
    { map: uiMap as AtlasFrameMap, url: uiUrl },
  ];
}

/** Install the atlas-backed sprite provider; returns it for optional reuse. */
export function installAtlasProvider(): AtlasProvider {
  const provider = new AtlasProvider(atlasSources());
  setSpriteProvider(provider);
  return provider;
}
