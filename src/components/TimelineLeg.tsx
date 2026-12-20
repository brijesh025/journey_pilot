import type { ReactNode } from "react";
import { placeName, TrainName, TrainRun } from "@/components/TrainRun";
import type { JourneyPlanLeg } from "@/lib/journey/types";
import type { LegPlatforms } from "@/lib/platforms/use-transfers";

/** One train of the journey. `children` is shown at the bottom of the card. */
export function TimelineLeg({ leg, platforms, index, total, onEdit, onDelete, children }: { leg: JourneyPlanLeg; platforms?: LegPlatforms; index: number; total: number; onEdit?: () => void; onDelete: () => void; children?: ReactNode }) {
  const last = index === total - 1;
  return <div className="relative flex gap-2 sm:gap-5">
    <div className="flex w-8 shrink-0 flex-col items-center">
      <span className="timeline-dot bg-cyan-300 text-slate-950"><span className="sr-only">Train </span>{index + 1}</span>
      {!last && <span className="w-px flex-1 bg-slate-700" />}
    </div>
    <div className="min-w-0 flex-1">
      <div className="rounded-2xl border border-slate-700/80 bg-slate-950/45 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1 basis-48">
            <TrainName number={leg.trainNumber} name={leg.trainName} large />
            {leg.mode === "pnr" && <p className="mt-1 text-sm font-semibold text-emerald-300">Booked{leg.bookingStatus ? `, status ${leg.bookingStatus}` : ""}</p>}
          </div>
          <div className="flex gap-2">{onEdit && <button type="button" className="button-secondary" onClick={onEdit}>Edit station</button>}<button type="button" className="button-danger" onClick={onDelete}>Remove</button></div>
        </div>
        <div className="mt-5"><TrainRun leg={leg} platforms={platforms} large /></div>
        {children}
      </div>
      {last && <p className="mt-3 flex items-center gap-2 text-sm text-slate-400"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-300" />You arrive at <strong className="text-slate-200">{placeName(leg.destination)}</strong></p>}
    </div>
  </div>;
}
