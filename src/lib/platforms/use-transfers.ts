"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LegLive } from "@/lib/journey/live";
import type { JourneyPlan, TransferEstimate } from "@/lib/journey/types";
import { estimateTransfer } from "@/lib/platforms/transfer";

/** Time to change trains for each connection, keyed by the arriving leg. Uses the standard time until platforms are known. */
export function useTransfers(plan: JourneyPlan, live: Record<string, LegLive>): Record<string, TransferEstimate> {
  const requested = useRef(new Set<string>());
  const [platforms, setPlatforms] = useState<Record<string, string | null>>({});

  const load = useCallback(async (train: string, station: string) => {
    const key = `${train}|${station}`;
    if (!/^\d{4,5}$/.test(train) || !station || requested.current.has(key)) return;
    requested.current.add(key);
    let platform: string | null = null;
    try {
      const response = await fetch(`/api/platform?${new URLSearchParams({ train, station })}`);
      if (response.ok) platform = ((await response.json()) as { data: { platform: string | null } }).data.platform;
    } catch { /* unknown platform: the standard time is used */ }
    setPlatforms((current) => ({ ...current, [key]: platform }));
  }, []);

  useEffect(() => {
    plan.legs.slice(0, -1).forEach((leg, index) => {
      const next = plan.legs[index + 1];
      const station = leg.destination.code;
      if (!station || station !== next.source.code) return;
      void load(next.trainNumber, station);
      // The live report usually has the arrival platform already, so only look it up when it does not.
      if (live[leg.id] && !live[leg.id].platform) void load(leg.trainNumber, station);
    });
  }, [plan, live, load]);

  return useMemo(() => Object.fromEntries(plan.legs.slice(0, -1).map((leg, index) => {
    const next = plan.legs[index + 1], station = leg.destination.code;
    const arriving = live[leg.id]?.platform ?? platforms[`${leg.trainNumber}|${station}`];
    const departing = station === next.source.code ? platforms[`${next.trainNumber}|${station}`] : null;
    return [leg.id, estimateTransfer(station, arriving, departing)];
  })), [plan, live, platforms]);
}
