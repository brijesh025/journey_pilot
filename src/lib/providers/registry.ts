import { RailRadarProvider } from "@/lib/providers/railradar";
import type { RailwayProvider } from "@/lib/providers/types";

export function getRailwayProvider(): RailwayProvider {
  const provider = process.env.RAILWAY_PROVIDER ?? "railradar";
  if (provider !== "railradar") throw new Error(`Unsupported railway provider: ${provider}`);
  return new RailRadarProvider();
}
