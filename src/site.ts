// Build-time data for the pages. Everything here runs during `astro build`.

import { readFileSync } from "node:fs";
import { activityDays, classCalPath, classFeeds, loadBankHolidays } from "../scripts/classes.ts";
import { addDays, isWeekend } from "../scripts/dates.ts";
import { deriveHolidays } from "../scripts/holidays.ts";
import { resolveDates, type Resolved } from "../scripts/resolve.ts";
import { pupilTerms, type PupilTerm } from "../scripts/terms.ts";
import type { Council, DatesFile, School, Weekday } from "../scripts/types.ts";

export const REPORT_URL = "https://github.com/TriplePP/term-date-finder/issues/new?template=wrong-date.yml";

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;

export const schools = readJson<School[]>("data/schools.json");
export const councilList = readJson<Council[]>("data/councils.json");

export interface CalendarItem {
  kind: "holiday" | "inset";
  name: string;
  start: string;
  end: string; // inclusive
}

export interface SchoolView {
  school: School;
  council?: Council;
  resolved?: Resolved;
  terms: PupilTerm[];
  items: CalendarItem[];
  /** Present when the school has dates: what the week-ahead table needs. */
  week?: WeekData;
  /** Present only when the school has verified class details and their feeds are built. */
  classes?: ClassView[];
}

/**
 * The school's days for the week-ahead table, which the browser builds because
 * "today" keeps moving. `days` holds only weekdays that aren't ordinary school
 * days; dates before `from` are summer holiday, and dates after `to` aren't
 * published yet.
 */
export interface WeekData {
  from: string; // first day of the first term
  to: string; // last day of the summer holiday
  days: Record<string, { label: string; off: boolean }>;
}

export interface ClassView {
  id: string;
  name: string;
  yearGroups?: string;
  calPath: string;
  weekly: { label: string; when: string }[];
  /** Each date the class has something on, with what: { "2026-11-30": ["PE"] }. */
  days: Record<string, string[]>;
}

/** See WeekData. Earlier rules win: an inset day stays an inset day even if it is also a term's first day. */
export function weekData(dates: DatesFile, terms: PupilTerm[], bankHolidays: string[]): WeekData {
  const days: WeekData["days"] = {};
  const set = (day: string, label: string, off: boolean) => {
    if (!isWeekend(day) && !days[day]) days[day] = { label, off };
  };

  const holidays = deriveHolidays(dates.terms);
  for (const day of dates.insetDays) set(day, "Inset day – no school", true);
  for (const h of holidays) for (let d = h.start; d <= h.end; d = addDays(d, 1)) set(d, h.name, true);
  for (const day of bankHolidays) set(day, "Bank holiday – no school", true);
  for (const t of terms) {
    set(t.firstDay, `First day of term ${t.term}`, false);
    set(t.lastDay, `Last day of term ${t.term}`, false);
  }

  const from = [...dates.terms].sort((a, b) => a.start.localeCompare(b.start))[0].start;
  return { from, to: holidays.at(-1)!.end, days };
}

const DAY_NAMES: Record<Weekday, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
};

const yearGroupName = (g: string): string => (g === "N" ? "Nursery" : g === "R" ? "Reception" : `Year ${g.slice(1)}`);

/** "1", "1 and 2", "1, 2 and 5". */
const andList = (items: (string | number)[]): string =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/** When a weekly activity happens, in words: "Tuesdays" or "Fridays in terms 3 and 4". */
export const activityWhen = (day: Weekday, terms?: number[]): string =>
  `${DAY_NAMES[day]}s${terms ? ` in term${terms.length > 1 ? "s" : ""} ${andList(terms)}` : ""}`;

export function schoolView(school: School): SchoolView {
  const council = councilList.find((c) => c.id === school.council);
  const resolved = resolveDates(school);
  if (!resolved) return { school, council, terms: [], items: [] };

  const { terms, insetDays } = resolved.dates;
  const items: CalendarItem[] = [
    ...deriveHolidays(terms).map((h) => ({ kind: "holiday" as const, ...h })),
    ...insetDays.map((day) => ({ kind: "inset" as const, name: "Inset day", start: day, end: day })),
  ].sort((a, b) => a.start.localeCompare(b.start));

  const feeds = classFeeds(school.urn, resolved);
  const classes = feeds?.ok
    ? feeds.feeds.file.classes.map((cls) => {
        const days: Record<string, string[]> = {};
        for (const a of cls.weekly)
          for (const day of activityDays(a, terms, insetDays, feeds.feeds.bankHolidays)) (days[day] ??= []).push(a.label);
        return {
          id: cls.id,
          name: cls.name,
          yearGroups: cls.yearGroups?.map(yearGroupName).join(", "),
          calPath: classCalPath(school.urn, resolved.dates.academicYear, cls.id),
          weekly: cls.weekly.map((a) => ({
            label: a.label,
            when: activityWhen(a.day, a.terms),
          })),
          days,
        };
      })
    : undefined;

  const pupil = pupilTerms(terms, insetDays);
  const bankHolidays = loadBankHolidays(resolved.dates.academicYear)?.dates ?? [];
  const week = weekData(resolved.dates, pupil, bankHolidays);

  return { school, council, resolved, terms: pupil, items, week, classes };
}

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "Mon 7 Sep 2026" */
export const formatDate = (date: string): string => dateFormat.format(new Date(`${date}T00:00:00Z`));

/** "Mon 26 Oct 2026 – Fri 30 Oct 2026", or one date when start and end match. */
export const formatRange = (start: string, end: string): string =>
  start === end ? formatDate(start) : `${formatDate(start)} – ${formatDate(end)}`;
