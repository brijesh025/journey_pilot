import { defaultRiskThresholds } from "@/lib/journey/risk";
import type { TransferEstimate } from "@/lib/journey/types";
import { stationMap, type PlatformIsland } from "@/lib/platforms/station-map";

/**
 * Our own estimates, not timed measurements. Change them here.
 * Getting off and walking along the platform; stairs or lift to a bridge and down again; a slow pace with luggage.
 */
export const transferSettings = {
  samePlatformMinutes: 5,
  stairsMinutes: 3,
  metresPerMinute: 50,
  shortestBridgeMinutes: 10,
  longestMinutes: 20,
};

/** "Platform 04" and "4" are the same platform. Anything that is not a plain platform number is unknown. */
export function normalizePlatform(value: unknown): string | null {
  const match = /^0*([1-9]\d?[A-Z]?)$/.exec(String(value ?? "").toUpperCase().replace(/PLATFORM|PF/g, "").trim());
  return match ? match[1] : null;
}

const islandOf = (station: string, platform: string): PlatformIsland | undefined => stationMap[station]?.find((island) => island.platforms.includes(platform));

function minutesBetween(a: PlatformIsland, b: PlatformIsland): number {
  if (a === b) return transferSettings.samePlatformMinutes;
  // People walk along the platform to a bridge and then across it, not in a straight line.
  const metres = Math.abs(a.across - b.across) + Math.abs(a.along - b.along);
  const minutes = transferSettings.samePlatformMinutes + transferSettings.stairsMinutes + Math.ceil(metres / transferSettings.metresPerMinute);
  return Math.min(transferSettings.longestMinutes, Math.max(transferSettings.shortestBridgeMinutes, minutes));
}

/** Time to change trains for these platforms, or the standard allowance when they or the station layout are not known. */
export function estimateTransfer(station: string, fromPlatform: unknown, toPlatform: unknown): TransferEstimate {
  const standard = defaultRiskThresholds.defaultTransferMinutes;
  const from = normalizePlatform(fromPlatform), to = normalizePlatform(toPlatform);
  const fromIsland = from ? islandOf(station, from) : undefined;
  // We do not know the platforms of suggested trains, so they get the farthest platform and never less than standard.
  const farthestMinutes = fromIsland ? Math.max(standard, ...stationMap[station].map((island) => minutesBetween(fromIsland, island))) : standard;
  if (!from || !to) return { minutes: standard, from, to, basis: "standard", farthestMinutes };
  if (from === to) return { minutes: transferSettings.samePlatformMinutes, from, to, basis: "platforms", farthestMinutes };
  const toIsland = islandOf(station, to);
  if (!fromIsland || !toIsland) return { minutes: standard, from, to, basis: "standard", farthestMinutes };
  return { minutes: minutesBetween(fromIsland, toIsland), from, to, basis: "platforms", farthestMinutes };
}
