import type { ImportedJourney, Station, TrainSummary } from "@/lib/journey/types";
import { RailwayProviderError, type LiveTrainStatus, type LiveTrainStatusProvider, type RailwayProvider } from "@/lib/providers/types";

type RailRadarEnvelope<T> = { success: boolean; data?: T; error?: { code?: string; message?: string }; meta?: { traceId?: string } };
const BASE_URL = "https://api.railradar.in/v1";

function required(value: string | undefined, label: string) { const result = value?.trim(); if (!result) throw new RailwayProviderError("INVALID_INPUT", `${label} is required`, 400); return result; }
// RailRadar numbers the start date as day 1; JourneyPilot stores zero-based offsets.
function dayOffset(value: unknown): number | null { return typeof value === "number" && Number.isFinite(value) ? Math.max(0, value - 1) : null; }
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

export class RailRadarProvider implements RailwayProvider, LiveTrainStatusProvider {
  async findTrains(from: string, to: string, date: string): Promise<TrainSummary[]> {
    const source = encodeURIComponent(required(from, "Source station")); const destination = encodeURIComponent(required(to, "Destination station")); const journeyDate = encodeURIComponent(required(date, "Journey date"));
    const data = await request<{ trains?: Array<Record<string, unknown>> }>(`/trains/between/${source}/${destination}?date=${journeyDate}`);
    return (data.trains ?? []).map((item) => { const train = (item.train ?? {}) as Record<string, unknown>; const fromStop = (item.from ?? {}) as Record<string, unknown>; const toStop = (item.to ?? {}) as Record<string, unknown>; return { number: String(train.number ?? ""), name: String(train.name ?? ""), type: train.type ? String(train.type) : null, runDays: Array.isArray(train.runDays) ? train.runDays.map(String) : [], from: { code: String(fromStop.code ?? ""), name: String(fromStop.name ?? ""), departure: fromStop.departure ? String(fromStop.departure) : null, day: dayOffset(fromStop.day) }, to: { code: String(toStop.code ?? ""), name: String(toStop.name ?? ""), arrival: toStop.arrival ? String(toStop.arrival) : null, day: dayOffset(toStop.day) }, durationMinutes: typeof item.duration === "number" ? item.duration : null, distanceKm: typeof item.distance === "number" ? item.distance : null }; });
  }

  async importPnr(pnr: string): Promise<ImportedJourney> {
    const value = required(pnr, "PNR"); if (!/^\d{10}$/.test(value)) throw new RailwayProviderError("INVALID_INPUT", "PNR must contain 10 digits", 400);
    const data = await request<Record<string, unknown>>(`/pnr/${value}`); const train = (data.train ?? {}) as Record<string, unknown>; const journey = (data.journey ?? {}) as Record<string, unknown>; const passengers = Array.isArray(data.passengers) ? data.passengers as Array<Record<string, unknown>> : []; const passenger = passengers[0] ?? {};
    return { trainNumber: String(train.number ?? ""), trainName: String(train.name ?? ""), journeyDate: String(journey.date ?? ""), source: station((train.source ?? {}) as { code?: string; name?: string }), destination: station((train.destination ?? {}) as { code?: string; name?: string }), boardingPoint: station((train.boardingPoint ?? {}) as { code?: string; name?: string }), reservationUpto: station((train.reservationUpto ?? {}) as { code?: string; name?: string }), bookingStatus: passenger.currentStatus ? String(passenger.currentStatus) : passenger.bookingStatus ? String(passenger.bookingStatus) : null };
  }

  async getLiveTrainStatus(trainNumber: string, journeyDate?: string): Promise<LiveTrainStatus> {
    const number = encodeURIComponent(required(trainNumber, "Train number"));
    const date = journeyDate ? `?date=${encodeURIComponent(journeyDate)}` : "";
    const data = await request<Record<string, unknown>>(`/trains/${number}/live${date}`);
    const status = String(data.status ?? "unknown");
    return {
      trainNumber: String(data.trainNumber ?? trainNumber),
      journeyDate: typeof data.startDate === "string" ? data.startDate : null,
      status: ["running", "not-started", "completed", "cancelled"].includes(status) ? status as LiveTrainStatus["status"] : "unknown",
      delayMinutes: typeof data.delayMinutes === "number" ? Math.max(0, data.delayMinutes) : null,
      dataUpdatedAt: typeof data.lastUpdatedAt === "string" ? data.lastUpdatedAt : null,
      isLive: data.isLive === true,
    };
  }
}
