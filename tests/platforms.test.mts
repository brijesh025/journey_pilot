import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { GET } from "@/app/api/platform/route";
import { catchableAlternatives } from "@/lib/journey/alternatives";
import { calculateLiveConnectionRisks, liveForLeg } from "@/lib/journey/live";
import { normalizeRoutePlans } from "@/lib/journey/planner";
import type { JourneyPlan, JourneyPlanLeg, TrainSummary } from "@/lib/journey/types";
import { explainVerdict, timeLeft, verdictOf } from "@/lib/journey/verdict";
import { clearPlatformCache, getExpectedPlatform } from "@/lib/platforms/service";
import { stationMap } from "@/lib/platforms/station-map";
import { estimateTransfer, normalizePlatform, transferSettings } from "@/lib/platforms/transfer";
import { RailRadarProvider, toLiveTrainStatus } from "@/lib/providers/railradar";

// Real RailRadar timetable response recorded on 2026-12-20, trimmed to the fields the app reads.
const route12622 = JSON.parse(readFileSync(new URL("./fixtures/route_12622.json", import.meta.url), "utf8"));
const DATE = "2026-12-20";
let calls: string[] = [];
function mockFetch(body: unknown, status = 200) {
  globalThis.fetch = (async (input: string | URL | Request) => { calls.push(String(input)); return new Response(JSON.stringify(body), { status }); }) as typeof fetch;
}
beforeEach(() => { calls = []; clearPlatformCache(); process.env.RailRadarAPI_KEY = "test-key"; });

const station = (code: string) => ({ code, name: code, city: null });
const leg = (id: string, trainNumber: string, from: string, to: string, departure: string, arrival: string): JourneyPlanLeg => ({ id, mode: "manual", journeyDate: DATE, trainNumber, trainName: "T", source: station(from), destination: station(to), departure, arrival, departureDay: 0, arrivalDay: 0, durationMinutes: null, distanceKm: null, runDays: [], bookingStatus: null });
const bhopal = (): JourneyPlan => ({ id: "p", mode: "manual", legs: [leg("a", "12626", "NGP", "BPL", "00:10", "05:20"), leg("b", "12622", "BPL", "NDLS", "06:50", "16:00")] });
const riskWith = (from: string | null, to: string | null, delay: number) => calculateLiveConnectionRisks(bhopal(), {}, { a: delay }, { a: estimateTransfer("BPL", from, to) })[0];

test("an overnight connection in the route planner is not counted a day too long", () => {
  const payload = { segments: [{ plan: { itineraries: [{ legs: [
    { train: { number: "11111" }, from: { code: "A", departure: "18:00", date: "2026-12-20" }, to: { code: "B", arrival: "02:00", date: "2026-12-21" } },
    { train: { number: "22222" }, from: { code: "B", departure: "03:00", date: "2026-12-21" }, to: { code: "C", arrival: "01:00", date: "2026-12-22" } },
  ] }] } }] };
  for (const requested of [undefined, "2026-12-20"]) {
    const { plan } = normalizeRoutePlans(payload, requested)[0];
    assert.deepEqual(plan.legs.map((item) => [item.journeyDate, item.departureDay, item.arrivalDay]), [["2026-12-20", 0, 1], ["2026-12-21", 0, 1]]);
    assert.equal(timeLeft(calculateLiveConnectionRisks(plan, {})[0]), 60);
    assert.equal(verdictOf(calculateLiveConnectionRisks(plan, {}, { [plan.legs[0].id]: 50 })[0]), "risky");
  }
});

test("the time to change depends on the platforms", () => {
  const minutes = (from: unknown, to: unknown, code = "BPL") => estimateTransfer(code, from, to).minutes;
  assert.equal(minutes("1", "1"), 5);
  assert.equal(minutes("2", "3"), 5, "2 and 3 share an island");
  assert.ok(minutes("1", "2") >= 10 && minutes("1", "2") < minutes("1", "6"));
  assert.equal(minutes("1", "6"), minutes("6", "1"));
  assert.equal(minutes("1", "16", "NDLS"), 20);
});

test("the standard 12 min is kept when platforms or the layout are not known", () => {
  for (const [code, from, to] of [["BPL", "1", null], ["BPL", null, "1"], ["BPL", "1", "99"], ["BPL", "1", "TBA"], ["ZZZ", "1", "4"]] as const) {
    const estimate = estimateTransfer(code, from, to);
    assert.deepEqual([estimate.minutes, estimate.basis], [12, "standard"], `${code} ${from} ${to}`);
  }
  assert.equal(estimateTransfer("ZZZ", "4", "4").minutes, 5, "the same platform needs no map");
  assert.deepEqual(["04", "PF 4", "Platform 4a", "0", "", null, "1-2"].map(normalizePlatform), ["4", "4", "4A", null, null, null, null]);
});

test("the risk limit moves with the platforms and keeps the 30 min buffer", () => {
  // The gap is 90 min. Each limit is the changing time plus 30.
  for (const [from, to] of [["1", "1"], ["1", "2"], ["1", "6"], [null, null]]) {
    const limit = estimateTransfer("BPL", from, to).minutes + 30;
    assert.equal(verdictOf(riskWith(from, to, 90 - limit)), "not-risky", `${from} to ${to}, ${limit} min left`);
    assert.equal(verdictOf(riskWith(from, to, 90 - limit + 1)), "risky", `${from} to ${to}, ${limit - 1} min left`);
  }
  // The same delay can be fine on one platform and risky on another.
  assert.deepEqual([verdictOf(riskWith("1", "1", 50)), verdictOf(riskWith("1", "6", 50))], ["not-risky", "risky"]);
});

test("the reason names the platforms only when they were used", () => {
  const far = estimateTransfer("BPL", "1", "6").minutes;
  assert.match(explainVerdict(riskWith("1", "6", 50), "12626", "live"), new RegExp(`After ${far} min for changing from Platform 1 to Platform 6`));
  assert.match(explainVerdict(riskWith("1", "1", 0), "12626", "live"), /5 min for changing trains on Platform 1/);
  assert.doesNotMatch(explainVerdict(riskWith("1", null, 50), "12626", "live"), /Platform/);
});

test("suggested trains allow for the farthest platform and never less than 12 min", () => {
  assert.ok(estimateTransfer("BPL", "1", "1").farthestMinutes >= estimateTransfer("BPL", "1", "6").minutes);
  assert.equal(estimateTransfer("ZZZ", "1", "1").farthestMinutes, 12);
  const train: TrainSummary = { number: "1", name: "", type: null, runDays: [], from: { code: "BPL", name: "", departure: "06:05", day: 0 }, to: { code: "NDLS", name: "", arrival: "15:00", day: 0 }, durationMinutes: null, distanceKm: null };
  const listed = (minutes?: number) => catchableAlternatives([train], bhopal().legs[0], DATE, 0, minutes).length;
  assert.deepEqual([listed(), listed(15), listed(16)], [1, 1, 0]);
});

test("platforms come from the timetable and the live report, and lookups are reused", async () => {
  mockFetch(route12622);
  const provider = new RailRadarProvider();
  assert.equal(await getExpectedPlatform(provider, "12622", "BPL"), "1");
  assert.equal(await getExpectedPlatform(provider, "12622", "NDLS"), "3");
  assert.equal(await getExpectedPlatform(provider, "12622", "XYZ"), null);
  assert.equal(calls.length, 1);
  const live = toLiveTrainStatus({ status: "running", isLive: true, delayMinutes: 5, route: [{ stationCode: "BPL", stationName: "Bhopal Jn", platform: "1" }] });
  assert.equal(liveForLeg(live, "BPL", new Date()).platform, "1");
});

test("a failed platform lookup gives no platform and is not repeated at once", async () => {
  mockFetch({ success: false, error: { code: "TOO_MANY_REQUESTS" } }, 429);
  const provider = new RailRadarProvider(), now = Date.now();
  assert.equal(await getExpectedPlatform(provider, "12622", "BPL", now), null);
  assert.equal(await getExpectedPlatform(provider, "12622", "BPL", now + 60_000), null);
  assert.equal(calls.length, 1);
  mockFetch(route12622);
  assert.equal(await getExpectedPlatform(provider, "12622", "BPL", now + 16 * 60_000), "1");
});

test("the platform route rejects bad input without calling the provider", async () => {
  mockFetch(route12622);
  for (const query of ["", "train=12622", "train=../x&station=BPL", "train=12622&station=bpl"]) assert.equal((await GET(new Request(`http://x/api/platform?${query}`))).status, 400);
  assert.equal(calls.length, 0);
  assert.deepEqual(await (await GET(new Request("http://x/api/platform?train=12622&station=BPL"))).json(), { data: { platform: "1" } });
});

test("every mapped station gives sensible times", () => {
  for (const [code, islands] of Object.entries(stationMap)) {
    const platforms = islands.flatMap((island) => island.platforms);
    assert.equal(new Set(platforms).size, platforms.length, `${code} lists a platform twice`);
    for (const from of platforms) for (const to of platforms) {
      const { minutes } = estimateTransfer(code, from, to);
      assert.ok(minutes >= transferSettings.samePlatformMinutes && minutes <= transferSettings.longestMinutes, `${code} ${from} to ${to}`);
    }
  }
});
