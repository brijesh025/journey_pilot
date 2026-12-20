import { formatClock, formatDate } from "@/components/journey-format";
import { formatSpan } from "@/lib/journey/duration";
import { absoluteTime } from "@/lib/journey/risk";
import type { JourneyPlanLeg } from "@/lib/journey/types";
import type { LegPlatforms } from "@/lib/platforms/use-transfers";

/** `at` is in timetable minutes. A platform is undefined while loading or not looked up, and null when not known. */
type Stop = { at: number | null; lateBy?: number; place: string; platform?: string | null };

function StopDetails({ stop, end, large }: { stop: Stop; end?: boolean; large: boolean }) {
  const expected = stop.at !== null && stop.lateBy ? stop.at + stop.lateBy : null;
  return <div className={`min-w-0 ${end ? "text-right" : ""}`}>
    <p className={`font-bold leading-none tabular-nums text-white ${stop.at === null ? "text-sm" : large ? "text-2xl" : "text-xl"}`}>{formatClock(stop.at)}</p>
    {expected !== null && <p className="mt-1.5 text-sm font-semibold tabular-nums text-amber-300">Expected {formatClock(expected)}</p>}
    <p className="mt-2 break-words text-sm font-medium leading-5 text-slate-200">{stop.place}</p>
    {stop.at !== null && <p className="text-xs leading-5 text-slate-400">{formatDate(stop.at)}</p>}
    {stop.platform ? <p className="text-xs font-semibold leading-5 text-cyan-300">Expected platform {stop.platform}</p> : stop.platform === null && <p className="text-xs leading-5 text-slate-500">Platform not known yet</p>}
  </div>;
}

/** Two times joined by a line: solid while riding a train, dashed while changing trains. */
export function TimeLine({ from, to, middle, kind = "ride", large = false }: { from: Stop; to: Stop; middle: string; kind?: "ride" | "change"; large?: boolean }) {
  const line = kind === "ride" ? "border-t-2 border-cyan-400/60" : "border-t-2 border-dashed border-slate-500/70";
  const dot = `h-2 w-2 shrink-0 rounded-full ${kind === "ride" ? "bg-cyan-400" : "bg-slate-500"}`;
  return <div className="grid grid-cols-[minmax(0,1fr)_3.5rem_minmax(0,1fr)] gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(4.5rem,9rem)_minmax(0,1fr)] sm:gap-3">
    <StopDetails stop={from} large={large} />
    <div className={large ? "pt-2" : "pt-1.5"}>
      <div aria-hidden="true" className="flex items-center gap-1"><span className={dot} /><span className={`flex-1 ${line}`} /><span className={dot} /></div>
      <p className="mt-2 text-center text-xs font-semibold leading-4 text-slate-400">{middle}</p>
    </div>
    <StopDetails stop={to} end large={large} />
  </div>;
}

export const placeName = (station: { name: string; code: string }) => station.name || station.code;
export const departsAt = (leg: JourneyPlanLeg) => absoluteTime(leg.departure, leg.journeyDate, leg.departureDay);
export const arrivesAt = (leg: JourneyPlanLeg) => absoluteTime(leg.arrival, leg.journeyDate, leg.arrivalDay);

/** One train from boarding to getting off. */
export function TrainRun({ leg, platforms, large }: { leg: JourneyPlanLeg; platforms?: LegPlatforms; large?: boolean }) {
  const start = departsAt(leg), end = arrivesAt(leg);
  const duration = leg.durationMinutes ?? (start !== null && end !== null ? end - start : null);
  return <TimeLine large={large} middle={duration ? formatSpan(duration) : "Duration not known"} from={{ at: start, place: placeName(leg.source), platform: platforms?.departure }} to={{ at: end, place: placeName(leg.destination), platform: platforms?.arrival }} />;
}

export function TrainName({ number, name, large = false }: { number: string; name: string; large?: boolean }) {
  return <p className={`min-w-0 break-words leading-6 text-white ${large ? "text-lg" : "text-base"}`}><span className="font-bold tabular-nums">{number}</span> <span className="font-medium text-slate-300">{name}</span></p>;
}

/** The wait between two trains, for lists where the full transfer card is not shown. */
export function ChangeNote({ from, to }: { from: JourneyPlanLeg; to: JourneyPlanLeg }) {
  const arrival = arrivesAt(from), departure = departsAt(to);
  return <p className="my-4 flex items-center gap-3 text-sm text-slate-300"><span aria-hidden="true" className="w-6 border-t-2 border-dashed border-slate-500/70" /><span>Change at {placeName(from.destination)}{arrival !== null && departure !== null && <>, <strong className="text-white">{formatSpan(departure - arrival)}</strong> wait</>}</span></p>;
}
