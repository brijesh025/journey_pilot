import type { ConnectionRisk, JourneyPlan, JourneyPlanLeg, RiskThresholds, TrainSummary } from "@/lib/journey/types";

export const defaultRiskThresholds: RiskThresholds = {
  minimumSafeBufferMinutes: 15,
  maximumWatchBufferMinutes: 0,
  defaultTransferMinutes: 12,
};

function timeToMinutes(value: string | null, journeyDate: string, day: number | null): number | null {
  if (!value || day === null || !/^\d{4}-\d{2}-\d{2}$/.test(journeyDate)) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]); const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  const [year, month, date] = journeyDate.split("-").map(Number);
  const dateMinutes = Math.floor(Date.UTC(year, month - 1, date) / 60_000);
  return dateMinutes + day * 24 * 60 + hours * 60 + minutes;
}

export function absoluteTime(value: string | null, journeyDate: string, day: number | null): number | null { return timeToMinutes(value, journeyDate, day); }

/** Calendar date (YYYY-MM-DD) on which a leg arrives, optionally after a delay. */
export function arrivalDate(leg: JourneyPlanLeg, delayMinutes = 0): string | null {
  const arrival = absoluteTime(leg.arrival, leg.journeyDate, leg.arrivalDay);
  return arrival === null ? null : new Date((arrival + delayMinutes) * 60_000).toISOString().slice(0, 10);
}

function connection(fromLeg: JourneyPlanLeg, toLeg: JourneyPlanLeg, thresholds: RiskThresholds, delayMinutes: number): ConnectionRisk {
  if (fromLeg.destination.code && toLeg.source.code && fromLeg.destination.code !== toLeg.source.code) return { fromLegId: fromLeg.id, toLegId: toLeg.id, interchange: fromLeg.destination, level: "unknown", scheduledBufferMinutes: null, delayMinutes, transferMinutes: thresholds.defaultTransferMinutes, remainingBufferMinutes: null, explanation: `The next leg starts at ${toLeg.source.code}, not at the previous destination ${fromLeg.destination.code}.` };
  const arrival = timeToMinutes(fromLeg.arrival, fromLeg.journeyDate, fromLeg.arrivalDay);
  const departure = timeToMinutes(toLeg.departure, toLeg.journeyDate, toLeg.departureDay);
  if (arrival === null || departure === null) return { fromLegId: fromLeg.id, toLegId: toLeg.id, interchange: fromLeg.destination, level: "unknown", scheduledBufferMinutes: null, delayMinutes, transferMinutes: thresholds.defaultTransferMinutes, remainingBufferMinutes: null, explanation: "Scheduled arrival or departure time is unavailable, so this connection cannot be classified yet." };
  const scheduledBuffer = departure - arrival;
  const remainingBuffer = scheduledBuffer - delayMinutes - thresholds.defaultTransferMinutes;
  if (departure <= arrival) return { fromLegId: fromLeg.id, toLegId: toLeg.id, interchange: fromLeg.destination, level: "at-risk", scheduledBufferMinutes: scheduledBuffer, delayMinutes, transferMinutes: thresholds.defaultTransferMinutes, remainingBufferMinutes: remainingBuffer, explanation: departure <= arrival - 12 * 60 ? "The next train leaves long before the previous train arrives. Check the date of the next leg." : "The next train is scheduled before the previous train arrives." };
  if (remainingBuffer < thresholds.maximumWatchBufferMinutes) return { fromLegId: fromLeg.id, toLegId: toLeg.id, interchange: fromLeg.destination, level: "at-risk", scheduledBufferMinutes: scheduledBuffer, delayMinutes, transferMinutes: thresholds.defaultTransferMinutes, remainingBufferMinutes: remainingBuffer, explanation: `The connection is ${Math.abs(remainingBuffer)} minutes short after the transfer allowance and delay.` };
  if (remainingBuffer < thresholds.minimumSafeBufferMinutes) return { fromLegId: fromLeg.id, toLegId: toLeg.id, interchange: fromLeg.destination, level: "watch", scheduledBufferMinutes: scheduledBuffer, delayMinutes, transferMinutes: thresholds.defaultTransferMinutes, remainingBufferMinutes: remainingBuffer, explanation: `Only ${remainingBuffer} minutes remain after the transfer allowance and delay.` };
  return { fromLegId: fromLeg.id, toLegId: toLeg.id, interchange: fromLeg.destination, level: "safe", scheduledBufferMinutes: scheduledBuffer, delayMinutes, transferMinutes: thresholds.defaultTransferMinutes, remainingBufferMinutes: remainingBuffer, explanation: `${remainingBuffer} minutes remain after the transfer allowance and delay.` };
}

export function calculateConnectionRisks(plan: JourneyPlan, thresholds = defaultRiskThresholds, delays: Record<string, number> = {}): ConnectionRisk[] {
  return plan.legs.slice(0, -1).map((leg, index) => connection(leg, plan.legs[index + 1], thresholds, Math.max(0, delays[leg.id] ?? 0)));
}

export function calculateCandidateRisk(previousLeg: JourneyPlanLeg | null, candidate: TrainSummary, thresholds = defaultRiskThresholds, candidateDate = previousLeg?.journeyDate ?? "", delayMinutes = 0): ConnectionRisk | null {
  if (!previousLeg) return null;
  const candidateLeg: JourneyPlanLeg = {
    id: `candidate-${candidate.number}`,
    mode: "manual",
    journeyDate: candidateDate,
    trainNumber: candidate.number,
    trainName: candidate.name,
    source: { code: candidate.from.code, name: candidate.from.name, city: null },
    destination: { code: candidate.to.code, name: candidate.to.name, city: null },
    departure: candidate.from.departure,
    arrival: candidate.to.arrival,
    departureDay: candidate.from.day,
    arrivalDay: candidate.to.day,
    durationMinutes: candidate.durationMinutes,
    distanceKm: candidate.distanceKm,
    runDays: candidate.runDays,
    bookingStatus: null,
  };
  return connection(previousLeg, candidateLeg, thresholds, Math.max(0, delayMinutes));
}
