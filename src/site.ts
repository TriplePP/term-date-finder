// Build-time data for the pages. Everything here runs during `astro build`.

import { readFileSync } from "node:fs";
import { classCalPath, classFeeds } from "../scripts/classes.ts";
import { deriveHolidays } from "../scripts/holidays.ts";
import { resolveDates, type Resolved } from "../scripts/resolve.ts";
import { pupilTerms, type PupilTerm } from "../scripts/terms.ts";
import type { Council, School, Weekday } from "../scripts/types.ts";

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
  /** Present only when the school has verified class details and their feeds are built. */
  classes?: ClassView[];
}

export interface ClassView {
  id: string;
  name: string;
  yearGroups?: string;
  calPath: string;
  weekly: { label: string; when: string }[];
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
    ? feeds.feeds.file.classes.map((cls) => ({
        id: cls.id,
        name: cls.name,
        yearGroups: cls.yearGroups?.map(yearGroupName).join(", "),
        calPath: classCalPath(school.urn, resolved.dates.academicYear, cls.id),
        weekly: cls.weekly.map((a) => ({
          label: a.label,
          when: activityWhen(a.day, a.terms),
        })),
      }))
    : undefined;

  return { school, council, resolved, terms: pupilTerms(terms, insetDays), items, classes };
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
