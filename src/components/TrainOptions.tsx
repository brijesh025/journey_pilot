"use client";

import { useState } from "react";
import { ChangeNote, TrainName, TrainRun } from "@/components/TrainRun";
import { reaches, type CheckedOption, type LegOption } from "@/lib/journey/alternatives";
import { formatSpan } from "@/lib/journey/duration";
import type { ConnectionRisk } from "@/lib/journey/types";
import { timeLeft } from "@/lib/journey/verdict";

/** Search results for one leg. `widened` means next-day trains and routes with changes were searched too. */
export type OptionsState = { loading: boolean; error: string; options: LegOption[]; widened: boolean };

/** Why the list opened by itself: the train has a service notice, or the connection to it is risky. */
export type OptionsReason = "disrupted" | "risky" | null;

const FIRST_SHOWN = 3;
const MOST_SHOWN = 10;

function comparedWithPlan(option: CheckedOption, planned: number | null) {
  const arrival = reaches(option.legs[option.legs.length - 1]);
  if (arrival === null || planned === null) return "";
  const difference = arrival - planned;
  return difference === 0 ? "Arrives at the same time as your plan" : `Arrives ${formatSpan(Math.abs(difference))} ${difference > 0 ? "later" : "earlier"} than your plan`;
}

/** Time to change trains at one station, and whether it is enough. */
export function ConnectionNote({ risk }: { risk: ConnectionRisk }) {
  const left = timeLeft(risk), place = risk.interchange.name || risk.interchange.code, safe = risk.level === "safe";
  return <p className="flex items-start gap-2 text-sm leading-5 text-slate-300">
    <span aria-hidden="true" className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-black ${safe ? "bg-emerald-400/15 text-emerald-300" : "bg-rose-400/15 text-rose-300"}`}>{safe ? "✓" : left === null ? "?" : "!"}</span>
    <span>{left === null ? <>Can&apos;t check the change at {place}</> : left <= 0 ? <><strong className="text-rose-300">Misses the connection</strong> at {place}</> : <><strong className={safe ? "text-white" : "text-rose-300"}>{formatSpan(left)}</strong> to change at {place}{safe ? "" : ", which is tight"}</>}</span>
  </p>;
}

function OptionRow({ option, planned, onUse }: { option: CheckedOption; planned: number | null; onUse: () => void }) {
  const { legs } = option;
  const compared = comparedWithPlan(option, planned);
  // Changes between the option's own trains are shown between them.
  const outside = option.connections.filter((risk) => !(legs.some((leg) => leg.id === risk.fromLegId) && legs.some((leg) => leg.id === risk.toLegId)));
  return <li className="py-5 first:pt-1">
    {legs.map((leg, index) => <div key={leg.id}>
      {index > 0 && <ChangeNote from={legs[index - 1]} to={leg} />}
      <TrainName number={leg.trainNumber} name={leg.trainName} />
      <div className="mt-3"><TrainRun leg={leg} /></div>
    </div>)}
    <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
      <div className="space-y-1.5">
        {compared && <p className="text-sm font-semibold text-slate-200">{compared}</p>}
        {outside.map((risk) => <ConnectionNote key={`${risk.fromLegId}-${risk.toLegId}`} risk={risk} />)}
      </div>
      <button type="button" className="button w-full sm:w-auto" aria-label={`Use ${legs.map((leg) => leg.trainNumber).join(" and ")}`} onClick={onUse}>{legs.length > 1 ? "Use this route" : "Use this train"}</button>
    </div>
  </li>;
}

export type OptionListProps = { booked: boolean; state?: OptionsState; options: CheckedOption[]; planned: (option: CheckedOption) => number | null; onUse: (option: LegOption) => void; onRetry: () => void };

/** The trains to pick from. Choosing one keeps the rest of the journey. */
export function OptionList({ booked, state, options: found, planned, onUse, onRetry }: OptionListProps) {
  const [showAll, setShowAll] = useState(false);
  // Best first, so the cut only drops the least useful ones.
  const options = found.slice(0, MOST_SHOWN);
  const fitting = options.filter((option) => option.fits), risky = options.filter((option) => !option.fits);
  const shown = showAll ? options : fitting.slice(0, FIRST_SHOWN);
  const hidden = options.length - shown.length;
  // Until the wider search has run, "nothing fits" is not a final answer.
  if (!state || state.loading || (!fitting.length && !state.widened)) return <p className="text-sm text-slate-400">Finding other trains…</p>;

  return <>
    {booked && options.length > 0 && <p className="text-xs text-amber-300">This train is booked. Changing it here does not change your ticket.</p>}
    {shown.length > 0 && <ul className="divide-y divide-slate-800">{shown.map((option) => <OptionRow key={option.legs.map((item) => item.id).join("|")} option={option} planned={planned(option)} onUse={() => onUse(option)} />)}</ul>}
    {fitting.length === 0 && <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-400"><span>{state.error || (risky.length ? "No other train leaves enough time for your connections." : "No other trains were found for this date.")}</span><button type="button" className="font-semibold text-cyan-300 underline" onClick={onRetry}>Search again</button></div>}
    {(hidden > 0 || showAll) && options.length > 0 && <button type="button" className="text-sm font-semibold text-cyan-300 underline" onClick={() => setShowAll((value) => !value)}>{showAll ? "Show fewer" : fitting.length > shown.length ? `Show ${hidden} more` : `Show ${hidden} with a risky connection`}</button>}
    {shown.length > 0 && <p className="text-xs leading-5 text-slate-500">From the timetable. Check live status, seats and ticket rules before boarding.</p>}
  </>;
}

/** Other trains for one leg, shown inside that train's card. */
export function TrainOptions({ trainNumber, reason, open, onToggle, list }: { trainNumber: string; reason: OptionsReason; open: boolean; onToggle: () => void; list: OptionListProps }) {
  const title = reason === "disrupted" ? `${trainNumber} has a service notice. You could take:` : reason === "risky" ? `You may miss ${trainNumber}. You could take:` : `Other trains instead of ${trainNumber}`;
  return <div className="mt-4 border-t border-slate-800 pt-4">
    <button type="button" className="connection-alternatives-button inline-flex rounded-lg border border-blue-300/35 bg-blue-500/15 px-3 py-2 text-sm font-semibold text-blue-200 transition hover:border-blue-300/60 hover:bg-blue-500/25" aria-expanded={open} onClick={onToggle}>{open ? "Hide other trains" : "Show other trains"}</button>
    {open && <div className="mt-4 space-y-3" aria-live="polite">
      <p className="text-base font-bold text-white">{title}</p>
      <OptionList {...list} />
    </div>}
  </div>;
}
