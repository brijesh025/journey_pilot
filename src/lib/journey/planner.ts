import type { JourneyPlan, JourneyPlanLeg, Station } from "@/lib/journey/types";

type RawLeg = {
  train?: { number?: string; name?: string; type?: string };
  from?: { code?: string; name?: string; departure?: string; date?: string };
  to?: { code?: string; name?: string; arrival?: string; date?: string };
  durationMinutes?: number;
  distanceKm?: number;
};
type RawTransfer = { waitMinutes?: number };
type RawItinerary = { legs?: RawLeg[]; totalDurationMinutes?: number; overallRisk?: string; overallReliability?: string; transfers?: RawTransfer[] };
type RawPlannerPayload = { segments?: Array<{ plan?: { direct?: RawLeg[]; itineraries?: RawItinerary[]; routes?: Array<{ itineraries?: RawItinerary[] }> } }> };

export type PlannedOption = { plan: JourneyPlan; durationMinutes: number; risk: string; reliability: string; transfers: number; waitMinutes: number };
const station = (code = "", name = ""): Station => ({ code, name, city: null });

function dayOffset(base: string, date?: string) {
  if (!date || !base) return 0;
  const difference = Date.parse(`${date}T00:00:00Z`) - Date.parse(`${base}T00:00:00Z`);
  return Number.isFinite(difference) ? Math.max(0, Math.round(difference / 86_400_000)) : 0;
}

function dateAtOffset(base: string, offset: number) {
  if (!base) return "";
  const date = new Date(`${base}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function riskScore(value: string) {
  if (value === "safe") return 0;
  if (value === "watch") return 1;
  if (value === "at-risk" || value === "high") return 2;
  return 3;
}

export function normalizeRoutePlans(payload: unknown, requestedDate?: string): PlannedOption[] {
  const data = payload as RawPlannerPayload;
  const route = data.segments?.[0]?.plan;
  if (!route) return [];

  const candidates: RawItinerary[] = [
    ...(route.itineraries ?? []),
    ...(route.routes ?? []).flatMap((item) => item.itineraries ?? []),
    ...(route.direct ?? []).map((leg) => ({ legs: [leg], totalDurationMinutes: leg.durationMinutes, overallRisk: "unknown", overallReliability: "unknown", transfers: [] })),
  ];
  const seen = new Set<string>();

  return candidates.flatMap((item) => {
    const legs = item.legs ?? [];
    if (!legs.length) return [];
    const baseDate = legs[0].from?.date ?? "";
    const mapped: JourneyPlanLeg[] = legs.map((leg, index) => {
      const providerJourneyDate = leg.from?.date ?? baseDate;
      const departureDay = dayOffset(baseDate, providerJourneyDate);
      const journeyDate = requestedDate ? dateAtOffset(requestedDate, departureDay) : providerJourneyDate;
      const arrivalDay = dayOffset(providerJourneyDate, leg.to?.date);
      return { id: `assist-${index}-${leg.train?.number ?? "train"}-${journeyDate}`, mode: "manual", journeyDate, trainNumber: leg.train?.number ?? "", trainName: leg.train?.name ?? "Train", source: station(leg.from?.code, leg.from?.name), destination: station(leg.to?.code, leg.to?.name), departure: leg.from?.departure ?? null, arrival: leg.to?.arrival ?? null, departureDay: requestedDate ? 0 : departureDay, arrivalDay, durationMinutes: leg.durationMinutes ?? null, distanceKm: leg.distanceKm ?? null, runDays: [], bookingStatus: null };
    });
    const key = mapped.map((leg) => `${leg.trainNumber}:${leg.journeyDate}:${leg.source.code}`).join("|");
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ plan: { id: `assistant-${key}`, mode: "manual" as const, legs: mapped }, durationMinutes: item.totalDurationMinutes ?? mapped.reduce((sum, leg) => sum + (leg.durationMinutes ?? 0), 0), risk: item.overallRisk ?? "unknown", reliability: item.overallReliability ?? "unknown", transfers: Math.max(0, mapped.length - 1), waitMinutes: (item.transfers ?? []).reduce((sum, transfer) => sum + (transfer.waitMinutes ?? 0), 0) }];
  }).sort((a, b) => riskScore(a.risk) - riskScore(b.risk) || a.durationMinutes - b.durationMinutes);
}
