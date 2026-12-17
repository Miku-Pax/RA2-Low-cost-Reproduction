/**
 * CLI entry for `npm run genart`. Writes every atlas PNG + JSON frame map to
 * src/assets/atlases/ deterministically, then prints what it produced.
 */

import { writeAllAtlases } from "./index";

writeAllAtlases()
  .then((paths) => {
    for (const p of paths) console.log(`genart: wrote ${p}`);
    console.log(`genart: done (${paths.length} files).`);
  })
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
