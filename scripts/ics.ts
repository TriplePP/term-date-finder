import { compact } from "./dates.ts";
import { byDate, DISCLAIMER, serialize, UID_DOMAIN, type CalEvent } from "./ics-core.ts";
import { deriveHolidays } from "./holidays.ts";
import type { Layer } from "./resolve.ts";
import { activityDays, type ClassFeeds } from "./classes.ts";
import type { CombinedData } from "./combined.ts";
import type { DatesFile, School, SchoolClass } from "./types.ts";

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
  const prefix = classUidPrefix(school, dates, cls);
  const events = [...schoolEvents(dates, prefix), ...classActivities(school, dates, cls, feeds)].sort(byDate);

  const calDesc = `School holidays, inset days and ${cls.name}'s weekly activities at ${school.name}, ${year}. Ends at the end of the school year. ${DISCLAIMER}`;
  return serialize(`${cls.name} – ${school.name} ${year}`, calDesc, classChecked(dates, feeds), events);
}

const classUidPrefix = (school: School, dates: DatesFile, cls: SchoolClass) =>
  `${school.urn}-${dates.academicYear}-class-${cls.id}`;

// The later of the two sources, so a change to either moves DTSTAMP.
const classChecked = (dates: DatesFile, feeds: ClassFeeds): string =>
  [feeds.file.source.checked, dates.source.checked].sort().at(-1)!;

/** A class's weekly activities, with the UIDs of its class feed. The combined calendar reuses these exact events. */
function classActivities(school: School, dates: DatesFile, cls: SchoolClass, feeds: ClassFeeds): CalEvent[] {
  const prefix = classUidPrefix(school, dates, cls);
  const { file, bankHolidays } = feeds;
  const sourceNote = `${DISCLAIMER} Source: ${file.source.url ?? file.source.note}`;
  return cls.weekly.flatMap((activity) =>
    activityDays(activity, dates.terms, dates.insetDays, bankHolidays).map((day) => ({
      uid: `${prefix}-${activity.id}-${compact(day)}@${UID_DOMAIN}`,
      start: day,
      end: day,
      summary: `${activity.label} (${cls.name})`,
      description: sourceNote,
    })),
  );
}

/**
 * The data the combined-calendar Function builds from (see combined.ts): the
 * school feed's holidays and inset days, taken once, and each class's
 * activities as in its class feed. Only for schools that get class feeds.
 */
export function buildCombinedData(school: School, dates: DatesFile, feeds: ClassFeeds): CombinedData {
  return {
    urn: school.urn,
    academicYear: dates.academicYear,
    schoolName: school.name,
    checked: classChecked(dates, feeds),
    schoolEvents: schoolEvents(dates, `${school.urn}-${dates.academicYear}`),
    classes: feeds.file.classes.map((cls) => ({
      id: cls.id,
      name: cls.name,
      events: classActivities(school, dates, cls, feeds),
    })),
  };
}
