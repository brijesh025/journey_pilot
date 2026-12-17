import { errorResponse } from "@/lib/api/errors";
import { getRailwayProvider } from "@/lib/providers/registry";

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    return Response.json({ data: await getRailwayProvider().findTrains(params.get("from") ?? "", params.get("to") ?? "", params.get("date") ?? "") });
  } catch (error) { return errorResponse(error); }
}
