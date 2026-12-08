// The iCalendar writer shared by the build (Node) and the combined-calendar
// Pages Function (Cloudflare Workers). Keep it free of `node:` imports and of
// Node globals such as Buffer: the Workers runtime has neither.

import { addDays, compact } from "./dates.ts";

// Never change this: it is part of every event UID, and changing a UID
// makes subscribers' calendars show duplicates.
export const UID_DOMAIN = "termdates";

export const DISCLAIMER = "Always check with your school.";

export interface CalEvent {
  uid: string;
  start: string; // first day
  end: string; // last day (inclusive)
  summary: string;
  description?: string;
}

/** Escape TEXT values (RFC 5545 section 3.3.11). */
export const escapeText = (text: string): string =>
  text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

const encoder = new TextEncoder();

/** Fold a line to at most 75 octets, never splitting a UTF-8 character. */
export function foldLine(line: string): string {
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  let limit = 75;
  for (const char of line) {
    const size = encoder.encode(char).length;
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

export const byDate = (a: CalEvent, b: CalEvent) => a.start.localeCompare(b.start) || a.uid.localeCompare(b.uid);

/** A whole calendar file. `events` must already be sorted. */
export function serialize(name: string, calDesc: string, checked: string, events: CalEvent[]): string {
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
