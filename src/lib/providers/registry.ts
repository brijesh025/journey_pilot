import { RailRadarProvider } from "@/lib/providers/railradar";
import { LokoPnrProvider } from "@/lib/providers/loko";
import type { LiveStatusProvider, PlatformProvider, PnrProvider, StationSearchProvider, TrainSearchProvider } from "@/lib/providers/types";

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

export function getLiveStatusProvider(): LiveStatusProvider { return new RailRadarProvider(); }

export function getPlatformProvider(): PlatformProvider { return new RailRadarProvider(); }

export function getPnrProvider(): PnrProvider {
  switch (providerName(process.env.PNR_PROVIDER, "loko")) {
    case "railradar": return new RailRadarProvider();
    case "loko": return new LokoPnrProvider();
  }
}

/** Loko can refuse requests from a deployed server, so a failed or empty search is tried again elsewhere. */
function withFallback(first: StationSearchProvider, second: StationSearchProvider): StationSearchProvider {
  return {
    async findStations(query) {
      const stations = await first.findStations(query).catch(() => []);
      return stations.length ? stations : second.findStations(query);
    },
  };
}

export function getStationSearchProvider(): StationSearchProvider {
  switch (providerName(process.env.STATION_SEARCH_PROVIDER, "loko")) {
    case "loko": return withFallback(new LokoPnrProvider(), new RailRadarProvider());
    case "railradar": return new RailRadarProvider();
  }
}

