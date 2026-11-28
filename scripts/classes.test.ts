import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import mnsp from "../data/trusts/mnsp/2026-27.json" with { type: "json" };
import bankFile from "../data/bank-holidays.json" with { type: "json" };
import { activityDays, classCalPath, classFeeds, validateBankHolidays, validateClasses } from "./classes.ts";
import { buildClassIcs } from "./ics.ts";
import type { ClassesFile, DatesFile } from "./types.ts";

const dates = mnsp as DatesFile;
const TERMS = [1, 2, 3, 4, 5, 6];
const URN = "144830";

const valid = (): ClassesFile => ({
  urn: URN,
  academicYear: "2026-27",
  status: "verified",
  source: { note: "School newsletter, 20 Nov 2026", checked: "2026-11-20" },
  classes: [
    {
      id: "oak",
      name: "Oak",
      yearGroups: ["Y1"],
      weekly: [
        { id: "pe", label: "PE", day: "tue" },
        { id: "swim", label: "Swimming", day: "fri", terms: [3, 4] },
      ],
    },
  ],
});

const errorsFor = (mutate: (f: any) => void) => {
  const file = valid();
  mutate(file);
  return validateClasses(file, URN, "2026-27", TERMS);
};

describe("validateClasses", () => {
  it("accepts a good file", () => {
    expect(validateClasses(valid(), URN, "2026-27", TERMS)).toEqual([]);
  });

  it("rejects unknown fields, so a teacher's name has nowhere to go", () => {
    expect(errorsFor((f) => (f.classes[0].teacher = "Jane"))).toContain('classes[0]: unknown field "teacher"');
    expect(errorsFor((f) => (f.classes[0].weekly[0].notes = "x"))).toContain('classes[0].weekly[0]: unknown field "notes"');
  });

  it("rejects labels and names that look like they name a person", () => {
    expect(errorsFor((f) => (f.classes[0].weekly[0].label = "Mrs Smith's PE")).join()).toMatch(/names a person/);
    expect(errorsFor((f) => (f.classes[0].name = "Mr. Jones")).join()).toMatch(/names a person/);
    // Words that merely contain the letters are fine.
    expect(errorsFor((f) => (f.classes[0].weekly[0].label = "Drama"))).toEqual([]);
  });

  it("caps free text at 40 plain characters", () => {
    expect(errorsFor((f) => (f.classes[0].weekly[0].label = "P".repeat(41))).join()).toMatch(/longer than 40/);
    expect(errorsFor((f) => (f.classes[0].weekly[0].label = "<b>PE</b>")).join()).toMatch(/only letters/);
  });

  it("needs slug ids, unique within their list", () => {
    expect(errorsFor((f) => (f.classes[0].id = "Oak Class")).join()).toMatch(/lowercase slug/);
    expect(errorsFor((f) => f.classes.push({ ...f.classes[0] })).join()).toMatch(/"oak" is used twice/);
    expect(errorsFor((f) => (f.classes[0].weekly[1].id = "pe")).join()).toMatch(/"pe" is used twice/);
    expect(errorsFor((f) => (f.classes[0].weekly[1].id = "holiday")).join()).toMatch(/kept for the school's own events/);
    expect(errorsFor((f) => (f.classes[0].weekly[1].id = "inset")).join()).toMatch(/kept for the school's own events/);
  });

  it("checks weekdays, terms, year groups, urn and year", () => {
    expect(errorsFor((f) => (f.classes[0].weekly[0].day = "sat")).join()).toMatch(/day: must be one of/);
    expect(errorsFor((f) => (f.classes[0].weekly[1].terms = [7])).join()).toMatch(/term 7 is not/);
    expect(errorsFor((f) => (f.classes[0].yearGroups = ["Year 1"])).join()).toMatch(/"Year 1" is not one of/);
    expect(validateClasses(valid(), "999999", "2026-27", TERMS).join()).toMatch(/urn: expected/);
    expect(validateClasses(valid(), URN, "2027-28", TERMS).join()).toMatch(/academicYear: expected/);
  });

  it("needs a source url or note", () => {
    expect(errorsFor((f) => delete f.source.note).join()).toMatch(/needs a url or a note/);
    expect(errorsFor((f) => (f.source.url = "http://x")).join()).toMatch(/https/);
  });
});

describe("the bank holidays file", () => {
  it("is well formed and on weekdays", () => {
    expect(validateBankHolidays(bankFile)).toEqual([]);
    for (const d of bankFile.dates) expect([0, 6]).not.toContain(new Date(`${d}T00:00:00Z`).getUTCDay());
  });
});

const BANK = bankFile.dates;

describe("activityDays", () => {
  it("skips inset days and bank holidays", () => {
    const fridays = activityDays({ id: "x", label: "X", day: "fri", terms: [1] }, dates.terms, dates.insetDays, BANK);
    expect(fridays).not.toContain("2026-09-04"); // inset day
    expect(fridays).not.toContain("2026-10-23"); // inset day
    expect(fridays[0]).toBe("2026-09-11");
    expect(fridays.at(-1)).toBe("2026-10-16");

    const mondays = activityDays({ id: "x", label: "X", day: "mon", terms: [5] }, dates.terms, dates.insetDays, BANK);
    expect(mondays).not.toContain("2027-05-03"); // early May bank holiday
    expect(mondays[0]).toBe("2027-04-12");
  });

  it("only uses the listed terms", () => {
    const days = activityDays({ id: "x", label: "X", day: "fri", terms: [3, 4] }, dates.terms, dates.insetDays, BANK);
    expect(days[0] >= "2027-01-04" && days.at(-1)! <= "2027-03-25").toBe(true);
  });

  it("never lands in a holiday or on the wrong weekday", () => {
    const days = activityDays({ id: "x", label: "X", day: "wed" }, dates.terms, dates.insetDays, BANK);
    for (const d of days) {
      expect(new Date(`${d}T00:00:00Z`).getUTCDay()).toBe(3);
      expect(dates.terms.some((t) => t.start <= d && d <= t.end)).toBe(true);
    }
  });
});

describe("classFeeds", () => {
  const dir = mkdtempSync(join(tmpdir(), "classes-"));
  const write = (path: string, data: unknown) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), JSON.stringify(data));
  };
  write(`classes/${URN}/2026-27.json`, valid());
  write("classes/222/2026-27.json", { ...valid(), urn: "222", status: "draft" });
  write("classes/333/2026-27.json", { ...valid(), urn: "333", classes: [{ id: "oak", name: "Oak", teacher: "x", weekly: [] }] });
  const verifiedBank = { ...bankFile, status: "verified" };
  write("bank-holidays.json", verifiedBank);

  const trust = { dates, layer: "trust" as const };

  it("returns verified class data when the school's inset days are known", () => {
    const result = classFeeds(URN, trust, dir);
    expect(result?.ok && result.feeds.file.classes[0].id).toBe("oak");
  });

  it("treats a draft or missing file as no classes", () => {
    expect(classFeeds("222", trust, dir)).toBeUndefined();
    expect(classFeeds("444", trust, dir)).toBeUndefined();
  });

  it("fails the build on an invalid file", () => {
    expect(() => classFeeds("333", trust, dir)).toThrow(/unknown field "teacher"/);
  });

  it("refuses council-only dates, whose inset days are unknown", () => {
    expect(classFeeds(URN, { dates, layer: "council" }, dir)).toMatchObject({ ok: false });
  });

  it("refuses without verified bank holidays for the year", () => {
    write("bank-holidays.json", { ...verifiedBank, status: "draft" });
    expect(classFeeds(URN, trust, dir)).toMatchObject({ ok: false, reason: /bank holidays/ });
    write("bank-holidays.json", { ...verifiedBank, academicYears: ["2025-26"] });
    expect(classFeeds(URN, trust, dir)).toMatchObject({ ok: false });
    write("bank-holidays.json", verifiedBank);
  });
});

describe("buildClassIcs", () => {
  const school = { urn: URN, name: "Midsomer Norton Primary School", council: "bathnes", trust: "mnsp" };
  const file = valid();
  const ics = buildClassIcs(school, dates, file.classes[0], { file, bankHolidays: BANK });
  const events = ics.split("BEGIN:VEVENT").slice(1);

  it("lives at a year-specific address, apart from the school feed", () => {
    expect(classCalPath(URN, "2026-27", "oak")).toBe("/cal/144830/2026-27/oak.ics");
  });

  it("uses stable UIDs built from school, year, class, activity and date", () => {
    expect(ics).toContain("UID:144830-2026-27-class-oak-pe-20260908@termdates");
    const uids = ics.match(/^UID:.*$/gm) ?? [];
    expect(new Set(uids).size).toBe(uids.length);
    expect(buildClassIcs(school, dates, file.classes[0], { file, bankHolidays: BANK })).toBe(ics);
  });

  it("makes one-day transparent events titled with the school's wording", () => {
    const pe = events.find((e) => e.includes("-pe-20260908@"))!;
    expect(pe).toContain("DTSTART;VALUE=DATE:20260908\r\n");
    expect(pe).toContain("DTEND;VALUE=DATE:20260909\r\n");
    expect(pe).toContain("SUMMARY:PE (Oak)\r\n");
    expect(events.every((e) => e.includes("TRANSP:TRANSPARENT"))).toBe(true);
  });

  it("holds the school's holidays and inset days too, with the class's own UIDs", () => {
    expect(ics).toContain("UID:144830-2026-27-class-oak-holiday-20261026@termdates");
    expect(ics).toContain("UID:144830-2026-27-class-oak-inset-20261125@termdates");
    expect(ics).not.toMatch(/UID:144830-2026-27-(holiday|inset)-/); // the school feed's UIDs
    expect(events.filter((e) => e.includes("-class-oak-inset-"))).toHaveLength(dates.insetDays.length);
    expect(events.filter((e) => e.includes("-swim-"))).toHaveLength(
      activityDays(file.classes[0].weekly[1], dates.terms, dates.insetDays, BANK).length,
    );
  });

  it("uses CRLF and lines of at most 75 octets", () => {
    expect(ics.endsWith("\r\n")).toBe(true);
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  });
});
