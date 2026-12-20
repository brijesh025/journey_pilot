import { absoluteTime, arrivalDate, calculateCandidateRisk, calculateConnectionRisks, defaultRiskThresholds } from "@/lib/journey/risk";
import type { ConnectionRisk, JourneyPlan, JourneyPlanLeg, TrainSummary } from "@/lib/journey/types";
import { transferSettings } from "@/lib/platforms/transfer";

export type AlternativeTrain = {
  train: TrainSummary;
  risk: ConnectionRisk | null;
};

/** Trains that could take the place of `replaces` legs of the journey, starting at one leg. */
export type LegOption = { legs: JourneyPlanLeg[]; replaces: number };

/** An option with the connections it would create. It fits when none of them is risky. */
export type CheckedOption = LegOption & { connections: ConnectionRisk[]; fits: boolean };

const boards = (leg: JourneyPlanLeg) => absoluteTime(leg.departure, leg.journeyDate, leg.departureDay);
export const reaches = (leg: JourneyPlanLeg) => absoluteTime(leg.arrival, leg.journeyDate, leg.arrivalDay);

/** The day to search for a leg. Never a day that is already over by the time the previous train arrives. */
export function optionSearchDate(plan: JourneyPlan, index: number, previousDelay: number): string {
  const leg = plan.legs[index], previous = plan.legs[index - 1];
  const arrives = previous ? arrivalDate(previous, previousDelay) : null;
  return arrives && arrives > leg.journeyDate ? arrives : leg.journeyDate;
}

/**
 * Checks each option against the trains before and after it. Trains that have left, or are the one being replaced,
 * are dropped. Platforms are not looked up, so every change gets the longest changing time.
 */
export function checkOptions(options: LegOption[], plan: JourneyPlan, index: number, previousDelay: number, now = new Date()): CheckedOption[] {
  const current = plan.legs[index];
  if (!current) return [];
  const thresholds = { ...defaultRiskThresholds, defaultTransferMinutes: transferSettings.longestMinutes };
  const indiaNow = Math.floor(now.getTime() / 60_000) + 330;
  return options.flatMap((option) => {
    const { legs, replaces } = option;
    const first = legs[0], last = legs[legs.length - 1], replaced = plan.legs[index + replaces - 1];
    const start = first ? boards(first) : null;
    if (start === null || start <= indiaNow || reaches(last) === null) return [];
    // The rest of the journey may have changed since the search.
    if (first.source.code !== current.source.code || last.destination.code !== replaced?.destination.code) return [];
    if (legs.some((leg) => leg.trainNumber === current.trainNumber && leg.journeyDate === current.journeyDate)) return [];
    const before = plan.legs[index - 1], after = plan.legs[index + replaces];
    const chain = [...(before?.destination.code === first.source.code ? [before] : []), ...legs, ...(after?.source.code === last.destination.code ? [after] : [])];
    const connections = calculateConnectionRisks({ ...plan, legs: chain }, thresholds, before ? { [before.id]: previousDelay } : {});
    return [{ ...option, connections, fits: connections.every((risk) => risk.level === "safe") }];
  }).sort((a, b) => Number(b.fits) - Number(a.fits) || reaches(a.legs[a.legs.length - 1])! - reaches(b.legs[b.legs.length - 1])! || boards(b.legs[0])! - boards(a.legs[0])!);
}

/** Trains that are not risky with this delay, earliest to reach the destination first. */
export function catchableAlternatives(trains: TrainSummary[], previousLeg: JourneyPlanLeg, date: string, delayMinutes: number, transferMinutes = defaultRiskThresholds.defaultTransferMinutes): AlternativeTrain[] {
  const thresholds = { ...defaultRiskThresholds, defaultTransferMinutes: transferMinutes };
  const arrives = ({ train }: AlternativeTrain) => absoluteTime(train.to.arrival, date, train.to.day) ?? Number.POSITIVE_INFINITY;
  return trains
    .map((train) => ({ train, risk: calculateCandidateRisk(previousLeg, train, thresholds, date, delayMinutes) }))
    .filter(({ risk }) => risk?.level === "safe")
    .sort((a, b) => { const x = arrives(a), y = arrives(b); return x === y ? 0 : x < y ? -1 : 1; });
}
