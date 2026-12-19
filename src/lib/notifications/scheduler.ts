import { createHash } from "node:crypto";
import {
  CreateScheduleCommand,
  DeleteScheduleCommand,
  ResourceNotFoundException,
  SchedulerClient,
  UpdateScheduleCommand,
} from "@aws-sdk/client-scheduler";
import type { TripMonitoringPreferences } from "@/lib/notifications/types";

const region = process.env.AWS_REGION;
const scheduler = new SchedulerClient({ region });
const scheduleGroup = process.env.NOTIFICATION_SCHEDULE_GROUP ?? "default";

function scheduleName(userId: string, tripId: string) {
  const digest = createHash("sha256").update(`${userId}:${tripId}`).digest("hex").slice(0, 48);
  return `journey-pilot-${digest}`;
}

function requiredEnvironment() {
  const functionArn = process.env.NOTIFICATION_CHECKER_FUNCTION_ARN;
  const roleArn = process.env.NOTIFICATION_SCHEDULER_TARGET_ROLE_ARN;
  if (!region || !functionArn || !roleArn) {
    throw new Error("Monitoring is not configured yet. Ask the administrator to finish the AWS notification setup.");
  }
  return { functionArn, roleArn };
}

export async function saveMonitoringSchedule(userId: string, tripId: string, preferences: TripMonitoringPreferences) {
  const { functionArn, roleArn } = requiredEnvironment();
  const name = scheduleName(userId, tripId);
  const intervalMinutes = preferences.intervalMinutes;
  const jitterMinutes = parseInt(createHash("sha256").update(name).digest("hex").slice(0, 2), 16) % Math.min(intervalMinutes, 10);
  const startDate = new Date(Date.now() + (intervalMinutes + jitterMinutes) * 60_000);
  const input = JSON.stringify({ userId, tripId, scheduleName: name });
  const schedule = {
    Name: name,
    GroupName: scheduleGroup,
    Description: "JourneyPilot opted-in journey delay and connection monitoring",
    ScheduleExpression: `rate(${intervalMinutes} minutes)`,
    StartDate: startDate,
    State: "ENABLED" as const,
    FlexibleTimeWindow: { Mode: "OFF" as const },
    Target: { Arn: functionArn, RoleArn: roleArn, Input: input },
  };

  try {
    await scheduler.send(new CreateScheduleCommand(schedule));
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "ConflictException") throw error;
    await scheduler.send(new UpdateScheduleCommand(schedule));
  }
  return name;
}

export async function deleteMonitoringSchedule(userId: string, tripId: string) {
  const name = scheduleName(userId, tripId);
  try {
    await scheduler.send(new DeleteScheduleCommand({ Name: name, GroupName: scheduleGroup }));
  } catch (error) {
    if (!(error instanceof ResourceNotFoundException)) throw error;
  }
}
