import { calculateConnectionRisks, defaultRiskThresholds } from "@/lib/journey/risk";
import type { ConnectionRisk, JourneyPlan, TransferEstimate } from "@/lib/journey/types";

/** Provider-independent view of one train run. */
export type LiveStop = {
  code: string;
  name: string;
  scheduledDeparture: string | null;
  departureDay: number | null;
  /** Observed when `arrived` is true, otherwise the provider's estimate. */
  arrivalDelayMinutes: number | null;
  arrived: boolean;
  platform?: string | null;
};

export type LiveTrainStatus = {
  trainNumber: string;
  startDate: string | null;
  updatedAt: string | null;
  status: string;
  tracked: boolean;
  delayMinutes: number | null;
  currentStation: string | null;
  disrupted: boolean;
  /** What is wrong, worded to follow "Train 12345", for example "is diverted between A and B". */
  notice?: string | null;
  /** Stations the train will not stop at on this run. */
  skippedStops?: string[];
  stops: LiveStop[];
};

/** The live figures behind a message, so they can be shown separately. */
export type LiveReport = {
  state: "running" | "arrived" | "not-started";
  near: string | null;
  delayNow: number | null;
  /** The change station, and how late the train is or will be there. */
  place: string;
  delayThere: number;
  /** False when we only assume that the current delay stays the same. */
  estimated: boolean;
};

/** What one journey leg needs from live data. "timetable" means no live delay is being applied. */
export type LegLive = {
  source: "live" | "timetable" | "disrupted";
  delayMinutes: number;
  message: string;
  updatedAt: string | null;
  report?: LiveReport;
  /** True when the last refresh failed and this is an older report. */
  refreshFailed?: boolean;
  /** Expected arrival platform at the change station, when the report has one. */
  platform?: string | null;
};

export const STALE_AFTER_MINUTES = 45;

export function timetable(message: string, updatedAt: string | null = null): LegLive {
  return { source: "timetable", delayMinutes: 0, message, updatedAt };
}

const late = (minutes: number) => minutes > 0 ? `${minutes} min late` : "on time";

/** The delay that matters for a connection is the one at the station where the traveller changes trains. */
export function liveForLeg(status: LiveTrainStatus, destinationCode: string, now: Date, boardingCode?: string): LegLive {
  const platform = status.stops.find((item) => item.code === destinationCode)?.platform;
  const report = delayReport(status, destinationCode, now, boardingCode);
  return platform ? { ...report, platform } : report;
}

function disruptionMessage(status: LiveTrainStatus, destinationCode: string, boardingCode?: string): string {
  const skipped = status.skippedStops ?? [];
  const effect = boardingCode && skipped.includes(boardingCode) ? ` It will not stop at ${boardingCode}, where you board.`
    : skipped.includes(destinationCode) ? ` It will not stop at ${destinationCode}, where you change trains.` : "";
  return `Train ${status.trainNumber} ${status.notice ?? "has a cancellation, diversion or reschedule notice"}.${effect} Check the official railway enquiry before relying on this connection.`;
}

function delayReport(status: LiveTrainStatus, destinationCode: string, now: Date, boardingCode?: string): LegLive {
  const { updatedAt } = status;
  if (status.disrupted) return { source: "disrupted", delayMinutes: 0, updatedAt, message: disruptionMessage(status, destinationCode, boardingCode) };

  const stop = status.stops.find((item) => item.code === destinationCode);
  if (!stop) return timetable("The live report does not include your change station, so timetable times are used.", updatedAt);
  if (stop.arrived && stop.arrivalDelayMinutes !== null) {
    const delay = Math.max(0, stop.arrivalDelayMinutes);
    return { source: "live", delayMinutes: delay, updatedAt, message: `Arrived at ${stop.name} ${late(delay)}.`, report: { state: "arrived", near: null, delayNow: null, place: stop.name, delayThere: delay, estimated: false } };
  }

  const current = status.delayMinutes === null ? null : Math.max(0, status.delayMinutes);
  if (status.status === "not-started") {
    if (!current) return timetable("The train has not started yet, so timetable times are used.", updatedAt);
  } else {
    if (!status.tracked || current === null) return timetable("This train is not being tracked live right now, so timetable times are used.", updatedAt);
    const age = updatedAt ? (now.getTime() - Date.parse(updatedAt)) / 60_000 : Number.NaN;
    if (!(age <= STALE_AFTER_MINUTES)) return timetable(`The last live report is too old to rely on (it said ${late(current)}), so timetable times are used.`, updatedAt);
  }

  const expected = stop.arrivalDelayMinutes === null ? current : Math.max(0, stop.arrivalDelayMinutes);
  const where = status.status === "not-started" ? "Departure is running" : `Now${status.currentStation ? ` near ${status.currentStation}` : ""},`;
  return { source: "live", delayMinutes: expected, updatedAt, message: `${where} ${late(current)}. Expected at ${stop.name} ${late(expected)} (${stop.arrivalDelayMinutes === null ? "assuming the delay stays the same" : "RailRadar estimate"}).`, report: { state: status.status === "not-started" ? "not-started" : "running", near: status.currentStation, delayNow: current, place: stop.name, delayThere: expected, estimated: stop.arrivalDelayMinutes !== null } };
}

/** Delay applied to a leg: a what-if value wins over live data, which wins over the timetable. */
export function effectiveDelay(legId: string, live: Record<string, LegLive>, simulated: Record<string, number>): number {
  return simulated[legId] ?? (live[legId]?.source === "live" ? live[legId].delayMinutes : 0);
}

export function calculateLiveConnectionRisks(plan: JourneyPlan, live: Record<string, LegLive>, simulated: Record<string, number> = {}, transfers: Record<string, TransferEstimate> = {}): ConnectionRisk[] {
  const delays = Object.fromEntries(plan.legs.map((leg) => [leg.id, effectiveDelay(leg.id, live, simulated)]));
  // Each connection has its own changing time, so each pair of legs is worked out separately.
  const risks = plan.legs.slice(0, -1).flatMap((leg, index) => {
    const transfer = transfers[leg.id];
    const thresholds = transfer ? { ...defaultRiskThresholds, defaultTransferMinutes: transfer.minutes } : defaultRiskThresholds;
    return calculateConnectionRisks({ ...plan, legs: [leg, plan.legs[index + 1]] }, thresholds, delays).map((risk) => transfer ? { ...risk, transfer } : risk);
  });
  return risks.map((risk) => {
    // Never call a connection safe while its first train may be cancelled or diverted.
    if (live[risk.fromLegId]?.source !== "disrupted" || simulated[risk.fromLegId] !== undefined) return risk;
    return { ...risk, level: "unknown", explanation: live[risk.fromLegId].message };
  });
}
