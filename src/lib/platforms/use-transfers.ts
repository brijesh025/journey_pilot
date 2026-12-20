"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LegLive } from "@/lib/journey/live";
import type { JourneyPlan, TransferEstimate } from "@/lib/journey/types";
import { estimateTransfer, normalizePlatform } from "@/lib/platforms/transfer";

/** Expected platforms for one leg. Undefined while loading, null when not known. */
export type LegPlatforms = { departure?: string | null; arrival?: string | null };

/**
 * Expected platforms for every leg, and the time to change trains for each connection, keyed by the arriving leg.
 * Uses the standard changing time until platforms are known.
 */
export function usePlatforms(plan: JourneyPlan, live: Record<string, LegLive>): { platforms: Record<string, LegPlatforms>; transfers: Record<string, TransferEstimate> } {
  const requested = useRef(new Set<string>());
  const [found, setFound] = useState<Record<string, string | null>>({});

  const load = useCallback(async (train: string, station: string) => {
    const key = `${train}|${station}`;
    if (requested.current.has(key)) return;
    requested.current.add(key);
    let platform: string | null = null;
    try {
      const response = await fetch(`/api/platform?${new URLSearchParams({ train, station })}`);
      if (response.ok) platform = ((await response.json()) as { data: { platform: string | null } }).data.platform;
    } catch { /* unknown platform: the standard time is used */ }
    setFound((current) => ({ ...current, [key]: platform }));
  }, []);

  // The server keeps each train's platforms for a day, so both stations normally cost one provider call.
  useEffect(() => {
    plan.legs.forEach((leg) => {
      void load(leg.trainNumber, leg.source.code);
      void load(leg.trainNumber, leg.destination.code);
    });
  }, [plan, load]);

  return useMemo(() => {
    const lookup = (train: string, station: string, known?: string | null) => {
      const value = known || found[`${train}|${station}`];
      return value === undefined ? undefined : normalizePlatform(value);
    };
    const platforms = Object.fromEntries(plan.legs.map((leg) => [leg.id, {
      departure: lookup(leg.trainNumber, leg.source.code, leg.departurePlatform),
      arrival: lookup(leg.trainNumber, leg.destination.code, live[leg.id]?.platform ?? leg.arrivalPlatform),
    }]));
    const transfers = Object.fromEntries(plan.legs.slice(0, -1).map((leg, index) => {
      const next = plan.legs[index + 1], station = leg.destination.code;
      const departing = station === next.source.code ? platforms[next.id].departure : null;
      return [leg.id, estimateTransfer(station, platforms[leg.id].arrival, departing)];
    }));
    return { platforms, transfers };
  }, [plan, live, found]);
}
