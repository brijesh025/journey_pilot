"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import type { ImportedJourney, JourneyPlan, JourneyPlanLeg, Station, TrainSummary } from "@/lib/journey/types";
import { addLeg, createJourneyPlan, legFromImportedJourney, legFromTrain, nextBoardingStation, removeLeg, replaceLeg } from "@/lib/journey/plan";

type ApiError = { error?: { message?: string } };
async function readJson<T>(response: Response): Promise<T> { const body = await response.json() as T & ApiError; if (!response.ok) throw new Error(body.error?.message ?? "The request failed"); return body; }

export default function Home() {
  const [plan, setPlan] = useState<JourneyPlan>({ id: "draft", mode: "manual", legs: [] });
  const [mode, setMode] = useState<JourneyPlan["mode"]>("manual");
  const [error, setError] = useState(""); const [loading, setLoading] = useState("");
  const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [date, setDate] = useState(""); const [trains, setTrains] = useState<TrainSummary[]>([]); const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [pnr, setPnr] = useState("");

  const derivedBoarding = nextBoardingStation(plan);
  const sourceCode = derivedBoarding?.code ?? from;
  const sourceName = derivedBoarding?.name ?? "";

  function chooseMode(nextMode: JourneyPlan["mode"]) { setMode(nextMode); setPlan(createJourneyPlan(nextMode)); setTrains([]); setEditingIndex(null); setError(""); }
  function clearError() { setError(""); }

  async function findNextTrains(event: FormEvent) {
    event.preventDefault(); clearError(); setLoading("trains");
    try { const body = await readJson<{ data: TrainSummary[] }>(await fetch(`/api/trains?from=${encodeURIComponent(sourceCode)}&to=${encodeURIComponent(to)}&date=${encodeURIComponent(date)}`)); setTrains(body.data); if (!body.data.length) setError("No trains were found for this journey leg."); }
    catch (e) { setError(e instanceof Error ? e.message : "Train search failed"); }
    finally { setLoading(""); }
  }

  function selectTrain(train: TrainSummary) {
    const leg = legFromTrain(train, date);
    setPlan((current) => editingIndex === null ? addLeg(current, leg) : replaceLeg(current, editingIndex, leg));
    setEditingIndex(null); setTrains([]); setTo(""); setFrom("");
  }

  function editLeg(index: number) {
    const leg = plan.legs[index]; setEditingIndex(index); setDate(leg.journeyDate); setTo(leg.destination.code); setFrom(leg.source.code); setTrains([]); clearError();
  }

  function deleteLeg(index: number) { setPlan((current) => removeLeg(current, index)); if (editingIndex === index) setEditingIndex(null); }

  async function importPnr(event: FormEvent) {
    event.preventDefault(); clearError(); setLoading("pnr");
    try { const body = await readJson<{ data: ImportedJourney }>(await fetch("/api/pnr", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pnr }) })); setPlan((current) => addLeg(current, legFromImportedJourney(body.data))); setPnr(""); }
    catch (e) { setError(e instanceof Error ? e.message : "PNR import failed"); }
    finally { setLoading(""); }
  }

  function startNewPlan() { setPlan(createJourneyPlan(mode)); setTrains([]); setEditingIndex(null); setFrom(""); setTo(""); setDate(""); setPnr(""); clearError(); }

  return <main className="min-h-screen bg-slate-950 px-4 py-8 text-slate-100 sm:px-8"><div className="mx-auto max-w-6xl space-y-6">
    <header className="rounded-3xl border border-slate-800 bg-slate-900 p-6 shadow-2xl sm:p-10"><p className="text-sm font-semibold uppercase tracking-[0.25em] text-cyan-400">JourneyPilot · Journey Planner</p><h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-5xl">Build your complete journey.</h1><p className="mt-3 max-w-3xl text-slate-400">Import multiple booked legs with PNRs, or create a connected route one train leg at a time.</p></header>
    {error && <div role="alert" className="rounded-2xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-rose-200">{error}</div>}
    <div className="flex flex-wrap gap-2 rounded-2xl border border-slate-800 bg-slate-900 p-2"><button className={mode === "manual" ? "tab-active" : "tab"} onClick={() => chooseMode("manual")}>Create new journey</button><button className={mode === "pnr" ? "tab-active" : "tab"} onClick={() => chooseMode("pnr")}>Import journey with PNRs</button><button className="button-secondary ml-auto" onClick={startNewPlan}>Start over</button></div>
    {mode === "manual" ? <ManualPlanner date={date} setDate={setDate} from={from} setFrom={setFrom} to={to} setTo={setTo} sourceCode={sourceCode} sourceName={sourceName} derivedBoarding={derivedBoarding} editingIndex={editingIndex} plan={plan} trains={trains} loading={loading} onFind={findNextTrains} onSelect={selectTrain} onEdit={editLeg} onDelete={deleteLeg} /> : <PnrPlanner pnr={pnr} setPnr={setPnr} loading={loading} plan={plan} onImport={importPnr} onDelete={deleteLeg} />}
    <JourneyReview plan={plan} onEdit={mode === "manual" ? editLeg : undefined} onDelete={deleteLeg} />
  </div></main>;
}

function ManualPlanner(props: { date: string; setDate: (value: string) => void; from: string; setFrom: (value: string) => void; to: string; setTo: (value: string) => void; sourceCode: string; sourceName: string; derivedBoarding: Station | null; editingIndex: number | null; plan: JourneyPlan; trains: TrainSummary[]; loading: string; onFind: (event: FormEvent) => void; onSelect: (train: TrainSummary) => void; onEdit: (index: number) => void; onDelete: (index: number) => void }) {
  return <section className="grid gap-6 lg:grid-cols-[1fr_1.25fr]"><Panel title={props.editingIndex === null ? "Add the next journey leg" : "Edit journey leg"} description={props.derivedBoarding ? `The next leg starts at ${props.derivedBoarding.name} (${props.derivedBoarding.code}).` : "Enter your boarding station and the next station."}><form onSubmit={props.onFind} className="space-y-3"><div className="grid gap-3 sm:grid-cols-2"><div><label className="label">Boarding station code</label><input value={props.sourceCode} onChange={(e) => props.setFrom(e.target.value.toUpperCase())} disabled={Boolean(props.derivedBoarding)} placeholder="LKO" className="field w-full" required /></div><div><label className="label">Next station code</label><input value={props.to} onChange={(e) => props.setTo(e.target.value.toUpperCase())} placeholder="NDLS" className="field w-full" required /></div></div><div className="grid gap-3 sm:grid-cols-2"><div><label className="label">Journey date</label><input type="date" value={props.date} onChange={(e) => props.setDate(e.target.value)} className="field w-full" required /></div><div className="flex items-end"><button className="button w-full" disabled={props.loading === "trains"}>{props.loading === "trains" ? "Finding trains…" : "Find trains"}</button></div></div></form><div className="mt-5 rounded-xl border border-slate-800 bg-slate-950/50 p-4 text-sm text-slate-400">After selecting a train, its destination automatically becomes the boarding station for the next leg.</div></Panel><Panel title="Choose a train" description={props.trains.length ? "Select one train to add this leg to your journey." : "Search for a leg to see available trains."}>{props.trains.length ? <div className="space-y-3">{props.trains.map((train) => <button key={`${train.number}-${train.from.departure}`} onClick={() => props.onSelect(train)} className="result-row"><span><span className="font-semibold">{train.number} · {train.name}</span><span className="mt-1 block text-sm text-slate-400">{train.from.departure ?? "—"} → {train.to.arrival ?? "—"} · {train.durationMinutes ?? "—"} minutes</span></span><span className="badge">Select</span></button>)}</div> : <Empty text="Your train options will appear here." />}</Panel></section>;
}

function PnrPlanner(props: { pnr: string; setPnr: (value: string) => void; loading: string; plan: JourneyPlan; onImport: (event: FormEvent) => void; onDelete: (index: number) => void }) {
  return <section className="grid gap-6 lg:grid-cols-[1fr_1.25fr]"><Panel title="Add a booked journey leg" description="Import one PNR at a time. You can keep adding PNRs to this plan."><form onSubmit={props.onImport} className="space-y-3"><label className="label">10-digit PNR</label><input value={props.pnr} onChange={(e) => props.setPnr(e.target.value.replace(/\D/g, ""))} inputMode="numeric" maxLength={10} placeholder="Enter PNR number" className="field w-full" required /><button className="button w-full" disabled={props.loading === "pnr"}>{props.loading === "pnr" ? "Importing…" : "Add PNR journey"}</button></form><p className="mt-4 text-sm text-slate-500">Each successful PNR becomes one leg in the final journey review.</p></Panel><Panel title="Imported legs" description="Continue adding PNRs until the journey is complete.">{props.plan.legs.length ? <div className="space-y-3">{props.plan.legs.map((leg, index) => <PlanLeg key={leg.id} leg={leg} index={index} onDelete={() => props.onDelete(index)} />)}</div> : <Empty text="No PNR legs imported yet." />}</Panel></section>;
}

function JourneyReview({ plan, onEdit, onDelete }: { plan: JourneyPlan; onEdit?: (index: number) => void; onDelete: (index: number) => void }) { return <Panel title="Final journey details" description={plan.legs.length ? `${plan.legs.length} leg${plan.legs.length === 1 ? "" : "s"} in this journey. Review or edit before continuing.` : "Your selected legs will appear here as you build the journey."}>{plan.legs.length ? <div className="space-y-3">{plan.legs.map((leg, index) => <PlanLeg key={leg.id} leg={leg} index={index} onEdit={onEdit ? () => onEdit(index) : undefined} onDelete={() => onDelete(index)} />)}</div> : <Empty text="No journey legs selected yet." />}</Panel>; }
function PlanLeg({ leg, index, onEdit, onDelete }: { leg: JourneyPlanLeg; index: number; onEdit?: () => void; onDelete: () => void }) { return <div className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-950/50 p-4 sm:flex-row sm:items-center sm:justify-between"><div><div className="flex flex-wrap items-center gap-2"><span className="badge">Leg {index + 1} · {leg.mode === "pnr" ? "PNR" : "Planned"}</span><p className="font-semibold">{leg.trainNumber} · {leg.trainName}</p></div><p className="mt-1 text-sm text-slate-300">{leg.source.name || leg.source.code} → {leg.destination.name || leg.destination.code}</p><p className="mt-1 text-xs text-slate-500">{leg.journeyDate}{leg.departure || leg.arrival ? ` · ${leg.departure ?? "—"} → ${leg.arrival ?? "—"}` : ""}{leg.bookingStatus ? ` · ${leg.bookingStatus}` : ""}</p></div><div className="flex gap-2">{onEdit && <button className="button-secondary" onClick={onEdit}>Edit</button>}<button className="button-danger" onClick={onDelete}>Remove</button></div></div>; }
function Panel({ title, description, children }: { title: string; description: string; children: ReactNode }) { return <section className="rounded-3xl border border-slate-800 bg-slate-900 p-5 shadow-xl sm:p-7"><h2 className="text-xl font-semibold">{title}</h2><p className="mt-1 text-sm text-slate-400">{description}</p><div className="mt-5">{children}</div></section>; }
function Empty({ text }: { text: string }) { return <div className="rounded-xl border border-dashed border-slate-700 px-4 py-8 text-center text-sm text-slate-500">{text}</div>; }
