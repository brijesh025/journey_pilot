import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import { normalizeRoutePlans, type PlannedOption } from "@/lib/journey/planner";
import { getStationSearchProvider } from "@/lib/providers/registry";
import { RailRadarProvider } from "@/lib/providers/railradar";

export type AssistantChatMessage = { role: "user" | "assistant"; content: string };

function environmentValue(value: string | undefined, fallback: string) {
  let cleaned = value?.normalize("NFKC").replace(/[\p{Cf}\p{Cc}]/gu, "").trim() ?? "";
  // Accept common console copy/paste forms such as region="ap-south-1",
  // AWS_REGION=ap-south-1, and values wrapped in quotes.
  for (let pass = 0; pass < 3; pass += 1) {
    cleaned = cleaned
      .replace(/^(?:export\s+)?(?:AWS_REGION|BEDROCK_REGION|region)\s*=\s*/i, "")
      .trim()
      .replace(/^['"`]+|['"`]+$/g, "")
      .replace(/[\p{Cf}\p{Cc}]/gu, "")
      .trim();
  }
  return cleaned || fallback;
}

function getBedrockConfig() {
  const region = environmentValue(process.env.BEDROCK_REGION || process.env.AWS_REGION, "ap-south-1");
  const modelId = environmentValue(process.env.BEDROCK_MODEL_ID, "amazon.nova-lite-v1:0");
  const regionParts = region.split("-");
  const validRegion = regionParts.length >= 3 && regionParts.length <= 5
    && /^[a-z]{2}$/.test(regionParts[0])
    && regionParts.slice(1, -1).every((part) => /^[a-z0-9]+$/.test(part))
    && /^[0-9]+$/.test(regionParts.at(-1) ?? "");
  if (!validRegion) {
    throw new Error(`Invalid Bedrock region setting. Set BEDROCK_REGION to a plain AWS region code such as ap-south-1 (received: ${JSON.stringify(region)}).`);
  }
  return { region, modelId };
}

const systemPrompt = `You are JourneyPilot's train journey assistant.
Use the tools whenever the user asks for a route, train, station, date, transfer, delay, or recommendation.
Never invent train numbers, times, fares, station codes, risk, or availability.
If the user gives a city or station name instead of a code, call search_stations first and choose the best matching station only after seeing its results.
For a route request, call plan_journey after resolving both endpoints.
Explain the returned options in simple language. Compare total time, number of changes, transfer wait, risk, and reliability. Say clearly when fare data is unavailable.
Recommend only options returned by the planner. Mention that timetable and delay data can change and users should confirm railway announcements before travelling.`;

const tools = [{
  toolSpec: {
    name: "search_stations",
    description: "Find railway stations matching a city, station name, or station code.",
    inputSchema: { json: { type: "object", properties: { query: { type: "string", description: "Station or city text" } }, required: ["query"] } },
  },
}, {
  toolSpec: {
    name: "plan_journey",
    description: "Find direct and connecting train itineraries between two railway station codes for a date.",
    inputSchema: { json: { type: "object", properties: { from: { type: "string", description: "Origin station code" }, to: { type: "string", description: "Destination station code" }, date: { type: "string", description: "Journey date in YYYY-MM-DD format" }, maxTransfers: { type: "integer", description: "Maximum changes: 0, 1, or 2" }, minTransferMinutes: { type: "integer", description: "Minimum same-station transfer buffer, normally 60 or 90" } }, required: ["from", "to", "date"] } },
  },
}];

function validDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

async function executeTool(name: string, input: Record<string, unknown>): Promise<{ data: unknown; options?: PlannedOption[] }> {
  if (name === "search_stations") {
    const query = typeof input.query === "string" ? input.query.trim().slice(0, 80) : "";
    if (query.length < 2) return { data: { error: "Station search needs at least two characters." } };
    const stations = await getStationSearchProvider().findStations(query);
    return { data: { stations: stations.slice(0, 5) } };
  }

  if (name === "plan_journey") {
    const from = typeof input.from === "string" ? input.from.trim().toUpperCase() : "";
    const to = typeof input.to === "string" ? input.to.trim().toUpperCase() : "";
    const date = input.date;
    if (!/^[A-Z0-9]{2,6}$/.test(from) || !/^[A-Z0-9]{2,6}$/.test(to) || from === to || !validDate(date)) {
      return { data: { error: "The planner needs two different station codes and a date in YYYY-MM-DD format." } };
    }
    const maxTransfers = input.maxTransfers === 0 ? 0 : input.maxTransfers === 1 ? 1 : 2;
    const minTransferMinutes = input.minTransferMinutes === 90 ? 90 : 60;
    const payload = await new RailRadarProvider().planJourney({ from, to, date, maxTransfers, minTransferMinutes, maxItineraries: 20 });
    const options = normalizeRoutePlans(payload).slice(0, 6);
    return { data: { origin: from, destination: to, date, options }, options };
  }

  return { data: { error: `Unknown assistant tool: ${name}` } };
}

function textFromMessage(message: any) {
  return (message?.content ?? []).filter((part: any) => typeof part.text === "string").map((part: any) => part.text).join("\n").trim();
}

export async function answerWithJourneyTools(input: AssistantChatMessage[]) {
  const { region, modelId } = getBedrockConfig();
  const client = new BedrockRuntimeClient({ region });
  const messages: any[] = input.slice(-12).map((message) => ({ role: message.role, content: [{ text: message.content.slice(0, 2000) }] }));
  let latestOptions: PlannedOption[] = [];

  for (let turn = 0; turn < 4; turn += 1) {
    const response: any = await client.send(new ConverseCommand({ modelId, system: [{ text: systemPrompt }], messages, toolConfig: { tools: tools as any } }));
    const assistantMessage = response.output?.message;
    if (!assistantMessage) throw new Error("Bedrock returned an empty assistant response.");
    messages.push(assistantMessage);
    if (response.stopReason !== "tool_use") return { text: textFromMessage(assistantMessage) || "I could not produce a route explanation.", options: latestOptions };

    const results: any[] = [];
    for (const part of assistantMessage.content ?? []) {
      if (!part.toolUse) continue;
      const result = await executeTool(part.toolUse.name, (part.toolUse.input ?? {}) as Record<string, unknown>);
      if (result.options) latestOptions = result.options;
      results.push({ toolResult: { toolUseId: part.toolUse.toolUseId, content: [{ json: result.data }] } });
    }
    messages.push({ role: "user", content: results });
  }
  throw new Error("The assistant used too many planning steps. Please try a shorter request.");
}
