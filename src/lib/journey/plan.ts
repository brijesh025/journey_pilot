import type { ImportedJourney, JourneyPlan, JourneyPlanLeg, Station, TrainSummary } from "@/lib/journey/types";

export function createJourneyPlan(mode: JourneyPlan["mode"]): JourneyPlan {
  return { id: globalThis.crypto.randomUUID(), mode, legs: [] };
}

export function legFromTrain(train: TrainSummary, journeyDate: string): JourneyPlanLeg {
  return { id: globalThis.crypto.randomUUID(), mode: "manual", journeyDate, trainNumber: train.number, trainName: train.name, source: { code: train.from.code, name: train.from.name, city: null }, destination: { code: train.to.code, name: train.to.name, city: null }, departure: train.from.departure, departurePlatform: train.from.departurePlatform, arrival: train.to.arrival, arrivalPlatform: train.to.arrivalPlatform, departureDay: train.from.day, arrivalDay: train.to.day, durationMinutes: train.durationMinutes, distanceKm: train.distanceKm, runDays: train.runDays, bookingStatus: null };
}

export function legFromImportedJourney(journey: ImportedJourney): JourneyPlanLeg {
  return { id: globalThis.crypto.randomUUID(), mode: "pnr", journeyDate: journey.journeyDate, trainNumber: journey.trainNumber, trainName: journey.trainName, source: journey.boardingPoint.code ? journey.boardingPoint : journey.source, destination: journey.reservationUpto.code ? journey.reservationUpto : journey.destination, departure: journey.departure ?? null, departurePlatform: journey.departurePlatform ?? null, arrival: journey.arrival ?? null, arrivalPlatform: journey.arrivalPlatform ?? null, departureDay: journey.departureDay ?? null, arrivalDay: journey.arrivalDay ?? null, durationMinutes: journey.durationMinutes ?? null, distanceKm: null, runDays: [], bookingStatus: journey.bookingStatus };
}

export function addLeg(plan: JourneyPlan, leg: JourneyPlanLeg): JourneyPlan { return { ...plan, legs: [...plan.legs, leg] }; }
export function replaceLeg(plan: JourneyPlan, index: number, leg: JourneyPlanLeg): JourneyPlan {
  const legs = plan.mode === "manual" ? plan.legs.slice(0, index) : plan.legs.filter((_, itemIndex) => itemIndex !== index);
  return plan.mode === "manual" ? { ...plan, legs: [...legs, leg] } : { ...plan, legs };
}
/** Puts other trains in place of some legs and keeps the rest of the journey. */
export function swapLegs(plan: JourneyPlan, index: number, count: number, legs: JourneyPlanLeg[]): JourneyPlan {
  return { ...plan, legs: [...plan.legs.slice(0, index), ...legs, ...plan.legs.slice(index + count)] };
}
export function removeLeg(plan: JourneyPlan, index: number): JourneyPlan {
  return plan.mode === "manual" ? { ...plan, legs: plan.legs.slice(0, index) } : { ...plan, legs: plan.legs.filter((_, itemIndex) => itemIndex !== index) };
}
export function nextBoardingStation(plan: JourneyPlan): Station | null { return plan.legs.at(-1)?.destination ?? null; }
