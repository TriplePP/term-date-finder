import { addDays, compact } from "./dates.ts";
import { deriveHolidays } from "./holidays.ts";
import type { Layer } from "./resolve.ts";
import { activityDays, type ClassFeeds } from "./classes.ts";
import type { DatesFile, School, SchoolClass } from "./types.ts";

// Never change this: it is part of every event UID, and changing a UID
// makes subscribers' calendars show duplicates.
const UID_DOMAIN = "termdates";

const DISCLAIMER = "Always check with your school.";

interface CalEvent {
  uid: string;
  start: string; // first day
  end: string; // last day (inclusive)
  summary: string;
  description?: string;
}

/** Escape TEXT values (RFC 5545 section 3.3.11). */
const escapeText = (text: string): string =>
  text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Fold a line to at most 75 octets, never splitting a UTF-8 character. */
export function foldLine(line: string): string {
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  let limit = 75;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (bytes + size > limit) {
      parts.push(current);
      current = "";
      bytes = 0;
      limit = 74; // continuation lines start with a space
    }
    current += char;
    bytes += size;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

/**
 * The school's holidays and inset days. `uidPrefix` starts every UID: the
 * school feed uses "<urn>-<year>" and a class feed adds "-class-<classId>", so
 * each feed's UIDs are its own. Never change either prefix.
 */
function schoolEvents(dates: DatesFile, uidPrefix: string): CalEvent[] {
  const uid = (type: string, date: string) => `${uidPrefix}-${type}-${compact(date)}@${UID_DOMAIN}`;
  const sourceNote = `${DISCLAIMER} Source: ${dates.source.url}`;
  return [
    ...deriveHolidays(dates.terms).map((h) => ({
      uid: uid("holiday", h.start),
      start: h.start,
      end: h.end,
      summary: h.name,
      description: sourceNote,
    })),
    ...dates.insetDays.map((day) => ({
      uid: uid("inset", day),
      start: day,
      end: day,
      summary: "Inset day – school closed to pupils",
      description: sourceNote,
    })),
  ];
}

const byDate = (a: CalEvent, b: CalEvent) => a.start.localeCompare(b.start) || a.uid.localeCompare(b.uid);

export function buildIcs(school: School, dates: DatesFile, layer: Layer = "trust"): string {
  const calDesc =
    layer === "council"
      ? `School holidays for ${school.name}, from the council's term dates. Inset days are not included. ${DISCLAIMER}`
      : `School holidays and inset days for ${school.name}. ${DISCLAIMER}`;
  const events = schoolEvents(dates, `${school.urn}-${dates.academicYear}`).sort(byDate);
  return serialize(`${school.name} – term dates`, calDesc, dates.source.checked, events);
}

/**
 * One class's calendar for one year: the school's holidays and inset days,
 * plus the class's weekly activities (such as PE), so a parent adds just one
 * calendar. UIDs carry the class id, and activity UIDs the activity id, which
 * is why those ids must never change or be reused ("holiday" and "inset" are
 * reserved for the school's events).
 */
export function buildClassIcs(school: School, dates: DatesFile, cls: SchoolClass, feeds: ClassFeeds): string {
  const year = dates.academicYear;
  const prefix = `${school.urn}-${year}-class-${cls.id}`;
  const { file, bankHolidays } = feeds;
  const sourceNote = `${DISCLAIMER} Source: ${file.source.url ?? file.source.note}`;
  const activities: CalEvent[] = cls.weekly.flatMap((activity) =>
    activityDays(activity, dates.terms, dates.insetDays, bankHolidays).map((day) => ({
      uid: `${prefix}-${activity.id}-${compact(day)}@${UID_DOMAIN}`,
      start: day,
      end: day,
      summary: `${activity.label} (${cls.name})`,
      description: sourceNote,
    })),
  );
  const events = [...schoolEvents(dates, prefix), ...activities].sort(byDate);

  const calDesc = `School holidays, inset days and ${cls.name}'s weekly activities at ${school.name}, ${year}. Ends at the end of the school year. ${DISCLAIMER}`;
  // The later of the two sources, so a change to either moves DTSTAMP.
  const checked = [file.source.checked, dates.source.checked].sort().at(-1)!;
  return serialize(`${cls.name} – ${school.name} ${year}`, calDesc, checked, events);
}

function serialize(name: string, calDesc: string, checked: string, events: CalEvent[]): string {
  // Taken from the date the source was checked, not the build time, so the
  // same data always produces the same file.
  const stamp = `${compact(checked)}T000000Z`;

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//TermDates//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(name)}`,
    `X-WR-CALDESC:${escapeText(calDesc)}`,
    "X-WR-TIMEZONE:Europe/London",
    "REFRESH-INTERVAL;VALUE=DURATION:P1D",
    "X-PUBLISHED-TTL:P1D",
    ...events.flatMap((e) => [
      "BEGIN:VEVENT",
      `UID:${e.uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compact(e.start)}`,
      `DTEND;VALUE=DATE:${compact(addDays(e.end, 1))}`, // DTEND is the day after
      `SUMMARY:${escapeText(e.summary)}`,
      ...(e.description ? [`DESCRIPTION:${escapeText(e.description)}`] : []),
      "SEQUENCE:0",
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ];

  return lines.map(foldLine).join("\r\n") + "\r\n";
}
