import { describe, expect, it } from "vitest";
import mnsp from "../data/trusts/mnsp/2026-27.json" with { type: "json" };
import { pupilTerms } from "../scripts/terms.ts";
import type { DatesFile } from "../scripts/types.ts";
import { activityWhen, weekData } from "./site.ts";

const dates = mnsp as DatesFile;
const week = weekData(dates, pupilTerms(dates.terms, dates.insetDays), ["2026-12-25", "2026-12-28", "2027-05-03"]);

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

describe("activityWhen", () => {
  it("says when, in words", () => {
    expect(activityWhen("tue")).toBe("Tuesdays");
    expect(activityWhen("wed", [1, 3, 5])).toBe("Wednesdays in terms 1, 3 and 5");
  });
});
