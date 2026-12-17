import { errorResponse } from "@/lib/api/errors";
import { getRailwayProvider } from "@/lib/providers/registry";

export async function POST(request: Request) {
  try {
    const body = await request.json() as { pnr?: unknown };
    return Response.json({ data: await getRailwayProvider().importPnr(typeof body.pnr === "string" ? body.pnr : "") });
  } catch (error) { return errorResponse(error); }
}
