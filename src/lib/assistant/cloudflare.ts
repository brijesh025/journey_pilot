import { normalizeRoutePlans, type PlannedOption } from "@/lib/journey/planner";
import { getStationSearchProvider } from "@/lib/providers/registry";
import { RailRadarProvider } from "@/lib/providers/railradar";

export type AssistantChatMessage = { role: "user" | "assistant"; content: string };

type CloudflareMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
};

type CloudflareChatResponse = {
  result?: {
    response?: string;
    tool_calls?: Array<{ name?: string; arguments?: Record<string, unknown> | string }>;
  };
  success?: boolean;
  errors?: Array<{ message?: string }>;
};

function indiaToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function dateAfter(today: string, days: number) {
  const date = new Date(`${today}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function validCalendarDate(value: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : undefined;
}

function dateInText(text: string, today: string): string {
  const normalized = text.toLowerCase().replace(/\s+/g, " ");
  if (/\b(?:the )?day after tomorrow\b/.test(normalized)) return dateAfter(today, 2);
  if (/\b(?:tomorrow|tmrw)\b/.test(normalized)) return dateAfter(today, 1);
  if (/\b(?:today|tonight|this evening)\b/.test(normalized)) return today;

  const isoDate = normalized.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (isoDate) return validCalendarDate(`${isoDate[1]}-${isoDate[2].padStart(2, "0")}-${isoDate[3].padStart(2, "0")}`) ?? today;
  const numericDate = normalized.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
  if (numericDate) return validCalendarDate(`${numericDate[3]}-${numericDate[2].padStart(2, "0")}-${numericDate[1].padStart(2, "0")}`) ?? today;
  return today;
}

function systemPrompt(today: string, resolvedDate: string) {
  return `You are JourneyPilot's train journey assistant.
Today's date in India (Asia/Kolkata) is ${today}.
Resolve words such as today, tomorrow, and the day after tomorrow from that date. Never infer dates from model memory or training data.
The latest user request resolves to journey date ${resolvedDate}; use exactly this date in the plan_journey tool call, even if other context or model memory suggests a different date.
Use the tools whenever the user asks for a route, train, station, date, transfer, delay, or recommendation.
Never invent train numbers, times, fares, station codes, risk, or availability.
If the user gives a city or station name instead of a code, call search_stations first and choose the best matching station only after seeing its results.
For a route request, call plan_journey after resolving both endpoints.
Explain the returned options in simple language. Compare total time, number of changes, transfer wait, risk, and reliability. Say clearly when fare data is unavailable.
Recommend only options returned by the planner. Mention that timetable and delay data can change and users should confirm railway announcements before travelling.`;
}

const tools = [
  {
    name: "search_stations",
    description: "Find railway stations matching a city, station name, or station code.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Station or city text" } },
      required: ["query"],
    },
  },
  {
    name: "plan_journey",
    description: "Find direct and connecting train itineraries between two railway station codes for a date.",
    parameters: {
      type: "object",
      properties: {
        from: { type: "string", description: "Origin station code" },
        to: { type: "string", description: "Destination station code" },
        date: { type: "string", description: "Journey date in YYYY-MM-DD format" },
        maxTransfers: { type: "integer", description: "Maximum changes: 0, 1, or 2" },
        minTransferMinutes: { type: "integer", description: "Minimum same-station transfer buffer, normally 60 or 90" },
      },
      required: ["from", "to", "date"],
    },
  },
];

function cloudflareConfig() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const model = process.env.CLOUDFLARE_AI_MODEL?.trim() || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

  if (!accountId || !apiToken) {
    throw new Error("Cloudflare Workers AI is not configured. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to the server environment.");
  }
  if (!/^[a-f0-9]{32}$/i.test(accountId)) {
    throw new Error("CLOUDFLARE_ACCOUNT_ID must be the 32-character Cloudflare account ID.");
  }
  if (!model.startsWith("@")) {
    throw new Error("CLOUDFLARE_AI_MODEL must be a Workers AI model ID such as @cf/meta/llama-3.3-70b-instruct-fp8-fast.");
  }
  return { accountId, apiToken, model };
}

async function chatCompletion(messages: CloudflareMessage[]): Promise<CloudflareChatResponse> {
  const { accountId, apiToken, model } = cloudflareConfig();
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ messages, tools, max_tokens: 1200 }),
    signal: AbortSignal.timeout(45_000),
    cache: "no-store",
  });

  const body = await response.json().catch(() => null) as CloudflareChatResponse | null;
  if (!response.ok || !body) {
    const detail = body?.errors?.map((item) => item.message).filter(Boolean).join("; ")
      ?? `Cloudflare Workers AI returned HTTP ${response.status}.`;
    throw new Error(`Cloudflare Workers AI request failed: ${detail}`);
  }
  return body;
}

function validDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

async function executeTool(name: string, input: Record<string, unknown>, resolvedDate: string): Promise<{ data: unknown; options?: PlannedOption[] }> {
  if (name === "search_stations") {
    const query = typeof input.query === "string" ? input.query.trim().slice(0, 80) : "";
    if (query.length < 2) return { data: { error: "Station search needs at least two characters." } };
    const stations = await getStationSearchProvider().findStations(query);
    return { data: { stations: stations.slice(0, 5) } };
  }

  if (name === "plan_journey") {
    const from = typeof input.from === "string" ? input.from.trim().toUpperCase() : "";
    const to = typeof input.to === "string" ? input.to.trim().toUpperCase() : "";
    const date = resolvedDate;
    if (!/^[A-Z0-9]{2,6}$/.test(from) || !/^[A-Z0-9]{2,6}$/.test(to) || from === to || !validDate(date)) {
      return { data: { error: "The planner needs two different station codes and a date in YYYY-MM-DD format." } };
    }
    const maxTransfers = input.maxTransfers === 0 ? 0 : input.maxTransfers === 1 ? 1 : 2;
    const minTransferMinutes = input.minTransferMinutes === 90 ? 90 : 60;
    const payload = await new RailRadarProvider().planJourney({ from, to, date, maxTransfers, minTransferMinutes, maxItineraries: 20 });
    const options = normalizeRoutePlans(payload, date).slice(0, 6);
    return { data: { origin: from, destination: to, date, options }, options };
  }

  return { data: { error: `Unknown assistant tool: ${name}` } };
}

export async function answerWithJourneyTools(input: AssistantChatMessage[]) {
  const today = indiaToday();
  const latestUserMessage = [...input].reverse().find((message) => message.role === "user")?.content ?? "";
  const resolvedDate = dateInText(latestUserMessage, today);
  const messages: CloudflareMessage[] = [
    { role: "system", content: systemPrompt(today, resolvedDate) },
    ...input.slice(-12).map((message) => ({ role: message.role, content: message.content.slice(0, 2000) })),
  ];
  let latestOptions: PlannedOption[] = [];

  for (let turn = 0; turn < 4; turn += 1) {
    const response = await chatCompletion(messages);
    const result = response.result;
    if (!result) throw new Error("Cloudflare Workers AI returned an empty assistant response.");

    const toolCalls = result.tool_calls ?? [];
    if (!toolCalls.length) {
      const text = typeof result.response === "string" ? result.response.trim() : "";
      return { text: text || "I could not produce a route explanation.", options: latestOptions };
    }

    // Cloudflare's native Workers AI run API expects string message content.
    // Keep the tool-call record in assistant content for the next model turn.
    messages.push({ role: "assistant", content: JSON.stringify(toolCalls) });
    for (const call of toolCalls) {
      const toolName = typeof call.name === "string" ? call.name : "";
      let toolInput: Record<string, unknown> = {};
      if (typeof call.arguments === "string") {
        try {
          toolInput = JSON.parse(call.arguments) as Record<string, unknown>;
        } catch {
          messages.push({ role: "tool", content: JSON.stringify({ error: "The model returned invalid tool arguments." }) });
          continue;
        }
      } else if (call.arguments && typeof call.arguments === "object") {
        toolInput = call.arguments;
      }
      const toolResult = await executeTool(toolName, toolInput, resolvedDate);
      if (toolResult.options) latestOptions = toolResult.options;
      messages.push({ role: "tool", content: JSON.stringify(toolResult.data) });
    }
  }
  throw new Error("The assistant used too many planning steps. Please try a shorter request.");
}
