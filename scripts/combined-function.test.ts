// The Pages Function itself, with a stand-in for Pages' ASSETS binding. The
// rules are tested in combined.test.ts; this checks the wrapper passes them
// through, including for HEAD (curl -I) and when Pages answers a missing data
// file with an HTML page instead of a 404.
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import mnsp from "../data/trusts/mnsp/2026-27.json" with { type: "json" };
import bankFile from "../data/bank-holidays.json" with { type: "json" };
import classes from "../data/classes/144830/2026-27.json" with { type: "json" };
import { onRequest } from "../functions/cal/combined/[urn]/[year]/[ids].ts";
import { buildCombinedData } from "./ics.ts";
import type { ClassesFile, DatesFile } from "./types.ts";

const school = { urn: "144830", name: "Midsomer Norton Primary School", council: "bathnes", trust: "mnsp" };
const json = JSON.stringify(
  buildCombinedData(school, mnsp as DatesFile, { file: classes as ClassesFile, bankHolidays: bankFile.dates }),
);

// Like Pages without a 404.html: a missing file comes back as index.html with a 200.
const env = {
  ASSETS: {
    fetch: async (input: URL | string) =>
      new URL(input).pathname === "/feeds/144830/2026-27.json"
        ? new Response(json, { headers: { "Content-Type": "application/json" } })
        : new Response("<!doctype html><title>Home</title>", { headers: { "Content-Type": "text/html" } }),
  },
};

const call = (path: string, method = "GET") => {
  const [, , , urn, year, ids] = path.split("/");
  return onRequest({ request: new Request(`https://example.test${path}`, { method }), env, params: { urn, year, ids } });
};

describe("combined calendar Function", () => {
  for (const method of ["GET", "HEAD"]) {
    it(`${method}: serves the canonical address and 404s the rest`, async () => {
      const ok = await call("/cal/combined/144830/2026-27/neptune_venus.ics", method);
      expect(ok.status).toBe(200);
      expect(ok.headers.get("Content-Type")).toBe("text/calendar; charset=utf-8");
      for (const path of [
        "/cal/combined/144830/2026-27/venus_neptune.ics", // unsorted
        "/cal/combined/144830/2026-27/venus.ics", // one class
        "/cal/combined/144830/2026-27/neptune_oak.ics", // unknown class
        "/cal/combined/111111/2026-27/neptune_venus.ics", // no data: Pages answers with HTML
      ]) {
        const res = await call(path, method);
        expect(res.status, path).toBe(404);
        expect(res.headers.get("Content-Type"), path).toBe("text/plain; charset=utf-8");
      }
    });
  }

  it("refuses other methods", async () => {
    expect((await call("/cal/combined/144830/2026-27/neptune_venus.ics", "POST")).status).toBe(405);
  });

  it("has a top-level 404 page, so Pages never answers a missing calendar with index.html", () => {
    expect(existsSync("src/pages/404.astro")).toBe(true);
  });
});
