import { RailRadarProvider } from "@/lib/providers/railradar";
import { LokoPnrProvider } from "@/lib/providers/loko";
import type { LiveTrainStatusProvider, PnrProvider, StationSearchProvider, TrainSearchProvider } from "@/lib/providers/types";

type ProviderName = "railradar" | "loko";

function providerName(value: string | undefined, fallback: ProviderName): ProviderName {
  const name = value ?? fallback;
  if (name !== "railradar" && name !== "loko") throw new Error(`Unsupported provider: ${name}`);
  return name;
}

export function getTrainSearchProvider(): TrainSearchProvider {
  switch (providerName(process.env.TRAIN_SEARCH_PROVIDER, "railradar")) {
    case "railradar": return new RailRadarProvider();
    case "loko": throw new Error("Loko is configured for PNR lookups only");
  }
}

export function getPnrProvider(): PnrProvider {
  switch (providerName(process.env.PNR_PROVIDER, "loko")) {
    case "railradar": return new RailRadarProvider();
    case "loko": return new LokoPnrProvider();
  }
}

export function getStationSearchProvider(): StationSearchProvider {
  switch (providerName(process.env.STATION_SEARCH_PROVIDER, "loko")) {
    case "loko": return new LokoPnrProvider();
    case "railradar": throw new Error("RailRadar is not configured for station search");
  }
}

export function getLiveTrainStatusProvider(): LiveTrainStatusProvider {
  switch (providerName(process.env.TRAIN_STATUS_PROVIDER, "railradar")) {
    case "railradar": return new RailRadarProvider();
    case "loko": throw new Error("Loko live train status is not configured");
  }
}
