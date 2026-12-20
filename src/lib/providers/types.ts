import type { LiveTrainStatus } from "@/lib/journey/live";
import type { ImportedJourney, Station, TrainSummary } from "@/lib/journey/types";

export type ProviderErrorCode =
  | "CONFIGURATION_ERROR"
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "ACCESS_DENIED"
  | "RATE_LIMITED"
  | "UNAVAILABLE"
  | "UPSTREAM_ERROR";

export class RailwayProviderError extends Error {
  constructor(
    public readonly code: ProviderErrorCode,
    message: string,
    public readonly status = 502,
    public readonly traceId?: string,
  ) {
    super(message);
    this.name = "RailwayProviderError";
  }
}

export interface TrainSearchProvider {
  findTrains(from: string, to: string, date: string): Promise<TrainSummary[]>;
}

export interface PnrProvider {
  importPnr(pnr: string): Promise<ImportedJourney>;
}

export interface StationSearchProvider {
  findStations(query: string): Promise<Station[]>;
}

export interface LiveStatusProvider {
  /** startDate is the day the train leaves its origin; omit it to get the current run. */
  getLiveStatus(trainNumber: string, startDate?: string): Promise<LiveTrainStatus>;
}

export interface PlatformProvider {
  /** Usual platform at each station the train stops at, by station code. */
  getPlatforms(trainNumber: string): Promise<Record<string, string>>;
}

export type RoutePlannerRequest = { from: string; to: string; date: string; maxTransfers: 0 | 1 | 2; minTransferMinutes: number; maxItineraries: number };
export interface RoutePlannerProvider { planJourney(input: RoutePlannerRequest): Promise<unknown> }

export interface RailwayProvider extends TrainSearchProvider, PnrProvider {}

