import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DeleteScheduleCommand, SchedulerClient } from "@aws-sdk/client-scheduler";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";

const region = process.env.AWS_REGION ?? "ap-south-1";
const tableName = process.env.DYNAMODB_TRIPS_TABLE;
const apiKey = process.env.RailRadarAPI_KEY;
const fromEmail = process.env.SES_FROM_EMAIL;
const scheduleGroup = process.env.NOTIFICATION_SCHEDULE_GROUP ?? "default";
const transferAllowanceMinutes = 12;
const delayEmailThresholdMinutes = 15;
const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), { marshallOptions: { removeUndefinedValues: true } });
const ses = new SESv2Client({ region });
const scheduler = new SchedulerClient({ region });

function localDateTime(date, day, time) {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || day === null || day === undefined || !time) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const [year, month, datePart] = date.split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, datePart) / 60_000) + Number(day) * 1440 + Number(match[1]) * 60 + Number(match[2]);
}

function shiftedDate(date, day) {
  const [year, month, datePart] = date.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, datePart + (day ?? 0)));
  return shifted.toISOString().slice(0, 10);
}

function nowLocalMinutes() {
  return Math.floor((Date.now() + 330 * 60_000) / 60_000);
}

function localDateOf(minutes) {
  return new Date(minutes * 60_000).toISOString().slice(0, 10);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

function dateLabel(minutes) {
  return new Date(minutes * 60_000).toLocaleString("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

class RailRadarMonitoringProvider {
  async request(path) {
    if (!apiKey) throw new Error("RailRadarAPI_KEY is not configured on the notification worker.");
    const response = await fetch(`https://api.railradar.in/v1${path}`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    const body = await response.json();
    if (!response.ok || !body.success || body.data === undefined) {
      const status = response.status === 429 ? "RailRadar rate limit reached" : body.error?.message ?? `RailRadar request failed (${response.status})`;
      throw new Error(status);
    }
    return body.data;
  }

  async getLiveStatus(leg) {
    const path = `/trains/${encodeURIComponent(leg.trainNumber)}/live?haltsOnly=true`;
    const boardingDate = shiftedDate(leg.journeyDate, leg.departureDay);
    const boardingStop = (report) => (report.route ?? []).find((stop) => stop.stationCode === leg.source.code);
    const isTravellersRun = (report) => boardingStop(report)?.scheduledDeparture?.slice(0, 10) === boardingDate;

    let data = await this.request(path);
    if (!isTravellersRun(data)) {
      // RailRadar finds a run by the day it left its origin, which can be before the traveller boards.
      const departureDay = boardingStop(data)?.departureDay;
      const startDate = typeof departureDay === "number" ? shiftedDate(boardingDate, 1 - departureDay) : null;
      const noReport = { delayMinutes: null, status: "unknown", dataUpdatedAt: null, isLive: false };
      if (!startDate || startDate > localDateOf(nowLocalMinutes())) return noReport;
      data = await this.request(`${path}&date=${startDate}`);
      if (!isTravellersRun(data)) return noReport;
    }
    return {
      delayMinutes: typeof data.delayMinutes === "number" ? Math.max(0, data.delayMinutes) : null,
      status: String(data.status ?? "unknown"),
      dataUpdatedAt: typeof data.lastUpdatedAt === "string" ? data.lastUpdatedAt : null,
      isLive: data.isLive === true,
    };
  }

  async findAlternatives(fromCode, toCode, date) {
    const from = encodeURIComponent(fromCode);
    const to = encodeURIComponent(toCode);
    const day = encodeURIComponent(date);
    const data = await this.request(`/trains/between/${from}/${to}?date=${day}`);
    // RailRadar counts days from the train's origin. Count them from boarding, which is on the searched date.
    const arrivalDay = (item) => typeof item.from?.day === "number" && typeof item.to?.day === "number" ? Math.max(0, item.to.day - item.from.day) : 0;
    return (data.trains ?? []).slice(0, 60).map((item) => ({
      number: String(item.train?.number ?? ""),
      name: String(item.train?.name ?? "Unknown train"),
      journeyDate: date,
      source: { ...(item.from ?? {}), day: 0 },
      destination: { ...(item.to ?? {}), day: arrivalDay(item) },
      durationMinutes: typeof item.duration === "number" ? item.duration : null,
    })).filter((train) => train.number && train.source.departure && train.destination.arrival);
  }
}

/** Strategy boundary: replace this deterministic schedule scorer with an ML scorer later. */
class ScheduleRulesNotificationStrategy {
  rankAlternatives(plan, connectionIndex, previousDelay, alternatives) {
    const previous = plan.legs[connectionIndex];
    const next = plan.legs[connectionIndex + 1];
    const previousArrival = localDateTime(previous.journeyDate, previous.arrivalDay, previous.arrival);
    if (previousArrival === null) return [];
    const expectedArrival = previousArrival + previousDelay;
    const viable = alternatives.flatMap((candidate) => {
      if (candidate.number === next.trainNumber || candidate.number === previous.trainNumber) return [];
      const departure = localDateTime(candidate.journeyDate, candidate.source.day, candidate.source.departure);
      const arrival = localDateTime(candidate.journeyDate, candidate.destination.day, candidate.destination.arrival);
      if (departure === null || arrival === null || departure <= expectedArrival) return [];
      const firstUsableBuffer = departure - expectedArrival - transferAllowanceMinutes;
      if (firstUsableBuffer <= 0) return [];

      // The alternative replaces the next planned leg. Reject it if it makes any
      // remaining fixed leg infeasible after accounting for transfer time.
      let priorArrival = arrival;
      for (let index = connectionIndex + 2; index < plan.legs.length; index += 1) {
        const following = plan.legs[index];
        const departureAt = localDateTime(following.journeyDate, following.departureDay, following.departure);
        if (departureAt === null || departureAt - priorArrival - transferAllowanceMinutes <= 0) return [];
        priorArrival = localDateTime(following.journeyDate, following.arrivalDay, following.arrival);
        if (priorArrival === null) return [];
      }

      return [{ ...candidate, scheduledBufferMinutes: departure - expectedArrival, usableBufferMinutes: firstUsableBuffer, departureAt: departure }];
    });

    return viable.sort((a, b) => {
      const aPriority = a.scheduledBufferMinutes >= 60;
      const bPriority = b.scheduledBufferMinutes >= 60;
      if (aPriority !== bPriority) return aPriority ? -1 : 1;
      return a.departureAt - b.departureAt;
    }).slice(0, 3);
  }
}

const monitoringProvider = new RailRadarMonitoringProvider();
const decisionStrategy = new ScheduleRulesNotificationStrategy();

async function readTrip(userId, tripId) {
  const result = await db.send(new GetCommand({ TableName: tableName, Key: { userId, tripId } }));
  return result.Item;
}

function activeLegIndex(legs, now) {
  const connections = legs.slice(0, -1).map((leg, index) => ({
    index,
    departure: localDateTime(leg.journeyDate, leg.departureDay, leg.departure),
    arrival: localDateTime(leg.journeyDate, leg.arrivalDay, leg.arrival),
    nextDeparture: localDateTime(legs[index + 1].journeyDate, legs[index + 1].departureDay, legs[index + 1].departure),
  })).filter((item) => item.departure !== null && item.arrival !== null && item.nextDeparture !== null && item.departure <= now + 1440 && item.arrival >= now - 1440 && item.nextDeparture > now)
    .sort((a, b) => a.nextDeparture - b.nextDeparture);
  if (connections.length) return connections[0].index;

  const eligible = legs.map((leg, index) => ({ leg, index, departure: localDateTime(leg.journeyDate, leg.departureDay, leg.departure), arrival: localDateTime(leg.journeyDate, leg.arrivalDay, leg.arrival) }))
    .filter((item) => item.departure !== null && item.arrival !== null && item.departure <= now + 1440 && item.arrival >= now - 120)
    .sort((a, b) => a.departure - b.departure);
  return eligible[0]?.index ?? -1;
}

async function findRisk(plan, index, delayMinutes) {
  if (index < 0 || index >= plan.legs.length - 1) return null;
  const from = plan.legs[index];
  const to = plan.legs[index + 1];
  if (from.destination.code && to.source.code && from.destination.code !== to.source.code) return null;
  const arrival = localDateTime(from.journeyDate, from.arrivalDay, from.arrival);
  const departure = localDateTime(to.journeyDate, to.departureDay, to.departure);
  if (arrival === null || departure === null) return null;
  const scheduledBuffer = departure - arrival;
  const usableBuffer = scheduledBuffer - delayMinutes - transferAllowanceMinutes;
  return { index, from, to, scheduledBuffer, usableBuffer, delayMinutes };
}

async function alternativesFor(plan, risk) {
  // Never search a day that is already over by the time the delayed train arrives.
  const arrives = localDateOf(localDateTime(risk.from.journeyDate, risk.from.arrivalDay, risk.from.arrival) + risk.delayMinutes);
  const planned = shiftedDate(risk.to.journeyDate, risk.to.departureDay);
  const date = arrives > planned ? arrives : planned;
  const candidates = await monitoringProvider.findAlternatives(risk.from.destination.code, risk.to.destination.code, date);
  const viable = decisionStrategy.rankAlternatives(plan, risk.index, risk.delayMinutes, candidates);
  return viable.map((item) => ({ ...item, date: dateLabel(item.departureAt) }));
}

function emailContents(plan, leg, delayMinutes, risk, alternatives) {
  const first = plan.legs[0];
  const last = plan.legs.at(-1);
  const route = `${first.source.name || first.source.code} → ${last.destination.name || last.destination.code}`;
  const subject = risk ? `Connection risk on your ${route} journey` : `Train delay on your ${route} journey`;
  const lines = [];
  if (delayMinutes !== null) lines.push(`Train ${leg.trainNumber} (${leg.trainName}) is currently reported ${delayMinutes} minutes late.`);
  if (risk) lines.push(`At ${risk.from.destination.name || risk.from.destination.code}, the scheduled connection gap is ${risk.scheduledBuffer} minutes. After the reported delay and a ${transferAllowanceMinutes}-minute transfer allowance, ${risk.usableBuffer} usable minutes remain.`);
  const alternativeHtml = alternatives.length
    ? `<h2>Alternatives that preserve your onward connections</h2><ul>${alternatives.map((item) => `<li><strong>${escapeHtml(item.number)} · ${escapeHtml(item.name)}</strong> — depart ${escapeHtml(item.date)}; ${item.usableBufferMinutes} minutes usable buffer at the first transfer.</li>`).join("")}</ul><p>These are timetable-based suggestions. Confirm current service information and ticket rules before boarding.</p>`
    : risk ? "<p>No alternative was found that preserves positive transfer time for every remaining planned leg.</p>" : "";
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#102033"><p>${lines.map(escapeHtml).join("</p><p>")}</p>${alternativeHtml}<p><a href="${escapeHtml(process.env.APP_BASE_URL ?? "https://journey-pilot.amplify.app")}">Open JourneyPilot</a></p><p style="color:#68788b;font-size:12px">You can change or turn off email monitoring for this journey in JourneyPilot.</p></div>`;
  return { subject, text: `${lines.join("\n\n")}\n\nOpen JourneyPilot to review this journey and its alternatives.`, html };
}

async function sendEmail(to, contents) {
  if (!fromEmail) throw new Error("SES_FROM_EMAIL is not configured on the notification worker.");
  return ses.send(new SendEmailCommand({
    FromEmailAddress: fromEmail,
    Destination: { ToAddresses: [to] },
    Content: { Simple: { Subject: { Data: contents.subject, Charset: "UTF-8" }, Body: { Text: { Data: contents.text, Charset: "UTF-8" }, Html: { Data: contents.html, Charset: "UTF-8" } } } },
  }));
}

async function stopMonitoring(userId, tripId, scheduleName, item) {
  const monitoringState = { ...(item.monitoringState ?? {}), lastCheckedAt: new Date().toISOString() };
  await db.send(new UpdateCommand({
    TableName: tableName,
    Key: { userId, tripId },
    UpdateExpression: "SET #monitoring.#enabled = :disabled, #monitoringState = :monitoringState",
    ExpressionAttributeNames: { "#monitoring": "monitoring", "#enabled": "enabled", "#monitoringState": "monitoringState" },
    ExpressionAttributeValues: { ":disabled": false, ":monitoringState": monitoringState },
  }));
  await scheduler.send(new DeleteScheduleCommand({ Name: scheduleName, GroupName: scheduleGroup })).catch((error) => { if (error.name !== "ResourceNotFoundException") throw error; });
  console.info("Stopped completed JourneyPilot monitoring", { userId, tripId, status: item.monitoringState?.lastCheckedAt });
}

export async function handler(event) {
  if (!tableName) throw new Error("DYNAMODB_TRIPS_TABLE is not configured.");
  const { userId, tripId, scheduleName } = event ?? {};
  if (!userId || !tripId || !scheduleName) throw new Error("Scheduled event must include userId, tripId, and scheduleName.");

  const item = await readTrip(userId, tripId);
  const monitoring = item?.monitoring;
  const plan = item?.plan;
  if (!item || !monitoring?.enabled || !plan?.legs?.length || !monitoring.recipientEmail) return { skipped: true, reason: "Monitoring is disabled or journey no longer exists." };

  const now = nowLocalMinutes();
  const lastArrival = localDateTime(plan.legs.at(-1).journeyDate, plan.legs.at(-1).arrivalDay, plan.legs.at(-1).arrival);
  if (lastArrival !== null && now > lastArrival + 120) {
    await stopMonitoring(userId, tripId, scheduleName, item);
    return { stopped: true, reason: "Journey completed." };
  }

  const index = activeLegIndex(plan.legs, now);
  const lastState = item.monitoringState ?? {};
  const nextState = { ...lastState, lastCheckedAt: new Date().toISOString() };
  if (index < 0) {
    await db.send(new UpdateCommand({ TableName: tableName, Key: { userId, tripId }, UpdateExpression: "SET #state = :state", ExpressionAttributeNames: { "#state": "monitoringState" }, ExpressionAttributeValues: { ":state": nextState } }));
    return { checked: true, liveData: false, reason: "No leg is within the monitoring window yet." };
  }

  const leg = plan.legs[index];
  const live = await monitoringProvider.getLiveStatus(leg);
  if (!live.isLive || live.delayMinutes === null) {
    nextState.lastDataAt = live.dataUpdatedAt;
    await db.send(new UpdateCommand({ TableName: tableName, Key: { userId, tripId }, UpdateExpression: "SET #state = :state", ExpressionAttributeNames: { "#state": "monitoringState" }, ExpressionAttributeValues: { ":state": nextState } }));
    return { checked: true, liveData: false, reason: "The provider has no current delay report for this train." };
  }

  nextState.lastDataAt = live.dataUpdatedAt;
  const delayKey = `delay:${leg.id}:${Math.floor(live.delayMinutes / 15)}`;
  const delayAlert = monitoring.notifyOnDelay && live.delayMinutes >= delayEmailThresholdMinutes;
  const risk = monitoring.notifyOnConnectionRisk ? await findRisk(plan, index, live.delayMinutes) : null;
  const riskAlert = risk !== null && risk.usableBuffer <= 15;
  const connectionKey = riskAlert ? `risk:${risk.from.id}:${risk.to.id}:${risk.usableBuffer <= 0 ? "missed" : "tight"}` : null;
  const events = [delayAlert ? delayKey : null, connectionKey].filter(Boolean);
  nextState.lastDelayAlertKey = delayAlert ? delayKey : null;
  nextState.lastConnectionAlertKey = connectionKey;
  const alertKey = events.join("|");
  if (!events.length || alertKey === lastState.lastAlertKey) {
    if (!events.length) nextState.lastAlertKey = null;
    await db.send(new UpdateCommand({ TableName: tableName, Key: { userId, tripId }, UpdateExpression: "SET #state = :state", ExpressionAttributeNames: { "#state": "monitoringState" }, ExpressionAttributeValues: { ":state": nextState } }));
    return { checked: true, liveData: true, delayMinutes: live.delayMinutes, risk, notified: false };
  }

  const reservationTime = new Date().toISOString();
  try {
    await db.send(new UpdateCommand({
      TableName: tableName,
      Key: { userId, tripId },
      UpdateExpression: "SET #state = :pendingState",
      ConditionExpression: "(attribute_not_exists(#state.#pendingAt) OR #state.#pendingAt < :retryBefore) AND (attribute_not_exists(#state.#lastAlertKey) OR #state.#lastAlertKey <> :alertKey)",
      ExpressionAttributeNames: { "#state": "monitoringState", "#pendingAt": "pendingAlertAt", "#lastAlertKey": "lastAlertKey" },
      ExpressionAttributeValues: {
        ":pendingState": { ...nextState, pendingAlertKey: alertKey, pendingAlertAt: reservationTime },
        ":retryBefore": new Date(Date.now() - 10 * 60_000).toISOString(),
        ":alertKey": alertKey,
      },
    }));
  } catch (error) {
    if (error.name === "ConditionalCheckFailedException") return { checked: true, liveData: true, delayMinutes: live.delayMinutes, risk, notified: false, duplicate: true };
    throw error;
  }

  let alternatives = [];
  if (riskAlert) {
    try { alternatives = await alternativesFor(plan, risk); }
    catch (error) { console.warn("Alternative lookup failed during notification check", error); }
  }
  const contents = emailContents(plan, leg, delayAlert ? live.delayMinutes : null, riskAlert ? risk : null, alternatives);
  let result;
  try {
    result = await sendEmail(monitoring.recipientEmail, contents);
  } catch (error) {
    await db.send(new UpdateCommand({
      TableName: tableName,
      Key: { userId, tripId },
      UpdateExpression: "REMOVE #state.#pendingAlertKey, #state.#pendingAt",
      ConditionExpression: "#state.#pendingAlertKey = :alertKey",
      ExpressionAttributeNames: { "#state": "monitoringState", "#pendingAlertKey": "pendingAlertKey", "#pendingAt": "pendingAlertAt" },
      ExpressionAttributeValues: { ":alertKey": alertKey },
    })).catch((clearError) => console.warn("Could not clear notification reservation", clearError));
    throw error;
  }
  nextState.lastAlertKey = alertKey;
  nextState.lastAlertAt = new Date().toISOString();
  nextState.lastEmailMessageId = result.MessageId ?? null;
  await db.send(new UpdateCommand({ TableName: tableName, Key: { userId, tripId }, UpdateExpression: "SET #state = :state", ExpressionAttributeNames: { "#state": "monitoringState" }, ExpressionAttributeValues: { ":state": nextState } }));
  return { checked: true, liveData: true, delayMinutes: live.delayMinutes, risk, alternatives: alternatives.length, notified: true, messageId: result.MessageId };
}
