import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { globSync } from "node:fs";

/**
 * Guards the determinism rule from `10-interface-contracts.md`: no `Math.random`
 * or `Date.now` anywhere in `src/engine` or `src/game/sim`. These would break
 * reproducible simulation. Test files are excluded (they may stub/measure).
 */
const here = dirname(fileURLToPath(import.meta.url));
const engineDir = resolve(here); // src/engine
const simDir = resolve(here, "../game/sim");

function sourceFiles(dir: string): string[] {
  return globSync("**/*.ts", { cwd: dir })
    .filter((f) => !f.endsWith(".test.ts") && !f.endsWith(".d.ts"))
    .map((f) => resolve(dir, f));
}

describe("determinism guard", () => {
  const files = [...sourceFiles(engineDir), ...sourceFiles(simDir)];

  it("finds source files to scan", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("contains no Math.random or Date.now in engine/sim source", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      if (/Math\.random\s*\(/.test(text)) offenders.push(`${file}: Math.random`);
      if (/Date\.now\s*\(/.test(text)) offenders.push(`${file}: Date.now`);
    }
    expect(offenders).toEqual([]);
  });
});
