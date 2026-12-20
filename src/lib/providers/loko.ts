import type { ImportedJourney, Station } from "@/lib/journey/types";
import { RailwayProviderError, type PnrProvider, type StationSearchProvider } from "@/lib/providers/types";

const BASE_URL = "https://lokox.devh.in";

type LokoStation = { code?: unknown; name?: unknown; departure_time?: unknown; arrival_time?: unknown; arrival_date?: unknown };
type LokoPassenger = { current_status?: unknown; booking_status?: unknown; status?: unknown };
type LokoPnrResponse = {
  pnr?: unknown;
  train_number?: unknown;
  train_name?: unknown;
  doj?: unknown;
  boarding_station?: LokoStation;
  destination_station?: LokoStation;
  passengers?: LokoPassenger[];
};

function required(value: string | undefined, label: string) {
  const result = value?.trim();
  if (!result) throw new RailwayProviderError("INVALID_INPUT", `${label} is required`, 400);
  return result;
}

function station(value: LokoStation | undefined): Station {
  return { code: typeof value?.code === "string" ? value.code : "", name: typeof value?.name === "string" ? value.name : "", city: null };
}

function text(value: unknown): string | null { return typeof value === "string" && value.trim() ? value.trim() : null; }

function dateValue(value: string | null): number | null {
  if (!value) return null;
  const match = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(value) ?? /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(value);
  if (!match) return null;
  const [, first, second, third] = match;
  const year = first.length === 4 ? Number(first) : Number(third);
  const month = Number(first.length === 4 ? second : second) - 1;
  const day = Number(first.length === 4 ? third : first);
  return Date.UTC(year, month, day);
}

/** The app uses YYYY-MM-DD everywhere. A format we do not recognise is passed on unchanged. */
function isoDate(value: string): string {
  const time = dateValue(value);
  return time === null ? value : new Date(time).toISOString().slice(0, 10);
}

function dayOffset(start: string, end: string | null): number {
  const startDate = dateValue(start); const endDate = dateValue(end);
  return startDate !== null && endDate !== null ? Math.round((endDate - startDate) / 86_400_000) : 0;
}

function clockMinutes(value: string | null): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function providerError(status: number, message: string) {
  if (status === 429) return new RailwayProviderError("RATE_LIMITED", "Loko rate limit reached. Please try again shortly.", 429);
  if (status === 400 || status === 422) return new RailwayProviderError("INVALID_INPUT", message || "Loko rejected the PNR request", 400);
  if (status === 404) return new RailwayProviderError("NOT_FOUND", message || "PNR details were not found", 404);
  if (status >= 500) return new RailwayProviderError("UNAVAILABLE", "Loko is temporarily unavailable", 503);
  return new RailwayProviderError("UPSTREAM_ERROR", message || "Loko PNR request failed", 502);
}

export class LokoPnrProvider implements PnrProvider, StationSearchProvider {
  async findStations(query: string): Promise<Station[]> {
    const value = required(query, "Station search");
    let response: Response;
    try {
      response = await fetch(`${BASE_URL}/api/v1/search/station?q=${encodeURIComponent(value)}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8_000), cache: "no-store" });
    } catch {
      throw new RailwayProviderError("UNAVAILABLE", "Loko is unreachable", 503);
    }
    if (!response.ok) throw providerError(response.status, "Loko station search failed");
    const body = await response.json() as unknown;
    if (!Array.isArray(body)) throw new RailwayProviderError("UPSTREAM_ERROR", "Loko returned an invalid station response", 502);
    return body.slice(0, 5).map((item) => { const value = item as { code?: unknown; name?: unknown }; return station({ code: value.code, name: value.name }); }).filter((item) => item.code && item.name);
  }

  async importPnr(pnr: string): Promise<ImportedJourney> {
    const value = required(pnr, "PNR");
    if (!/^\d{10}$/.test(value)) throw new RailwayProviderError("INVALID_INPUT", "PNR must contain 10 digits", 400);

    let response: Response;
    try {
      response = await fetch(`${BASE_URL}/api/v1/pnr-details`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ pnr: value }),
        // Loko often needs more than 10 seconds for a PNR.
        signal: AbortSignal.timeout(25_000),
        cache: "no-store",
      });
    } catch {
      throw new RailwayProviderError("UNAVAILABLE", "Loko is unreachable", 503);
    }

    let body: LokoPnrResponse;
    try { body = await response.json() as LokoPnrResponse; }
    catch { throw providerError(response.status, "Loko returned an invalid response"); }
    if (!response.ok) throw providerError(response.status, "Loko rejected the PNR request");

    const trainNumber = typeof body.train_number === "string" ? body.train_number : String(body.train_number ?? "");
    const boardingPoint = station(body.boarding_station);
    const destination = station(body.destination_station);
    if (!trainNumber || !boardingPoint.code || !destination.code) throw new RailwayProviderError("NOT_FOUND", "Loko did not return journey details for this PNR", 404);

    const journeyDate = isoDate(String(body.doj ?? "").trim());
    const departure = text(body.boarding_station?.departure_time);
    const arrival = text(body.destination_station?.arrival_time);
    const arrivalDay = dayOffset(journeyDate, text(body.destination_station?.arrival_date));
    const departureMinutes = clockMinutes(departure);
    const arrivalMinutes = clockMinutes(arrival);
    const durationMinutes = departureMinutes !== null && arrivalMinutes !== null ? arrivalDay * 24 * 60 + arrivalMinutes - departureMinutes : null;

    const passenger = body.passengers?.[0];
    const statusValue = passenger?.current_status ?? passenger?.booking_status ?? passenger?.status;
    return {
      trainNumber,
      trainName: typeof body.train_name === "string" ? body.train_name : String(body.train_name ?? "Unknown train"),
      journeyDate,
      source: boardingPoint,
      destination,
      boardingPoint,
      reservationUpto: destination,
      bookingStatus: statusValue ? String(statusValue) : null,
      departure,
      arrival,
      departureDay: 0,
      arrivalDay,
      durationMinutes: durationMinutes !== null && durationMinutes >= 0 ? durationMinutes : null,
    };
  }
}
