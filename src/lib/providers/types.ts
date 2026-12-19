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

export type LiveTrainStatus = {
  trainNumber: string;
  journeyDate: string | null;
  status: "running" | "not-started" | "completed" | "cancelled" | "unknown";
  delayMinutes: number | null;
  dataUpdatedAt: string | null;
  isLive: boolean;
};

export interface LiveTrainStatusProvider {
  getLiveTrainStatus(trainNumber: string, journeyDate?: string): Promise<LiveTrainStatus>;
}

export interface RailwayProvider extends TrainSearchProvider, PnrProvider {}

export type ProviderHealth = {
  provider: string;
  available: boolean;
  lastError?: string;
};

