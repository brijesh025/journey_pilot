import { absoluteTime } from "@/lib/journey/risk";

const format = (minutes: number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { ...options, timeZone: "UTC" }).format(new Date(minutes * 60_000));

/** These take the timetable-style minutes used by the risk rules, which are already in Indian time. */
export const formatDate = (minutes: number | null) => minutes === null ? "Date not known" : format(minutes, { weekday: "short", day: "numeric", month: "short" });
export const formatClock = (minutes: number | null) => minutes === null ? "Not known" : format(minutes, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const formatMoment = (minutes: number | null) => minutes === null ? "Time not known" : `${formatDate(minutes)}, ${formatClock(minutes)}`;

export function formatDay(date: string) {
  return formatDate(absoluteTime("00:00", date, 0));
}
