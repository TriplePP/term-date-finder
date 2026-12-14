// Build-time data for the pages. Everything here runs during `astro build`.

import { readFileSync } from "node:fs";
import { activityDays, classCalPath, classFeeds, loadBankHolidays } from "../scripts/classes.ts";
import { addDays, isWeekend } from "../scripts/dates.ts";
import { deriveHolidays } from "../scripts/holidays.ts";
import { resolveDates, type Resolved } from "../scripts/resolve.ts";
import { pupilTerms, type PupilTerm } from "../scripts/terms.ts";
import type { Council, DatesFile, School } from "../scripts/types.ts";

export const REPORT_URL = "https://github.com/TriplePP/term-date-finder/issues/new?template=wrong-date.yml";

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;

export const schools = readJson<School[]>("data/schools.json");
export const councilList = readJson<Council[]>("data/councils.json");

/**
 * A row of the term dates card: a term, with the days it's closed to pupils,
 * or a holiday. `start`/`end` are what parents see (a term's first and last
 * day for pupils); `from`/`to` are the whole span, which the browser uses to
 * dim past rows and highlight the current one.
 */
export type YearRow =
  | {
      kind: "term";
      term: number;
      start: string;
      end: string;
      from: string;
      to: string;
      insetDays: string[];
      bankHolidays: string[];
    }
  | { kind: "holiday"; name: string; start: string; end: string; from: string; to: string };

export interface SchoolView {
  school: School;
  council?: Council;
  resolved?: Resolved;
  /** The school year, in order: terms and the holidays between them. */
  year: YearRow[];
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
  /** The class's activity labels, once each, in file order: ["PE", "Swimming"]. */
  activities: string[];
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

/** See YearRow. Bank holidays are listed only when they fall in a term and aren't inset days. */
export function yearRows(dates: DatesFile, pupil: PupilTerm[], bankHolidays: string[]): YearRow[] {
  const terms: YearRow[] = dates.terms.map((term) => {
    const forPupils = pupil.find((t) => t.term === term.term)!;
    const inTerm = (day: string) => day >= term.start && day <= term.end && !isWeekend(day);
    const insetDays = dates.insetDays.filter(inTerm).sort();
    return {
      kind: "term",
      term: term.term,
      start: forPupils.firstDay,
      end: forPupils.lastDay,
      from: term.start,
      to: term.end,
      insetDays,
      bankHolidays: bankHolidays.filter((day) => inTerm(day) && !insetDays.includes(day)).sort(),
    };
  });
  const holidays: YearRow[] = deriveHolidays(dates.terms).map((h) => ({ kind: "holiday", ...h, from: h.start, to: h.end }));
  return [...terms, ...holidays].sort((a, b) => a.from.localeCompare(b.from));
}

const yearGroupName = (g: string): string => (g === "N" ? "Nursery" : g === "R" ? "Reception" : `Year ${g.slice(1)}`);

export function schoolView(school: School): SchoolView {
  const council = councilList.find((c) => c.id === school.council);
  const resolved = resolveDates(school);
  if (!resolved) return { school, council, year: [] };

  const { terms, insetDays } = resolved.dates;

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
          activities: [...new Set(cls.weekly.map((a) => a.label))],
          days,
        };
      })
    : undefined;

  const pupil = pupilTerms(terms, insetDays);
  const bankHolidays = loadBankHolidays(resolved.dates.academicYear)?.dates ?? [];
  const week = weekData(resolved.dates, pupil, bankHolidays);
  const year = yearRows(resolved.dates, pupil, bankHolidays);

  return { school, council, resolved, year, week, classes };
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

const dayFormat = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** "Mon 7 Sep", for the term dates card (its heading gives the year). */
export const formatDay = (date: string): string => dayFormat.format(new Date(`${date}T00:00:00Z`));

/** "Mon 26 Oct 2026 – Fri 30 Oct 2026", or one date when start and end match. */
export const formatRange = (start: string, end: string): string =>
  start === end ? formatDate(start) : `${formatDate(start)} – ${formatDate(end)}`;
