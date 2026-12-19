import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { calculateLiveConnectionRisks, liveForLeg, type LegLive } from "@/lib/journey/live";
import { catchableAlternatives, getAlternativeSearch } from "@/lib/journey/alternatives";
import { arrivalDate, calculateCandidateRisk } from "@/lib/journey/risk";
import type { JourneyPlan, JourneyPlanLeg } from "@/lib/journey/types";
import { clearLiveCache, getLegLive } from "@/lib/live/service";
import { daysAfterBoarding, RailRadarProvider, toLiveTrainStatus } from "@/lib/providers/railradar";
import { GET } from "@/app/api/live/route";

// Real RailRadar responses recorded on 2026-12-19, trimmed to the fields the app reads.
const load = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
const running = load("running_12919");
const notStarted = load("notstarted_12951");
const now = new Date("2026-12-19T14:00:00+05:30");
const provider = new RailRadarProvider();
const toMathura = { train: "12919", from: "DADN", to: "MTJ", date: "2026-12-19" };

let calls: string[] = [];
function mockFetch(handler: (url: string) => { status?: number; body: unknown } | Error) {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input); calls.push(url);
    const result = handler(url);
    if (result instanceof Error) throw result;
    return new Response(typeof result.body === "string" ? result.body : JSON.stringify(result.body), { status: result.status ?? 200 });
  }) as typeof fetch;
}
beforeEach(() => { calls = []; clearLiveCache(); process.env.RailRadarAPI_KEY = "test-key"; });

function leg(id: string, from: string, to: string, departure: string, arrival: string, arrivalDay = 0, journeyDate = "2026-12-19"): JourneyPlanLeg {
  const station = (code: string) => ({ code, name: code, city: null });
  return { id, mode: "manual", journeyDate, trainNumber: "12919", trainName: "T", source: station(from), destination: station(to), departure, arrival, departureDay: 0, arrivalDay, durationMinutes: null, distanceKm: null, runDays: [], bookingStatus: null };
}
const plan = (gapDeparture: string): JourneyPlan => ({ id: "p", mode: "manual", legs: [leg("a", "DADN", "MTJ", "11:50", "01:23", 1), leg("b", "MTJ", "NDLS", gapDeparture, "05:00", 0, "2026-12-20")] });

test("uses the estimate at the change station, not just the current delay", async () => {
  mockFetch(() => ({ body: running }));
  const live = await getLegLive(provider, toMathura, now);
  assert.equal(live.source, "live");
  assert.equal(live.delayMinutes, 40);
  assert.match(live.message, /Ujjain Jn, 10 min late.*Mathura Jn 40 min late \(RailRadar estimate\)/);
});

test("repeat lookups reuse the cached answer, including failures", async () => {
  mockFetch(() => ({ body: running }));
  await Promise.all([getLegLive(provider, toMathura, now), getLegLive(provider, toMathura, now)]);
  assert.equal(calls.length, 1);
  await getLegLive(provider, toMathura, new Date(now.getTime() + 6 * 60_000));
  assert.equal(calls.length, 2);
  clearLiveCache(); calls = [];
  mockFetch(() => ({ status: 429, body: { success: false, error: { code: "TOO_MANY_REQUESTS" } } }));
  await getLegLive(provider, toMathura, now); await getLegLive(provider, toMathura, now);
  assert.equal(calls.length, 1);
});

test("a failed refresh keeps the last report until it is too old", async () => {
  mockFetch(() => ({ body: running }));
  await getLegLive(provider, toMathura, now);
  mockFetch(() => ({ status: 500, body: { success: false } }));
  assert.equal((await getLegLive(provider, toMathura, new Date(now.getTime() + 10 * 60_000))).delayMinutes, 40);
  assert.equal((await getLegLive(provider, toMathura, new Date(now.getTime() + 60 * 60_000))).source, "timetable");
});

test("finds yesterday's run when boarding after midnight", async () => {
  const earlier = JSON.parse(JSON.stringify(running).replaceAll("2026-12-20", "X").replaceAll("2026-12-19", "2026-12-18").replaceAll("X", "2026-12-19"));
  mockFetch((url) => ({ body: url.includes("date=2026-12-18") ? earlier : running }));
  // Boards at Mathura on the 19th, so the train left its origin on the 18th.
  await getLegLive(provider, { train: "12919", from: "MTJ", to: "SVDK", date: "2026-12-19" }, now);
  assert.equal(calls.length, 2);
  assert.match(calls[1], /date=2026-12-18/);
});

test("does not spend a call on far-off dates, or a second one on a future run", async () => {
  mockFetch(() => ({ body: running }));
  assert.equal((await getLegLive(provider, { ...toMathura, date: "2026-12-25" }, now)).source, "timetable");
  assert.equal((await getLegLive(provider, { ...toMathura, date: "2026-12-01" }, now)).source, "timetable");
  assert.equal(calls.length, 0);
  const tomorrow = await getLegLive(provider, { ...toMathura, date: "2026-12-20" }, now);
  assert.equal(tomorrow.source, "timetable");
  assert.equal(calls.length, 1);
});

test("a train that has not started uses the timetable unless it is already late", () => {
  const status = toLiveTrainStatus(notStarted.data);
  assert.equal(liveForLeg(status, "NDLS", now).source, "timetable");
  const lateStart = liveForLeg({ ...status, delayMinutes: 90 }, "NDLS", now);
  assert.equal(lateStart.source, "live");
});

test("old, untracked and unknown reports fall back and say so", () => {
  const status = toLiveTrainStatus(running.data);
  const stale = liveForLeg(status, "MTJ", new Date("2026-12-19T15:00:00+05:30"));
  assert.equal(stale.source, "timetable");
  assert.match(stale.message, /too old.*10 min late/);
  assert.equal(liveForLeg({ ...status, updatedAt: null }, "MTJ", now).source, "timetable");
  assert.equal(liveForLeg({ ...status, tracked: false }, "MTJ", now).source, "timetable");
  assert.equal(liveForLeg(status, "ZZZ", now).source, "timetable");
});

test("an observed arrival is used even when the report is old, and early counts as on time", () => {
  const status = toLiveTrainStatus(running.data);
  const arrive = (delay: number) => liveForLeg({ ...status, stops: status.stops.map((stop) => stop.code === "MTJ" ? { ...stop, arrived: true, arrivalDelayMinutes: delay } : stop) }, "MTJ", new Date("2026-12-20T09:00:00+05:30"));
  assert.deepEqual([arrive(25).source, arrive(25).delayMinutes], ["live", 25]);
  assert.equal(arrive(-5).delayMinutes, 0);
});

test("a cancellation notice is never shown as safe", () => {
  const status = toLiveTrainStatus({ ...running.data, exceptions: [{ type: "CANCELLED" }] });
  const live = { a: liveForLeg(status, "MTJ", now) };
  assert.equal(calculateLiveConnectionRisks(plan("04:00"), live)[0].level, "unknown");
});

test("every provider failure falls back to the timetable", async () => {
  const failures: Array<[string, { status?: number; body: unknown } | Error, RegExp]> = [
    ["rate limit", { status: 429, body: { success: false, error: { code: "TOO_MANY_REQUESTS" } } }, /limit/],
    ["not found", { status: 404, body: { success: false, error: { code: "TRAIN_NOT_FOUND" } } }, /No live report/],
    ["not running", { status: 422, body: { success: false, error: { code: "TRAIN_NOT_RUNNING" } } }, /No live report/],
    ["bad key", { status: 401, body: { success: false } }, /not set up/],
    ["server error", { status: 500, body: { success: false } }, /temporarily unavailable/],
    ["html body", { status: 502, body: "<html>" }, /temporarily unavailable/],
    ["timeout", new DOMException("timed out", "TimeoutError"), /temporarily unavailable/],
  ];
  for (const [name, failure, message] of failures) {
    clearLiveCache(); mockFetch(() => failure);
    const live = await getLegLive(provider, toMathura, now);
    assert.equal(live.source, "timetable", name); assert.match(live.message, message, name);
  }
  clearLiveCache(); delete process.env.RailRadarAPI_KEY; calls = [];
  assert.match((await getLegLive(provider, toMathura, now)).message, /not set up/);
  assert.equal(calls.length, 0);
});

test("live delay and what-if delay change the risk level", () => {
  const live: Record<string, LegLive> = { a: { source: "live", delayMinutes: 40, message: "", updatedAt: null } };
  // 01:23 arrival, 02:23 departure: 60 min gap, 12 min transfer.
  assert.deepEqual([calculateLiveConnectionRisks(plan("02:23"), {})[0].level, calculateLiveConnectionRisks(plan("02:23"), {})[0].remainingBufferMinutes], ["safe", 48]);
  assert.deepEqual([calculateLiveConnectionRisks(plan("02:23"), live)[0].level, calculateLiveConnectionRisks(plan("02:23"), live)[0].remainingBufferMinutes], ["watch", 8]);
  assert.equal(calculateLiveConnectionRisks(plan("02:23"), live, { a: 60 })[0].level, "at-risk");
  assert.equal(calculateLiveConnectionRisks(plan("02:23"), live, { a: 0 })[0].level, "safe");
});

test("candidate trains are scored with the delay too", () => {
  const candidate = { number: "1", name: "", type: null, runDays: [], from: { code: "MTJ", name: "", departure: "02:23", day: 0 }, to: { code: "NDLS", name: "", arrival: "05:00", day: 0 }, durationMinutes: null, distanceKm: null };
  assert.equal(calculateCandidateRisk(plan("02:23").legs[0], candidate, undefined, "2026-12-20")?.level, "safe");
  assert.equal(calculateCandidateRisk(plan("02:23").legs[0], candidate, undefined, "2026-12-20", 60)?.level, "at-risk");
});

test("a next leg on the wrong day is explained and fallbacks use the arrival day", () => {
  const wrongDay = plan("02:23"); wrongDay.legs[1].journeyDate = "2026-12-19";
  const [risk] = calculateLiveConnectionRisks(wrongDay, {});
  assert.match(risk.explanation, /Check the date/);
  assert.equal(getAlternativeSearch(wrongDay, risk)?.date, "2026-12-20");
  assert.equal(arrivalDate(wrongDay.legs[0]), "2026-12-20");
  assert.equal(arrivalDate(wrongDay.legs[0], 23 * 60), "2026-12-21");
});

test("fallback trains change with the delay and leave out missed ones", () => {
  const train = (number: string, departure: string) => ({ number, name: "", type: null, runDays: [], from: { code: "MTJ", name: "", departure, day: 0 }, to: { code: "NDLS", name: "", arrival: "09:00", day: 0 }, durationMinutes: null, distanceKm: null });
  const trains = [train("early", "01:00"), train("mid", "03:00"), train("late", "06:00")];
  const numbers = (delay: number) => catchableAlternatives(trains, plan("02:23").legs[0], "2026-12-20", delay).map((item) => item.train.number);
  assert.deepEqual(numbers(0), ["mid", "late"]);
  assert.deepEqual(numbers(120), ["late"]);
  assert.deepEqual(numbers(300), []);
});

test("train search days are counted from boarding", async () => {
  assert.deepEqual(daysAfterBoarding(2, 2), { from: 0, to: 0 });
  assert.deepEqual(daysAfterBoarding(1, 2), { from: 0, to: 1 });
  assert.deepEqual(daysAfterBoarding(undefined, 2), { from: null, to: null });
  mockFetch(() => ({ body: { success: true, data: { trains: [{ train: { number: "19304" }, from: { code: "UJN", departure: "03:05", day: 2 }, to: { code: "INDB", arrival: "04:45", day: 2 } }] } } }));
  const [train] = await provider.findTrains("UJN", "INDB", "2026-12-20");
  assert.deepEqual([train.from.day, train.to.day], [0, 0]);
});

test("the route rejects bad input without calling the provider", async () => {
  mockFetch(() => ({ body: running }));
  for (const query of ["", "train=12919&from=DADN&to=MTJ&date=2026-99-99", "train=../x&from=DADN&to=MTJ&date=2026-12-19"]) {
    assert.equal((await GET(new Request(`http://x/api/live?${query}`))).status, 400);
  }
  assert.equal(calls.length, 0);
});
