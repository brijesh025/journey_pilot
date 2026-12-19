import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getAuthenticatedIdentity } from "@/lib/auth/server";
import { dynamo, tableName } from "@/lib/db/dynamodb";
import { deleteMonitoringSchedule, saveMonitoringSchedule } from "@/lib/notifications/scheduler";
import type { TripMonitoringPreferences } from "@/lib/notifications/types";
import type { JourneyPlan } from "@/lib/journey/types";

const intervals = [30, 60] as const;

export async function PUT(request: Request) {
  const identity = await getAuthenticatedIdentity(request);
  if (!identity) return Response.json({ error: { message: "Sign in to manage journey email alerts." } }, { status: 401 });

  let plan: JourneyPlan;
  let preferences: TripMonitoringPreferences;
  try {
    const body = await request.json() as { plan?: JourneyPlan; preferences?: Partial<TripMonitoringPreferences> };
    plan = body.plan as JourneyPlan;
    const settings = body.preferences;
    if (!plan || typeof plan.id !== "string" || !Array.isArray(plan.legs) || plan.legs.length === 0 || plan.legs.length > 20) {
      return Response.json({ error: { message: "Save at least one journey leg before enabling monitoring." } }, { status: 400 });
    }
    if (!settings || typeof settings.enabled !== "boolean" || !intervals.includes(settings.intervalMinutes as 30 | 60) || typeof settings.notifyOnDelay !== "boolean" || typeof settings.notifyOnConnectionRisk !== "boolean") {
      return Response.json({ error: { message: "Monitoring settings are invalid." } }, { status: 400 });
    }
    preferences = {
      enabled: settings.enabled,
      intervalMinutes: settings.intervalMinutes as 30 | 60,
      notifyOnDelay: settings.notifyOnDelay,
      notifyOnConnectionRisk: settings.notifyOnConnectionRisk,
    };
    if (preferences.enabled && (!preferences.notifyOnDelay && !preferences.notifyOnConnectionRisk)) {
      return Response.json({ error: { message: "Choose at least one kind of email alert." } }, { status: 400 });
    }
    if (preferences.enabled && (!identity.email || !identity.emailVerified)) {
      return Response.json({ error: { message: "Verify your email address in your account before enabling journey alerts." } }, { status: 400 });
    }
  } catch {
    return Response.json({ error: { message: "Request body must contain valid journey monitoring settings." } }, { status: 400 });
  }

  const key = { userId: identity.subject, tripId: plan.id };
  const email = preferences.enabled ? identity.email! : undefined;
  const storedPreferences = { ...preferences, ...(email ? { recipientEmail: email } : {}) };

  try {
    if (preferences.enabled) await saveMonitoringSchedule(identity.subject, plan.id, preferences);

    await dynamo.send(new UpdateCommand({
      TableName: tableName,
      Key: key,
      UpdateExpression: "SET #plan = :plan, #monitoring = :monitoring, #updatedAt = :updatedAt, #timeModelVersion = :timeModelVersion",
      ExpressionAttributeNames: { "#plan": "plan", "#monitoring": "monitoring", "#updatedAt": "updatedAt", "#timeModelVersion": "timeModelVersion" },
      ExpressionAttributeValues: { ":plan": plan, ":monitoring": storedPreferences, ":updatedAt": new Date().toISOString(), ":timeModelVersion": 2 },
    }));

    if (!preferences.enabled) await deleteMonitoringSchedule(identity.subject, plan.id);
    return Response.json({ data: { tripId: plan.id, preferences } });
  } catch (error) {
    if (preferences.enabled) {
      try { await deleteMonitoringSchedule(identity.subject, plan.id); } catch { /* A stale schedule exits when it finds monitoring disabled or no trip. */ }
    }
    console.error("Journey monitoring setup failed", error);
    return Response.json({ error: { message: error instanceof Error ? error.message : "Could not save journey monitoring settings." } }, { status: 503 });
  }
}
