import { errorResponse } from "@/lib/api/errors";
import { calculateConnectionRisks, defaultRiskThresholds } from "@/lib/journey/risk";
import type { JourneyPlan } from "@/lib/journey/types";

export async function POST(request: Request) {
  try {
    const body = await request.json() as { plan?: JourneyPlan; delays?: Record<string, number> };
    if (!body.plan || !Array.isArray(body.plan.legs)) throw new Error("A journey plan is required");
    return Response.json({ data: { connections: calculateConnectionRisks(body.plan, defaultRiskThresholds, body.delays ?? {}), thresholds: defaultRiskThresholds } });
  } catch (error) { return errorResponse(error); }
}
