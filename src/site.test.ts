import { describe, expect, it } from "vitest";
import mnsp from "../data/trusts/mnsp/2026-27.json" with { type: "json" };
import { pupilTerms } from "../scripts/terms.ts";
import type { DatesFile } from "../scripts/types.ts";
import { weekData, yearRows } from "./site.ts";

const dates = mnsp as DatesFile;
const BANK = ["2026-12-25", "2026-12-28", "2027-05-03"];
const week = weekData(dates, pupilTerms(dates.terms, dates.insetDays), BANK);
const year = yearRows(dates, pupilTerms(dates.terms, dates.insetDays), BANK);

describe("weekData", () => {
  it("marks days with no school", () => {
    expect(week.days["2026-11-25"]).toEqual({ label: "Inset day – no school", off: true });
    expect(week.days["2026-10-26"]).toEqual({ label: "October half term", off: true });
    expect(week.days["2027-05-03"]).toEqual({ label: "Bank holiday – no school", off: true });
  });

  it("keeps the holiday name for a bank holiday inside a holiday", () => {
    expect(week.days["2026-12-28"]).toEqual({ label: "Christmas holiday", off: true });
  });

  it("marks the first and last days for pupils, not inset days", () => {
    expect(week.days["2026-09-03"]?.label).toBe("Inset day – no school");
    expect(week.days["2026-09-07"]).toEqual({ label: "First day of term 1", off: false });
    expect(week.days["2026-12-18"]).toEqual({ label: "Last day of term 2", off: false });
  });

  it("leaves ordinary school days and weekends out", () => {
    expect(week.days["2026-11-30"]).toBeUndefined();
    expect(week.days["2026-10-24"]).toBeUndefined(); // a Saturday in half term
  });

  it("covers from the first term to the end of the summer holiday", () => {
    expect(week.from).toBe("2026-09-03");
    expect(week.to).toBe("2027-08-31");
  });
});

describe("yearRows", () => {
  it("alternates terms and the holidays after them, in order", () => {
    expect(year.map((r) => (r.kind === "term" ? `T${r.term}` : r.name))).toEqual([
      "T1", "October half term", "T2", "Christmas holiday", "T3", "February half term",
      "T4", "Easter holiday", "T5", "May half term", "T6", "Summer holiday",
    ]);
  });

  it("shows terms by their days for pupils, with the inset days inside them", () => {
    expect(year[0]).toMatchObject({
      kind: "term",
      start: "2026-09-07",
      end: "2026-10-21",
      from: "2026-09-03",
      to: "2026-10-23",
      insetDays: ["2026-09-03", "2026-09-04", "2026-10-22", "2026-10-23"],
      bankHolidays: [],
    });
  });

  it("lists a bank holiday only when it falls in a term", () => {
    expect(year.find((r) => r.kind === "term" && r.term === 5)).toMatchObject({ bankHolidays: ["2027-05-03"] });
    expect(year.filter((r) => r.kind === "term").flatMap((r) => (r.kind === "term" ? r.bankHolidays : []))).toEqual([
      "2027-05-03",
    ]);
  });
});
