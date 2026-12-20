import type { PlatformProvider } from "@/lib/providers/types";

const SUCCESS_MS = 24 * 60 * 60_000;
const FAILURE_MS = 15 * 60_000;
const MAX_ENTRIES = 500;

// Usual platforms rarely change and the monthly quota is small, so one answer per train is reused for a day.
const cache = new Map<string, { expires: number; result: Promise<Record<string, string>> }>();

export function clearPlatformCache() { cache.clear(); }

/** The platform a train is expected to use at a station, or null when it is not known. Never throws. */
export async function getExpectedPlatform(provider: PlatformProvider, train: string, station: string, now = Date.now()): Promise<string | null> {
  let hit = cache.get(train);
  if (!hit || hit.expires <= now) {
    if (cache.size >= MAX_ENTRIES) cache.clear();
    const entry = { expires: now + SUCCESS_MS, result: provider.getPlatforms(train).catch(() => { entry.expires = now + FAILURE_MS; return {}; }) };
    cache.set(train, entry);
    hit = entry;
  }
  return (await hit.result)[station] ?? null;
}
