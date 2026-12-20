"use client";

import { useState } from "react";
import { formatMoment, formatSpan } from "@/components/journey-format";
import { reaches, type CheckedOption, type LegOption } from "@/lib/journey/alternatives";
import { absoluteTime } from "@/lib/journey/risk";
import type { ConnectionRisk, JourneyPlanLeg, TrainSummary } from "@/lib/journey/types";
import { timeLeft } from "@/lib/journey/verdict";

/** Search results for one leg. `trains` is the plain list used by the what-if simulator. */
export type OptionsState = { loading: boolean; loaded: boolean; error: string; options: LegOption[]; trains: TrainSummary[]; date: string };

/** Why the list opened by itself: the train has a service notice, or the connection to it is risky. */
export type OptionsReason = "disrupted" | "risky" | null;

const FIRST_SHOWN = 3;
const MOST_SHOWN = 10;

function comparedWithPlan(option: CheckedOption, planned: number | null) {
  const arrival = reaches(option.legs[option.legs.length - 1]);
  if (arrival === null || planned === null) return "";
  const difference = arrival - planned;
  return difference === 0 ? "Same arrival time as now" : `Arrives ${formatSpan(Math.abs(difference))} ${difference > 0 ? "later" : "earlier"} than now`;
}

function ConnectionNote({ risk }: { risk: ConnectionRisk }) {
  const left = timeLeft(risk), place = risk.interchange.name || risk.interchange.code;
  const text = left === null ? `Can't check the change at ${place}` : left <= 0 ? `Misses the connection at ${place}` : `${formatSpan(left)} to change at ${place}`;
  return <span className={`risk-pill ${risk.level === "safe" ? "risk-safe" : "risk-at-risk"}`}>{text}</span>;
}

function OptionCard({ option, planned, onUse }: { option: CheckedOption; planned: number | null; onUse: () => void }) {
  const compared = comparedWithPlan(option, planned);
  return <li className="rounded-xl border border-slate-700 bg-slate-950/55 p-3">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1 space-y-3">
        {option.legs.map((leg) => <div key={leg.id}>
          <p className="font-bold text-white">{leg.trainNumber} <span className="font-medium text-slate-400">· {leg.trainName}</span></p>
          <p className="mt-1 text-sm text-slate-300">Leaves {leg.source.name || leg.source.code} {formatMoment(absoluteTime(leg.departure, leg.journeyDate, leg.departureDay))}</p>
          <p className="text-sm text-slate-300">Reaches {leg.destination.name || leg.destination.code} {formatMoment(reaches(leg))}</p>
        </div>)}
      </div>
      <button type="button" className="button shrink-0 px-4 py-2 text-xs" onClick={onUse}>{option.legs.length > 1 ? "Use this route" : "Use this train"}</button>
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {compared && <span className="text-xs text-slate-400">{compared}</span>}
      {option.connections.map((risk) => <ConnectionNote key={`${risk.fromLegId}-${risk.toLegId}`} risk={risk} />)}
    </div>
  </li>;
}

/** Other trains for one leg, shown inside that train's card. Choosing one keeps the rest of the journey. */
export function TrainOptions({ leg, state, options: found, planned, reason, open, onToggle, onUse, onRetry }: { leg: JourneyPlanLeg; state?: OptionsState; options: CheckedOption[]; planned: (option: CheckedOption) => number | null; reason: OptionsReason; open: boolean; onToggle: () => void; onUse: (option: LegOption) => void; onRetry: () => void }) {
  const [showAll, setShowAll] = useState(false);
  // Best first, so the cut only drops the least useful ones.
  const options = found.slice(0, MOST_SHOWN);
  const fitting = options.filter((option) => option.fits), risky = options.filter((option) => !option.fits);
  const shown = showAll ? options : fitting.slice(0, FIRST_SHOWN);
  const hidden = options.length - shown.length;
  const loading = !state || state.loading;
  const title = reason === "disrupted" ? `${leg.trainNumber} has a service notice. You could take:` : reason === "risky" ? `You may miss ${leg.trainNumber}. You could take:` : `Other trains instead of ${leg.trainNumber}`;

  return <div className="mt-4 border-t border-slate-800 pt-4">
    <button type="button" className="connection-alternatives-button inline-flex rounded-lg border border-blue-300/35 bg-blue-500/15 px-3 py-2 text-xs font-semibold text-blue-200 transition hover:border-blue-300/60 hover:bg-blue-500/25" aria-expanded={open} onClick={onToggle}>{open ? "Hide other trains" : "Show other trains"}</button>
    {open && <div className="mt-4 space-y-3" aria-live="polite">
      <p className="text-sm font-bold text-white">{title}</p>
      {loading ? <p className="text-xs text-slate-400">Finding other trains…</p> : <>
        {leg.mode === "pnr" && options.length > 0 && <p className="text-xs text-amber-300">This train is booked. Changing it here does not change your ticket.</p>}
        {shown.length > 0 && <ul className="space-y-2">{shown.map((option) => <OptionCard key={option.legs.map((item) => item.id).join("|")} option={option} planned={planned(option)} onUse={() => onUse(option)} />)}</ul>}
        {fitting.length === 0 && <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400"><span>{state.error || (risky.length ? "No other train leaves enough time for your connections." : "No other trains were found for this date.")}</span><button type="button" className="font-semibold text-cyan-300 underline" onClick={onRetry}>Search again</button></div>}
        {(hidden > 0 || showAll) && options.length > 0 && <button type="button" className="text-xs font-semibold text-cyan-300 underline" onClick={() => setShowAll((value) => !value)}>{showAll ? "Show fewer" : fitting.length > shown.length ? `Show ${hidden} more` : `Show ${hidden} with a risky connection`}</button>}
        {shown.length > 0 && <p className="text-[11px] text-slate-500">From the timetable. Check live status, seats and ticket rules before boarding.</p>}
      </>}
    </div>}
  </div>;
}
