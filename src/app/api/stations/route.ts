import { errorResponse } from "@/lib/api/errors";
import { getStationSearchProvider } from "@/lib/providers/registry";

export async function GET(request: Request) {
  try {
    const query = new URL(request.url).searchParams.get("q") ?? "";
    return Response.json({ data: await getStationSearchProvider().findStations(query) });
  } catch (error) { return errorResponse(error); }
}
