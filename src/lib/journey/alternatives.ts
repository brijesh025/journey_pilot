import { calculateCandidateRisk, arrivalDate, defaultRiskThresholds } from "@/lib/journey/risk";
import { trainRecommendationStrategy } from "@/lib/journey/recommendations";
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

/** Trains that can still be caught with this delay, best option first. */
export function catchableAlternatives(trains: TrainSummary[], previousLeg: JourneyPlanLeg, date: string, delayMinutes: number): AlternativeTrain[] {
  const scored = trains.map((train) => ({ train, risk: calculateCandidateRisk(previousLeg, train, defaultRiskThresholds, date, delayMinutes) }));
  return trainRecommendationStrategy.rank(scored).ordered.filter(({ risk }) => risk?.level !== "at-risk");
}

export function isSameService(train: TrainSummary, leg: JourneyPlanLeg): boolean {
  return train.number === leg.trainNumber && train.from.departure === leg.departure;
}
