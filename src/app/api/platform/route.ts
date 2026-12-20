import { errorResponse } from "@/lib/api/errors";
import { getExpectedPlatform } from "@/lib/platforms/service";
import { getPlatformProvider } from "@/lib/providers/registry";
import { RailwayProviderError } from "@/lib/providers/types";

/** A platform that is not known returns 200 with null, so the planner keeps its standard changing time. */
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const train = params.get("train")?.trim() ?? "", station = params.get("station")?.trim() ?? "";
    if (!/^\d{4,5}$/.test(train) || !/^[A-Z]{1,6}$/.test(station)) throw new RailwayProviderError("INVALID_INPUT", "A valid train and station are required", 400);
    return Response.json({ data: { platform: await getExpectedPlatform(getPlatformProvider(), train, station) } });
  } catch (error) { return errorResponse(error); }
}
