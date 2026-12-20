import { absoluteTime, calculateCandidateRisk, arrivalDate, defaultRiskThresholds } from "@/lib/journey/risk";
import type { ConnectionRisk, JourneyPlan, JourneyPlanLeg, TrainSummary } from "@/lib/journey/types";

export type AlternativeSearch = {
  from: string;
  to: string;
  date: string;
};

export type AlternativeTrain = {
  train: TrainSummary;
  risk: ConnectionRisk | null;
};

export function connectionKey(risk: ConnectionRisk): string {
  return `${risk.fromLegId}-${risk.toLegId}`;
}

export function getAlternativeSearch(plan: JourneyPlan, risk: ConnectionRisk): AlternativeSearch | null {
  const nextLeg = plan.legs.find((leg) => leg.id === risk.toLegId);
  const previousLeg = plan.legs.find((leg) => leg.id === risk.fromLegId);
  if (!nextLeg || !risk.interchange.code || !nextLeg.destination.code || !nextLeg.journeyDate) return null;

  // Never search a day that is already over by the time the previous train arrives.
  const arrives = previousLeg ? arrivalDate(previousLeg, risk.delayMinutes) : null;
  return {
    from: risk.interchange.code,
    to: nextLeg.destination.code,
    date: arrives && arrives > nextLeg.journeyDate ? arrives : nextLeg.journeyDate,
  };
}

/** Trains that are not risky with this delay, earliest to reach the destination first. */
export function catchableAlternatives(trains: TrainSummary[], previousLeg: JourneyPlanLeg, date: string, delayMinutes: number, transferMinutes = defaultRiskThresholds.defaultTransferMinutes): AlternativeTrain[] {
  const thresholds = { ...defaultRiskThresholds, defaultTransferMinutes: transferMinutes };
  const reaches = ({ train }: AlternativeTrain) => absoluteTime(train.to.arrival, date, train.to.day) ?? Number.POSITIVE_INFINITY;
  return trains
    .map((train) => ({ train, risk: calculateCandidateRisk(previousLeg, train, thresholds, date, delayMinutes) }))
    .filter(({ risk }) => risk?.level === "safe")
    .sort((a, b) => { const x = reaches(a), y = reaches(b); return x === y ? 0 : x < y ? -1 : 1; });
}

export function isSameService(train: TrainSummary, leg: JourneyPlanLeg): boolean {
  return train.number === leg.trainNumber && train.from.departure === leg.departure;
}
