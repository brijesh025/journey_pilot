import { liveForLeg, timetable, type LegLive, type LiveTrainStatus } from "@/lib/journey/live";
import { RailwayProviderError, type LiveStatusProvider } from "@/lib/providers/types";

const DAY_MS = 86_400_000;
const CACHE_MS = 5 * 60_000;
const MAX_ENTRIES = 500;

// Every provider call counts against a small monthly quota, so successes and failures are both reused.
// The cache lives in one server process; separate instances each keep their own.
const cache = new Map<string, { expires: number; result: Promise<LiveTrainStatus> }>();

export function clearLiveCache() { cache.clear(); }

function cachedStatus(provider: LiveStatusProvider, train: string, startDate: string | undefined, now: Date) {
  const key = `${train}|${startDate ?? "current"}`;
  const hit = cache.get(key);
  if (hit && hit.expires > now.getTime()) return hit.result;
  if (cache.size >= MAX_ENTRIES) cache.clear();
  // If a refresh fails, keep the previous report. liveForLeg still rejects it once it is too old.
  const result = provider.getLiveStatus(train, startDate).catch((error) => { if (hit) return hit.result; throw error; });
  cache.set(key, { expires: now.getTime() + CACHE_MS, result });
  return result;
}

const indiaDate = (now: Date) => new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
const shiftDate = (date: string, days: number) => new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);

function failureMessage(error: unknown): string {
  const code = error instanceof RailwayProviderError ? error.code : "UPSTREAM_ERROR";
  const reason = code === "RATE_LIMITED" ? "The live data limit has been reached"
    : code === "CONFIGURATION_ERROR" || code === "ACCESS_DENIED" ? "Live data is not set up on this server"
    : code === "NOT_FOUND" || code === "INVALID_INPUT" ? "No live report was found for this train on this date"
    : "Live data is temporarily unavailable";
  return `${reason}, so timetable times are used.`;
}

export type LegLiveQuery = { train: string; from: string; to: string; date: string };

/** `date` is the day the traveller boards at `from`, which can be later than the day the train left its origin. */
export async function getLegLive(provider: LiveStatusProvider, query: LegLiveQuery, now = new Date()): Promise<LegLive> {
  const today = indiaDate(now);
  const daysAhead = daysBetween(today, query.date);
  if (daysAhead > 1) return timetable("Live status appears closer to the travel date. Timetable times are used for now.");
  if (daysAhead < -3) return timetable("This train ran too long ago for live status, so timetable times are used.");

  try {
    let status = await cachedStatus(provider, query.train, undefined, now);
    const boarding = status.stops.find((stop) => stop.code === query.from);
    if (!boarding?.scheduledDeparture || boarding.departureDay === null) return timetable("The live report does not include your boarding station, so timetable times are used.");
    if (boarding.scheduledDeparture.slice(0, 10) !== query.date) {
      // The current run is a different day's train. Work out which run the traveller is on.
      const startDate = shiftDate(query.date, 1 - boarding.departureDay);
      if (startDate > today) return timetable("The train has not started yet, so timetable times are used.");
      status = await cachedStatus(provider, query.train, startDate, now);
      const matched = status.stops.find((stop) => stop.code === query.from);
      if (matched?.scheduledDeparture?.slice(0, 10) !== query.date) return timetable("No live report matches your travel date, so timetable times are used.");
    }
    return liveForLeg(status, query.to, now, query.from);
  } catch (error) { return timetable(failureMessage(error)); }
}
