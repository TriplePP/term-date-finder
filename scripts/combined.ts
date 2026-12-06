// The combined calendar: the school's holidays and inset days once, plus the
// weekly activities of two to six of its classes, for families with children
// in more than one class. Built on request by the Pages Function in
// functions/cal/combined/, from the JSON that build-ics.ts writes for each
// school with class feeds. That JSON holds finished events, UIDs included, so
// every event here is byte-for-byte the event in the school feed (holidays
// and inset days) or in a class feed (activities).
//
// Runs in Cloudflare Workers as well as Node: no `node:` imports, no Buffer.

import { byDate, DISCLAIMER, serialize, type CalEvent } from "./ics-core.ts";

/** At least two classes (one class has its own static feed), at most this many. */
export const MAX_COMBINED = 6;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const URN = /^\d{6}$/;
const YEAR = /^\d{4}-\d{2}$/;

/** What build-ics.ts writes for each school with class feeds, and the Function reads. */
export interface CombinedData {
  urn: string;
  academicYear: string;
  schoolName: string;
  /** The later `source.checked` of the dates and class files: the DTSTAMP of every event. */
  checked: string;
  /** Holidays and inset days, exactly as in the school feed. */
  schoolEvents: CalEvent[];
  /** Each class's weekly activities, exactly as in its class feed. */
  classes: { id: string; name: string; events: CalEvent[] }[];
}

/** Where the data for one school and year is served. Outside /cal/ so _headers doesn't call it a calendar. */
export const combinedDataPath = (urn: string, year: string): string => `/feeds/${urn}/${year}.json`;

/**
 * The one address for a set of classes: ids sorted, joined with "_" (which a
 * slug can't contain). Never change this shape: parents subscribe to it.
 */
export const combinedCalPath = (urn: string, year: string, classIds: string[]): string =>
  `/cal/combined/${urn}/${year}/${[...new Set(classIds)].sort().join("_")}.ics`;

/**
 * The class ids in the last path segment, or undefined unless it is exactly
 * the canonical form: 2 to MAX_COMBINED slugs, strictly ascending, ".ics".
 */
export function parseClassIds(segment: string): string[] | undefined {
  if (segment.length > 200 || !segment.endsWith(".ics")) return undefined;
  const ids = segment.slice(0, -".ics".length).split("_");
  if (ids.length < 2 || ids.length > MAX_COMBINED) return undefined;
  if (!ids.every((id) => SLUG.test(id))) return undefined;
  for (let i = 1; i < ids.length; i++) if (!(ids[i - 1] < ids[i])) return undefined;
  return ids;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isEvent = (v: unknown): boolean =>
  isObj(v) &&
  isStr(v.uid) &&
  isStr(v.start) &&
  isStr(v.end) &&
  isStr(v.summary) &&
  (v.description === undefined || isStr(v.description));
const isEvents = (v: unknown): boolean => Array.isArray(v) && v.every(isEvent);

/** A shape check, so a broken or truncated file becomes an error, never a calendar with events missing. */
export function isCombinedData(v: unknown): v is CombinedData {
  return (
    isObj(v) &&
    isStr(v.urn) &&
    isStr(v.academicYear) &&
    isStr(v.schoolName) &&
    isStr(v.checked) &&
    isEvents(v.schoolEvents) &&
    (v.schoolEvents as unknown[]).length > 0 &&
    Array.isArray(v.classes) &&
    v.classes.every((c) => isObj(c) && isStr(c.id) && isStr(c.name) && isEvents(c.events))
  );
}

const listNames = (names: string[]): string =>
  names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** The calendar file for these classes. `ids` must all be in `data.classes`. */
export function buildCombinedIcs(data: CombinedData, ids: string[]): string {
  const chosen = ids.map((id) => data.classes.find((c) => c.id === id)!);
  const names = listNames(chosen.map((c) => c.name));
  const events = [...data.schoolEvents, ...chosen.flatMap((c) => c.events)].sort(byDate);
  const calDesc = `School holidays, inset days and the weekly activities of ${names} at ${data.schoolName}, ${data.academicYear}. Ends at the end of the school year. ${DISCLAIMER}`;
  return serialize(`${names} – ${data.schoolName} ${data.academicYear}`, calDesc, data.checked, events);
}

export interface FeedResponse {
  status: 200 | 404 | 500;
  headers: Record<string, string>;
  body: string;
}

const notFound = (): FeedResponse => ({
  status: 404,
  headers: {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "public, max-age=300",
    "X-Content-Type-Options": "nosniff",
  },
  body: "No calendar at this address.\n",
});

const failed = (): FeedResponse => ({
  status: 500,
  headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  body: "This calendar is unavailable just now.\n",
});

/**
 * Everything the Function does, minus the platform. `loadData` returns the
 * parsed JSON at a path, undefined when there is none, and throws when it
 * can't tell. Input is checked before any fetch; nothing from the address
 * reaches the calendar except ids found in the data. A failure is a 500, never
 * an empty or partial calendar, which would wipe events from subscribers'
 * calendars; after a 500 their calendar app keeps the last copy.
 */
export async function combinedFeed(
  params: { urn: string; year: string; ids: string },
  loadData: (path: string) => Promise<unknown>,
): Promise<FeedResponse> {
  if (!URN.test(params.urn) || !YEAR.test(params.year)) return notFound();
  const ids = parseClassIds(params.ids);
  if (!ids) return notFound();

  let data: unknown;
  try {
    data = await loadData(combinedDataPath(params.urn, params.year));
  } catch {
    return failed();
  }
  if (data === undefined) return notFound();
  if (!isCombinedData(data) || data.urn !== params.urn || data.academicYear !== params.year) return failed();
  if (!ids.every((id) => data.classes.some((c) => c.id === id))) return notFound();

  return {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
    body: buildCombinedIcs(data, ids),
  };
}
