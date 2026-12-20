import { defaultRiskThresholds } from "@/lib/journey/risk";
import type { LegLive } from "@/lib/journey/live";
import type { ConnectionRisk, RiskThresholds } from "@/lib/journey/types";

export type Verdict = "risky" | "not-risky" | "unconfirmed";

/** The least time between arrival and departure that is not risky: changing trains plus the safety buffer. */
export function minimumTimeLeft(thresholds: RiskThresholds = defaultRiskThresholds): number {
  return thresholds.defaultTransferMinutes + thresholds.minimumSafeBufferMinutes;
}

/** "changing from Platform 1 to Platform 6" when the time is based on platforms, otherwise "changing trains". */
export function changeText(risk: ConnectionRisk): string {
  const { transfer } = risk;
  if (transfer?.basis !== "platforms") return "changing trains";
  return transfer.from === transfer.to ? `changing trains on Platform ${transfer.from}` : `changing from Platform ${transfer.from} to Platform ${transfer.to}`;
}

export function verdictOf(risk: ConnectionRisk): Verdict {
  if (risk.level === "unknown") return "unconfirmed";
  return risk.level === "safe" ? "not-risky" : "risky";
}

/** Minutes between the expected arrival and the next departure. Negative when the next train leaves first. */
export function timeLeft(risk: ConnectionRisk): number | null {
  return risk.scheduledBufferMinutes === null ? null : risk.scheduledBufferMinutes - risk.delayMinutes;
}

export type DelaySource = LegLive["source"] | "simulation";

function durationLabel(minutes: number): string {
  const sign = minutes < 0 ? "−" : "";
  const absoluteMinutes = Math.abs(minutes);
  return `${sign}${Math.floor(absoluteMinutes / 60)}h ${absoluteMinutes % 60}m`;
}

/** One or two plain sentences saying why a connection is, or is not, risky. */
export function explainVerdict(risk: ConnectionRisk, trainNumber: string, source: DelaySource, thresholds: RiskThresholds = defaultRiskThresholds): string {
  const left = timeLeft(risk);
  // Missing times, service notices and a next leg on the wrong date already have their own explanation.
  if (verdictOf(risk) === "unconfirmed" || left === null || (risk.scheduledBufferMinutes ?? 0) <= 0) return risk.explanation;

  const late = risk.delayMinutes > 0 ? `${durationLabel(risk.delayMinutes)} late` : "on time";
  const start = source === "simulation" ? `If ${trainNumber} arrives ${late}` : source === "live" ? `${trainNumber} is expected ${late}` : `By the timetable, with ${trainNumber} on time`;
  const join = source === "live" ? ". " : ", ";
  const say = (text: string) => `${start}${join}${source === "live" ? text[0].toUpperCase() + text.slice(1) : text}`;
  const transfer = risk.transferMinutes, buffer = thresholds.minimumSafeBufferMinutes, change = changeText(risk);

  if (left < 0) return say(`the next train leaves ${durationLabel(-left)} before you arrive.`);
  if (left === 0) return say("the next train leaves just as you arrive.");
  if (left < transfer) return say(`only ${durationLabel(left)} are left, less than the ${durationLabel(transfer)} we allow for ${change}.`);
  if (left < transfer + buffer) return say(`${durationLabel(left)} are left. After ${durationLabel(transfer)} for ${change}, only ${durationLabel(left - transfer)} remain for extra delay, and we look for at least ${durationLabel(buffer)}.`);
  return say(`${durationLabel(left)} are left. That covers ${durationLabel(transfer)} for ${change} and at least ${durationLabel(buffer)} for extra delay.`);
}

/**
 * Preliminary figures from our own study of past Indian train records (10 Oct to 7 Dec 2026), for stops at
 * interchange stations. Share of cases where a running train, whose delay was known 2 hours before arrival,
 * lost no more than this many extra minutes. A past average: not a chance of catching a particular train.
 */
const HELD_WITHIN_PERCENT: Record<number, number> = { 15: 69, 20: 75, 30: 82, 45: 88, 60: 92 };

export function bufferEvidence(thresholds: RiskThresholds = defaultRiskThresholds): string {
  const buffer = thresholds.minimumSafeBufferMinutes;
  const percent = HELD_WITHIN_PERCENT[buffer];
  if (percent === undefined) return `The ${durationLabel(buffer)} buffer is our own choice and has not been checked against past data.`;
  return `Preliminary evidence: in 57 days of past train records, about ${percent}% of delays known 2 hours before arrival grew by no more than ${durationLabel(buffer)}. This is a past average, not a guarantee or your chance of catching this train.`;
}
