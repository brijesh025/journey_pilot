"use client";

import { catchableAlternatives, type AlternativeTrain } from "@/lib/journey/alternatives";
import { calculateLiveConnectionRisks, type LegLive } from "@/lib/journey/live";
import { absoluteTime, defaultRiskThresholds } from "@/lib/journey/risk";
import type { ConnectionRisk, JourneyPlanLeg, TransferEstimate } from "@/lib/journey/types";
import { explainVerdict, minimumTimeLeft, timeLeft, verdictOf, type Verdict } from "@/lib/journey/verdict";

type TrainsState = { loading: boolean; loaded: boolean; error: string; options: AlternativeTrain[]; date?: string };

const MAX_SUGGESTIONS = 3;
const SLIDER_MAX = 240;
const STANDARD_TRANSFER = defaultRiskThresholds.defaultTransferMinutes;

const verdictText: Record<Verdict, string> = { risky: "Risky connection", "not-risky": "Not risky", unconfirmed: "Can't confirm" };
const verdictTone: Record<Verdict, { card: string; text: string; icon: string }> = {
  risky: { card: "border-rose-400/35 bg-rose-400/5", text: "text-rose-300", icon: "!" },
  "not-risky": { card: "border-emerald-400/25 bg-emerald-400/5", text: "text-emerald-300", icon: "✓" },
  unconfirmed: { card: "border-slate-700 bg-slate-950/35", text: "text-slate-300", icon: "?" },
};

/** Formats the timetable-style minutes used by the risk rules, which are already in Indian time. */
function formatMoment(minutes: number | null) {
  if (minutes === null) return "Time unavailable";
  return new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }).format(new Date(minutes * 60_000));
}

function formatDay(date: string) {
  return formatMoment(absoluteTime("00:00", date, 0)).split(",").slice(0, 2).join(",");
}

function formatSpan(minutes: number) {
  const absoluteMinutes = Math.abs(minutes);
  const hours = Math.floor(absoluteMinutes / 60);
  const remaining = absoluteMinutes % 60;
  return `${minutes < 0 ? "−" : ""}${hours}h ${remaining}m`;
}

function StatusLabel({ live, loading }: { live?: LegLive; loading: boolean }) {
  const label = loading ? "Checking live status" : live?.source === "live" ? "Live" : live?.source === "disrupted" ? "Service notice" : "Timetable only";
  const tone = live?.source === "live" ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300" : live?.source === "disrupted" ? "border-rose-400/30 bg-rose-400/10 text-rose-300" : "border-slate-600 bg-slate-800/60 text-slate-300";
  return <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${tone}`}>{label}</span>;
}

function TrainSuggestions({ title, state, fromLeg, toLeg, risk: connection, onRetry }: { title: string; state: TrainsState; fromLeg: JourneyPlanLeg; toLeg: JourneyPlanLeg; risk: ConnectionRisk; onRetry: () => void }) {
  const date = state.date ?? toLeg.journeyDate;
  // Their platforms are not looked up, so allow enough time to reach the farthest one.
  const changeMinutes = connection.transfer?.farthestMinutes ?? STANDARD_TRANSFER;
  const options = catchableAlternatives(state.options.map(({ train }) => train), fromLeg, date, connection.delayMinutes, changeMinutes).slice(0, MAX_SUGGESTIONS);
  const planned = absoluteTime(toLeg.arrival, toLeg.journeyDate, toLeg.arrivalDay);
  const message = options.length ? "" : state.options.length ? `None of the trains found for ${formatDay(date)} leave at least ${formatSpan(minimumTimeLeft({ ...defaultRiskThresholds, defaultTransferMinutes: changeMinutes }))} for this change.` : state.error;

  return <div className="mt-3 space-y-2">
    <p className="text-xs font-bold uppercase tracking-[0.16em] text-cyan-300">{title}</p>
    {options.length > 0 && <p className="text-xs text-slate-500">Not risky, earliest to reach {toLeg.destination.name || toLeg.destination.code} first.</p>}
    {options.map(({ train, risk }) => {
      const arrival = absoluteTime(train.to.arrival, date, train.to.day);
      const difference = arrival === null || planned === null ? null : arrival - planned;
      const compared = difference === null ? "" : difference === 0 ? "Same arrival time as your planned train" : `${formatSpan(Math.abs(difference))} ${difference > 0 ? "later" : "earlier"} than your planned train`;
      const left = risk && timeLeft(risk);
      return <div key={`${train.number}-${train.from.departure}`} className="rounded-xl border border-slate-700 bg-slate-950/55 p-3">
        <div className="flex flex-wrap items-start justify-between gap-2"><p className="font-bold text-white">{train.number} <span className="font-medium text-slate-400">· {train.name}</span></p><span className="risk-pill risk-safe">{left === null ? verdictText["not-risky"] : `${formatSpan(left)} to change`}</span></div>
        <p className="mt-1 text-sm text-slate-300">Leaves {formatMoment(absoluteTime(train.from.departure, date, train.from.day))}</p>
        <p className="text-sm text-slate-300">Reaches {formatMoment(arrival)}</p>
        {compared && <p className="mt-1 text-xs text-slate-400">{compared}</p>}
      </div>;
    })}
    {options.length > 0 && <p className="text-[11px] text-slate-500">Suggestions only. Check seats and ticket rules before boarding.</p>}
    {message && <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400"><span>{message}</span><button type="button" className="font-semibold text-cyan-300 underline" onClick={onRetry}>Search again</button></div>}
  </div>;
}

function Simulator({ fromLeg, toLeg, transfer, delay, startDelay, trains, onSimulate, onShowTrains, onRetry }: { fromLeg: JourneyPlanLeg; toLeg: JourneyPlanLeg; transfer?: TransferEstimate; delay?: number; startDelay: number; trains?: TrainsState; onSimulate: (minutes: number | null) => void; onShowTrains: () => void; onRetry: () => void }) {
  const [result] = delay === undefined ? [] : calculateLiveConnectionRisks({ id: "simulation", mode: "manual", legs: [fromLeg, toLeg] }, {}, { [fromLeg.id]: delay }, transfer && { [fromLeg.id]: transfer });
  const verdict = result && verdictOf(result);
  const value = delay ?? startDelay;
  return <details className="mt-4 rounded-xl border border-slate-700/70 bg-slate-950/35">
    <summary className="cursor-pointer p-3 text-sm font-semibold text-slate-300">Try a what-if delay</summary>
    <div className="border-t border-slate-800 p-3">
      <p className="text-xs leading-5 text-slate-400">For exploring only. This does not change the result above.</p>
      <label className="mt-3 block text-xs font-semibold text-slate-400">What if {fromLeg.trainNumber} is late? <strong className="text-slate-200">{formatSpan(value)}</strong><input type="range" min={0} max={SLIDER_MAX} step={1} value={value} onChange={(event) => onSimulate(Number(event.target.value))} className="mt-2 w-full accent-violet-400" /></label>
      {result && verdict && <div className="mt-3">
        <p className="text-sm leading-6 text-slate-300" aria-live="polite"><strong className={verdictTone[verdict].text}>Simulation: {verdictText[verdict]}.</strong> {explainVerdict(result, fromLeg.trainNumber, "simulation")}</p>
        {verdict === "risky" && (trains?.loaded
          ? <TrainSuggestions title="Trains for this what-if delay" state={trains} fromLeg={fromLeg} toLeg={toLeg} risk={result} onRetry={onRetry} />
          : <button type="button" className="button-secondary mt-2" onClick={onShowTrains} disabled={trains?.loading}>{trains?.loading ? "Finding trains…" : "Show trains for this delay"}</button>)}
        <button type="button" className="button-secondary mt-3" onClick={() => onSimulate(null)}>Reset simulation</button>
      </div>}
    </div>
  </details>;
}

/** `risk` is always the real one (live data or timetable). Only the simulator at the bottom uses `simulatedDelay`. */
export function ConnectionBlock({ fromLeg, toLeg, risk, live, liveLoading, simulatedDelay, onRefreshLive, onSimulate, alternativeState, onShowAlternatives, onRetryAlternatives }: { fromLeg: JourneyPlanLeg; toLeg: JourneyPlanLeg; risk?: ConnectionRisk; live?: LegLive; liveLoading: boolean; simulatedDelay?: number; onRefreshLive: () => void; onSimulate: (minutes: number | null) => void; alternativeState?: TrainsState; onShowAlternatives: () => void; onRetryAlternatives: () => void }) {
  if (!risk) return null;
  const checking = liveLoading && !live;
  const verdict = verdictOf(risk);
  const tone = verdictTone[checking ? "unconfirmed" : verdict];
  const arrival = absoluteTime(fromLeg.arrival, fromLeg.journeyDate, fromLeg.arrivalDay);
  const departure = absoluteTime(toLeg.departure, toLeg.journeyDate, toLeg.departureDay);
  const updated = live?.updatedAt ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(live.updatedAt)) : null;
  // With a cancellation notice or missing times we cannot promise that any later train can be caught.
  const showTrains = !checking && verdict !== "unconfirmed";

  return <div className="relative ml-8 border-l border-dashed border-slate-700 py-4 pl-6 sm:ml-10 sm:pl-8"><div className={`rounded-2xl border p-4 ${tone.card}`}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">Transfer at</p><p className="mt-1 font-bold text-white">{risk.interchange.name || risk.interchange.code} <span className="font-normal text-slate-500">({risk.interchange.code})</span></p></div>
      <StatusLabel live={live} loading={liveLoading} />
    </div>

    <div className="mt-4" aria-live="polite">
      <p className={`flex items-center gap-2 text-2xl font-bold ${tone.text}`}><span aria-hidden="true">{checking ? "…" : tone.icon}</span>{checking ? "Checking this connection" : verdictText[verdict]}</p>
      <p className="mt-2 text-sm leading-6 text-slate-200">{checking ? `Checking where ${fromLeg.trainNumber} is now.` : explainVerdict(risk, fromLeg.trainNumber, live?.source ?? "timetable")}</p>
    </div>

    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      <div className="rounded-xl border border-slate-700/70 bg-slate-950/35 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Arrive on</p><p className="mt-1 text-sm font-bold text-white">{fromLeg.trainNumber} · {fromLeg.trainName}</p><p className="mt-1 text-sm text-slate-300">{formatMoment(arrival)}</p>{arrival !== null && risk.delayMinutes > 0 && <p className="mt-1 text-sm font-semibold text-amber-300">Expected {formatMoment(arrival + risk.delayMinutes)}</p>}</div>
      <div className="rounded-xl border border-slate-700/70 bg-slate-950/35 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Depart on</p><p className="mt-1 text-sm font-bold text-white">{toLeg.trainNumber} · {toLeg.trainName}</p><p className="mt-1 text-sm text-slate-300">{formatMoment(departure)}</p></div>
    </div>

    <div className="mt-3 text-xs leading-5 text-slate-400">
      {live && live.source !== "disrupted" && <p>{live.message}</p>}
      <p>{updated && `Report time: ${updated} IST · `}<button type="button" className="font-semibold text-cyan-300 underline disabled:opacity-50" onClick={onRefreshLive} disabled={liveLoading}>Refresh live status</button></p>
    </div>

    {risk.transfer?.basis === "platforms" && <p className="mt-2 text-[11px] leading-5 text-slate-500">Changing time is estimated from the expected platforms, which can change. Station layout © <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>.</p>}

    <Simulator fromLeg={fromLeg} toLeg={toLeg} transfer={risk.transfer} delay={simulatedDelay} startDelay={Math.min(SLIDER_MAX, risk.delayMinutes)} trains={alternativeState} onSimulate={onSimulate} onShowTrains={onShowAlternatives} onRetry={onRetryAlternatives} />

    {showTrains && <div className="mt-4 border-t border-slate-700/70 pt-4">
      {alternativeState?.loaded && <TrainSuggestions title={verdict === "risky" ? "Suggested trains instead" : "Other trains you could take"} state={alternativeState} fromLeg={fromLeg} toLeg={toLeg} risk={risk} onRetry={onRetryAlternatives} />}
      {!alternativeState?.loaded && <button type="button" className="connection-alternatives-button inline-flex rounded-lg border border-blue-300/35 bg-blue-500/15 px-3 py-2 text-xs font-semibold text-blue-200 transition hover:border-blue-300/60 hover:bg-blue-500/25 disabled:cursor-wait disabled:opacity-60" onClick={onShowAlternatives} disabled={alternativeState?.loading}>{alternativeState?.loading ? "Finding other trains…" : "Show other trains"}</button>}
    </div>}
  </div></div>;
}
