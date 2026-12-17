import { describe, it, expect } from "vitest";
import { UNITS, BUILDINGS } from "../../game/data";
import { FACINGS } from "./style";
import { buildAllAtlases, encodeAllAtlases } from "./index";
import { TERRAIN_KEYS } from "./terrain";
import { EFFECT_KEYS } from "./effects";
import { UI_KEYS } from "./ui";
import { frameForFacing } from "../../engine/render/atlas";

/** Merge every atlas's sprite map into one lookup for coverage checks. */
function allSprites() {
  const atlases = buildAllAtlases();
  const sprites: Record<string, { directional: boolean; frames: unknown[] }> = {};
  for (const result of Object.values(atlases)) {
    Object.assign(sprites, result.atlas.sprites);
  }
  return sprites;
}

describe("atlas coverage", () => {
  const sprites = allSprites();

  it("every unit sprite key resolves to 8 facing frames", () => {
    for (const unit of Object.values(UNITS)) {
      const sprite = sprites[unit.sprite];
      expect(sprite, `missing unit sprite ${unit.sprite}`).toBeDefined();
      expect(sprite.directional, `${unit.sprite} should be directional`).toBe(true);
      expect(sprite.frames.length, `${unit.sprite} facings`).toBe(FACINGS);
    }
  });

  it("every building sprite key resolves to a frame", () => {
    for (const b of Object.values(BUILDINGS)) {
      const sprite = sprites[b.sprite];
      expect(sprite, `missing building sprite ${b.sprite}`).toBeDefined();
      expect(sprite.frames.length, `${b.sprite} frames`).toBeGreaterThanOrEqual(1);
    }
  });

  it("includes terrain, effect and ui key sets", () => {
    for (const key of [...TERRAIN_KEYS, ...EFFECT_KEYS, ...UI_KEYS]) {
      expect(sprites[key], `missing ${key}`).toBeDefined();
    }
  });

  it("frames stay within their atlas bounds", () => {
    for (const result of Object.values(buildAllAtlases())) {
      const { width, height } = result.atlas;
      for (const [key, sprite] of Object.entries(result.atlas.sprites)) {
        for (const f of sprite.frames) {
          expect(f.x + f.w, `${key} right edge`).toBeLessThanOrEqual(width);
          expect(f.y + f.h, `${key} bottom edge`).toBeLessThanOrEqual(height);
        }
      }
    }
  });

  it("frameForFacing wraps the 8 facings", () => {
    const rifleman = allSprites()["unit/allies/rifleman"] as {
      directional: boolean;
      frames: { x: number }[];
    };
    const a = frameForFacing(rifleman as never, 0);
    const b = frameForFacing(rifleman as never, 8);
    expect(a).toEqual(b); // 8 wraps back to 0
  });
});

describe("atlas determinism", () => {
  it("produces byte-for-byte identical PNGs across runs", () => {
    const a = encodeAllAtlases();
    const b = encodeAllAtlases();
    for (const name of Object.keys(a)) {
      expect(Array.from(a[name].png), `${name}.png bytes`).toEqual(Array.from(b[name].png));
      expect(a[name].json, `${name}.json`).toBe(b[name].json);
    }
  });

  it("emits a frame map and non-empty PNG per atlas", () => {
    const encoded = encodeAllAtlases();
    for (const [name, out] of Object.entries(encoded)) {
      expect(out.png.length, `${name}.png size`).toBeGreaterThan(8);
      // PNG signature.
      expect(Array.from(out.png.subarray(0, 4))).toEqual([137, 80, 78, 71]);
      const parsed = JSON.parse(out.json);
      expect(parsed.image).toBe(`${name}.png`);
    }
  });
});
