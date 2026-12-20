import { absoluteTime } from "@/lib/journey/risk";

/** Formats the timetable-style minutes used by the risk rules, which are already in Indian time. */
export function formatMoment(minutes: number | null) {
  if (minutes === null) return "Time unavailable";
  return new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }).format(new Date(minutes * 60_000));
}

export function formatDay(date: string) {
  return formatMoment(absoluteTime("00:00", date, 0)).split(",").slice(0, 2).join(",");
}

export function formatSpan(minutes: number) {
  const absoluteMinutes = Math.abs(minutes);
  const hours = Math.floor(absoluteMinutes / 60);
  const remaining = absoluteMinutes % 60;
  return `${minutes < 0 ? "−" : ""}${hours}h ${remaining}m`;
}
