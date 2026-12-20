"use client";

import { OptionList, type OptionListProps } from "@/components/TrainOptions";
import { arrivesAt, departsAt, placeName, TimeLine } from "@/components/TrainRun";
import { formatSpan } from "@/lib/journey/duration";
import { calculateLiveConnectionRisks, type LegLive } from "@/lib/journey/live";
import type { ConnectionRisk, JourneyPlanLeg, TransferEstimate } from "@/lib/journey/types";
import { explainVerdict, timeLeft, verdictOf, type Verdict } from "@/lib/journey/verdict";

const SLIDER_MAX = 240;

const verdictText: Record<Verdict, string> = { risky: "Risky connection", "not-risky": "Not risky", unconfirmed: "Can't confirm" };
const verdictTone: Record<Verdict, { card: string; text: string; icon: string }> = {
  risky: { card: "border-rose-400/35 bg-rose-400/5", text: "text-rose-300", icon: "!" },
  "not-risky": { card: "border-emerald-400/25 bg-emerald-400/5", text: "text-emerald-300", icon: "✓" },
  unconfirmed: { card: "border-slate-700 bg-slate-950/35", text: "text-slate-300", icon: "?" },
};

function StatusLabel({ live, loading }: { live?: LegLive; loading: boolean }) {
  const label = loading ? "Checking live status" : live?.source === "live" ? "Live" : live?.source === "disrupted" ? "Service notice" : "Timetable only";
  const tone = live?.source === "live" ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300" : live?.source === "disrupted" ? "border-rose-400/30 bg-rose-400/10 text-rose-300" : "border-slate-600 bg-slate-800/60 text-slate-300";
  return <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${tone}`}>{label}</span>;
}

function DelayFigure({ label, minutes, note }: { label: string; minutes: number; note?: string }) {
  return <div>
    <dt className="text-sm text-slate-400">{label}</dt>
    <dd className={`mt-0.5 text-lg font-bold leading-6 ${minutes > 0 ? "text-amber-300" : "text-emerald-300"}`}>{minutes > 0 ? `${formatSpan(minutes)} late` : "On time"}</dd>
    {note && <dd className="text-xs leading-5 text-slate-500">{note}</dd>}
  </div>;
}

/** Where the arriving train is and how late it is, or why there is no live report. */
function LiveStatus({ live, loading, trainNumber, onRefresh }: { live?: LegLive; loading: boolean; trainNumber: string; onRefresh: () => void }) {
  const report = live?.source === "live" ? live.report : undefined;
  const updated = live?.updatedAt ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(live.updatedAt)) : null;
  const heading = !live ? `Checking where ${trainNumber} is`
    : live.source === "disrupted" ? `${trainNumber} has a service notice`
    : report?.state === "arrived" ? `${trainNumber} has arrived at ${report.place}`
    : report?.state === "not-started" ? `${trainNumber} has not started yet`
    : report ? `${trainNumber} is ${report.near ? `near ${report.near}` : "on its way"}`
    : live.source === "live" ? `${trainNumber} is being tracked` : `No live status for ${trainNumber} yet`;

  return <div className="mt-5 rounded-xl border border-slate-700/70 bg-slate-950/50 p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1 basis-48">
        <p className="flex items-baseline gap-2 text-base font-bold leading-6 text-white">{report && <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-400" />}{heading}</p>
        {updated && <p className="mt-0.5 text-sm text-slate-400">Updated {updated}</p>}
      </div>
      <button type="button" className="button-secondary shrink-0" aria-label={`Refresh live status of ${trainNumber}`} onClick={onRefresh} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button>
    </div>
    {report && <dl className="mt-4 grid grid-cols-2 gap-4">
      {report.state === "arrived" ? <DelayFigure label="Arrived" minutes={report.delayThere} /> : <>
        {report.delayNow !== null && <DelayFigure label={report.state === "not-started" ? "Expected to start" : "Right now"} minutes={report.delayNow} />}
        <DelayFigure label={`Expected at ${report.place}`} minutes={report.delayThere} note={report.estimated ? "RailRadar estimate" : "If the delay stays the same"} />
      </>}
    </dl>}
    {live && !report && live.source !== "disrupted" && <p className="mt-2 text-sm leading-6 text-slate-300">{live.message}</p>}
    {live?.refreshFailed && <p className="mt-3 text-sm font-semibold text-amber-300">The refresh failed, so this is the last report we received.</p>}
  </div>;
}

function Simulator({ fromLeg, toLeg, transfer, delay, startDelay, trains, onSimulate }: { fromLeg: JourneyPlanLeg; toLeg: JourneyPlanLeg; transfer?: TransferEstimate; delay?: number; startDelay: number; trains?: OptionListProps; onSimulate: (minutes: number | null) => void }) {
  const [result] = delay === undefined ? [] : calculateLiveConnectionRisks({ id: "simulation", mode: "manual", legs: [fromLeg, toLeg] }, {}, { [fromLeg.id]: delay }, transfer && { [fromLeg.id]: transfer });
  const verdict = result && verdictOf(result);
  const value = delay ?? startDelay;
  return <details className="mt-4 rounded-xl border border-slate-700/70 bg-slate-950/35">
    <summary className="cursor-pointer p-4 text-sm font-semibold text-slate-300">Try a what-if delay</summary>
    <div className="border-t border-slate-800 p-4">
      <label className="block text-sm text-slate-300">What if {fromLeg.trainNumber} is <strong className="text-base text-white">{value > 0 ? `${formatSpan(value)} late` : "on time"}</strong>?<input type="range" min={0} max={SLIDER_MAX} step={1} value={value} aria-valuetext={value > 0 ? `${formatSpan(value)} late` : "On time"} onChange={(event) => onSimulate(Number(event.target.value))} className="mt-3 block w-full accent-violet-400" /></label>
      <p className="mt-2 text-xs leading-5 text-slate-400">Moving the slider does not change your journey. Choosing a train below does.</p>
      {result && verdict && <div className="mt-4">
        <div aria-live="polite">
          <p className={`text-lg font-bold ${verdictTone[verdict].text}`}><span aria-hidden="true">{verdictTone[verdict].icon}</span> {verdictText[verdict]} with this delay</p>
          <p className="mt-1 text-sm leading-6 text-slate-300">{explainVerdict(result, fromLeg.trainNumber, "simulation")}</p>
        </div>
        {verdict === "risky" && trains && <div className="mt-4 space-y-3 border-t border-slate-800 pt-4">
          <p className="text-base font-bold text-white">Instead of {toLeg.trainNumber}, you could take:</p>
          <OptionList {...trains} />
        </div>}
        <button type="button" className="button-secondary mt-4" onClick={() => onSimulate(null)}>Reset delay</button>
      </div>}
    </div>
  </details>;
}

/** `risk` is always the real one (live data or timetable). Only the simulator at the bottom uses `simulatedDelay`. */
export function ConnectionBlock({ fromLeg, toLeg, risk, live, liveLoading, simulatedDelay, onRefreshLive, onSimulate, whatIfTrains }: { fromLeg: JourneyPlanLeg; toLeg: JourneyPlanLeg; risk?: ConnectionRisk; live?: LegLive; liveLoading: boolean; simulatedDelay?: number; onRefreshLive: () => void; onSimulate: (minutes: number | null) => void; whatIfTrains?: OptionListProps }) {
  if (!risk) return null;
  const checking = liveLoading && !live;
  const verdict = verdictOf(risk);
  const tone = verdictTone[checking ? "unconfirmed" : verdict];
  const left = timeLeft(risk);
  const hint = live?.source === "disrupted" ? `Other trains instead of ${fromLeg.trainNumber} are on its card above.` : !checking && verdict === "risky" ? `Other trains instead of ${toLeg.trainNumber} are on its card below.` : "";

  return <div className="relative ml-4 border-l border-dashed border-slate-600 py-5 pl-6 sm:pl-9"><section aria-label={`Change at ${placeName(risk.interchange)}`} className={`rounded-2xl border p-4 sm:p-5 ${tone.card}`}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm font-semibold text-slate-300">Change at {placeName(risk.interchange)}</p>
      <StatusLabel live={live} loading={liveLoading} />
    </div>

    <div className="mt-2" aria-live="polite">
      <p className={`flex items-center gap-2 text-2xl font-bold ${tone.text}`}><span aria-hidden="true">{checking ? "…" : tone.icon}</span>{checking ? "Checking this connection" : verdictText[verdict]}</p>
      <p className="mt-2 max-w-prose text-sm leading-6 text-slate-200">{checking ? `Checking where ${fromLeg.trainNumber} is now.` : explainVerdict(risk, fromLeg.trainNumber, live?.source ?? "timetable")}</p>
      {hint && <p className="mt-2 text-sm font-semibold text-cyan-300">{hint}</p>}
    </div>

    <div className="mt-5"><TimeLine kind="change" middle={left === null ? "Time not known" : left <= 0 ? "No time to change" : `${formatSpan(left)} to change`} from={{ at: arrivesAt(fromLeg), lateBy: risk.delayMinutes, place: `Arrive on ${fromLeg.trainNumber}`, platform: risk.transfer?.from }} to={{ at: departsAt(toLeg), place: `Leave on ${toLeg.trainNumber}`, platform: risk.transfer?.to }} /></div>

    <LiveStatus live={live} loading={liveLoading} trainNumber={fromLeg.trainNumber} onRefresh={onRefreshLive} />

    <Simulator fromLeg={fromLeg} toLeg={toLeg} transfer={risk.transfer} delay={simulatedDelay} startDelay={Math.min(SLIDER_MAX, risk.delayMinutes)} trains={whatIfTrains} onSimulate={onSimulate} />

    {risk.transfer?.basis === "platforms" && <p className="mt-3 text-xs leading-5 text-slate-500">Platforms can change on the day. Station layout © <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>.</p>}
  </section></div>;
}
