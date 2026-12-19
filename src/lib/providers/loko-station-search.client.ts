import type { Station } from "@/lib/journey/types";
import type { StationSearchProvider } from "@/lib/providers/types";

const BASE_URL = "https://lokox.devh.in/api/v1/search/station";

/** Loko enables CORS for interactive client searches; production server-side access requires permission. */
export class LokoStationSearchClient implements StationSearchProvider {
  async findStations(query: string, signal?: AbortSignal): Promise<Station[]> {
    const value = query.trim();
    if (value.length < 2) return [];

    const url = new URL(BASE_URL);
    url.searchParams.set("q", value);
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal,
      cache: "no-store",
    });

    if (!response.ok) {
      if (response.status === 429) throw new Error("Loko station search is rate limited. Wait a moment and retry.");
      throw new Error(`Loko station search returned HTTP ${response.status}.`);
    }

    const body: unknown = await response.json();
    if (!Array.isArray(body)) throw new Error("Loko returned an unexpected station response.");

    return body.slice(0, 5).flatMap((item): Station[] => {
      if (!item || typeof item !== "object") return [];
      const station = item as { code?: unknown; name?: unknown };
      if (typeof station.code !== "string" || typeof station.name !== "string") return [];
      return [{ code: station.code, name: station.name, city: null }];
    });
  }
}

export const lokoStationSearch = new LokoStationSearchClient();
