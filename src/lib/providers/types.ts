import type {
  ImportedJourney,
  TrainSummary,
} from "@/lib/journey/types";

export type ProviderErrorCode =
  | "CONFIGURATION_ERROR"
  | "INVALID_INPUT"
  | "NOT_FOUND"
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

export interface RailwayProvider {
  findTrains(from: string, to: string, date: string): Promise<TrainSummary[]>;
  importPnr(pnr: string): Promise<ImportedJourney>;
}

export type ProviderHealth = {
  provider: string;
  available: boolean;
  lastError?: string;
};

