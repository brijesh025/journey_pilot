import { errorResponse } from "@/lib/api/errors";
import { getLegLive } from "@/lib/live/service";
import { getLiveStatusProvider } from "@/lib/providers/registry";
import { RailwayProviderError } from "@/lib/providers/types";

function param(params: URLSearchParams, name: string, pattern: RegExp) {
  const value = params.get(name)?.trim() ?? "";
  if (!pattern.test(value)) throw new RailwayProviderError("INVALID_INPUT", `A valid ${name} is required`, 400);
  return value;
}

/** Provider problems return 200 with source "timetable", so the planner always has something safe to show. */
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const date = param(params, "date", /^\d{4}-\d{2}-\d{2}$/);
    if (Number.isNaN(Date.parse(date))) throw new RailwayProviderError("INVALID_INPUT", "A valid date is required", 400);
    const query = { train: param(params, "train", /^\d{4,5}$/), from: param(params, "from", /^[A-Z]{1,6}$/), to: param(params, "to", /^[A-Z]{1,6}$/), date };
    return Response.json({ data: await getLegLive(getLiveStatusProvider(), query) });
  } catch (error) { return errorResponse(error); }
}
