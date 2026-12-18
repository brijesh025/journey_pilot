import { DeleteCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { getAuthenticatedSubject } from "@/lib/auth/server";
import { dynamo, tableName } from "@/lib/db/dynamodb";
import type { JourneyPlan } from "@/lib/journey/types";

export async function GET(request: Request) {
  const userId = await getAuthenticatedSubject(request);
  if (!userId) return Response.json({ error: { message: "Sign in to load saved journeys." } }, { status: 401 });

  try {
    const result = await dynamo.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: "#userId = :userId",
      ExpressionAttributeNames: { "#userId": "userId" },
      ExpressionAttributeValues: { ":userId": userId },
    }));
    return Response.json({ data: result.Items ?? [] });
  } catch {
    return Response.json({ error: { message: "Could not load saved journeys from DynamoDB." } }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const userId = await getAuthenticatedSubject(request);
  if (!userId) return Response.json({ error: { message: "Sign in to save journeys." } }, { status: 401 });

  let plan: JourneyPlan;
  try {
    const body = await request.json() as { plan?: JourneyPlan };
    plan = body.plan as JourneyPlan;
    if (!plan || typeof plan.id !== "string" || !Array.isArray(plan.legs) || !plan.legs.length || plan.legs.length > 20) {
      return Response.json({ error: { message: "Journey data is missing or invalid." } }, { status: 400 });
    }
  } catch {
    return Response.json({ error: { message: "Request body must contain valid journey data." } }, { status: 400 });
  }

  try {
    await dynamo.send(new PutCommand({
      TableName: tableName,
      Item: { userId, tripId: plan.id, plan, updatedAt: new Date().toISOString() },
    }));
    return Response.json({ data: { tripId: plan.id } }, { status: 200 });
  } catch {
    return Response.json({ error: { message: "Could not save journey to DynamoDB." } }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const userId = await getAuthenticatedSubject(request);
  if (!userId) return Response.json({ error: { message: "Sign in to delete saved journeys." } }, { status: 401 });
  const tripId = new URL(request.url).searchParams.get("tripId");
  if (!tripId) return Response.json({ error: { message: "A tripId is required." } }, { status: 400 });

  try {
    await dynamo.send(new DeleteCommand({ TableName: tableName, Key: { userId, tripId } }));
    return Response.json({ data: { tripId } });
  } catch {
    return Response.json({ error: { message: "Could not delete saved journey." } }, { status: 500 });
  }
}
