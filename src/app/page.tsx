"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { fetchAuthSession } from "aws-amplify/auth";
import type { ConnectionRisk, ImportedJourney, JourneyPlan, JourneyPlanLeg, Station, TrainSummary } from "@/lib/journey/types";
import { checkOptions, optionSearchDate, reaches, type LegOption } from "@/lib/journey/alternatives";
import { addLeg, createJourneyPlan, legFromImportedJourney, legFromTrain, nextBoardingStation, removeLeg, replaceLeg, swapLegs } from "@/lib/journey/plan";
import { calculateLiveConnectionRisks, effectiveDelay, timetable, type LegLive } from "@/lib/journey/live";
import { usePlatforms, type LegPlatforms } from "@/lib/platforms/use-transfers";
import { arrivalDate, calculateCandidateRisk, defaultRiskThresholds } from "@/lib/journey/risk";
import { trainRecommendationStrategy } from "@/lib/journey/recommendations";
import { lokoStationSearch } from "@/lib/providers/loko-station-search.client";
import { defaultTripMonitoringPreferences, type TripMonitoringPreferences } from "@/lib/notifications/types";
import { normalizeRoutePlans, type PlannedOption } from "@/lib/journey/planner";
import AuthGate, { useAuth } from "@/components/AuthGate";
import { ConnectionBlock } from "@/components/ConnectionCard";
import { TrainOptions, type OptionsReason, type OptionsState } from "@/components/TrainOptions";
import { ThemeToggle } from "@/components/ThemeToggle";

type ApiError = { error?: { message?: string } };
/** What is being built on one tab, kept while the user is on the other one. */
type WorkspaceDraft = { plan: JourneyPlan; monitoring: TripMonitoringPreferences; from: string; to: string; date: string; editingIndex: number | null; rebuildTargets: Station[]; isRebuildingRoute: boolean };
type SavedTrip = { plan: JourneyPlan; updatedAt: string; monitoring?: TripMonitoringPreferences };

const REFRESH_FAILED = " The refresh failed, so this is the last report received.";
const WORKSPACE_TAB_KEY = "journeypilot-workspace-tab";
type WorkspaceTab = "chat-ai" | "smart-explorer" | "manual" | "pnr";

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
  const { status, email, guestName, openAuth, openGuestPrompt, signOutUser } = useAuth();
  const [plan, setPlan] = useState<JourneyPlan>({ id: "draft", mode: "manual", legs: [] });
  const [mode, setMode] = useState<JourneyPlan["mode"]>("manual");
  const [assistantOpen, setAssistantOpen] = useState(true);
  const [assistantView, setAssistantView] = useState<"chat" | "route">("chat");
  const [assistantOptions, setAssistantOptions] = useState<PlannedOption[]>([]);
  const [expandedAssistantOption, setExpandedAssistantOption] = useState<string | null>(null);
  const [savedJourneysCollapsed, setSavedJourneysCollapsed] = useState(false);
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
  const [optionStates, setOptionStates] = useState<Record<string, OptionsState>>({});
  const [optionsOpen, setOptionsOpen] = useState<Record<string, boolean>>({});
  const [savedTrips, setSavedTrips] = useState<SavedTrip[]>([]);
  const [tripMessage, setTripMessage] = useState("");
  const [tripLoading, setTripLoading] = useState(false);
  const [monitoring, setMonitoring] = useState<TripMonitoringPreferences>(defaultTripMonitoringPreferences);
  const [monitoringSaving, setMonitoringSaving] = useState(false);
  const [monitoringMessage, setMonitoringMessage] = useState("");
  const cloudReady = useRef(false);
  const firstPlanLoad = useRef(false);
  const requestedOptions = useRef(new Set<string>());
  const requestedLive = useRef(new Set<string>());
  const drafts = useRef<Partial<Record<JourneyPlan["mode"], WorkspaceDraft>>>({});
  const [live, setLive] = useState<Record<string, LegLive>>({});
  const [liveLoading, setLiveLoading] = useState<Record<string, boolean>>({});
  // What-if delays are for exploring only: they are never saved with the journey.
  const [simulated, setSimulated] = useState<Record<string, number>>({});

  useEffect(() => {
    try {
      const savedTab = localStorage.getItem(WORKSPACE_TAB_KEY);
      if (savedTab === "manual" || savedTab === "pnr") {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage can only be read after hydration
        setMode(savedTab);
        setAssistantOpen(false);
      } else if (savedTab === "smart-explorer") {
        setAssistantOpen(true);
        setAssistantView("route");
      } else if (savedTab === "chat-ai" || savedTab === "assistant") {
        setAssistantOpen(true);
        setAssistantView("chat");
      }
    } catch { /* use the assistant tab when browser storage is unavailable */ }
  }, []);

  useEffect(() => {
    let cancelled = false;
    cloudReady.current = false;
    drafts.current = {};
    if (status !== "authenticated") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- signing out clears the account's journeys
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
      // eslint-disable-next-line react-hooks/set-state-in-effect -- today is only known in the browser
      setDate(todayLocal());
    }
  }, [date]);

  const derivedBoarding = nextBoardingStation(plan);
  const editingBoarding = editingIndex === null || editingIndex === 0 ? null : plan.legs[editingIndex - 1]?.destination ?? null;
  const formBoarding = editingIndex === null ? derivedBoarding : editingBoarding;
  const sourceCode = formBoarding?.code ?? from;
  const { platforms, transfers } = usePlatforms(plan, live);
  const reviewRisks = useMemo(() => calculateLiveConnectionRisks(plan, live, {}, transfers), [plan, live, transfers]);
  // The card always shows the real risk. What-if delays are worked out inside the card's simulator.
  const shownRisks = reviewRisks;
  const referenceLeg = editingIndex === null ? plan.legs.at(-1) ?? null : plan.legs[editingIndex - 1] ?? null;
  const referenceDelay = referenceLeg ? effectiveDelay(referenceLeg.id, live, {}) : 0;
  const recommendations = useMemo(() => trainRecommendationStrategy.rank(trains.map((train) => ({ train, risk: calculateCandidateRisk(referenceLeg, train, defaultRiskThresholds, date, referenceDelay) }))), [trains, referenceLeg, date, referenceDelay]);

  function rememberWorkspaceTab(tab: WorkspaceTab) {
    try { localStorage.setItem(WORKSPACE_TAB_KEY, tab); } catch { /* selection stays active for this visit */ }
  }

  function openAssistantTab(view: "chat" | "route") {
    setAssistantOpen(true);
    setAssistantView(view);
    rememberWorkspaceTab(view === "chat" ? "chat-ai" : "smart-explorer");
  }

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

  // A train with a service notice needs replacing itself. With a risky connection it is the next train that does.
  const optionReasons = useMemo(() => plan.legs.map((leg, index): OptionsReason => {
    if (live[leg.id]?.source === "disrupted") return "disrupted";
    const arriving = reviewRisks[index - 1]?.level;
    return arriving === "at-risk" || arriving === "watch" ? "risky" : null;
  }), [live, plan, reviewRisks]);

  const loadOptions = useCallback(async (index: number, force = false) => {
    const leg = plan.legs[index], previous = plan.legs[index - 1], next = plan.legs[index + 1];
    if (!leg) return;
    const previousDelay = previous ? effectiveDelay(previous.id, live, {}) : 0;
    const searchDate = optionSearchDate(plan, index, previousDelay);
    const disrupted = live[leg.id]?.source === "disrupted";
    const key = `${leg.id}|${searchDate}|${disrupted}`;
    if (!force && requestedOptions.current.has(key)) return;
    requestedOptions.current.add(key);
    const finish = (result: Partial<OptionsState>) => setOptionStates((current) => ({ ...current, [leg.id]: { loading: false, loaded: true, error: "", options: [], trains: [], date: searchDate, ...result } }));
    finish({ loading: true, loaded: false });

    let trains: TrainSummary[] = [], options: LegOption[] = [], searchError = "";
    try {
      const query = new URLSearchParams({ from: leg.source.code, to: leg.destination.code, date: searchDate });
      trains = (await readJson<{ data: TrainSummary[] }>(await fetch(`/api/trains?${query}`))).data.filter((train) => searchDate !== leg.journeyDate || train.number !== leg.trainNumber);
      options = trains.map((train) => ({ legs: [legFromTrain(train, searchDate)], replaces: 1 }));
    } catch (trainError) { searchError = trainError instanceof Error ? trainError.message : "The search for other trains failed."; }

    if (!checkOptions(options, plan, index, previousDelay).some((option) => option.fits)) {
      // No single train works, so look for a route with changes. Past a disrupted train, the change station can differ too.
      const replaces = disrupted && next ? 2 : 1;
      try {
        const response = await fetch("/api/journeys/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ from: leg.source.code, to: plan.legs[index + replaces - 1].destination.code, date: searchDate, maxTransfers: 2, minTransferMinutes: 60 }) });
        const result = await readJson<{ data: unknown }>(response);
        const routes = normalizeRoutePlans(result.data).filter((route) => replaces > 1 || route.plan.legs.length > 1);
        options = [...options, ...routes.map((route) => ({ legs: route.plan.legs.map((routeLeg) => ({ ...routeLeg, id: globalThis.crypto.randomUUID() })), replaces }))];
        searchError = "";
      } catch { /* keep the trains found above, or the first error */ }
    }
    finish({ trains, options, error: searchError });
  }, [live, plan]);

  // Uses live risks, not what-if ones, so moving the slider never triggers train searches.
  useEffect(() => {
    optionReasons.forEach((reason, index) => { if (reason) void loadOptions(index); });
  }, [loadOptions, optionReasons]);

  function toggleOptions(index: number) {
    const { id } = plan.legs[index];
    const open = !(optionsOpen[id] ?? optionReasons[index] !== null);
    setOptionsOpen((current) => ({ ...current, [id]: open }));
    if (open) void loadOptions(index);
  }

  function applyOption(index: number, option: LegOption) {
    const updated = swapLegs(plan, index, option.replaces, option.legs);
    setPlan(updated);
    // The form adds a train after the last one, so it follows a new arrival date.
    if (index + option.replaces === plan.legs.length) { setTrains([]); setDate(arrivalDate(updated.legs[updated.legs.length - 1]) ?? date); }
  }

  function trainOptionsFor(index: number) {
    const leg = plan.legs[index], previous = plan.legs[index - 1], state = optionStates[leg.id];
    const options = state?.loaded ? checkOptions(state.options, plan, index, previous ? effectiveDelay(previous.id, live, {}) : 0) : [];
    return <TrainOptions leg={leg} state={state} options={options} planned={(option) => reaches(plan.legs[index + option.replaces - 1])} reason={optionReasons[index]} open={optionsOpen[leg.id] ?? optionReasons[index] !== null} onToggle={() => toggleOptions(index)} onUse={(option) => applyOption(index, option)} onRetry={() => { void loadOptions(index, true); }} />;
  }

  function resetRouteForm() {
    setTrains([]); setEditingIndex(null); setRebuildTargets([]); setIsRebuildingRoute(false); setFrom(""); setTo(""); setError("");
  }

  function chooseMode(nextMode: JourneyPlan["mode"]) {
    setAssistantOpen(false);
    rememberWorkspaceTab(nextMode);
    if (nextMode === mode) return;
    drafts.current[mode] = { plan, monitoring, from, to, date, editingIndex, rebuildTargets, isRebuildingRoute };
    const draft = drafts.current[nextMode];
    delete drafts.current[nextMode];
    resetRouteForm();
    setMode(nextMode); setPlan(draft?.plan ?? createJourneyPlan(nextMode)); setMonitoring(draft?.monitoring ?? defaultTripMonitoringPreferences); setMonitoringMessage("");
    if (draft) { setFrom(draft.from); setTo(draft.to); setDate(draft.date); setEditingIndex(draft.editingIndex); setRebuildTargets(draft.rebuildTargets); setIsRebuildingRoute(draft.isRebuildingRoute); }
  }

  async function findNextTrains(event: FormEvent) {
    event.preventDefault();
    if (status === "guest" && !guestName) { openGuestPrompt(); return; }
    setError(""); setLoading("trains");
    try {
      const body = await readJson<{ data: TrainSummary[] }>(await fetch(`/api/trains?from=${encodeURIComponent(sourceCode)}&to=${encodeURIComponent(to)}&date=${encodeURIComponent(date)}`));
      setTrains(body.data);
      if (!body.data.length) setError("No trains were found for this part of the route.");
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Train search failed"); }
    finally { setLoading(""); }
  }

  function selectTrain(train: TrainSummary) {
    const leg = legFromTrain(train, date);
    setPlan((current) => editingIndex === null ? addLeg(current, leg) : replaceLeg(current, editingIndex, leg));
    // The next train can only leave once this one has arrived, which may be a later day.
    setDate(arrivalDate(leg) ?? date);
    setEditingIndex(null); setTrains([]); setFrom("");
    // Stay in rebuild mode until the last train is chosen, so an incomplete route is never saved.
    if (rebuildTargets.length) {
      const [nextTarget, ...remaining] = rebuildTargets;
      setRebuildTargets(remaining);
      setTo(nextTarget.code);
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
    if (editingIndex !== null || isRebuildingRoute) resetRouteForm();
  }

  async function importPnr(event: FormEvent) {
    event.preventDefault();
    if (status === "guest" && !guestName) { openGuestPrompt(); return; }
    setError(""); setLoading("pnr");
    try {
      const body = await readJson<{ data: ImportedJourney }>(await fetch("/api/pnr", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pnr }) }));
      setPlan((current) => addLeg(current.legs.length ? current : { ...current, mode: "pnr" }, legFromImportedJourney(body.data))); setPnr("");
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : "PNR import failed"); }
    finally { setLoading(""); }
  }

  function startNewPlan() {
    resetRouteForm();
    setPlan(createJourneyPlan(mode)); setMonitoring(defaultTripMonitoringPreferences); setMonitoringMessage(""); setDate(todayLocal()); setPnr("");
  }

  async function removeSavedTrip(tripId: string) {
    try {
      await readJson(await authenticatedFetch(`/api/trips?tripId=${encodeURIComponent(tripId)}`, { method: "DELETE" }));
      setSavedTrips((current) => current.filter((trip) => trip.plan.id !== tripId));
      for (const key of ["manual", "pnr"] as const) if (drafts.current[key]?.plan.id === tripId) delete drafts.current[key];
      if (plan.id === tripId) { resetRouteForm(); setPlan(createJourneyPlan(mode)); setMonitoring(defaultTripMonitoringPreferences); }
      setTripMessage("Saved journey deleted.");
    } catch (deleteError) { setTripMessage(deleteError instanceof Error ? deleteError.message : "Could not delete journey."); }
  }

  async function saveMonitoringPreferences() {
    if (status !== "authenticated") { setMonitoringMessage("Sign in to enable email monitoring for this journey."); return; }
    if (!plan.legs.length) { setMonitoringMessage("Add at least one train before enabling monitoring."); return; }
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
      <header className="relative isolate overflow-hidden rounded-2xl border border-cyan-400/15 bg-gradient-to-r from-[#10283e] to-[#0b1a2b] px-4 py-3 shadow-xl sm:px-6">
        <div className="pointer-events-none absolute -right-20 -top-24 -z-10 h-64 w-64 rounded-full bg-cyan-400/10 blur-3xl" />
        <nav aria-label="Main navigation" className="grid min-h-16 grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_auto] items-center gap-y-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:grid-rows-1 sm:gap-y-0">
          <Link href="/" aria-label="JourneyPilot home" className="group inline-flex w-fit rounded-2xl outline-none transition-transform hover:scale-[1.03] focus-visible:ring-2 focus-visible:ring-cyan-300">
            <Image src="/Travel Train Navigation Logo.png" alt="JourneyPilot" width={128} height={128} priority className="h-14 w-14 rounded-2xl object-cover shadow-lg shadow-cyan-950/25 sm:h-16 sm:w-16" />
          </Link>
          <ThemeToggle />
          <div className="col-start-2 row-start-1 flex min-w-0 max-w-[min(62vw,28rem)] items-center justify-self-end gap-2 sm:col-start-3 sm:max-w-none">
            {status === "checking" ? <span aria-label="Loading account" className="h-9 w-24 animate-pulse rounded-full bg-slate-800/80" /> : status === "authenticated" ? <>
              <span title={email} className="inline-flex max-w-[min(48vw,26rem)] items-center rounded-full border border-slate-700 bg-slate-950/40 px-3 py-2 text-left text-xs leading-4 text-slate-300 [overflow-wrap:anywhere] sm:max-w-[26rem]">{email}</span>
              <button type="button" className="button-secondary px-3 py-2 sm:px-4" onClick={() => void signOutUser()}>Sign out</button>
            </> : <>
              <button type="button" className="button-secondary px-3 py-2 sm:px-4" onClick={() => openAuth("signin")}>Sign in</button>
              <button type="button" className="button px-3 py-2 sm:px-4" onClick={() => openAuth("signup")}>Sign up</button>
            </>}
          </div>
        </nav>
      </header>

      {error && <div role="alert" className="flex items-start gap-3 rounded-2xl border border-rose-400/30 bg-rose-950/35 px-4 py-3 text-sm text-rose-200"><span className="mt-0.5">!</span><span>{error}</span></div>}

      {status === "authenticated" && <section className="rounded-2xl border border-cyan-400/15 bg-[#0c1828] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-white">Your saved journeys</h2>
            <p className="mt-1 text-xs text-slate-400" aria-live="polite">{tripLoading ? "Loading saved journeys..." : tripMessage}</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500">{savedTrips.length} saved</span>
            <button type="button" className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-300/30 bg-cyan-300/10 text-cyan-200 shadow-[0_0_18px_rgba(34,211,238,0.12)] transition hover:border-cyan-200/70 hover:bg-cyan-300/20 hover:text-white hover:shadow-[0_0_24px_rgba(34,211,238,0.24)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300" aria-label={savedJourneysCollapsed ? "Expand saved journeys" : "Minimize saved journeys"} title={savedJourneysCollapsed ? "Expand saved journeys" : "Minimize saved journeys"} aria-expanded={!savedJourneysCollapsed} onClick={() => setSavedJourneysCollapsed((collapsed) => !collapsed)}>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`h-5 w-5 transition-transform duration-200 ${savedJourneysCollapsed ? "rotate-180" : ""}`}>
                <path d="m6 9 6 6 6-6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.4" />
              </svg>
            </button>
          </div>
        </div>
        {!savedJourneysCollapsed && savedTrips.length > 0 && <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {savedTrips.map((trip) => <div key={trip.plan.id} className="saved-journey-card flex min-w-0 items-center gap-3 rounded-2xl border border-slate-700/80 bg-gradient-to-br from-slate-950/55 to-slate-900/30 p-3 transition hover:border-cyan-300/30">
            <button className="flex min-w-0 flex-1 flex-col gap-2 rounded-xl p-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-cyan-300" onClick={() => { resetRouteForm(); setAssistantOpen(false); rememberWorkspaceTab(trip.plan.mode); setPlan(trip.plan); setMode(trip.plan.mode); setMonitoring({ ...defaultTripMonitoringPreferences, ...trip.monitoring }); setMonitoringMessage(""); }}>
              <span className="break-words text-sm font-bold leading-5 text-slate-100">{trip.plan.legs[0]?.source.name || trip.plan.legs[0]?.source.code} <span className="px-1 text-cyan-300">&rarr;</span> {trip.plan.legs.at(-1)?.destination.name || trip.plan.legs.at(-1)?.destination.code}</span>
              <span className="saved-journey-meta flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                <span className="rounded-full bg-slate-800/80 px-2 py-1">{trip.plan.legs.length} train{trip.plan.legs.length === 1 ? "" : "s"}</span>
                <span className="rounded-full bg-slate-800/80 px-2 py-1">{Math.max(0, trip.plan.legs.length - 1)} {trip.plan.legs.length === 2 ? "transfer" : "transfers"}</span>
                {trip.monitoring?.enabled && <span className="rounded-full bg-emerald-400/10 px-2 py-1 text-emerald-300">Email alerts on</span>}
              </span>
            </button>
            <button type="button" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-rose-400/20 text-rose-300 transition hover:border-rose-400/50 hover:bg-rose-400/10 hover:text-rose-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300" aria-label={`Remove saved journey from ${trip.plan.legs[0]?.source.name || trip.plan.legs[0]?.source.code} to ${trip.plan.legs.at(-1)?.destination.name || trip.plan.legs.at(-1)?.destination.code}`} title="Remove saved journey" onClick={() => void removeSavedTrip(trip.plan.id)}>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-4 w-4"><path d="m7 7 10 10M17 7 7 17" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" /></svg>
            </button>
          </div>)}
        </div>}
      </section>}

      <nav aria-label="Journey tools" className="grid grid-cols-2 gap-1 rounded-2xl border border-slate-800 bg-[#0c1828] p-2 md:grid-cols-4">
        <button type="button" aria-current={!assistantOpen && mode === "manual" ? "page" : undefined} className={!assistantOpen && mode === "manual" ? "tab-active" : "tab"} onClick={() => chooseMode("manual")}>Build my route</button>
        <button type="button" aria-current={assistantOpen && assistantView === "chat" ? "page" : undefined} className={assistantOpen && assistantView === "chat" ? "tab-active" : "tab"} onClick={() => openAssistantTab("chat")}>ChatJourney AI</button>
        <button type="button" aria-current={assistantOpen && assistantView === "route" ? "page" : undefined} className={assistantOpen && assistantView === "route" ? "tab-active" : "tab"} onClick={() => openAssistantTab("route")}>Smart Explorer AI</button>
        <button type="button" aria-current={!assistantOpen && mode === "pnr" ? "page" : undefined} className={!assistantOpen && mode === "pnr" ? "tab-active" : "tab"} onClick={() => chooseMode("pnr")}>Import with PNR</button>
      </nav>

      {status === "authenticated" && plan.legs.length > 0 && <EmailMonitoringCard preferences={monitoring} onChange={setMonitoring} onSave={() => void saveMonitoringPreferences()} saving={monitoringSaving} message={monitoringMessage} />}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(380px,0.9fr)]">
        <div className="order-2 lg:order-1">{assistantOpen && assistantOptions.length ? <AssistantRouteOptions options={assistantOptions} expandedId={expandedAssistantOption} onExpand={setExpandedAssistantOption} onClose={() => { setAssistantOptions([]); setExpandedAssistantOption(null); }} onChoose={(option) => { resetRouteForm(); setMonitoring({ ...defaultTripMonitoringPreferences, ...savedTrips.find((trip) => trip.plan.id === option.plan.id)?.monitoring }); setMonitoringMessage(""); setPlan(option.plan); setMode("manual"); setAssistantOpen(false); rememberWorkspaceTab("manual"); setExpandedAssistantOption(null); }} /> : <JourneyTimeline plan={plan} platforms={platforms} trainOptions={editingIndex === null && !isRebuildingRoute ? trainOptionsFor : undefined} optionStates={optionStates} onLoadOptions={(index, force) => { void loadOptions(index, force); }} risks={shownRisks} live={live} liveLoading={liveLoading} simulated={simulated} onClose={() => { resetRouteForm(); requestedLive.current.clear(); setPlan(createJourneyPlan("manual")); setMode("manual"); setAssistantOpen(false); rememberWorkspaceTab("manual"); setMonitoring(defaultTripMonitoringPreferences); setMonitoringMessage(""); setLive({}); setSimulated({}); }} onRefreshLive={(leg) => { void loadLive(leg, true); }} onSimulate={(legId, minutes) => setSimulated((current) => { const next = { ...current }; if (minutes === null) delete next[legId]; else next[legId] = minutes; return next; })} onEdit={mode === "manual" ? editLeg : undefined} onDelete={deleteLeg} />}</div>
        <div className="order-1 lg:order-2">{assistantOpen ? <AssistantPlanner view={assistantView} onOptions={(options) => { setAssistantOptions(options); setExpandedAssistantOption(null); }} /> : mode === "manual" ? <ManualPlanner date={date} setDate={setDate} from={from} setFrom={setFrom} to={to} setTo={setTo} sourceCode={sourceCode} derivedBoarding={formBoarding} editingIndex={editingIndex} rebuildingRoute={isRebuildingRoute} trains={recommendations.ordered} suggestedTrainNumbers={recommendations.suggestedTrainNumbers} loading={loading} onFind={findNextTrains} onSelect={selectTrain} onStartOver={startNewPlan} /> : <PnrPlanner pnr={pnr} setPnr={setPnr} loading={loading} plan={plan} onImport={importPnr} onDelete={deleteLeg} onStartOver={startNewPlan} />}</div>
      </div>
    </div>
  </main>;
}

function JourneyTimeline({ plan, platforms, trainOptions, optionStates, onLoadOptions, risks, live, liveLoading, simulated, onClose, onRefreshLive, onSimulate, onEdit, onDelete }: { plan: JourneyPlan; platforms: Record<string, LegPlatforms>; trainOptions?: (index: number) => ReactNode; optionStates: Record<string, OptionsState>; onLoadOptions: (index: number, force?: boolean) => void; risks: ConnectionRisk[]; live: Record<string, LegLive>; liveLoading: Record<string, boolean>; simulated: Record<string, number>; onClose: () => void; onRefreshLive: (leg: JourneyPlanLeg) => void; onSimulate: (legId: string, minutes: number | null) => void; onEdit?: (index: number) => void; onDelete: (index: number) => void }) {
  const route = plan.legs.length ? plan.legs.map((leg) => stationSummary(leg.source)).concat(stationSummary(plan.legs.at(-1)!.destination)) : [];
  return <section className="rounded-[2rem] border border-slate-800 bg-[#0c1828] p-5 shadow-xl sm:p-7"><div className="flex flex-wrap items-end gap-4 border-b border-slate-800 pb-5"><div className="min-w-0 flex-1"><p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-400">Your journey</p><h2 className="mt-2 break-words text-2xl font-bold">{plan.legs.length ? route.join("  →  ") : "No journey selected"}</h2></div>{plan.legs.length > 0 && <div className="ml-auto flex shrink-0 items-center gap-3"><span className="rounded-full bg-slate-950/60 px-3 py-2 text-xs font-semibold text-slate-400">{plan.legs.length} {plan.legs.length === 1 ? "train" : "trains"} · {Math.max(0, plan.legs.length - 1)} {plan.legs.length === 2 ? "transfer" : "transfers"}</span><button type="button" className="button-danger px-3 py-2 text-xs" onClick={onClose} aria-label="Close current journey">Close journey</button></div>}</div>{plan.legs.length ? <div className="mt-7">{plan.legs.map((leg, index) => <div key={leg.id}><TimelineLeg leg={leg} platforms={platforms[leg.id]} index={index} total={plan.legs.length} onEdit={onEdit ? () => onEdit(index) : undefined} onDelete={() => onDelete(index)}>{trainOptions?.(index)}</TimelineLeg>{index < plan.legs.length - 1 && <ConnectionBlock fromLeg={leg} toLeg={plan.legs[index + 1]} risk={risks[index]} live={live[leg.id]} liveLoading={Boolean(liveLoading[leg.id])} simulatedDelay={simulated[leg.id]} onRefreshLive={() => onRefreshLive(leg)} onSimulate={(minutes) => onSimulate(leg.id, minutes)} trains={optionStates[plan.legs[index + 1].id]} onShowTrains={() => onLoadOptions(index + 1)} onRetryTrains={() => onLoadOptions(index + 1, true)} />}</div>)}</div> : <EmptyJourney />}</section>;
}

function TimelineLeg({ leg, platforms, index, total, onEdit, onDelete, showActions = true, children }: { leg: JourneyPlanLeg; platforms?: LegPlatforms; index: number; total: number; onEdit?: () => void; onDelete: () => void; showActions?: boolean; children?: ReactNode }) {
  return <div className="relative flex gap-4 sm:gap-5"><div className="flex w-8 shrink-0 flex-col items-center"><span className="timeline-dot bg-cyan-300 text-slate-950">{index + 1}</span><span className="w-px flex-1 bg-gradient-to-b from-cyan-300/50 to-slate-700" /></div><div className="min-w-0 flex-1 pb-5"><div className="mb-2 flex items-center gap-2"><span className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">{index === 0 ? "Start here" : `Train ${index + 1}`}</span><span className="rounded-full border border-slate-700 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-400">{leg.mode === "pnr" ? "Booked" : "Planned"}</span></div><div className="rounded-2xl border border-slate-700/80 bg-slate-950/45 p-4 transition hover:border-cyan-400/40 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0"><p className="truncate text-lg font-bold text-white">{leg.trainNumber} <span className="font-medium text-slate-400">· {leg.trainName}</span></p><p className="mt-1 text-sm text-slate-400">{leg.source.name || leg.source.code} <span className="px-1 text-cyan-400">→</span> {leg.destination.name || leg.destination.code}</p></div>{showActions && <div className="flex gap-2">{onEdit && <button className="button-secondary" onClick={onEdit}>Edit station</button>}<button className="button-danger" onClick={onDelete}>Remove</button></div>}</div><div className="mt-5 grid gap-3 border-t border-slate-800 pt-4 sm:grid-cols-3"><TimeDetail label="Departs" value={leg.departure} date={formatLegDate(leg.journeyDate, leg.departureDay)} code={leg.source.code} platform={platforms?.departure} /><TimeDetail label="Arrives" value={leg.arrival} date={formatLegDate(leg.journeyDate, leg.arrivalDay)} code={leg.destination.code} platform={platforms?.arrival} /><TimeDetail label="Travel time" value={leg.durationMinutes ? formatDuration(leg.durationMinutes) : "Unavailable"} date="" code={leg.journeyDate} /></div>{leg.bookingStatus && <div className="mt-4 rounded-xl border border-emerald-400/20 bg-emerald-400/5 px-3 py-2 text-xs font-semibold text-emerald-300">Booking status: {leg.bookingStatus}</div>}{children}</div>{index === total - 1 && <div className="mt-3 flex items-center gap-2 text-sm text-slate-400"><span className="h-2 w-2 rounded-full bg-emerald-300" />Final destination: <strong className="text-slate-200">{leg.destination.name || leg.destination.code}</strong></div>}</div></div>;
}

const noSubscription = () => () => {};

function AssistantPlanner({ view, onOptions }: { view: "chat" | "route"; onOptions: (options: PlannedOption[]) => void }) {
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [pickedDate, setTravelDate] = useState("");
  // Empty while prerendering, so the server and the browser never disagree about today.
  const today = useSyncExternalStore(noSubscription, todayLocal, () => "");
  const travelDate = pickedDate || today;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState<Array<{ role: "user" | "assistant"; content: string; options?: PlannedOption[] }>>([]);
  const [chatError, setChatError] = useState("");
  const [chatLoading, setChatLoading] = useState(false);

  async function search(event: FormEvent) {
    event.preventDefault();
    setError(""); setLoading(true);
    try {
      const response = await fetch("/api/journeys/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ from: origin, to: destination, date: travelDate, maxTransfers: 2, minTransferMinutes: 60 }) });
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
    setChatMessages(nextMessages); setChatLoading(true); setChatError("");
    try {
      const response = await fetch("/api/assistant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: nextMessages }) });
      const result = await readJson<{ data: { text: string; options: PlannedOption[] } }>(response);
      const options = result.data.options ?? [];
      onOptions(options);
      setChatMessages((current) => [...current, { role: "assistant", content: result.data.text }]);
    } catch (assistantError) {
      setChatError(assistantError instanceof Error ? assistantError.message : "The travel assistant is temporarily unavailable.");
    } finally { setChatLoading(false); }
  }

  return <section className="rounded-[2rem] border border-cyan-400/20 bg-gradient-to-br from-[#102438] via-[#0c1828] to-[#0c1828] p-5 shadow-xl sm:p-7">
    <p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-300">{view === "chat" ? "ChatJourney AI" : "Smart Explorer AI"}</p>
    <h2 className="mt-2 text-2xl font-bold text-white">{view === "chat" ? "Tell us where you want to go" : "Explore routes between stations"}</h2>
    <p className="mt-2 text-sm leading-6 text-slate-400">{view === "chat" ? "Describe your travel needs and ChatJourney AI will find suitable route options." : "Choose stations and a date to compare direct and connecting routes by time, transfer wait, and connection risk."}</p>
    {view === "route" ? <div>
    <form onSubmit={(event) => void search(event)}>
    <div className="mt-6 grid gap-4 sm:grid-cols-2">
      <Field label="Starting station" value={origin} onChange={setOrigin} placeholder="Search city or station name" />
      <Field label="Destination" value={destination} onChange={setDestination} placeholder="Search city or station name" />
      <DatePicker value={travelDate} onChange={setTravelDate} />
    </div>
    <button type="submit" className="button mt-5 w-full sm:w-auto" disabled={!origin.trim() || !destination.trim() || !travelDate || loading}>{loading ? "Searching trains…" : "Find recommended journeys"}</button>
    </form>
    {error && <p className="mt-4 rounded-xl border border-rose-400/20 bg-rose-400/5 p-3 text-sm text-rose-200" role="alert">{error}</p>}
    <p className="mt-4 text-xs leading-5 text-slate-500">RailRadar returns direct and connecting options with transfer risk. Fare comparison is unavailable in this planner response.</p>
    </div> : <div className="mt-6 rounded-2xl border border-cyan-400/15 bg-cyan-400/5 p-4 sm:p-5">
      <p className="text-sm font-bold text-white">Describe your travel needs</p>
      <p className="mt-2 text-sm leading-6 text-slate-400">Describe your route, timing, and what matters most to you.</p>
      {chatMessages.length === 0 && <button type="button" className="mt-4 w-full rounded-xl border border-cyan-300/20 bg-slate-950/20 p-3 text-left text-sm leading-6 text-slate-300 transition hover:border-cyan-300/50 hover:bg-cyan-300/[0.06]" onClick={() => setChatInput("I need to go from Lucknow to Rajahmundry tomorrow. I am comfortable with at most 1 transfer.")}>
        <span className="mb-1 block text-[10px] font-bold uppercase tracking-[0.15em] text-cyan-300">Example request · click to use</span>
        I need to go from Lucknow to Rajahmundry tomorrow. I am comfortable with at most 1 transfer.
      </button>}
      {chatError && <p role="alert" className="mt-4 rounded-xl border border-rose-400/25 bg-rose-400/5 p-3 text-sm leading-6 text-rose-200">{chatError}</p>}
      <form onSubmit={(event) => void askAssistant(event)} className="mt-4">
        <textarea value={chatInput} onChange={(event) => setChatInput(event.target.value)} className="field min-h-28 w-full resize-y" placeholder="Tell me where you want to travel and what matters to you…" disabled={chatLoading} />
        <div className="mt-3 flex flex-wrap items-center gap-3"><button type="submit" className="button w-full sm:w-auto" disabled={!chatInput.trim() || chatLoading}>{chatLoading ? "Checking routes…" : "Ask travel assistant"}</button><span className="text-xs text-slate-500">Uses verified station, timetable, and transfer data.</span></div>
      </form>
    </div>}
  </section>;
}

function AssistantRouteOptions({ options, expandedId, onExpand, onClose, onChoose }: { options: PlannedOption[]; expandedId: string | null; onExpand: (id: string | null) => void; onClose: () => void; onChoose: (option: PlannedOption) => void }) {
  return <section className="rounded-[2rem] border border-slate-800 bg-[#0c1828] p-5 shadow-xl sm:p-7">
    <div className="flex items-start justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-300">Suggested journeys</p><h2 className="mt-2 text-2xl font-bold text-white">Choose a route</h2></div>
      <button type="button" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-700 bg-slate-950/50 text-slate-400 transition hover:border-rose-400/50 hover:bg-rose-400/10 hover:text-rose-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300" aria-label="Close suggested journeys" title="Close suggested journeys" onClick={onClose}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-4 w-4"><path d="m7 7 10 10M17 7 7 17" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" /></svg>
      </button>
    </div>
    <p className="mt-2 text-sm text-slate-400">Options use RailRadar transfer and reliability estimates, then prefer safer connections and shorter total travel time.</p>
    <div className="mt-5 space-y-3">
      {options.slice(0, 8).map((option, index) => {
        const expanded = expandedId === option.plan.id;
        const firstTrain = option.plan.legs[0];
        const lastTrain = option.plan.legs.at(-1);
        const origin = firstTrain?.source.name || firstTrain?.source.code || "Origin";
        const destination = lastTrain?.destination.name || lastTrain?.destination.code || "Destination";
        const journeyDate = firstTrain ? formatLegDate(firstTrain.journeyDate, firstTrain.departureDay) : "Date unavailable";
        return <article key={option.plan.id} className={`overflow-hidden rounded-2xl border p-4 transition-colors ${index < 3 ? "border-cyan-300/50 bg-cyan-300/[0.08] shadow-[0_0_22px_rgba(34,211,238,0.1)]" : "border-slate-700 bg-slate-950/35"}`}>
          <button type="button" className="w-full rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-cyan-300" onClick={() => onExpand(expanded ? null : option.plan.id)} aria-expanded={expanded} aria-label={`${expanded ? "Hide" : "Show"} details for journey from ${origin} to ${destination}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-cyan-300">Suggested route {index + 1}</span>
                  {index < 3 && <span className="rounded-full bg-cyan-300/15 px-2 py-1 text-[10px] font-bold uppercase text-cyan-100">Top {index + 1}</span>}
                </div>
                <h3 className="mt-1 text-base font-bold leading-6 text-white sm:text-lg">{origin} <span className="px-1 text-cyan-300">&rarr;</span> {destination}</h3>
                <p className="mt-1 text-xs text-slate-400">{journeyDate} <span className="px-1 text-slate-600">|</span> {option.plan.legs.length} train{option.plan.legs.length === 1 ? "" : "s"} <span className="px-1 text-slate-600">|</span> {option.transfers} transfer{option.transfers === 1 ? "" : "s"}</p>
              </div>
              <span className={`mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-all ${expanded ? "rotate-180 border-cyan-300/50 bg-cyan-300/15 text-cyan-100" : "border-slate-600 bg-slate-950/50 text-slate-300"}`}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-4 w-4"><path d="m6 9 6 6 6-6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" /></svg>
              </span>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
              <JourneyFact label="Total travel" value={formatDuration(option.durationMinutes)} />
              <JourneyFact label="Transfer wait" value={option.transfers ? formatDuration(option.waitMinutes) : "No transfer"} />
              <JourneyFact label="Connection risk" value={option.risk} tone={option.risk.toLowerCase() === "safe" ? "safe" : option.risk.toLowerCase() === "watch" ? "watch" : option.risk.toLowerCase() === "at-risk" || option.risk.toLowerCase() === "high" ? "risk" : "normal"} />
              <JourneyFact label="Reliability" value={option.reliability} />
              <JourneyFact label="Departs" value={firstTrain?.departure ?? "Unavailable"} detail={journeyDate} />
              <JourneyFact label="Arrives" value={lastTrain?.arrival ?? "Unavailable"} detail={lastTrain ? formatLegDate(lastTrain.journeyDate, lastTrain.arrivalDay) : "Date unavailable"} />
            </div>
            <p className="mt-3 text-xs font-semibold text-cyan-200">{expanded ? "Hide train details" : "View trains and transfer details"}</p>
          </button>
          {expanded && <div className="mt-4 border-t border-slate-700/70 pt-4">
            {option.plan.legs.map((leg, legIndex) => <div key={leg.id}>
              <TimelineLeg leg={leg} index={legIndex} total={option.plan.legs.length} onDelete={() => {}} showActions={false} />
              {legIndex < option.plan.legs.length - 1 && <div className="mb-4 ml-12 rounded-xl border border-emerald-400/20 bg-emerald-400/5 p-3 text-xs leading-5 text-slate-300">Transfer at <strong>{leg.destination.name || leg.destination.code}</strong>. Confirm connection details before travel.</div>}
            </div>)}
            <button type="button" className="button mt-3 w-full" onClick={() => onChoose(option)}>Use this journey</button>
          </div>}
        </article>;
      })}
    </div>
  </section>;
}

function JourneyFact({ label, value, detail, tone = "normal" }: { label: string; value: string; detail?: string; tone?: "normal" | "safe" | "watch" | "risk" }) {
  const valueTone = tone === "safe" ? "text-emerald-300" : tone === "watch" ? "text-amber-300" : tone === "risk" ? "text-rose-300" : "text-slate-100";
  return <div className="min-w-0 rounded-xl border border-slate-700/50 bg-slate-950/35 px-3 py-2.5">
    <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</span>
    <strong className={`mt-1 block truncate text-sm capitalize ${valueTone}`}>{value}</strong>
    {detail && <span className="mt-0.5 block truncate text-[10px] text-slate-500">{detail}</span>}
  </div>;
}

function ManualPlanner(props: { date: string; setDate: (value: string) => void; from: string; setFrom: (value: string) => void; to: string; setTo: (value: string) => void; sourceCode: string; derivedBoarding: Station | null; editingIndex: number | null; rebuildingRoute: boolean; trains: Array<{ train: TrainSummary; risk: ConnectionRisk | null }>; suggestedTrainNumbers: string[]; loading: string; onFind: (event: FormEvent) => void; onSelect: (train: TrainSummary) => void; onStartOver: () => void }) {
  return <section className="rounded-[2rem] border border-slate-800 bg-gradient-to-b from-[#102034] to-[#0c1828] p-5 shadow-xl sm:p-6">
    <div className="flex items-start justify-between gap-3">
      <SectionHeading eyebrow={props.editingIndex === null ? "Add a train" : "Edit a train"} title={props.derivedBoarding ? `Continue from ${props.derivedBoarding.name}` : "Start your route"} description={props.derivedBoarding ? "Your next boarding station is locked to the previous train's destination." : "Choose your first boarding station, destination, and date."} />
      <button type="button" className="button-danger shrink-0 px-3 py-2 text-xs" onClick={props.onStartOver}>Start over</button>
    </div>
    <form onSubmit={props.onFind} className="mt-6 space-y-4">
      {props.rebuildingRoute && <p className="rounded-xl border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-xs leading-5 text-amber-100">You changed a middle train. Choose a train from this new destination to the next planned station; later trains will be rebuilt one at a time.</p>}
      <div className="space-y-4"><Field label="Boarding station" value={props.sourceCode} onChange={(value) => props.setFrom(value.toUpperCase())} placeholder="Search city or station name" disabled={Boolean(props.derivedBoarding)} /><Field label="Next destination" value={props.to} onChange={(value) => props.setTo(value.toUpperCase())} placeholder="Search city or station name" /></div>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto]"><DatePicker value={props.date} onChange={props.setDate} /><button className="button self-end px-6" disabled={props.loading === "trains"}>{props.loading === "trains" ? "Searching…" : props.editingIndex === null ? "Find trains" : "Find replacement"}</button></div>
    </form>
    <p className="mt-4 rounded-xl border border-cyan-400/15 bg-cyan-400/5 px-3 py-2 text-xs leading-5 text-slate-400">Choose a station from the suggestions so we search using the correct railway station code.</p>
    {props.trains.length > 0 && <div className="mt-7 border-t border-slate-800 pt-5"><div className="mb-3 flex items-center justify-between gap-3"><div><p className="text-sm font-bold text-white">Available trains</p><p className="text-xs text-slate-500">{props.suggestedTrainNumbers.length ? "Suggested connections are listed first." : "No connection has a positive transfer buffer; review times before selecting."}</p></div><span className="badge">{props.trains.length} found</span></div><div className="space-y-2">{props.trains.map(({ train, risk }) => { const suggestionRank = props.suggestedTrainNumbers.indexOf(train.number); return <TrainOption key={`${train.number}-${train.from.departure}`} train={train} risk={risk} suggestionRank={suggestionRank < 0 ? null : suggestionRank + 1} onSelect={() => props.onSelect(train)} />; })}</div></div>}
  </section>;
}

function PnrPlanner(props: { pnr: string; setPnr: (value: string) => void; loading: string; plan: JourneyPlan; onImport: (event: FormEvent) => void; onDelete: (index: number) => void; onStartOver: () => void }) {
  return <section className="rounded-[2rem] border border-slate-800 bg-[#0c1828] p-5 shadow-xl sm:p-6">
    <div className="flex items-start justify-between gap-3"><SectionHeading eyebrow="Booked journey" title="Import your PNRs" description="Add each booked train. The route view will place connections and fallback options between them." /><button type="button" className="button-danger shrink-0 px-3 py-2 text-xs" onClick={props.onStartOver}>Start over</button></div>
    <form onSubmit={props.onImport} className="mt-6 space-y-4"><div><label className="label">10-digit PNR</label><input value={props.pnr} onChange={(event) => props.setPnr(event.target.value.replace(/\D/g, ""))} inputMode="numeric" maxLength={10} placeholder="Enter PNR number" className="field w-full" required /></div><button className="button w-full" disabled={props.loading === "pnr"}>{props.loading === "pnr" ? "Importing…" : "Add booked train"}</button></form>
    <div className="mt-5 rounded-xl border border-amber-400/15 bg-amber-400/5 p-3 text-xs leading-5 text-slate-400">PNR availability depends on your railway data provider plan. Imported trains remain visible even when live timing data is unavailable.</div>
    {props.plan.legs.length > 0 && <div className="mt-7 border-t border-slate-800 pt-5"><p className="text-sm font-bold text-white">Imported in this plan</p><div className="mt-3 space-y-2">{props.plan.legs.map((leg, index) => <div key={leg.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3"><div className="min-w-0"><p className="truncate text-sm font-semibold">{leg.trainNumber} · {leg.trainName}</p><p className="mt-1 text-xs text-slate-500">{leg.source.code} → {leg.destination.code}</p></div><button className="button-danger" onClick={() => props.onDelete(index)}>Remove</button></div>)}</div></div>}
  </section>;
}

function TrainOption({ train, risk, suggestionRank, onSelect }: { train: TrainSummary; risk: ConnectionRisk | null; suggestionRank: number | null; onSelect: () => void }) {
  const suggested = suggestionRank !== null;
  return <button onClick={onSelect} className={`w-full rounded-2xl border p-4 text-left transition ${suggested ? "border-cyan-200/90 bg-gradient-to-r from-cyan-300/15 via-sky-300/10 to-cyan-200/5 shadow-[0_0_24px_rgba(34,211,238,0.12)] ring-1 ring-cyan-200/20 hover:shadow-[0_0_30px_rgba(34,211,238,0.2)]" : "border-slate-700 bg-slate-950/35 hover:border-slate-500"}`}><div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><p className="font-bold text-white">{train.number} <span className="font-medium text-slate-300">· {train.name}</span></p>{suggested && <span className="badge border border-cyan-100/30 bg-cyan-100 text-slate-950 shadow-[0_0_14px_rgba(103,232,249,0.25)]">Suggested #{suggestionRank}</span>}</div><p className="mt-2 text-sm text-slate-200">{train.from.departure ?? "—"} <span className="px-1 text-cyan-300">→</span> {train.to.arrival ?? "—"}</p><p className="mt-1 text-xs text-slate-400">{train.type || "Train service"} · {train.durationMinutes ? formatDuration(train.durationMinutes) : "Duration unavailable"}</p>{risk && <p className={`mt-3 text-xs font-bold uppercase tracking-wide ${riskColor(risk.level)}`}>{risk.level} · {risk.remainingBufferMinutes == null ? "Unavailable" : formatDuration(risk.remainingBufferMinutes)} usable buffer</p>}</div><span className="rounded-lg border border-slate-600 px-3 py-2 text-xs font-bold text-slate-100">Select</span></div></button>;
}

function EmptyJourney() { return <div className="flex min-h-[420px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-700/80 bg-slate-950/20 px-6 text-center"><div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-cyan-300/20 bg-cyan-300/10 text-cyan-300"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-8 w-8"><path d="M4 19.5h16M6.5 16.5l4-4 3 2.5 4-5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" /><circle cx="17.5" cy="10" r="1.5" fill="currentColor" /></svg></div><h3 className="mt-5 text-lg font-bold text-white">Ready to plan a journey?</h3><p className="mt-2 max-w-sm text-sm leading-6 text-slate-500">Build your route, ask an AI assistant, or import a booked train. Your trains and transfers will appear here.</p></div>; }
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
  const choose = (day: number) => {
    const picked = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    onChange(picked);
    setOpen(false);
  };

  return <div className="relative">
    <label className="label">Journey date</label>
    <button type="button" className="date-trigger" aria-expanded={open} onClick={() => {
      const current = value ? parseDate(value) : new Date();
      setMonth(new Date(current.getFullYear(), current.getMonth(), 1));
      setOpen((isOpen) => !isOpen);
    }}>
      <span className="date-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4">
          <rect x="3.5" y="5.5" width="17" height="15" rx="2.5" stroke="currentColor" strokeWidth="1.7" />
          <path d="M7.5 3.5v4M16.5 3.5v4M4 9.5h16" stroke="currentColor" strokeLinecap="round" strokeWidth="1.7" />
          <path d="M8 13h.01M12 13h.01M16 13h.01M8 16.5h.01M12 16.5h.01" stroke="currentColor" strokeLinecap="round" strokeWidth="2.2" />
        </svg>
      </span>
      <span className={value ? "text-slate-100" : "text-slate-500"}>{label}</span>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`ml-auto h-4 w-4 shrink-0 text-slate-500 transition-transform ${open ? "rotate-180" : ""}`}>
        <path d="m6 9 6 6 6-6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
      </svg>
    </button>
    {open && <div className="calendar-popover absolute left-0 top-[4.35rem] z-40 w-[min(19rem,calc(100vw-3rem))] rounded-2xl border border-slate-700 bg-[#101d2e] p-4 shadow-2xl">
      <div className="flex items-center justify-between">
        <button type="button" className="calendar-nav" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-4 w-4"><path d="m15 18-6-6 6-6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" /></svg>
        </button>
        <p className="text-sm font-bold text-white">{monthName}</p>
        <button type="button" className="calendar-nav" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-4 w-4"><path d="m9 18 6-6-6-6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" /></svg>
        </button>
      </div>
      <div className="mt-4 grid grid-cols-7 text-center text-[10px] font-bold uppercase text-slate-600">{["S", "M", "T", "W", "T", "F", "S"].map((day, index) => <span key={`${day}-${index}`}>{day}</span>)}</div>
      <div className="mt-2 grid grid-cols-7 gap-1 text-center">
        {Array.from({ length: firstDay }).map((_, index) => <span key={`empty-${index}`} />)}
        {Array.from({ length: days }, (_, index) => index + 1).map((day) => {
          const dayValue = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
          return <button type="button" key={dayValue} className={`calendar-day ${dayValue === value ? "calendar-day-selected" : ""}`} onClick={() => choose(day)}>{day}</button>;
        })}
      </div>
      <button type="button" className="mt-4 w-full rounded-lg border border-cyan-400/20 bg-cyan-400/5 px-3 py-2 text-xs font-bold text-cyan-300 hover:bg-cyan-400/10" onClick={() => {
        const now = new Date();
        setMonth(new Date(now.getFullYear(), now.getMonth(), 1));
        onChange(todayLocal());
        setOpen(false);
      }}>Use today</button>
    </div>}
  </div>;
}

function parseDate(value: string) { const [year, month, day] = value.split("-").map(Number); return new Date(year, month - 1, day); }

function Field({ label, value, onChange, placeholder, disabled = false }: { label: string; value: string; onChange: (value: string) => void; placeholder: string; disabled?: boolean }) {
  const [matches, setMatches] = useState<Station[]>([]);
  const [open, setOpen] = useState(false);
  const [stationSearchState, setStationSearchState] = useState<"idle" | "loading" | "error">("idle");
  const [stationSearchError, setStationSearchError] = useState("");
  const [retrySearch, setRetrySearch] = useState(0);
  const [queryActive, setQueryActive] = useState(false);

  useEffect(() => {
    const query = value.trim();
    if (disabled || query.length < 2 || !queryActive) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setStationSearchState("loading"); setStationSearchError("");
      try {
        const stations = await lokoStationSearch.findStations(query, controller.signal);
        if (controller.signal.aborted) return;
        setMatches(stations);
        setStationSearchState("idle");
      } catch (error) {
        if (controller.signal.aborted) return;
        setMatches([]); setStationSearchState("error"); setStationSearchError(error instanceof Error ? error.message : "Station search is temporarily unavailable.");
      }
    }, 400);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [disabled, queryActive, retrySearch, value]);

  const visibleMatches = disabled || value.trim().length < 2 ? [] : matches;
  return <div className="relative"><label className="label">{label}</label><div className="relative"><input value={value} onFocus={() => { if (queryActive) setOpen(visibleMatches.length > 0 || stationSearchState !== "idle"); }} onBlur={() => window.setTimeout(() => setOpen(false), 150)} onChange={(event) => { setQueryActive(true); onChange(event.target.value); setOpen(true); }} placeholder={placeholder} className="field w-full pr-10" disabled={disabled} required /><span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-600">⌄</span></div>{open && !disabled && queryActive && value.trim().length >= 2 && <div role="listbox" className="station-menu absolute left-0 right-0 top-[4.35rem] z-40 max-h-72 overflow-y-auto rounded-xl border border-slate-700 bg-[#101d2e] p-1 shadow-2xl">{stationSearchState === "loading" && <p className="px-3 py-4 text-sm text-slate-400">Searching stations…</p>}{stationSearchState === "error" && <div className="flex items-center justify-between gap-3 px-3 py-3 text-xs text-rose-200"><span>{stationSearchError}</span><button type="button" className="shrink-0 font-bold text-cyan-300" onMouseDown={(event) => event.preventDefault()} onClick={() => setRetrySearch((count) => count + 1)}>Retry</button></div>}{stationSearchState === "idle" && visibleMatches.length === 0 && <p className="px-3 py-4 text-sm text-slate-400">No matching stations found.</p>}{stationSearchState === "idle" && visibleMatches.length > 0 && <><p className="px-3 pb-1 pt-2 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Select a station</p>{visibleMatches.map((station) => <button type="button" key={station.code} className="station-option" onMouseDown={(event) => event.preventDefault()} onClick={() => { setQueryActive(false); setStationSearchState("idle"); onChange(station.code); setOpen(false); }}><span className="station-code">{station.code}</span><span className="station-name"><strong>{station.name || station.code}</strong><small>{station.city ? `${station.city} · Railway station` : "Railway station"}</small></span><span aria-hidden="true" className="text-slate-500">›</span></button>)}</>}</div>}</div>;
}
function formatLegDate(journeyDate: string, day: number | null) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(journeyDate) || day === null) return "Date unavailable";
  const date = new Date(`${journeyDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + day);
  return new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
}

function TimeDetail({ label, value, date, code, platform }: { label: string; value: string | null; date: string; code: string; platform?: string | null }) { return <div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-600">{label}</p><p className="mt-1 text-base font-bold text-white">{value ?? "Unavailable"}</p>{date && <p className="mt-0.5 text-xs text-slate-400">{date}</p>}<p className="mt-0.5 text-xs text-slate-500">{code}</p>{platform ? <p className="mt-1 text-xs font-semibold text-cyan-300">Expected platform {platform}</p> : platform === null && <p className="mt-1 text-xs text-slate-500">Platform not known yet</p>}</div>; }
function stationSummary(station: Station) { return `${station.name || station.code} (${station.code})`; }
function formatDuration(minutes: number) { const sign = minutes < 0 ? "−" : ""; const absoluteMinutes = Math.abs(minutes); const hours = Math.floor(absoluteMinutes / 60); const remaining = absoluteMinutes % 60; return `${sign}${hours}h ${remaining}m`; }
function riskColor(level: ConnectionRisk["level"]) { return level === "safe" ? "text-emerald-300" : level === "watch" ? "text-amber-300" : level === "at-risk" ? "text-rose-300" : "text-slate-400"; }
