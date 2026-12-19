"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { fetchAuthSession } from "aws-amplify/auth";
import type { ConnectionRisk, ImportedJourney, JourneyPlan, JourneyPlanLeg, Station, TrainSummary } from "@/lib/journey/types";
import { catchableAlternatives, connectionKey, getAlternativeSearch, isSameService, type AlternativeTrain } from "@/lib/journey/alternatives";
import { addLeg, createJourneyPlan, legFromImportedJourney, legFromTrain, nextBoardingStation, removeLeg, replaceLeg } from "@/lib/journey/plan";
import { calculateLiveConnectionRisks, effectiveDelay, timetable, type LegLive } from "@/lib/journey/live";
import { arrivalDate, calculateCandidateRisk, defaultRiskThresholds } from "@/lib/journey/risk";
import { trainRecommendationStrategy } from "@/lib/journey/recommendations";
import { lokoStationSearch } from "@/lib/providers/loko-station-search.client";
import { defaultTripMonitoringPreferences, type TripMonitoringPreferences } from "@/lib/notifications/types";
import { normalizeRoutePlans, type PlannedOption } from "@/lib/journey/planner";
import AuthGate, { useAuth } from "@/components/AuthGate";

type ApiError = { error?: { message?: string } };
type AlternativeState = { loading: boolean; loaded: boolean; error: string; options: AlternativeTrain[]; date?: string };
type SavedTrip = { plan: JourneyPlan; updatedAt: string; monitoring?: TripMonitoringPreferences };

const REFRESH_FAILED = " The refresh failed, so this is the last report received.";

async function authenticatedFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  const session = await fetchAuthSession();
  const token = session.tokens?.idToken?.toString();
  if (!token) throw new Error("Your sign-in session expired. Please sign in again.");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}

function todayLocal() { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json() as T & ApiError;
  if (!response.ok) throw new Error(body.error?.message ?? "The request failed");
  return body;
}

export default function Home() {
  return <AuthGate><JourneyPlanner /></AuthGate>;
}

function JourneyPlanner() {
  const { status, guestName, openGuestPrompt } = useAuth();
  const [plan, setPlan] = useState<JourneyPlan>({ id: "draft", mode: "manual", legs: [] });
  const [mode, setMode] = useState<JourneyPlan["mode"]>("manual");
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantOptions, setAssistantOptions] = useState<PlannedOption[]>([]);
  const [expandedAssistantOption, setExpandedAssistantOption] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [date, setDate] = useState("");
  const [trains, setTrains] = useState<TrainSummary[]>([]);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [rebuildTargets, setRebuildTargets] = useState<Station[]>([]);
  const [isRebuildingRoute, setIsRebuildingRoute] = useState(false);
  const [pnr, setPnr] = useState("");
  const [alternativeStates, setAlternativeStates] = useState<Record<string, AlternativeState>>({});
  const [savedTrips, setSavedTrips] = useState<SavedTrip[]>([]);
  const [tripMessage, setTripMessage] = useState("");
  const [tripLoading, setTripLoading] = useState(false);
  const [monitoring, setMonitoring] = useState<TripMonitoringPreferences>(defaultTripMonitoringPreferences);
  const [monitoringSaving, setMonitoringSaving] = useState(false);
  const [monitoringMessage, setMonitoringMessage] = useState("");
  const cloudReady = useRef(false);
  const firstPlanLoad = useRef(false);
  const requestedAlternatives = useRef(new Set<string>());
  const requestedLive = useRef(new Set<string>());
  const [live, setLive] = useState<Record<string, LegLive>>({});
  const [liveLoading, setLiveLoading] = useState<Record<string, boolean>>({});
  // What-if delays are for exploring only: they are never saved with the journey.
  const [simulated, setSimulated] = useState<Record<string, number>>({});

  useEffect(() => {
    let cancelled = false;
    cloudReady.current = false;
    if (status !== "authenticated") {
      setSavedTrips([]);
      return;
    }
    setTripLoading(true);
    setTripMessage("Loading your saved journeys…");
    authenticatedFetch("/api/trips")
      .then((response) => readJson<{ data: SavedTrip[] }>(response))
      .then(({ data }) => {
        if (cancelled) return;
        const ordered = [...data].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        setSavedTrips(ordered);
        // Keep the workspace empty until the user explicitly opens a saved journey.
        setPlan(createJourneyPlan("manual"));
        setMonitoring(defaultTripMonitoringPreferences);
        cloudReady.current = true;
        firstPlanLoad.current = true;
        setTripMessage(ordered.length ? "Saved journeys loaded." : "Your journeys will save to your account.");
      })
      .catch((loadError) => {
        if (!cancelled) setTripMessage(loadError instanceof Error ? loadError.message : "Could not load saved journeys.");
      })
      .finally(() => { if (!cancelled) setTripLoading(false); });
    return () => { cancelled = true; };
  }, [status]);

  useEffect(() => {
    if (status !== "authenticated" || !cloudReady.current || !firstPlanLoad.current || !plan.legs.length || isRebuildingRoute) return;
    const timer = window.setTimeout(() => {
      setTripMessage("Saving journey…");
      authenticatedFetch("/api/trips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan }),
      })
        .then((response) => readJson<{ data: { tripId: string } }>(response))
        .then(() => {
          setSavedTrips((current) => [{ ...current.find((trip) => trip.plan.id === plan.id), plan, updatedAt: new Date().toISOString() }, ...current.filter((trip) => trip.plan.id !== plan.id)]);
          setTripMessage("Journey saved to your account.");
        })
        .catch((saveError) => setTripMessage(saveError instanceof Error ? saveError.message : "Could not save journey."));
    }, 700);
    return () => window.clearTimeout(timer);
  }, [isRebuildingRoute, plan, status]);

  useEffect(() => {
    if (!date) {
      // The current date is assigned after hydration so Next.js can prerender the client page.
      setDate(todayLocal());
    }
  }, [date]);

  const derivedBoarding = nextBoardingStation(plan);
  const editingBoarding = editingIndex === null || editingIndex === 0 ? null : plan.legs[editingIndex - 1]?.destination ?? null;
  const formBoarding = editingIndex === null ? derivedBoarding : editingBoarding;
  const sourceCode = formBoarding?.code ?? from;
  const reviewRisks = useMemo(() => calculateLiveConnectionRisks(plan, live), [plan, live]);
  const shownRisks = useMemo(() => calculateLiveConnectionRisks(plan, live, simulated), [plan, live, simulated]);
  const referenceLeg = editingIndex === null ? plan.legs.at(-1) ?? null : plan.legs[editingIndex - 1] ?? null;
  const referenceDelay = referenceLeg ? effectiveDelay(referenceLeg.id, live, {}) : 0;
  const recommendations = useMemo(() => trainRecommendationStrategy.rank(trains.map((train) => ({ train, risk: calculateCandidateRisk(referenceLeg, train, defaultRiskThresholds, date, referenceDelay) }))), [trains, referenceLeg, date, referenceDelay]);

  const loadLive = useCallback(async (leg: JourneyPlanLeg, force = false) => {
    if (!force && requestedLive.current.has(leg.id)) return;
    requestedLive.current.add(leg.id);
    setLiveLoading((current) => ({ ...current, [leg.id]: true }));
    let result: LegLive | null = null;
    try {
      const query = new URLSearchParams({ train: leg.trainNumber, from: leg.source.code, to: leg.destination.code, date: leg.journeyDate });
      result = (await readJson<{ data: LegLive }>(await fetch(`/api/live?${query}`))).data;
    } catch { /* handled below: keep a known report rather than dropping its delay */ }
    setLive((current) => {
      const previous = current[leg.id];
      if (result) return { ...current, [leg.id]: result };
      if (previous && previous.source !== "timetable") return { ...current, [leg.id]: { ...previous, message: `${previous.message.replace(REFRESH_FAILED, "")}${REFRESH_FAILED}` } };
      return { ...current, [leg.id]: timetable("Live data could not be loaded, so timetable times are used.") };
    });
    setLiveLoading((current) => ({ ...current, [leg.id]: false }));
  }, []);

  // Only trains with a connection after them affect the risk, so the last leg never uses up a live lookup.
  useEffect(() => { plan.legs.slice(0, -1).forEach((leg) => { void loadLive(leg); }); }, [loadLive, plan]);

  const loadAlternatives = useCallback(async (risk: ConnectionRisk, force = false) => {
    const key = connectionKey(risk);
    if (!force && requestedAlternatives.current.has(key)) return;
    requestedAlternatives.current.add(key);
    const search = getAlternativeSearch(plan, risk);
    if (!search) {
      setAlternativeStates((current) => ({ ...current, [key]: { loading: false, loaded: true, error: "The route, date, or interchange details are unavailable for an alternative search.", options: [] } }));
      return;
    }

    setAlternativeStates((current) => ({ ...current, [key]: { loading: true, loaded: false, error: "", options: current[key]?.options ?? [] } }));
    try {
      const body = await readJson<{ data: TrainSummary[] }>(await fetch(`/api/trains?from=${encodeURIComponent(search.from)}&to=${encodeURIComponent(search.to)}&date=${encodeURIComponent(search.date)}`));
      const nextLeg = plan.legs.find((leg) => leg.id === risk.toLegId);
      const previousLeg = plan.legs.find((leg) => leg.id === risk.fromLegId) ?? null;
      const options = nextLeg ? body.data.filter((train) => search.date !== nextLeg.journeyDate || !isSameService(train, nextLeg)).map((train) => ({ train, risk: calculateCandidateRisk(previousLeg, train, defaultRiskThresholds, search.date) })) : [];
      setAlternativeStates((current) => ({ ...current, [key]: { loading: false, loaded: true, error: options.length ? "" : "No different service was found for this connection.", options, date: search.date } }));
    } catch (alternativeError) {
      setAlternativeStates((current) => ({ ...current, [key]: { loading: false, loaded: true, error: alternativeError instanceof Error ? alternativeError.message : "Alternative search failed.", options: [] } }));
    }
  }, [plan]);

  // Uses live risks, not what-if ones, so moving the slider never triggers train searches.
  useEffect(() => {
    reviewRisks.filter((risk) => risk.level !== "safe").forEach((risk) => { void loadAlternatives(risk); });
  }, [loadAlternatives, reviewRisks]);

  function chooseMode(nextMode: JourneyPlan["mode"]) {
    setAssistantOpen(false);
    setMode(nextMode); setPlan(createJourneyPlan(nextMode)); setMonitoring(defaultTripMonitoringPreferences); setMonitoringMessage(""); setTrains([]); setEditingIndex(null); setRebuildTargets([]); setIsRebuildingRoute(false); setFrom(""); setTo(""); setError("");
  }

  async function findNextTrains(event: FormEvent) {
    event.preventDefault();
    if (status === "guest" && !guestName) { openGuestPrompt(); return; }
    setError(""); setLoading("trains");
    try {
      const body = await readJson<{ data: TrainSummary[] }>(await fetch(`/api/trains?from=${encodeURIComponent(sourceCode)}&to=${encodeURIComponent(to)}&date=${encodeURIComponent(date)}`));
      setTrains(body.data);
      if (!body.data.length) setError("No trains were found for this journey leg.");
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Train search failed"); }
    finally { setLoading(""); }
  }

  function selectTrain(train: TrainSummary) {
    const leg = legFromTrain(train, date);
    setPlan((current) => editingIndex === null ? addLeg(current, leg) : replaceLeg(current, editingIndex, leg));
    // The next train can only leave once this one has arrived, which may be a later day.
    setDate(arrivalDate(leg) ?? date);
    setEditingIndex(null); setTrains([]); setFrom("");
    if (rebuildTargets.length) {
      const [nextTarget, ...remaining] = rebuildTargets;
      setRebuildTargets(remaining);
      setTo(nextTarget.code);
      if (editingIndex === null && remaining.length === 0) setIsRebuildingRoute(false);
    } else {
      setRebuildTargets([]);
      setTo("");
      setIsRebuildingRoute(false);
    }
  }

  function editLeg(index: number) {
    const leg = plan.legs[index];
    const targets = plan.legs.slice(index + 1).map((upcomingLeg) => upcomingLeg.destination);
    setRebuildTargets(targets);
    setIsRebuildingRoute(targets.length > 0);
    setEditingIndex(index); setDate(leg.journeyDate); setTo(leg.destination.code); setFrom(leg.source.code); setTrains([]); setError("");
  }

  function deleteLeg(index: number) {
    setPlan((current) => removeLeg(current, index));
    if (editingIndex === index) setEditingIndex(null);
  }

  async function importPnr(event: FormEvent) {
    event.preventDefault();
    if (status === "guest" && !guestName) { openGuestPrompt(); return; }
    setError(""); setLoading("pnr");
    try {
      const body = await readJson<{ data: ImportedJourney }>(await fetch("/api/pnr", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pnr }) }));
      setPlan((current) => addLeg(current, legFromImportedJourney(body.data))); setPnr("");
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : "PNR import failed"); }
    finally { setLoading(""); }
  }

  function startNewPlan() {
    setPlan(createJourneyPlan(mode)); setMonitoring(defaultTripMonitoringPreferences); setMonitoringMessage(""); setTrains([]); setEditingIndex(null); setRebuildTargets([]); setIsRebuildingRoute(false); setFrom(""); setTo(""); setDate(todayLocal()); setPnr(""); setError("");
  }

  async function removeSavedTrip(tripId: string) {
    try {
      await readJson(await authenticatedFetch(`/api/trips?tripId=${encodeURIComponent(tripId)}`, { method: "DELETE" }));
      setSavedTrips((current) => current.filter((trip) => trip.plan.id !== tripId));
      if (plan.id === tripId) { setPlan(createJourneyPlan(mode)); setMonitoring(defaultTripMonitoringPreferences); }
      setTripMessage("Saved journey deleted.");
    } catch (deleteError) { setTripMessage(deleteError instanceof Error ? deleteError.message : "Could not delete journey."); }
  }

  async function saveMonitoringPreferences() {
    if (status !== "authenticated") { setMonitoringMessage("Sign in to enable email monitoring for this journey."); return; }
    if (!plan.legs.length) { setMonitoringMessage("Add at least one train leg before enabling monitoring."); return; }
    setMonitoringSaving(true); setMonitoringMessage("");
    try {
      const response = await authenticatedFetch("/api/trips/monitoring", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan, preferences: monitoring }),
      });
      const result = await readJson<{ data: { preferences: TripMonitoringPreferences } }>(response);
      setMonitoring(result.data.preferences);
      setSavedTrips((current) => [{ ...current.find((trip) => trip.plan.id === plan.id), plan, monitoring: result.data.preferences, updatedAt: new Date().toISOString() }, ...current.filter((trip) => trip.plan.id !== plan.id)]);
      setMonitoringMessage(result.data.preferences.enabled ? `Email monitoring is on. We will check every ${result.data.preferences.intervalMinutes} minutes.` : "Email monitoring is off for this journey.");
    } catch (saveError) { setMonitoringMessage(saveError instanceof Error ? saveError.message : "Could not save monitoring settings."); }
    finally { setMonitoringSaving(false); }
  }


  return <main className="min-h-screen bg-[#07111f] px-4 py-5 text-slate-100 sm:px-8 sm:py-8">
    <div className="mx-auto max-w-7xl space-y-6">
      <header className="relative overflow-hidden rounded-2xl border border-cyan-400/15 bg-gradient-to-r from-[#10283e] to-[#0b1a2b] px-5 py-6 shadow-xl sm:px-8">
        <div className="absolute -right-20 -top-24 h-64 w-64 rounded-full bg-cyan-400/10 blur-3xl" />
        <div className="relative flex justify-center"><span className="rounded-full border border-cyan-300/30 bg-cyan-300/10 px-5 py-2 text-sm font-bold uppercase tracking-[0.3em] text-cyan-300">JourneyPilot</span></div>
      </header>

      {error && <div role="alert" className="flex items-start gap-3 rounded-2xl border border-rose-400/30 bg-rose-950/35 px-4 py-3 text-sm text-rose-200"><span className="mt-0.5">!</span><span>{error}</span></div>}

      <div className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-[#0c1828] p-2 sm:flex-row sm:items-center">
        <div className="flex flex-1 flex-wrap gap-1 rounded-xl bg-slate-950/45 p-1"><button className={!assistantOpen && mode === "manual" ? "tab-active flex-1" : "tab flex-1"} onClick={() => chooseMode("manual")}>Create journey</button><button className={assistantOpen ? "tab-active flex-1" : "tab flex-1"} onClick={() => setAssistantOpen(true)}>AI trip assistant <span className="ml-1 text-[10px] opacity-75">NEW</span></button><button className={!assistantOpen && mode === "pnr" ? "tab-active flex-1" : "tab flex-1"} onClick={() => chooseMode("pnr")}>Import with PNR</button></div>
      </div>

      {status === "authenticated" && <section className="rounded-2xl border border-cyan-400/15 bg-[#0c1828] p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold text-white">Your saved journeys</h2><p className="mt-1 text-xs text-slate-400" aria-live="polite">{tripLoading ? "Loading…" : tripMessage}</p></div><span className="text-xs text-slate-500">{savedTrips.length} saved</span></div>{savedTrips.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{savedTrips.map((trip) => <div key={trip.plan.id} className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-950/30 px-3 py-2"><button className="text-left text-xs text-slate-200" onClick={() => { setAssistantOpen(false); setPlan(trip.plan); setMode(trip.plan.mode); setMonitoring({ ...defaultTripMonitoringPreferences, ...trip.monitoring }); setMonitoringMessage(""); }}><span className="block font-semibold">{trip.plan.legs[0]?.source.name || trip.plan.legs[0]?.source.code} → {trip.plan.legs.at(-1)?.destination.name || trip.plan.legs.at(-1)?.destination.code}</span><span className="text-slate-500">{trip.plan.legs.length} legs{trip.monitoring?.enabled ? " · Email alerts on" : ""}</span></button><button className="text-xs text-rose-300" aria-label="Delete saved journey" onClick={() => void removeSavedTrip(trip.plan.id)}>×</button></div>)}</div>}</section>}

      {status === "authenticated" && plan.legs.length > 0 && <EmailMonitoringCard preferences={monitoring} onChange={setMonitoring} onSave={() => void saveMonitoringPreferences()} saving={monitoringSaving} message={monitoringMessage} />}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(380px,0.9fr)]">
        <div className="order-2 lg:order-1">{assistantOpen && assistantOptions.length ? <AssistantRouteOptions options={assistantOptions} expandedId={expandedAssistantOption} onExpand={setExpandedAssistantOption} onChoose={(option) => { setPlan(option.plan); setMode("manual"); setAssistantOpen(false); setExpandedAssistantOption(null); }} /> : <JourneyTimeline plan={plan} risks={shownRisks} live={live} liveLoading={liveLoading} simulated={simulated} onClose={() => { setPlan(createJourneyPlan("manual")); setMode("manual"); setAssistantOpen(false); setMonitoring(defaultTripMonitoringPreferences); setMonitoringMessage(""); setTrains([]); setLive({}); setSimulated({}); }} onRefreshLive={(leg) => { void loadLive(leg, true); }} onSimulate={(legId, minutes) => setSimulated((current) => { const next = { ...current }; if (minutes === null) delete next[legId]; else next[legId] = minutes; return next; })} alternativeStates={alternativeStates} onShowAlternatives={(risk, force) => { void loadAlternatives(risk, force); }} onEdit={mode === "manual" ? editLeg : undefined} onDelete={deleteLeg} />}</div>
        <div className="order-1 lg:order-2">{assistantOpen ? <AssistantPlanner onOptions={(options) => { setAssistantOptions(options); setExpandedAssistantOption(null); }} /> : mode === "manual" ? <ManualPlanner date={date} setDate={setDate} from={from} setFrom={setFrom} to={to} setTo={setTo} sourceCode={sourceCode} derivedBoarding={formBoarding} editingIndex={editingIndex} rebuildingRoute={isRebuildingRoute} trains={recommendations.ordered} suggestedTrainNumbers={recommendations.suggestedTrainNumbers} loading={loading} onFind={findNextTrains} onSelect={selectTrain} onStartOver={startNewPlan} /> : <PnrPlanner pnr={pnr} setPnr={setPnr} loading={loading} plan={plan} onImport={importPnr} onDelete={deleteLeg} onStartOver={startNewPlan} />}</div>
      </div>
    </div>
  </main>;
}

function JourneyTimeline({ plan, risks, live, liveLoading, simulated, onClose, onRefreshLive, onSimulate, alternativeStates, onShowAlternatives, onEdit, onDelete }: { plan: JourneyPlan; risks: ConnectionRisk[]; live: Record<string, LegLive>; liveLoading: Record<string, boolean>; simulated: Record<string, number>; onClose: () => void; onRefreshLive: (leg: JourneyPlanLeg) => void; onSimulate: (legId: string, minutes: number | null) => void; alternativeStates: Record<string, AlternativeState>; onShowAlternatives: (risk: ConnectionRisk, force?: boolean) => void; onEdit?: (index: number) => void; onDelete: (index: number) => void }) {
  const route = plan.legs.length ? plan.legs.map((leg) => stationSummary(leg.source)).concat(stationSummary(plan.legs.at(-1)!.destination)) : [];
  return <section className="rounded-[2rem] border border-slate-800 bg-[#0c1828] p-5 shadow-xl sm:p-7"><div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800 pb-5"><div><p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-400">Your journey</p><h2 className="mt-2 text-2xl font-bold">{plan.legs.length ? route.join("  →  ") : "Your route will appear here"}</h2></div><div className="flex items-center gap-2">{plan.legs.length > 0 && <span className="rounded-full bg-slate-950/60 px-3 py-2 text-xs font-semibold text-slate-400">{plan.legs.length} {plan.legs.length === 1 ? "train leg" : "train legs"}</span>}{plan.legs.length > 0 && <button type="button" className="button-secondary px-3 py-2 text-xs" onClick={onClose} aria-label="Close current journey">Close journey</button>}</div></div>{plan.legs.length ? <div className="mt-7">{plan.legs.map((leg, index) => <div key={leg.id}><TimelineLeg leg={leg} index={index} total={plan.legs.length} onEdit={onEdit ? () => onEdit(index) : undefined} onDelete={() => onDelete(index)} />{index < plan.legs.length - 1 && <ConnectionBlock fromLeg={leg} toLeg={plan.legs[index + 1]} risk={risks[index]} live={live[leg.id]} liveLoading={Boolean(liveLoading[leg.id])} simulatedDelay={simulated[leg.id]} onRefreshLive={() => onRefreshLive(leg)} onSimulate={(minutes) => onSimulate(leg.id, minutes)} alternativeState={risks[index] ? alternativeStates[connectionKey(risks[index])] : undefined} onShowAlternatives={() => risks[index] && onShowAlternatives(risks[index])} onRetryAlternatives={() => risks[index] && onShowAlternatives(risks[index], true)} />}</div>)}</div> : <EmptyJourney />}</section>;
}

function TimelineLeg({ leg, index, total, onEdit, onDelete, showActions = true }: { leg: JourneyPlanLeg; index: number; total: number; onEdit?: () => void; onDelete: () => void; showActions?: boolean }) {
  return <div className="relative flex gap-4 sm:gap-5"><div className="flex w-8 shrink-0 flex-col items-center"><span className="timeline-dot bg-cyan-300 text-slate-950">{index + 1}</span><span className="w-px flex-1 bg-gradient-to-b from-cyan-300/50 to-slate-700" /></div><div className="min-w-0 flex-1 pb-5"><div className="mb-2 flex items-center gap-2"><span className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">{index === 0 ? "Start here" : `Leg ${index + 1}`}</span><span className="rounded-full border border-slate-700 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-400">{leg.mode === "pnr" ? "Booked" : "Planned"}</span></div><div className="rounded-2xl border border-slate-700/80 bg-slate-950/45 p-4 transition hover:border-cyan-400/40 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0"><p className="truncate text-lg font-bold text-white">{leg.trainNumber} <span className="font-medium text-slate-400">· {leg.trainName}</span></p><p className="mt-1 text-sm text-slate-400">{leg.source.name || leg.source.code} <span className="px-1 text-cyan-400">→</span> {leg.destination.name || leg.destination.code}</p></div>{showActions && <div className="flex gap-2">{onEdit && <button className="button-secondary" onClick={onEdit}>Edit station</button>}<button className="button-danger" onClick={onDelete}>Remove</button></div>}</div><div className="mt-5 grid gap-3 border-t border-slate-800 pt-4 sm:grid-cols-3"><TimeDetail label="Departs" value={leg.departure} date={formatLegDate(leg.journeyDate, leg.departureDay)} code={leg.source.code} /><TimeDetail label="Arrives" value={leg.arrival} date={formatLegDate(leg.journeyDate, leg.arrivalDay)} code={leg.destination.code} /><TimeDetail label="Travel time" value={leg.durationMinutes ? formatDuration(leg.durationMinutes) : "Unavailable"} date="" code={leg.journeyDate} /></div>{leg.bookingStatus && <div className="mt-4 rounded-xl border border-emerald-400/20 bg-emerald-400/5 px-3 py-2 text-xs font-semibold text-emerald-300">Booking status: {leg.bookingStatus}</div>}</div>{index === total - 1 && <div className="mt-3 flex items-center gap-2 text-sm text-slate-400"><span className="h-2 w-2 rounded-full bg-emerald-300" />Final destination: <strong className="text-slate-200">{leg.destination.name || leg.destination.code}</strong></div>}</div></div>;
}

function DelayPanel({ trainNumber, live, loading, simulatedDelay, onRefresh, onSimulate }: { trainNumber: string; live?: LegLive; loading: boolean; simulatedDelay?: number; onRefresh: () => void; onSimulate: (minutes: number | null) => void }) {
  const simulating = simulatedDelay !== undefined;
  const label = simulating ? "Simulation" : loading ? "Checking live status" : live?.source === "live" ? "Live" : live?.source === "disrupted" ? "Service notice" : "Timetable only";
  const tone = simulating ? "border-violet-400/40 bg-violet-400/10 text-violet-200" : live?.source === "live" ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300" : live?.source === "disrupted" ? "border-rose-400/30 bg-rose-400/10 text-rose-300" : "border-slate-600 bg-slate-800/60 text-slate-300";
  const message = simulating ? `Showing what happens if ${trainNumber} arrives ${simulatedDelay} min late. This is not real data.` : loading ? `Checking where ${trainNumber} is…` : live?.message ?? "Timetable times are used.";
  const updated = live?.updatedAt && !simulating ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(live.updatedAt)) : null;
  const sliderValue = simulatedDelay ?? (live?.source === "live" ? Math.min(240, live.delayMinutes) : 0);
  return <div className="mt-3 rounded-xl border border-slate-700/70 bg-slate-950/35 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${tone}`}>{label}</span>{!simulating && <button type="button" className="text-xs font-semibold text-cyan-300 underline disabled:opacity-50" onClick={onRefresh} disabled={loading}>Refresh live status</button>}</div>
    <p className="mt-2 text-sm leading-6 text-slate-300" aria-live="polite">{message}</p>
    {updated && <p className="mt-1 text-xs text-slate-500">Report time: {updated} IST</p>}
    <div className="mt-3 border-t border-slate-800 pt-3"><label className="block text-xs font-semibold text-slate-400">What if {trainNumber} is late? <strong className="text-slate-200">{sliderValue} min</strong><input type="range" min={0} max={240} step={5} value={sliderValue} onChange={(event) => onSimulate(Number(event.target.value))} className="mt-2 w-full accent-violet-400" /></label>{simulating && <button type="button" className="button-secondary mt-2" onClick={() => onSimulate(null)}>Stop simulation</button>}</div>
  </div>;
}

function ConnectionBlock({ fromLeg, toLeg, risk, live, liveLoading, simulatedDelay, onRefreshLive, onSimulate, alternativeState, onShowAlternatives, onRetryAlternatives }: { fromLeg: JourneyPlanLeg; toLeg: JourneyPlanLeg; risk?: ConnectionRisk; live?: LegLive; liveLoading: boolean; simulatedDelay?: number; onRefreshLive: () => void; onSimulate: (minutes: number | null) => void; alternativeState?: AlternativeState; onShowAlternatives: () => void; onRetryAlternatives: () => void }) {
  if (!risk) return null;
  // Fallback trains are scored with the same delay as the connection above them.
  const alternativesDate = alternativeState?.date ?? toLeg.journeyDate;
  const catchable = alternativeState ? catchableAlternatives(alternativeState.options.map(({ train }) => train), fromLeg, alternativesDate, risk.delayMinutes) : [];
  const alternatives = alternativeState && { ...alternativeState, options: catchable, error: alternativeState.options.length && !catchable.length ? `No train on ${formatLegDate(alternativesDate, 0)} can be caught with this delay.` : alternativeState.error };
  const colors = risk.level === "safe" ? "border-emerald-400/25 bg-emerald-400/5" : risk.level === "watch" ? "border-amber-400/30 bg-amber-400/5" : risk.level === "at-risk" ? "border-rose-400/35 bg-rose-400/5" : "border-slate-700 bg-slate-950/35";
  const riskText = risk.level === "safe" ? "Connection looks comfortable" : risk.level === "watch" ? "Connection needs attention" : risk.level === "at-risk" ? "Connection is at risk" : "Connection data is incomplete";
  return <div className="relative ml-8 border-l border-dashed border-slate-700 py-4 pl-6 sm:ml-10 sm:pl-8"><div className={`rounded-2xl border p-4 ${colors}`}><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">Transfer at</p><p className="mt-1 font-bold text-white">{risk.interchange.name || risk.interchange.code} <span className="font-normal text-slate-500">({risk.interchange.code})</span></p></div><span className={`risk-pill risk-${risk.level}`}>{riskText}</span></div><div className="mt-4 grid gap-3 sm:grid-cols-2"><div className="rounded-xl border border-slate-700/70 bg-slate-950/35 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Arrive on</p><p className="mt-1 text-sm font-bold text-white">{fromLeg.trainNumber} · {fromLeg.trainName}</p><p className="mt-1 text-sm text-slate-300">{formatDateTime(fromLeg.journeyDate, fromLeg.arrivalDay, fromLeg.arrival)}</p></div><div className="rounded-xl border border-slate-700/70 bg-slate-950/35 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Depart on</p><p className="mt-1 text-sm font-bold text-white">{toLeg.trainNumber} · {toLeg.trainName}</p><p className="mt-1 text-sm text-slate-300">{formatDateTime(toLeg.journeyDate, toLeg.departureDay, toLeg.departure)}</p></div></div><p className="mt-3 text-sm leading-6 text-slate-300">{risk.explanation}</p><DelayPanel trainNumber={fromLeg.trainNumber} live={live} loading={liveLoading} simulatedDelay={simulatedDelay} onRefresh={onRefreshLive} onSimulate={onSimulate} /><div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500"><span>Scheduled gap: <strong className="text-slate-300">{risk.scheduledBufferMinutes ?? "—"} min</strong></span><span>{simulatedDelay !== undefined ? "Simulated delay" : "Delay applied"}: <strong className="text-slate-300">{risk.delayMinutes} min</strong></span><span>Transfer allowance: <strong className="text-slate-300">{risk.transferMinutes} min</strong></span><span>Usable buffer: <strong className="text-slate-300">{risk.remainingBufferMinutes ?? "—"} min</strong></span></div><div className="mt-4"><button className="button-secondary" onClick={onShowAlternatives} disabled={alternativeState?.loading}>{alternativeState?.loading ? "Finding fallback trains…" : alternativeState?.loaded ? "Refresh alternatives" : "Show alternative trains"}</button>{alternatives?.loaded && <AlternativeList state={alternatives} onRetry={onRetryAlternatives} />}</div></div></div>;
}

function AlternativeList({ state, onRetry }: { state: AlternativeState; onRetry: () => void }) {
  return <div className="mt-4 space-y-2 border-t border-slate-700/70 pt-4"><p className="text-xs font-bold uppercase tracking-[0.16em] text-cyan-300">Fallback options{state.date && ` · ${formatLegDate(state.date, 0)}`}</p>{state.options.map(({ train, risk }) => <div key={`${train.number}-${train.from.departure}`} className="rounded-xl border border-slate-700 bg-slate-950/55 p-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-bold text-white">{train.number} <span className="font-medium text-slate-400">· {train.name}</span></p><p className="mt-1 text-xs text-slate-400">{train.from.departure ?? "—"} → {train.to.arrival ?? "—"} · {train.durationMinutes ? formatDuration(train.durationMinutes) : "Duration unavailable"}</p></div>{risk && <span className={`risk-pill risk-${risk.level}`}>{risk.level} · {risk.remainingBufferMinutes ?? "—"} min buffer</span>}</div><p className="mt-2 text-[11px] text-slate-500">Suggestion only. Confirm ticket rules before boarding.</p></div>)}{state.error && <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400"><span>{state.error}</span><button className="font-semibold text-cyan-300 underline" onClick={onRetry}>Try again</button></div>}</div>;
}

function AssistantPlanner({ onOptions }: { onOptions: (options: PlannedOption[]) => void }) {
  const [assistantTab, setAssistantTab] = useState<"route" | "chat">("route");
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [travelDate, setTravelDate] = useState(todayLocal());
  const [priority, setPriority] = useState("balanced");
  const [options, setOptions] = useState<TrainSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState<Array<{ role: "user" | "assistant"; content: string }>>([]);
  const [chatLoading, setChatLoading] = useState(false);

  async function search(event: FormEvent) {
    event.preventDefault();
    setError(""); setOptions([]); setLoading(true);
    try {
      const response = await fetch("/api/journeys/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ from: origin, to: destination, date: travelDate, maxTransfers: priority === "comfortable" ? 1 : 2, minTransferMinutes: priority === "safest" ? 90 : 60 }) });
      const result = await readJson<{ data: unknown }>(response);
      const plans = normalizeRoutePlans(result.data);
      onOptions(plans);
      if (!plans.length) setError("No direct or connecting journeys were found for this date. Try another date or allow more transfers.");
    } catch (searchError) { setError(searchError instanceof Error ? searchError.message : "Could not search trains right now."); }
    finally { setLoading(false); }
  }

  async function askAssistant(event: FormEvent) {
    event.preventDefault();
    const content = chatInput.trim();
    if (!content || chatLoading) return;
    const nextMessages = [...chatMessages, { role: "user" as const, content }];
    setChatMessages(nextMessages); setChatInput(""); setChatLoading(true);
    try {
      const response = await fetch("/api/assistant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: nextMessages }) });
      const result = await readJson<{ data: { text: string; options: PlannedOption[] } }>(response);
      if (result.data.options?.length) onOptions(result.data.options);
      setChatMessages((current) => [...current, { role: "assistant", content: result.data.text }]);
    } catch (assistantError) {
      setChatMessages((current) => [...current, { role: "assistant", content: assistantError instanceof Error ? assistantError.message : "The travel assistant is temporarily unavailable." }]);
    } finally { setChatLoading(false); }
  }

  return <section className="rounded-[2rem] border border-cyan-400/20 bg-gradient-to-br from-[#102438] via-[#0c1828] to-[#0c1828] p-5 shadow-xl sm:p-7">
    <p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-300">AI trip assistant</p>
    <h2 className="mt-2 text-2xl font-bold text-white">Tell us where you want to go</h2>
    <p className="mt-2 text-sm leading-6 text-slate-400">We’ll compare practical train routes, journey time, estimated cost, transfer convenience, and connection risk.</p>
    <div className="mt-6 flex gap-1 rounded-xl bg-slate-950/50 p-1" role="tablist" aria-label="Assistant mode">
      <button type="button" role="tab" aria-selected={assistantTab === "route"} className={assistantTab === "route" ? "tab-active flex-1" : "tab flex-1"} onClick={() => setAssistantTab("route")}>Plan a route</button>
      <button type="button" role="tab" aria-selected={assistantTab === "chat"} className={assistantTab === "chat" ? "tab-active flex-1" : "tab flex-1"} onClick={() => setAssistantTab("chat")}>Chat with assistant <span className="ml-1 text-[10px] opacity-75">NEXT</span></button>
    </div>
    {assistantTab === "route" ? <div>
    <form onSubmit={(event) => void search(event)}>
    <div className="mt-6 grid gap-4 sm:grid-cols-2">
      <Field label="Starting station" value={origin} onChange={setOrigin} placeholder="Search city or station name" />
      <Field label="Destination" value={destination} onChange={setDestination} placeholder="Search city or station name" />
      <DatePicker value={travelDate} onChange={setTravelDate} />
      <label className="block text-xs font-bold uppercase tracking-wide text-slate-400">What matters most?
        <select value={priority} onChange={(event) => setPriority(event.target.value)} className="input mt-2 w-full normal-case tracking-normal">
          <option value="balanced">Balanced: time, cost, comfort, and safety</option>
          <option value="fastest">Shortest travel time</option>
          <option value="budget" disabled>Lower estimated fare (fare data unavailable)</option>
          <option value="comfortable">Fewer transfers and longer connections</option>
          <option value="safest">Lower risk of missing a connection</option>
        </select>
      </label>
    </div>
    <button type="submit" className="button mt-5 w-full sm:w-auto" disabled={!origin.trim() || !destination.trim() || loading}>{loading ? "Searching trains…" : "Find recommended journeys"}</button>
    </form>
    {error && <p className="mt-4 rounded-xl border border-rose-400/20 bg-rose-400/5 p-3 text-sm text-rose-200" role="alert">{error}</p>}
    <p className="mt-4 text-xs leading-5 text-slate-500">RailRadar returns direct and connecting options with transfer risk. Fare comparison is unavailable in this planner response.</p>
    </div> : <div className="mt-6 rounded-2xl border border-cyan-400/15 bg-cyan-400/5 p-4 sm:p-5">
      <p className="text-sm font-bold text-white">Describe your travel needs</p>
      <p className="mt-2 text-sm leading-6 text-slate-400">Tell the assistant things like “I need to reach Ahmedabad before 8 PM, prefer fewer changes, and want a comfortable connection.”</p>
      <div className="mt-4 max-h-72 space-y-3 overflow-y-auto rounded-xl border border-slate-700/70 bg-slate-950/35 p-3" aria-live="polite">
        {chatMessages.length === 0 && <p className="text-sm leading-6 text-slate-500">Try: “Plan a safe journey from Gwalior to Ahmedabad tomorrow. I prefer fewer changes and at least one hour between trains.”</p>}
        {chatMessages.map((message, index) => <div key={`${message.role}-${index}`} className={`rounded-xl px-3 py-2 text-sm leading-6 ${message.role === "user" ? "ml-5 bg-cyan-400/10 text-cyan-50" : "mr-5 bg-slate-800/70 text-slate-200"}`}><p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">{message.role === "user" ? "You" : "JourneyPilot"}</p>{message.content}</div>)}
      </div>
      <form onSubmit={(event) => void askAssistant(event)} className="mt-4">
        <textarea value={chatInput} onChange={(event) => setChatInput(event.target.value)} className="field min-h-28 w-full resize-y" placeholder="Tell me where you want to travel and what matters to you…" disabled={chatLoading} />
        <div className="mt-3 flex flex-wrap items-center gap-3"><button type="submit" className="button w-full sm:w-auto" disabled={!chatInput.trim() || chatLoading}>{chatLoading ? "Checking routes…" : "Ask travel assistant"}</button><span className="text-xs text-slate-500">Uses verified station, timetable, and transfer data.</span></div>
      </form>
    </div>}
  </section>;
}

function AssistantRouteOptions({ options, expandedId, onExpand, onChoose }: { options: PlannedOption[]; expandedId: string | null; onExpand: (id: string | null) => void; onChoose: (option: PlannedOption) => void }) {
  return <section className="rounded-[2rem] border border-slate-800 bg-[#0c1828] p-5 shadow-xl sm:p-7"><p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-300">Suggested journeys</p><h2 className="mt-2 text-2xl font-bold text-white">Choose a route</h2><p className="mt-2 text-sm text-slate-400">Options use RailRadar transfer and reliability estimates, then prefer safer connections and shorter total travel time.</p><div className="mt-5 space-y-3">{options.slice(0, 8).map((option, index) => <article key={option.plan.id} className={`rounded-2xl border p-4 ${index < 3 ? "border-cyan-300/50 bg-cyan-300/[0.08] shadow-[0_0_22px_rgba(34,211,238,0.1)]" : "border-slate-700 bg-slate-950/35"}`}><button className="w-full text-left" onClick={() => onExpand(expandedId === option.plan.id ? null : option.plan.id)} aria-expanded={expandedId === option.plan.id}><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-bold text-white">{option.plan.legs[0]?.source.name} → {option.plan.legs.at(-1)?.destination.name}</span>{index < 3 && <span className="rounded-full bg-cyan-300/15 px-2 py-1 text-[10px] font-bold uppercase text-cyan-100">Top {index + 1} suggestion</span>}</div><p className="mt-2 text-xs text-slate-300">{option.transfers} transfer{option.transfers === 1 ? "" : "s"} · {formatDuration(option.durationMinutes)} · {option.risk} risk · {option.reliability} reliability</p><p className="mt-1 text-xs text-cyan-200">{expandedId === option.plan.id ? "Hide details" : "View trains and connection details"}</p></button>{expandedId === option.plan.id && <><div className="mt-4">{option.plan.legs.map((leg, legIndex) => <div key={leg.id}><TimelineLeg leg={leg} index={legIndex} total={option.plan.legs.length} onDelete={() => {}} showActions={false} />{legIndex < option.plan.legs.length - 1 && <div className="ml-12 mb-4 rounded-xl border border-emerald-400/20 bg-emerald-400/5 p-3 text-xs text-slate-300">Change at {leg.destination.name}. Scheduled connection feasibility is assessed by RailRadar; confirm transfer details before travel.</div>}</div>)}</div><button type="button" className="button mt-3 w-full" onClick={() => onChoose(option)}>Use this journey</button></>}</article>)}</div></section>;
}

function ManualPlanner(props: { date: string; setDate: (value: string) => void; from: string; setFrom: (value: string) => void; to: string; setTo: (value: string) => void; sourceCode: string; derivedBoarding: Station | null; editingIndex: number | null; rebuildingRoute: boolean; trains: Array<{ train: TrainSummary; risk: ConnectionRisk | null }>; suggestedTrainNumbers: string[]; loading: string; onFind: (event: FormEvent) => void; onSelect: (train: TrainSummary) => void; onStartOver: () => void }) {
  return <section className="rounded-[2rem] border border-slate-800 bg-gradient-to-b from-[#102034] to-[#0c1828] p-5 shadow-xl sm:p-6">
    <div className="flex items-start justify-between gap-3">
      <SectionHeading eyebrow={props.editingIndex === null ? "Add a leg" : "Edit a leg"} title={props.derivedBoarding ? `Continue from ${props.derivedBoarding.name}` : "Start your route"} description={props.derivedBoarding ? "Your next boarding station is locked to the previous train's destination." : "Choose your first boarding station, destination, and date."} />
      <button type="button" className="button-secondary shrink-0 px-3 py-2 text-xs" onClick={props.onStartOver}>Start over</button>
    </div>
    <form onSubmit={props.onFind} className="mt-6 space-y-4">
      {props.rebuildingRoute && <p className="rounded-xl border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-xs leading-5 text-amber-100">You changed a middle leg. Choose a train from this new destination to the next planned station; later legs will be rebuilt one at a time.</p>}
      <div className="space-y-4"><Field label="Boarding station" value={props.sourceCode} onChange={(value) => props.setFrom(value.toUpperCase())} placeholder="Search city or station name" disabled={Boolean(props.derivedBoarding)} /><Field label="Next destination" value={props.to} onChange={(value) => props.setTo(value.toUpperCase())} placeholder="Search city or station name" /></div>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto]"><DatePicker value={props.date} onChange={props.setDate} /><button className="button self-end px-6" disabled={props.loading === "trains"}>{props.loading === "trains" ? "Searching…" : props.editingIndex === null ? "Find trains" : "Find replacement"}</button></div>
    </form>
    <p className="mt-4 rounded-xl border border-cyan-400/15 bg-cyan-400/5 px-3 py-2 text-xs leading-5 text-slate-400">Choose a station from the suggestions so we search using the correct railway station code.</p>
    {props.trains.length > 0 && <div className="mt-7 border-t border-slate-800 pt-5"><div className="mb-3 flex items-center justify-between gap-3"><div><p className="text-sm font-bold text-white">Available trains</p><p className="text-xs text-slate-500">{props.suggestedTrainNumbers.length ? "Suggested connections are listed first." : "No connection has a positive transfer buffer; review times before selecting."}</p></div><span className="badge">{props.trains.length} found</span></div><div className="space-y-2">{props.trains.map(({ train, risk }) => { const suggestionRank = props.suggestedTrainNumbers.indexOf(train.number); return <TrainOption key={`${train.number}-${train.from.departure}`} train={train} risk={risk} suggestionRank={suggestionRank < 0 ? null : suggestionRank + 1} onSelect={() => props.onSelect(train)} />; })}</div></div>}
  </section>;
}

function PnrPlanner(props: { pnr: string; setPnr: (value: string) => void; loading: string; plan: JourneyPlan; onImport: (event: FormEvent) => void; onDelete: (index: number) => void; onStartOver: () => void }) {
  return <section className="rounded-[2rem] border border-slate-800 bg-[#0c1828] p-5 shadow-xl sm:p-6">
    <div className="flex items-start justify-between gap-3"><SectionHeading eyebrow="Booked journey" title="Import your PNRs" description="Add each booked leg. The route view will place connections and fallback options between them." /><button type="button" className="button-secondary shrink-0 px-3 py-2 text-xs" onClick={props.onStartOver}>Start over</button></div>
    <form onSubmit={props.onImport} className="mt-6 space-y-4"><div><label className="label">10-digit PNR</label><input value={props.pnr} onChange={(event) => props.setPnr(event.target.value.replace(/\D/g, ""))} inputMode="numeric" maxLength={10} placeholder="Enter PNR number" className="field w-full" required /></div><button className="button w-full" disabled={props.loading === "pnr"}>{props.loading === "pnr" ? "Importing…" : "Add booked leg"}</button></form>
    <div className="mt-5 rounded-xl border border-amber-400/15 bg-amber-400/5 p-3 text-xs leading-5 text-slate-400">PNR availability depends on your railway data provider plan. Imported legs remain visible even when live timing data is unavailable.</div>
    {props.plan.legs.length > 0 && <div className="mt-7 border-t border-slate-800 pt-5"><p className="text-sm font-bold text-white">Imported in this plan</p><div className="mt-3 space-y-2">{props.plan.legs.map((leg, index) => <div key={leg.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3"><div className="min-w-0"><p className="truncate text-sm font-semibold">{leg.trainNumber} · {leg.trainName}</p><p className="mt-1 text-xs text-slate-500">{leg.source.code} → {leg.destination.code}</p></div><button className="button-danger" onClick={() => props.onDelete(index)}>Remove</button></div>)}</div></div>}
  </section>;
}

function TrainOption({ train, risk, suggestionRank, onSelect }: { train: TrainSummary; risk: ConnectionRisk | null; suggestionRank: number | null; onSelect: () => void }) {
  const suggested = suggestionRank !== null;
  return <button onClick={onSelect} className={`w-full rounded-2xl border p-4 text-left transition ${suggested ? "border-cyan-200/90 bg-gradient-to-r from-cyan-300/15 via-sky-300/10 to-cyan-200/5 shadow-[0_0_24px_rgba(34,211,238,0.12)] ring-1 ring-cyan-200/20 hover:shadow-[0_0_30px_rgba(34,211,238,0.2)]" : "border-slate-700 bg-slate-950/35 hover:border-slate-500"}`}><div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><p className="font-bold text-white">{train.number} <span className="font-medium text-slate-300">· {train.name}</span></p>{suggested && <span className="badge border border-cyan-100/30 bg-cyan-100 text-slate-950 shadow-[0_0_14px_rgba(103,232,249,0.25)]">Suggested #{suggestionRank}</span>}</div><p className="mt-2 text-sm text-slate-200">{train.from.departure ?? "—"} <span className="px-1 text-cyan-300">→</span> {train.to.arrival ?? "—"}</p><p className="mt-1 text-xs text-slate-400">{train.type || "Train service"} · {train.durationMinutes ? formatDuration(train.durationMinutes) : "Duration unavailable"}</p>{risk && <p className={`mt-3 text-xs font-bold uppercase tracking-wide ${riskColor(risk.level)}`}>{risk.level} · {risk.remainingBufferMinutes ?? "—"} min usable buffer</p>}</div><span className="rounded-lg border border-slate-600 px-3 py-2 text-xs font-bold text-slate-100">Select</span></div></button>;
}

function EmptyJourney() { return <div className="flex min-h-[420px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-700/80 bg-slate-950/20 px-6 text-center"><div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-cyan-300/20 bg-cyan-300/10 text-2xl text-cyan-300">↕</div><h3 className="mt-5 text-lg font-bold text-white">Your route is waiting</h3><p className="mt-2 max-w-sm text-sm leading-6 text-slate-500">Search for your first train or import a booked leg. Each connection will appear here as a simple vertical journey.</p></div>; }
function SectionHeading({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) { return <div><p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-400">{eyebrow}</p><h2 className="mt-2 text-2xl font-bold tracking-tight text-white">{title}</h2><p className="mt-2 text-sm leading-6 text-slate-400">{description}</p></div>; }
function EmailMonitoringCard({ preferences, onChange, onSave, saving, message }: { preferences: TripMonitoringPreferences; onChange: (preferences: TripMonitoringPreferences) => void; onSave: () => void; saving: boolean; message: string }) {
  const update = (changes: Partial<TripMonitoringPreferences>) => onChange({ ...preferences, ...changes });
  return <section className="rounded-2xl border border-cyan-300/20 bg-gradient-to-br from-[#102237] to-[#0c1828] p-5 shadow-lg shadow-cyan-950/10">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-cyan-300">Journey alerts</p><h2 className="mt-2 text-xl font-bold text-white">Email monitoring for this journey</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">Choose whether JourneyPilot checks train delays and emails you when a connection may be missed. Alerts use simple schedule and delay calculations.</p></div>
      <label className="flex items-center gap-3 rounded-xl border border-slate-700 bg-slate-950/40 px-3 py-2 text-sm font-semibold text-slate-200"><input type="checkbox" checked={preferences.enabled} onChange={(event) => update({ enabled: event.target.checked })} className="h-4 w-4 accent-cyan-400" />Email alerts on</label>
    </div>
    <div className={`mt-4 grid gap-4 sm:grid-cols-2 ${preferences.enabled ? "" : "opacity-50"}`}>
      <label className="flex flex-col gap-2 text-xs font-bold uppercase tracking-wide text-slate-500">Check frequency<select className="field normal-case tracking-normal" value={preferences.intervalMinutes} disabled={!preferences.enabled} onChange={(event) => update({ intervalMinutes: Number(event.target.value) as 30 | 60 })}><option value={30}>Every 30 minutes</option><option value={60}>Every 60 minutes</option></select></label>
      <div className="space-y-2 text-sm text-slate-300"><label className="flex items-center gap-2"><input type="checkbox" checked={preferences.notifyOnDelay} disabled={!preferences.enabled} onChange={(event) => update({ notifyOnDelay: event.target.checked })} className="accent-cyan-400" />Email me about significant train delays</label><label className="flex items-center gap-2"><input type="checkbox" checked={preferences.notifyOnConnectionRisk} disabled={!preferences.enabled} onChange={(event) => update({ notifyOnConnectionRisk: event.target.checked })} className="accent-cyan-400" />Email me if a connection may be missed</label></div>
    </div>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p aria-live="polite" className="text-xs text-slate-400">{message || "Settings apply only to the journey shown above. You can turn monitoring off at any time."}</p><button type="button" className="button px-5" onClick={onSave} disabled={saving}>{saving ? "Saving…" : "Save email settings"}</button></div>
  </section>;
}

function DatePicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const selected = value ? parseDate(value) : null;
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => new Date(1970, 0, 1));
  const firstDay = new Date(month.getFullYear(), month.getMonth(), 1).getDay();
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const monthName = month.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const label = selected ? selected.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "Choose journey date";
  const choose = (day: number) => { const picked = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`; onChange(picked); setOpen(false); };
  return <div className="relative"><label className="label">Journey date</label><button type="button" className="date-trigger" onClick={() => { const current = value ? parseDate(value) : new Date(); setMonth(new Date(current.getFullYear(), current.getMonth(), 1)); setOpen((isOpen) => !isOpen); }}><span className="date-icon">▣</span><span className={value ? "text-slate-100" : "text-slate-500"}>{label}</span><span className="ml-auto text-xs text-slate-500">⌄</span></button>{open && <div className="calendar-popover absolute left-0 top-[4.35rem] z-40 w-[min(19rem,calc(100vw-3rem))] rounded-2xl border border-slate-700 bg-[#101d2e] p-4 shadow-2xl"><div className="flex items-center justify-between"><button type="button" className="calendar-nav" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button><p className="text-sm font-bold text-white">{monthName}</p><button type="button" className="calendar-nav" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button></div><div className="mt-4 grid grid-cols-7 text-center text-[10px] font-bold uppercase text-slate-600">{["S", "M", "T", "W", "T", "F", "S"].map((day, index) => <span key={`${day}-${index}`}>{day}</span>)}</div><div className="mt-2 grid grid-cols-7 gap-1 text-center">{Array.from({ length: firstDay }).map((_, index) => <span key={`empty-${index}`} />)}{Array.from({ length: days }, (_, index) => index + 1).map((day) => { const dayValue = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`; return <button type="button" key={dayValue} className={`calendar-day ${dayValue === value ? "calendar-day-selected" : ""}`} onClick={() => choose(day)}>{day}</button>; })}</div><button type="button" className="mt-4 w-full rounded-lg border border-cyan-400/20 bg-cyan-400/5 px-3 py-2 text-xs font-bold text-cyan-300 hover:bg-cyan-400/10" onClick={() => { const now = new Date(); setMonth(new Date(now.getFullYear(), now.getMonth(), 1)); onChange(todayLocal()); setOpen(false); }}>Use today</button></div>}</div>;
}

function parseDate(value: string) { const [year, month, day] = value.split("-").map(Number); return new Date(year, month - 1, day); }

function Field({ label, value, onChange, placeholder, disabled = false }: { label: string; value: string; onChange: (value: string) => void; placeholder: string; disabled?: boolean }) {
  const [matches, setMatches] = useState<Station[]>([]);
  const [open, setOpen] = useState(false);
  const [stationSearchState, setStationSearchState] = useState<"idle" | "loading" | "error">("idle");
  const [stationSearchError, setStationSearchError] = useState("");
  const [retrySearch, setRetrySearch] = useState(0);
  const queryActive = useRef(false);

  useEffect(() => {
    const query = value.trim();
    if (disabled || query.length < 2 || !queryActive.current) { setStationSearchState("idle"); setStationSearchError(""); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setStationSearchState("loading"); setStationSearchError("");
      try {
        setMatches(await lokoStationSearch.findStations(query, controller.signal));
        setStationSearchState("idle");
        if (queryActive.current) setOpen(true);
      } catch (error) {
        if (controller.signal.aborted) return;
        setMatches([]); setStationSearchState("error"); setStationSearchError(error instanceof Error ? error.message : "Station search is temporarily unavailable.");
      }
    }, 400);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [disabled, retrySearch, value]);

  const visibleMatches = disabled || value.trim().length < 2 ? [] : matches;
  return <div className="relative"><label className="label">{label}</label><div className="relative"><input value={value} onFocus={() => { if (queryActive.current) setOpen(visibleMatches.length > 0 || stationSearchState !== "idle"); }} onBlur={() => window.setTimeout(() => setOpen(false), 150)} onChange={(event) => { queryActive.current = true; onChange(event.target.value); setOpen(true); }} placeholder={placeholder} className="field w-full pr-10" disabled={disabled} required /><span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-600">⌄</span></div>{open && queryActive.current && value.trim().length >= 2 && <div role="listbox" className="station-menu absolute left-0 right-0 top-[4.35rem] z-40 max-h-72 overflow-y-auto rounded-xl border border-slate-700 bg-[#101d2e] p-1 shadow-2xl">{stationSearchState === "loading" && <p className="px-3 py-4 text-sm text-slate-400">Searching stations…</p>}{stationSearchState === "error" && <div className="flex items-center justify-between gap-3 px-3 py-3 text-xs text-rose-200"><span>{stationSearchError}</span><button type="button" className="shrink-0 font-bold text-cyan-300" onMouseDown={(event) => event.preventDefault()} onClick={() => setRetrySearch((count) => count + 1)}>Retry</button></div>}{stationSearchState === "idle" && visibleMatches.length === 0 && <p className="px-3 py-4 text-sm text-slate-400">No matching stations found.</p>}{stationSearchState === "idle" && visibleMatches.length > 0 && <><p className="px-3 pb-1 pt-2 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Select a station</p>{visibleMatches.map((station) => <button type="button" key={station.code} className="station-option" onMouseDown={(event) => event.preventDefault()} onClick={() => { queryActive.current = false; onChange(station.code); setOpen(false); }}><span className="station-code">{station.code}</span><span className="station-name"><strong>{station.name || station.code}</strong><small>{station.city ? `${station.city} · Railway station` : "Railway station"}</small></span><span aria-hidden="true" className="text-slate-500">›</span></button>)}</>}</div>}</div>;
}
function formatLegDate(journeyDate: string, day: number | null) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(journeyDate) || day === null) return "Date unavailable";
  const date = new Date(`${journeyDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + day);
  return new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
}

function formatDateTime(journeyDate: string, day: number | null, time: string | null) {
  return time ? `${formatLegDate(journeyDate, day)} · ${time}` : "Time unavailable";
}

function TimeDetail({ label, value, date, code }: { label: string; value: string | null; date: string; code: string }) { return <div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-600">{label}</p><p className="mt-1 text-base font-bold text-white">{value ?? "Unavailable"}</p>{date && <p className="mt-0.5 text-xs text-slate-400">{date}</p>}<p className="mt-0.5 text-xs text-slate-500">{code}</p></div>; }
function stationSummary(station: Station) { return `${station.name || station.code} (${station.code})`; }
function formatDuration(minutes: number) { const hours = Math.floor(minutes / 60); const remaining = minutes % 60; return hours ? `${hours}h ${remaining ? `${remaining}m` : ""}`.trim() : `${remaining}m`; }
function riskColor(level: ConnectionRisk["level"]) { return level === "safe" ? "text-emerald-300" : level === "watch" ? "text-amber-300" : level === "at-risk" ? "text-rose-300" : "text-slate-400"; }
