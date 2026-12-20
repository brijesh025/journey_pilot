import type { ImportedJourney, Station, TrainSummary } from "@/lib/journey/types";
import { formatSpan } from "@/lib/journey/duration";
import type { LiveStop, LiveTrainStatus } from "@/lib/journey/live";
import { RailwayProviderError, type LiveStatusProvider, type PlatformProvider, type RailwayProvider, type RoutePlannerProvider, type RoutePlannerRequest, type StationSearchProvider } from "@/lib/providers/types";

type RailRadarEnvelope<T> = { success: boolean; data?: T; error?: { code?: string; message?: string }; meta?: { traceId?: string } };
const BASE_URL = "https://api.railradar.in/v1";

function required(value: string | undefined, label: string) { const result = value?.trim(); if (!result) throw new RailwayProviderError("INVALID_INPUT", `${label} is required`, 400); return result; }
function mapError(status: number, body: RailRadarEnvelope<unknown>) {
  const code = body.error?.code;
  if (status === 429 || code === "TOO_MANY_REQUESTS") return new RailwayProviderError("RATE_LIMITED", "Railway provider rate limit reached", 429, body.meta?.traceId);
  if (status === 404) return new RailwayProviderError("NOT_FOUND", body.error?.message ?? "Railway data was not found", 404, body.meta?.traceId);
  if (status === 400 || status === 422) return new RailwayProviderError("INVALID_INPUT", body.error?.message ?? "Invalid railway request", 400, body.meta?.traceId);
  if (status === 401) return new RailwayProviderError("CONFIGURATION_ERROR", body.error?.message ?? "Railway provider authentication is unavailable", 503, body.meta?.traceId);
  if (status === 403) return new RailwayProviderError("ACCESS_DENIED", body.error?.message ?? "Railway provider rejected this operation", 403, body.meta?.traceId);
  return new RailwayProviderError("UPSTREAM_ERROR", body.error?.message ?? "Railway provider request failed", 502, body.meta?.traceId);
}
async function request<T>(path: string): Promise<T> {
  const key = process.env.RailRadarAPI_KEY;
  if (!key) throw new RailwayProviderError("CONFIGURATION_ERROR", "Railway provider is not configured", 503);
  let response: Response;
  try { response = await fetch(`${BASE_URL}${path}`, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" }, signal: AbortSignal.timeout(10_000), cache: "no-store" }); }
  catch { throw new RailwayProviderError("UNAVAILABLE", "Railway provider is unreachable", 503); }
  const body = await response.json() as RailRadarEnvelope<T>;
  if (!response.ok || !body.success || body.data === undefined) throw mapError(response.status, body);
  return body.data;
}
function station(value: { code?: string; name?: string; city?: string | null }): Station { return { code: value.code ?? "", name: value.name ?? "", city: value.city ?? null }; }

const text = (value: unknown): string | null => typeof value === "string" && value ? value : null;
const number = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;

/** RailRadar counts days from 1 at the train's origin. The app counts days after boarding, so boarding is always day 0. */
export function daysAfterBoarding(fromDay: unknown, toDay: unknown): { from: number | null; to: number | null } {
  const from = number(fromDay); const to = number(toDay);
  return { from: from === null ? null : 0, to: from === null || to === null ? null : to - from };
}

function liveStop(value: Record<string, unknown>): LiveStop {
  return { code: String(value.stationCode ?? ""), name: String(value.stationName ?? ""), scheduledDeparture: text(value.scheduledDeparture), departureDay: number(value.departureDay), arrivalDelayMinutes: number(value.delayArrival), arrived: value.provenance === "observed" && text(value.actualArrival) !== null, platform: text(value.platform) };
}

type LiveException = { type?: unknown; message?: unknown; diverted?: { from?: { name?: unknown }; to?: { name?: unknown }; cancelledStationCodes?: unknown } };
const titleCase = (value: string) => value.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase());

function noticeOf(exceptions: LiveException[], status: string): string | null {
  const [first] = exceptions;
  if (!first) return /cancel/i.test(status) ? "is cancelled" : null;
  const from = text(first.diverted?.from?.name), to = text(first.diverted?.to?.name);
  if (from && to) return `is diverted between ${titleCase(from)} and ${titleCase(to)}`;
  // "Train is Rescheduled, Now it will start from ... at 19:45 20-Dec (01:00 hrs. late)"
  const restart = /rescheduled.* at (\d{1,2}:\d{2}) (\d{1,2})-([a-z]{3}).*\((\d{1,2}):(\d{2}) hrs/i.exec(text(first.message) ?? "");
  if (restart) return `is rescheduled. It now starts its run at ${restart[1]} on ${restart[2]} ${restart[3]}, ${formatSpan(Number(restart[4]) * 60 + Number(restart[5]))} late`;
  const detail = text(first.message)?.replace(/^\[|\]$/g, "").replace(/\.$/, "").trim();
  return detail ? `has a service notice: ${detail}` : null;
}

export function toLiveTrainStatus(data: Record<string, unknown>): LiveTrainStatus {
  const location = (data.currentLocation ?? {}) as Record<string, unknown>;
  const exceptions = Array.isArray(data.exceptions) ? data.exceptions as LiveException[] : [];
  const status = text(data.status) ?? "unknown";
  return {
    trainNumber: String(data.trainNumber ?? ""),
    startDate: text(data.startDate),
    updatedAt: text(data.lastUpdatedAt),
    status,
    tracked: data.isLive === true && data.trackingMode !== "none",
    delayMinutes: number(data.delayMinutes),
    currentStation: text(location.stationName),
    disrupted: exceptions.length > 0 || /cancel/i.test(status),
    notice: noticeOf(exceptions, status),
    skippedStops: exceptions.flatMap((item) => Array.isArray(item.diverted?.cancelledStationCodes) ? item.diverted.cancelledStationCodes.map(String) : []),
    stops: Array.isArray(data.route) ? (data.route as Array<Record<string, unknown>>).map(liveStop) : [],
  };
}

export class RailRadarProvider implements RailwayProvider, LiveStatusProvider, PlatformProvider, RoutePlannerProvider, StationSearchProvider {
  async findStations(query: string): Promise<Station[]> {
    const value = required(query, "Station search");
    // RailRadar only knows this station by its other spelling.
    const spelling = value.replace(/rajahmundry/i, "Rajamundry");
    const data = await request<Array<{ code?: string; name?: string }>>(`/stations/search?q=${encodeURIComponent(spelling)}`);
    return data.slice(0, 5).map(station).filter((item) => item.code && item.name);
  }


  async planJourney(input: RoutePlannerRequest): Promise<unknown> {
    const key = process.env.RailRadarAPI_KEY;
    if (!key) throw new RailwayProviderError("CONFIGURATION_ERROR", "Railway provider is not configured", 503);
    let response: Response;
    try {
      response = await fetch(`${BASE_URL}/journeys/plan`, { method: "POST", headers: { Authorization: `Bearer ${key}`, Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify({ stops: [{ station: required(input.from, "Starting station") }, { station: required(input.to, "Destination") }], date: required(input.date, "Journey date"), maxTransfers: input.maxTransfers, minTransferMinutes: input.minTransferMinutes, maxItineraries: input.maxItineraries }), signal: AbortSignal.timeout(15_000), cache: "no-store" });
    } catch { throw new RailwayProviderError("UNAVAILABLE", "Railway route planner is unreachable", 503); }
    const body = await response.json() as RailRadarEnvelope<unknown>;
    if (!response.ok || !body.success || body.data === undefined) throw mapError(response.status, body);
    return body.data;
  }

  async getLiveStatus(trainNumber: string, startDate?: string): Promise<LiveTrainStatus> {
    const query = new URLSearchParams({ haltsOnly: "true" });
    if (startDate) query.set("date", startDate);
    return toLiveTrainStatus(await request<Record<string, unknown>>(`/trains/${encodeURIComponent(required(trainNumber, "Train number"))}/live?${query}`));
  }

  async getPlatforms(trainNumber: string): Promise<Record<string, string>> {
    const data = await request<{ route?: Array<Record<string, unknown>> }>(`/trains/${encodeURIComponent(required(trainNumber, "Train number"))}?haltsOnly=true`);
    return Object.fromEntries((data.route ?? []).flatMap((stop) => { const code = text((stop.station as { code?: unknown } | undefined)?.code), platform = text(stop.platform); return code && platform ? [[code, platform]] : []; }));
  }

  async findTrains(from: string, to: string, date: string): Promise<TrainSummary[]> {
    const source = encodeURIComponent(required(from, "Source station")); const destination = encodeURIComponent(required(to, "Destination station")); const journeyDate = encodeURIComponent(required(date, "Journey date"));
    const data = await request<{ trains?: Array<Record<string, unknown>> }>(`/trains/between/${source}/${destination}?date=${journeyDate}`);
    return (data.trains ?? []).map((item) => { const train = (item.train ?? {}) as Record<string, unknown>; const fromStop = (item.from ?? {}) as Record<string, unknown>; const toStop = (item.to ?? {}) as Record<string, unknown>; const day = daysAfterBoarding(fromStop.day, toStop.day); return { number: String(train.number ?? ""), name: String(train.name ?? ""), type: train.type ? String(train.type) : null, runDays: Array.isArray(train.runDays) ? train.runDays.map(String) : [], from: { code: String(fromStop.code ?? ""), name: String(fromStop.name ?? ""), departure: fromStop.departure ? String(fromStop.departure) : null, departurePlatform: text(fromStop.platform), day: day.from }, to: { code: String(toStop.code ?? ""), name: String(toStop.name ?? ""), arrival: toStop.arrival ? String(toStop.arrival) : null, arrivalPlatform: text(toStop.platform), day: day.to }, durationMinutes: typeof item.duration === "number" ? item.duration : null, distanceKm: typeof item.distance === "number" ? item.distance : null }; });
  }

  async importPnr(pnr: string): Promise<ImportedJourney> {
    const value = required(pnr, "PNR"); if (!/^\d{10}$/.test(value)) throw new RailwayProviderError("INVALID_INPUT", "PNR must contain 10 digits", 400);
    const data = await request<Record<string, unknown>>(`/pnr/${value}`); const train = (data.train ?? {}) as Record<string, unknown>; const journey = (data.journey ?? {}) as Record<string, unknown>; const passengers = Array.isArray(data.passengers) ? data.passengers as Array<Record<string, unknown>> : []; const passenger = passengers[0] ?? {};
    return { trainNumber: String(train.number ?? ""), trainName: String(train.name ?? ""), journeyDate: String(journey.date ?? ""), source: station((train.source ?? {}) as { code?: string; name?: string }), destination: station((train.destination ?? {}) as { code?: string; name?: string }), boardingPoint: station((train.boardingPoint ?? {}) as { code?: string; name?: string }), reservationUpto: station((train.reservationUpto ?? {}) as { code?: string; name?: string }), bookingStatus: passenger.currentStatus ? String(passenger.currentStatus) : passenger.bookingStatus ? String(passenger.bookingStatus) : null };
  }

}
