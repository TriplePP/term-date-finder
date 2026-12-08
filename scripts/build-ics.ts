import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { classCalPath, classFeeds } from "./classes.ts";
import { combinedDataPath } from "./combined.ts";
import { buildClassIcs, buildCombinedData, buildIcs } from "./ics.ts";
import { resolveDates } from "./resolve.ts";
import type { School } from "./types.ts";

const OUT_DIR = "dist/cal";

const schools = JSON.parse(readFileSync("data/schools.json", "utf8")) as School[];
mkdirSync(OUT_DIR, { recursive: true });

let written = 0;
let classWritten = 0;
let combinedWritten = 0;
for (const school of schools) {
  const resolved = resolveDates(school);
  if (!resolved) {
    console.warn(`skip ${school.urn} ${school.name}: no verified dates`);
    continue;
  }
  writeFileSync(`${OUT_DIR}/${school.urn}.ics`, buildIcs(school, resolved.dates, resolved.layer));
  written++;

  const result = classFeeds(school.urn, resolved);
  if (result && !result.ok) console.warn(`skip classes for ${school.urn} ${school.name}: ${result.reason}`);
  if (result?.ok) {
    for (const cls of result.feeds.file.classes) {
      const path = `dist${classCalPath(school.urn, resolved.dates.academicYear, cls.id)}`;
      mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
      writeFileSync(path, buildClassIcs(school, resolved.dates, cls, result.feeds));
      classWritten++;
    }
    // What the combined-calendar Function reads, for families with children in several classes.
    const dataPath = `dist${combinedDataPath(school.urn, resolved.dates.academicYear)}`;
    mkdirSync(dataPath.slice(0, dataPath.lastIndexOf("/")), { recursive: true });
    writeFileSync(dataPath, JSON.stringify(buildCombinedData(school, resolved.dates, result.feeds)));
    combinedWritten++;
  }
}

cpSync("public", "dist", { recursive: true });
console.log(`wrote ${written} school and ${classWritten} class calendar file(s) to ${OUT_DIR}`);
console.log(`wrote ${combinedWritten} combined-calendar data file(s) to dist/feeds`);
