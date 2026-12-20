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
    const bedrockError = error as {
      name?: unknown;
      message?: unknown;
      $metadata?: { httpStatusCode?: unknown; requestId?: unknown };
    };
    const errorName = typeof bedrockError?.name === "string" ? bedrockError.name : "UnknownError";
    const errorMessage = typeof bedrockError?.message === "string" ? bedrockError.message : "The travel assistant is temporarily unavailable.";
    const requestId = typeof bedrockError?.$metadata?.requestId === "string" ? bedrockError.$metadata.requestId : undefined;
    const statusCode = typeof bedrockError?.$metadata?.httpStatusCode === "number" ? bedrockError.$metadata.httpStatusCode : undefined;

    // Keep AWS's diagnostic identifiers in server logs, where they help support
    // investigate, while returning a useful and safe explanation to the user.
    console.error("Journey assistant Bedrock request failed", {
      name: errorName,
      message: errorMessage,
      statusCode,
      requestId,
    });

    const isBedrockAccountRestriction = errorName === "ValidationException"
      && /operation not allowed/i.test(errorMessage);
    const message = isBedrockAccountRestriction
      ? `Amazon Bedrock is blocking model requests for this AWS account in the configured region. AWS documents “ValidationException: Operation not allowed” as an account-level restriction; changing this app's IAM policy or model settings will not clear it. Contact AWS Support and ask them to review Bedrock inference access for this account${requestId ? ` (request ID: ${requestId})` : ""}.`
      : errorMessage;

    return Response.json({ error: { message } }, { status: 503 });
  }
}
