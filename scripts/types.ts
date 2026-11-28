export interface Term {
  term: number;
  start: string; // YYYY-MM-DD
  end: string;
}

export interface DatesFile {
  id: string;
  name: string;
  academicYear: string; // e.g. "2026-27"
  status: "draft" | "verified";
  source: { url: string; checked: string };
  terms: Term[];
  insetDays: string[];
}

export interface School {
  urn: string;
  name: string;
  council: string;
  trust?: string;
}

/** A council we cover, from data/councils.json. `laCode` is the GIAS "LA (code)". */
export interface Council {
  id: string;
  name: string;
  laCode: string;
}

/** Links a GIAS trust name to our trust id, from data/trusts.json. */
export interface TrustLink {
  id: string;
  giasName: string;
}

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const YEAR_GROUPS = ["N", "R", "Y1", "Y2", "Y3", "Y4", "Y5", "Y6", "Y7", "Y8", "Y9", "Y10", "Y11", "Y12", "Y13"] as const;
export type YearGroup = (typeof YEAR_GROUPS)[number];

/**
 * Something a class does on the same weekday every week, such as PE.
 * `label` is the school's own wording ("PE", "Games", "Forest School").
 * `id` is part of every event UID, so it must never change or be reused.
 */
export interface WeeklyActivity {
  id: string;
  label: string;
  day: Weekday;
  terms?: number[]; // every term when left out
}

/** One class. `id` is part of the feed address and every UID: never rename or reuse it. */
export interface SchoolClass {
  id: string;
  name: string;
  yearGroups?: YearGroup[];
  weekly: WeeklyActivity[];
}

/** Class details for one school and year, from data/classes/<urn>/<year>.json. No personal data. */
export interface ClassesFile {
  urn: string;
  academicYear: string;
  status: "draft" | "verified";
  source: { url?: string; note?: string; checked: string };
  classes: SchoolClass[];
}

/** England and Wales bank holidays, from data/bank-holidays.json. */
export interface BankHolidaysFile {
  status: "draft" | "verified";
  source: { url: string; checked: string };
  academicYears: string[]; // the years `dates` fully covers
  dates: string[];
}
