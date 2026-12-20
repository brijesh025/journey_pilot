import { answerWithJourneyTools, type AssistantChatMessage } from "@/lib/assistant/cloudflare";

export async function POST(request: Request) {
  try {
    const body = await request.json() as { messages?: unknown };
    const messages = Array.isArray(body.messages) ? body.messages.filter((item): item is AssistantChatMessage => {
      const value = item as Record<string, unknown>;
      return (value.role === "user" || value.role === "assistant") && typeof value.content === "string" && value.content.trim().length > 0;
    }).slice(-12) : [];
    if (!messages.length || messages.at(-1)?.role !== "user") return Response.json({ error: { message: "Send a user message first." } }, { status: 400 });
    return Response.json({ data: await answerWithJourneyTools(messages) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The travel assistant is temporarily unavailable.";
    console.error("Journey assistant Cloudflare Workers AI request failed", { message });
    return Response.json({ error: { message } }, { status: 503 });
  }
}
