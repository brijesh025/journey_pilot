import { errorResponse } from "@/lib/api/errors";
import { RailRadarProvider } from "@/lib/providers/railradar";

export async function POST(request: Request) {
  try {
    const body = await request.json() as Record<string, unknown>;
    const from = typeof body.from === "string" ? body.from.trim().toUpperCase() : "";
    const to = typeof body.to === "string" ? body.to.trim().toUpperCase() : "";
    const date = typeof body.date === "string" ? body.date : "";
    const maxTransfers = body.maxTransfers === 0 ? 0 : body.maxTransfers === 2 ? 2 : 1;
    const minTransferMinutes = body.minTransferMinutes === 90 ? 90 : 60;
    if (!/^[A-Z0-9]{2,6}$/.test(from) || !/^[A-Z0-9]{2,6}$/.test(to) || from === to || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return Response.json({ error: { message: "Choose different valid stations and a journey date." } }, { status: 400 });
    }
    const data = await new RailRadarProvider().planJourney({ from, to, date, maxTransfers, minTransferMinutes, maxItineraries: 20 });
    return Response.json({ data });
  } catch (error) { return errorResponse(error); }
}
