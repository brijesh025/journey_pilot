import assert from "node:assert/strict";
import { test } from "node:test";
import { POST as riskRoute } from "@/app/api/risk/route";
import { catchableAlternatives } from "@/lib/journey/alternatives";
import { calculateLiveConnectionRisks, type LegLive } from "@/lib/journey/live";
import { calculateCandidateRisk, calculateConnectionRisks, defaultRiskThresholds } from "@/lib/journey/risk";
import type { JourneyPlan, JourneyPlanLeg, TrainSummary } from "@/lib/journey/types";
import { bufferEvidence, explainVerdict, minimumTimeLeft, timeLeft, verdictOf } from "@/lib/journey/verdict";

const DATE = "2026-12-19";
const station = (code: string) => ({ code, name: code, city: null });
function leg(id: string, trainNumber: string, from: string, to: string, departure: string, arrival: string | null): JourneyPlanLeg {
  return { id, mode: "manual", journeyDate: DATE, trainNumber, trainName: "T", source: station(from), destination: station(to), departure, arrival, departureDay: 0, arrivalDay: 0, durationMinutes: null, distanceKm: null, runDays: [], bookingStatus: null };
}
/** The Bhopal connection: 12626 arrives 05:20, 12622 leaves 06:50, a 90 min gap. */
const bhopal = (): JourneyPlan => ({ id: "p", mode: "manual", legs: [leg("a", "12626", "NGP", "BPL", "00:10", "05:20"), leg("b", "12622", "BPL", "NDLS", "06:50", "16:00")] });
const train = (number: string, departure: string, arrival: string | null): TrainSummary => ({ number, name: "", type: null, runDays: [], from: { code: "BPL", name: "", departure, day: 0 }, to: { code: "NDLS", name: "", arrival, day: 0 }, durationMinutes: null, distanceKm: null });
const live = (delayMinutes: number): Record<string, LegLive> => ({ a: { source: "live", delayMinutes, message: "", updatedAt: null } });

test("the rule is 12 min to change plus 30 min for delay, set separately", () => {
  assert.equal(defaultRiskThresholds.defaultTransferMinutes, 12);
  assert.equal(defaultRiskThresholds.minimumSafeBufferMinutes, 30);
  assert.equal(minimumTimeLeft(), 42);

  const verdict = (thresholds: typeof defaultRiskThresholds, delay: number) => verdictOf(calculateConnectionRisks(bhopal(), thresholds, { a: delay })[0]);
  const slowerChange = { ...defaultRiskThresholds, defaultTransferMinutes: 20 };
  const smallerBuffer = { ...defaultRiskThresholds, minimumSafeBufferMinutes: 10 };
  assert.deepEqual([minimumTimeLeft(slowerChange), verdict(slowerChange, 40), verdict(slowerChange, 41)], [50, "not-risky", "risky"]);
  assert.deepEqual([minimumTimeLeft(smallerBuffer), verdict(smallerBuffer, 68), verdict(smallerBuffer, 69)], [22, "not-risky", "risky"]);
});

test("42 min left is not risky and 41 is, whatever the delay source", async () => {
  // [delay, minutes left, expected verdict]
  const cases: Array<[number, number, string]> = [
    [0, 90, "not-risky"], [30, 60, "not-risky"], [47, 43, "not-risky"], [48, 42, "not-risky"],
    [49, 41, "risky"], [50, 40, "risky"], [63, 27, "risky"], [64, 26, "risky"], [78, 12, "risky"], [79, 11, "risky"],
    [89, 1, "risky"], [90, 0, "risky"], [91, -1, "risky"], [165, -75, "risky"],
  ];
  for (const [delay, left, expected] of cases) {
    const fromLive = calculateLiveConnectionRisks(bhopal(), live(delay))[0];
    const fromSimulation = calculateLiveConnectionRisks(bhopal(), {}, { a: delay })[0];
    const candidate = calculateCandidateRisk(bhopal().legs[0], train("12622", "06:50", "16:00"), undefined, DATE, delay)!;
    const response = await riskRoute(new Request("http://x/api/risk", { method: "POST", body: JSON.stringify({ plan: bhopal(), delays: { a: delay } }) }));
    const fromApi = (await response.json()).data.connections[0];
    assert.equal(timeLeft(fromLive), left, `delay ${delay}`);
    for (const risk of [fromLive, fromSimulation, candidate, fromApi]) assert.equal(verdictOf(risk), expected, `delay ${delay}`);
    assert.equal(catchableAlternatives([train("12622", "06:50", "16:00")], bhopal().legs[0], DATE, delay).length, expected === "risky" ? 0 : 1, `delay ${delay}`);
  }
});

test("a gap of exactly 42 min with no delay is not risky", () => {
  const withDeparture = (departure: string) => { const plan = bhopal(); plan.legs[1].departure = departure; return verdictOf(calculateLiveConnectionRisks(plan, {})[0]); };
  assert.deepEqual([withDeparture("06:01"), withDeparture("06:02"), withDeparture("06:03")], ["risky", "not-risky", "not-risky"]);
});

test("the reason matches the situation", () => {
  const say = (delay: number, source: "live" | "timetable" | "simulation" = "live") => explainVerdict(calculateLiveConnectionRisks(bhopal(), {}, { a: delay })[0], "12626", source);
  assert.equal(say(48), "12626 is expected 0h 48m late. 0h 42m are left. That covers 0h 12m for changing trains and at least 0h 30m for extra delay.");
  assert.equal(say(70), "12626 is expected 1h 10m late. 0h 20m are left. After 0h 12m for changing trains, only 0h 8m remain for extra delay, and we look for at least 0h 30m.");
  assert.equal(say(79), "12626 is expected 1h 19m late. Only 0h 11m are left, less than the 0h 12m we allow for changing trains.");
  assert.equal(say(90), "12626 is expected 1h 30m late. The next train leaves just as you arrive.");
  assert.equal(say(165), "12626 is expected 2h 45m late. The next train leaves 1h 15m before you arrive.");
  assert.match(say(0, "timetable"), /^By the timetable, with 12626 on time, 1h 30m are left/);
  assert.match(say(165, "simulation"), /^If 12626 arrives 2h 45m late, the next train leaves 1h 15m before/);
});

test("missing times and service notices cannot be confirmed", () => {
  const missing = bhopal(); missing.legs[0].arrival = null;
  const [risk] = calculateLiveConnectionRisks(missing, {});
  assert.equal(verdictOf(risk), "unconfirmed");
  assert.match(explainVerdict(risk, "12626", "timetable"), /unavailable/);
  const [notice] = calculateLiveConnectionRisks(bhopal(), { a: { source: "disrupted", delayMinutes: 0, message: "Train 12626 has a cancellation notice.", updatedAt: null } });
  assert.equal(verdictOf(notice), "unconfirmed");
  assert.equal(explainVerdict(notice, "12626", "disrupted"), "Train 12626 has a cancellation notice.");
});

test("suggestions leave out risky trains and list the earliest to arrive first", () => {
  // Arrival with a 60 min delay is 06:20, so trains must leave at 07:02 or later.
  const trains = [train("slow", "07:10", "20:00"), train("fast", "08:00", "15:00"), train("tight", "07:01", "13:00"), train("edge", "07:02", "16:00"), train("no-time", "09:00", null)];
  assert.deepEqual(catchableAlternatives(trains, bhopal().legs[0], DATE, 60).map((item) => item.train.number), ["fast", "edge", "slow", "no-time"]);
});

test("past data is described as preliminary and only for buffers that were measured", () => {
  assert.match(bufferEvidence(), /^Preliminary evidence: .*about 82%.*no more than 0h 30m.*not a guarantee/);
  assert.match(bufferEvidence({ ...defaultRiskThresholds, minimumSafeBufferMinutes: 25 }), /has not been checked/);
});
