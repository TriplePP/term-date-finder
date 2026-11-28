// Per-class details (such as PE days) for a school, and the per-class
// calendar feeds built from them. Class data lives only at school level, in
// data/classes/<urn>/<year>.json: it is not part of the override → trust →
// council chain. A school "has classes" when a verified, valid file exists;
// nothing else records that.

import { existsSync, readFileSync } from "node:fs";
import { addDays } from "./dates.ts";
import type { Resolved } from "./resolve.ts";
import {
  WEEKDAYS,
  YEAR_GROUPS,
  type BankHolidaysFile,
  type ClassesFile,
  type Term,
  type WeeklyActivity,
} from "./types.ts";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TEXT = 40;
// Letters, digits, spaces and a little punctuation. Keeps free text short and plain.
const PLAIN_TEXT = /^[\p{L}\d][\p{L}\d &'\-/.,()]*$/u;
// Class details must never name people. A title is the cheapest tell.
const TITLE = /\b(mr|mrs|ms|miss|mx|dr|sir)\b/i;
// Class calendars hold the school's holidays and inset days too, with UIDs
// "<urn>-<year>-class-<classId>-holiday-<date>"; an activity with one of these
// ids would clash with them.
const RESERVED_ACTIVITY_IDS = ["holiday", "inset"];

/** Where a class feed lives. The year is in the path so a feed never rolls over to next year's class. */
export const classCalPath = (urn: string, year: string, classId: string): string => `/cal/${urn}/${year}/${classId}.ics`;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function checkKeys(errors: string[], where: string, value: Obj, required: string[], optional: string[] = []): void {
  for (const key of required) if (!(key in value)) errors.push(`${where}: missing "${key}"`);
  for (const key of Object.keys(value))
    if (!required.includes(key) && !optional.includes(key)) errors.push(`${where}: unknown field "${key}"`);
}

function checkText(errors: string[], where: string, value: unknown): void {
  if (typeof value !== "string" || value.trim() !== value || value === "") {
    errors.push(`${where}: must be a non-empty trimmed string`);
    return;
  }
  if (value.length > MAX_TEXT) errors.push(`${where}: longer than ${MAX_TEXT} characters`);
  if (!PLAIN_TEXT.test(value)) errors.push(`${where}: only letters, digits, spaces and & ' - / . , ( ) are allowed`);
  if (TITLE.test(value)) errors.push(`${where}: looks like it names a person ("${value}")`);
}

function checkSlug(errors: string[], where: string, value: unknown, seen: Set<string>): void {
  if (typeof value !== "string" || !SLUG.test(value)) {
    errors.push(`${where}: must be a lowercase slug like "oak" or "forest-school"`);
    return;
  }
  if (seen.has(value)) errors.push(`${where}: "${value}" is used twice`);
  seen.add(value);
}

/**
 * Every rule a classes file must pass, whoever (or whatever) wrote it.
 * Returns a list of problems; an empty list means the file is valid.
 * `termNumbers` are the terms in the school's resolved dates.
 */
export function validateClasses(raw: unknown, urn: string, year: string, termNumbers: number[]): string[] {
  const errors: string[] = [];
  if (!isObj(raw)) return ["file: must be a JSON object"];
  checkKeys(errors, "file", raw, ["urn", "academicYear", "status", "source", "classes"]);

  if (raw.urn !== urn) errors.push(`urn: expected "${urn}"`);
  if (raw.academicYear !== year) errors.push(`academicYear: expected "${year}"`);
  if (raw.status !== "draft" && raw.status !== "verified") errors.push(`status: must be "draft" or "verified"`);

  if (!isObj(raw.source)) errors.push("source: must be an object");
  else {
    checkKeys(errors, "source", raw.source, ["checked"], ["url", "note"]);
    if (typeof raw.source.checked !== "string" || !DATE.test(raw.source.checked))
      errors.push("source.checked: must be YYYY-MM-DD");
    if (raw.source.url !== undefined && (typeof raw.source.url !== "string" || !raw.source.url.startsWith("https://")))
      errors.push("source.url: must start with https://");
    if (raw.source.note !== undefined) checkText(errors, "source.note", raw.source.note);
    if (raw.source.url === undefined && raw.source.note === undefined) errors.push("source: needs a url or a note");
  }

  if (!Array.isArray(raw.classes) || raw.classes.length === 0) {
    errors.push("classes: must be a non-empty array");
    return errors;
  }

  const classIds = new Set<string>();
  raw.classes.forEach((cls: unknown, i: number) => {
    const where = `classes[${i}]`;
    if (!isObj(cls)) return errors.push(`${where}: must be an object`);
    checkKeys(errors, where, cls, ["id", "name", "weekly"], ["yearGroups"]);
    checkSlug(errors, `${where}.id`, cls.id, classIds);
    checkText(errors, `${where}.name`, cls.name);

    if (cls.yearGroups !== undefined) {
      if (!Array.isArray(cls.yearGroups) || cls.yearGroups.length === 0)
        errors.push(`${where}.yearGroups: must be a non-empty array`);
      else
        for (const g of cls.yearGroups)
          if (!(YEAR_GROUPS as readonly unknown[]).includes(g))
            errors.push(`${where}.yearGroups: "${g}" is not one of ${YEAR_GROUPS.join(", ")}`);
    }

    if (!Array.isArray(cls.weekly)) return errors.push(`${where}.weekly: must be an array`);
    const activityIds = new Set<string>();
    cls.weekly.forEach((act: unknown, j: number) => {
      const w = `${where}.weekly[${j}]`;
      if (!isObj(act)) return errors.push(`${w}: must be an object`);
      checkKeys(errors, w, act, ["id", "label", "day"], ["terms"]);
      checkSlug(errors, `${w}.id`, act.id, activityIds);
      if (RESERVED_ACTIVITY_IDS.includes(act.id as string))
        errors.push(`${w}.id: "${act.id}" is kept for the school's own events in the class calendar`);
      checkText(errors, `${w}.label`, act.label);
      if (!(WEEKDAYS as readonly unknown[]).includes(act.day))
        errors.push(`${w}.day: must be one of ${WEEKDAYS.join(", ")}`);
      if (act.terms !== undefined) {
        if (!Array.isArray(act.terms) || act.terms.length === 0) errors.push(`${w}.terms: must be a non-empty array`);
        else
          for (const t of act.terms)
            if (!termNumbers.includes(t as number)) errors.push(`${w}.terms: term ${t} is not in the school's dates`);
      }
    });
  });

  return errors;
}

/** Shape checks for data/bank-holidays.json. */
export function validateBankHolidays(raw: unknown): string[] {
  const errors: string[] = [];
  if (!isObj(raw)) return ["file: must be a JSON object"];
  checkKeys(errors, "file", raw, ["status", "source", "academicYears", "dates"]);
  if (raw.status !== "draft" && raw.status !== "verified") errors.push(`status: must be "draft" or "verified"`);
  if (!Array.isArray(raw.academicYears)) errors.push("academicYears: must be an array");
  if (!Array.isArray(raw.dates)) errors.push("dates: must be an array");
  else {
    for (const d of raw.dates) if (typeof d !== "string" || !DATE.test(d)) errors.push(`dates: "${d}" is not YYYY-MM-DD`);
    if (new Set(raw.dates).size !== raw.dates.length) errors.push("dates: has duplicates");
  }
  return errors;
}

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));

/**
 * The verified class details for a school, or undefined when there are none.
 * An invalid file throws, failing the build: wrong data is worse than none.
 */
export function loadClasses(urn: string, year: string, termNumbers: number[], dataDir = "data"): ClassesFile | undefined {
  const path = `${dataDir}/classes/${urn}/${year}.json`;
  if (!existsSync(path)) return undefined;
  const raw = readJson(path);
  const errors = validateClasses(raw, urn, year, termNumbers);
  if (errors.length) throw new Error(`${path} is invalid:\n  ${errors.join("\n  ")}`);
  const file = raw as ClassesFile;
  return file.status === "verified" ? file : undefined;
}

/** Verified bank holidays covering `year`, or undefined. An invalid file throws. */
export function loadBankHolidays(year: string, dataDir = "data"): BankHolidaysFile | undefined {
  const path = `${dataDir}/bank-holidays.json`;
  if (!existsSync(path)) return undefined;
  const raw = readJson(path);
  const errors = validateBankHolidays(raw);
  if (errors.length) throw new Error(`${path} is invalid:\n  ${errors.join("\n  ")}`);
  const file = raw as BankHolidaysFile;
  return file.status === "verified" && file.academicYears.includes(year) ? file : undefined;
}

const weekdayOf = (date: string): string => ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date(`${date}T00:00:00Z`).getUTCDay()];

/** Every day the activity happens: its weekday, inside its terms, skipping inset days and bank holidays. */
export function activityDays(activity: WeeklyActivity, terms: Term[], insetDays: string[], bankHolidays: string[]): string[] {
  const closed = new Set([...insetDays, ...bankHolidays]);
  const days: string[] = [];
  for (const term of terms) {
    if (activity.terms && !activity.terms.includes(term.term)) continue;
    for (let d = term.start; d <= term.end; d = addDays(d, 1))
      if (weekdayOf(d) === activity.day && !closed.has(d)) days.push(d);
  }
  return days.sort();
}

export interface ClassFeeds {
  file: ClassesFile;
  bankHolidays: string[];
}

export type ClassFeedsResult = { ok: true; feeds: ClassFeeds } | { ok: false; reason: string } | undefined;

/**
 * Whether a school gets class feeds, and the data for them. Both the page and
 * the .ics build call this, so the page never links to a feed that wasn't built.
 * Class events need the school's own inset days and verified bank holidays;
 * without them we'd put PE on a day the school is closed.
 */
export function classFeeds(urn: string, resolved: Resolved | undefined, dataDir = "data"): ClassFeedsResult {
  if (!resolved) return undefined;
  const { dates, layer } = resolved;
  const file = loadClasses(urn, dates.academicYear, dates.terms.map((t) => t.term), dataDir);
  if (!file) return undefined;
  if (layer === "council") return { ok: false, reason: "only council dates, so the school's inset days are unknown" };
  const bank = loadBankHolidays(dates.academicYear, dataDir);
  if (!bank) return { ok: false, reason: `no verified bank holidays for ${dates.academicYear}` };
  return { ok: true, feeds: { file, bankHolidays: bank.dates } };
}

