import { answerWithJourneyTools, type AssistantChatMessage } from "@/lib/assistant/bedrock";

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
    console.error("Journey assistant failed", error);
    return Response.json({ error: { message: error instanceof Error ? error.message : "The travel assistant is temporarily unavailable." } }, { status: 503 });
  }
}
