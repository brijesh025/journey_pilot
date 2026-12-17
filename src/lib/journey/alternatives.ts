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
  if (!nextLeg || !risk.interchange.code || !nextLeg.destination.code || !nextLeg.journeyDate) return null;

  return {
    from: risk.interchange.code,
    to: nextLeg.destination.code,
    date: nextLeg.journeyDate,
  };
}

export function isSameService(train: TrainSummary, leg: JourneyPlanLeg): boolean {
  return train.number === leg.trainNumber && train.from.departure === leg.departure;
}
