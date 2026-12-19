import type { ConnectionRisk, TrainSummary } from "@/lib/journey/types";

export type TrainCandidate = { train: TrainSummary; risk: ConnectionRisk | null };

/** Replaceable boundary for ranking connection options (for example, with an ML scorer later). */
export interface TrainRecommendationStrategy {
  rank(candidates: TrainCandidate[]): { ordered: TrainCandidate[]; suggestedTrainNumbers: string[] };
}

/** Simple schedule rules: prefer feasible connections with at least 60 scheduled minutes,
 * and among those suggest the soonest departure to avoid unnecessary waiting.
 */
export class ScheduleRulesRecommendationStrategy implements TrainRecommendationStrategy {
  rank(candidates: TrainCandidate[]) {
    const score = (candidate: TrainCandidate) => {
      const risk = candidate.risk;
      const usable = risk?.remainingBufferMinutes;
      const scheduled = risk?.scheduledBufferMinutes;
      const feasible = risk?.level !== "unknown" && usable !== null && usable !== undefined && usable > 0;
      const priority = feasible && scheduled !== null && scheduled !== undefined && scheduled >= 60;
      return { candidate, feasible, priority, scheduled: scheduled ?? Number.POSITIVE_INFINITY };
    };

    const ranked = candidates.map(score).sort((a, b) => {
      if (a.feasible !== b.feasible) return a.feasible ? -1 : 1;
      if (a.priority !== b.priority) return a.priority ? -1 : 1;
      if (a.feasible && b.feasible && a.scheduled !== b.scheduled) return a.scheduled - b.scheduled;
      return 0;
    });
    const ordered = ranked.map(({ candidate }) => candidate);
    const suggestedTrainNumbers = ranked
      .filter(({ feasible }) => feasible)
      .slice(0, 3)
      .map(({ candidate }) => candidate.train.number);

    return { ordered, suggestedTrainNumbers };
  }
}

export const trainRecommendationStrategy: TrainRecommendationStrategy = new ScheduleRulesRecommendationStrategy();
