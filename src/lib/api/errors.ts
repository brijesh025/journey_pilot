import { RailwayProviderError } from "@/lib/providers/types";

export function errorResponse(error: unknown) {
  if (error instanceof RailwayProviderError) {
    return Response.json({ error: { code: error.code, message: error.message, traceId: error.traceId } }, { status: error.status });
  }
  if (error instanceof Error) return Response.json({ error: { code: "INVALID_INPUT", message: error.message } }, { status: 400 });
  return Response.json({ error: { code: "INTERNAL_ERROR", message: "The request could not be completed" } }, { status: 500 });
}
