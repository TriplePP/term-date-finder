import { describe, expect, it } from "vitest";
import mnsp from "../data/trusts/mnsp/2026-27.json" with { type: "json" };
import bankFile from "../data/bank-holidays.json" with { type: "json" };
import { combinedCalPath, combinedDataPath, combinedFeed, parseClassIds, type CombinedData } from "./combined.ts";
import { buildClassIcs, buildCombinedData, buildIcs } from "./ics.ts";
import type { ClassesFile, DatesFile } from "./types.ts";

const dates = mnsp as DatesFile;
const URN = "144830";
const YEAR = "2026-27";
const school = { urn: URN, name: "Midsomer Norton Primary School", council: "bathnes", trust: "mnsp" };
const BANK = bankFile.dates;

const file: ClassesFile = {
  urn: URN,
  academicYear: YEAR,
  status: "verified",
  source: { note: "School newsletter, 20 Nov 2026", checked: "2026-11-20" },
  classes: [
    { id: "oak", name: "Oak", weekly: [{ id: "pe", label: "PE", day: "tue" }] },
    {
      id: "ash",
      name: "Ash",
      weekly: [
        { id: "pe", label: "PE", day: "thu" },
        { id: "swim", label: "Swimming", day: "fri", terms: [3, 4] },
      ],
    },
    { id: "forest-room", name: "Forest Room", weekly: [{ id: "pe", label: "PE", day: "mon" }] },
  ],
};
const feeds = { file, bankHolidays: BANK };
// Round-tripped through JSON, as the Function gets it.
const data = JSON.parse(JSON.stringify(buildCombinedData(school, dates, feeds))) as CombinedData;

const serve = (body: unknown) => async (path: string) => (path === combinedDataPath(URN, YEAR) ? body : undefined);
const feed = (ids: string, load = serve(data), urn = URN, year = YEAR) => combinedFeed({ urn, year, ids }, load);

const uidsOf = (ics: string) => ics.match(/^UID:.*$/gm) ?? [];
const eventsOf = (ics: string) => ics.split("BEGIN:VEVENT").slice(1);
/**
 * Each event, unfolded, keyed by UID. DTSTAMP is left out: it is per calendar
 * (the latest source.checked of what that calendar holds), so the school
 * feed's holidays carry an earlier one than the class and combined feeds.
 */
const byUid = (ics: string) =>
  new Map(
    eventsOf(ics.replaceAll("\r\n ", "")).map((e) => [
      e.match(/UID:(.*)\r\n/)![1],
      e.split("END:VEVENT")[0].replace(/DTSTAMP:.*\r\n/, ""),
    ]),
  );

describe("combined calendar address", () => {
  it("is one canonical path per set of classes", () => {
    expect(combinedCalPath(URN, YEAR, ["oak", "ash"])).toBe("/cal/combined/144830/2026-27/ash_oak.ics");
    expect(combinedCalPath(URN, YEAR, ["ash", "oak", "ash"])).toBe("/cal/combined/144830/2026-27/ash_oak.ics");
  });

  it("accepts only 2 to 6 sorted, distinct slugs", () => {
    expect(parseClassIds("ash_oak.ics")).toEqual(["ash", "oak"]);
    expect(parseClassIds("a_b_c_d_e_f.ics")).toHaveLength(6);
    for (const bad of [
      "oak.ics", // one class has its own static feed
      "oak_ash.ics", // not sorted
      "ash_ash.ics", // repeated
      "a_b_c_d_e_f_g.ics", // seven
      "ash_oak", // no .ics
      "ash_oak.ICS",
      "Ash_oak.ics",
      "ash__oak.ics",
      "ash_oak-.ics",
      "ash_%2F.ics",
      "ash_oak.ics.ics",
      `${"a".repeat(100)}_${"b".repeat(100)}.ics`,
    ])
      expect(parseClassIds(bad), bad).toBeUndefined();
  });
});

describe("combinedFeed", () => {
  it("serves a calendar with the right headers", async () => {
    const res = await feed("ash_oak.ics");
    expect(res.status).toBe(200);
    expect(res.headers["Content-Type"]).toBe("text/calendar; charset=utf-8");
    expect(res.headers["Cache-Control"]).toBe("public, max-age=3600");
    expect(res.body).toContain("X-WR-CALNAME:Ash and Oak – Midsomer Norton Primary School 2026-27");
  });

  it("names three classes in a list", async () => {
    const res = await feed("ash_forest-room_oak.ics");
    expect(res.body.replaceAll("\r\n ", "")).toContain("X-WR-CALNAME:Ash\\, Forest Room and Oak – ");
  });

  it("is 404 for a bad address, unknown class or school without class data", async () => {
    let loads = 0;
    const counting = async (path: string) => (loads++, serve(data)(path));
    for (const ids of ["oak.ics", "oak_ash.ics", "ash_ash.ics", "ash_x.ics"]) expect((await feed(ids, counting)).status).toBe(404);
    expect((await feed("ash_oak.ics", counting, "14483")).status).toBe(404);
    expect((await feed("ash_oak.ics", counting, URN, "2026")).status).toBe(404);
    expect((await feed("ash_oak.ics", counting, "222222")).status).toBe(404);
    expect((await feed("ash_oak.ics", counting, URN, "2027-28")).status).toBe(404);
    // Bad addresses are refused before anything is fetched.
    expect(loads).toBe(3); // ash_x, 222222 and 2027-28
    const res = await feed("ash_x.ics");
    expect(res.headers["Content-Type"]).toBe("text/plain; charset=utf-8");
    expect(res.body).not.toContain("ash");
  });

  it("is 500, never a partial calendar, when the data is broken or can't be read", async () => {
    const broken = [
      { ...data, schoolEvents: [] },
      { ...data, classes: "oops" },
      { ...data, schoolEvents: [{ uid: "x" }] },
      { ...data, urn: "999999" },
      "<html>",
      null,
    ];
    for (const body of broken) {
      const res = await feed("ash_oak.ics", serve(body));
      expect(res.status).toBe(500);
      expect(res.headers["Cache-Control"]).toBe("no-store");
    }
    const throwing = async () => {
      throw new Error("network");
    };
    expect((await feed("ash_oak.ics", throwing)).status).toBe(500);
  });
});

describe("combined calendar contents", async () => {
  const ics = (await feed("ash_forest-room_oak.ics")).body;
  const schoolIcs = buildIcs(school, dates);
  const classIcs = file.classes.map((cls) => buildClassIcs(school, dates, cls, feeds));

  it("has unique UIDs and holidays and inset days exactly once", () => {
    const uids = uidsOf(ics);
    expect(new Set(uids).size).toBe(uids.length);
    expect(eventsOf(ics).filter((e) => e.includes("SUMMARY:October half term"))).toHaveLength(1);
    expect(eventsOf(ics).filter((e) => e.includes("SUMMARY:Inset day"))).toHaveLength(dates.insetDays.length);
  });

  it("repeats the school feed's holidays and inset days exactly, UIDs included (DTSTAMP aside)", () => {
    const school = byUid(schoolIcs);
    const combined = byUid(ics);
    for (const [uid, event] of school) expect(combined.get(uid), uid).toBe(event);
  });

  it("repeats each class feed's activities exactly, and nothing else", () => {
    const expected = new Map([...byUid(schoolIcs)]);
    for (const one of classIcs)
      for (const [uid, event] of byUid(one)) if (!/-class-[a-z0-9-]+-(holiday|inset)-/.test(uid)) expected.set(uid, event);
    expect(byUid(ics)).toEqual(expected);
  });

  it("leaves out classes that weren't chosen", async () => {
    const two = (await feed("ash_oak.ics")).body;
    expect(two).not.toContain("-class-forest-room-");
    expect(two).toContain("-class-ash-swim-");
  });

  it("uses CRLF, lines of at most 75 octets, all-day transparent events, and is the same every time", async () => {
    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    expect(ics).toContain("X-WR-TIMEZONE:Europe/London\r\n");
    expect(eventsOf(ics).every((e) => e.includes("TRANSP:TRANSPARENT") && e.includes("DTSTART;VALUE=DATE:"))).toBe(true);
    expect(ics).toContain("DTSTAMP:20261120T000000Z");
    expect((await feed("ash_forest-room_oak.ics")).body).toBe(ics);
  });
});
