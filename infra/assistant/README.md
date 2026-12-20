# JourneyPilot Cloudflare Workers AI assistant

The chat assistant calls Cloudflare Workers AI from the Next.js server through
Cloudflare's native model-run REST endpoint. The model can call two server-side
tools:

- `search_stations` uses JourneyPilot's station provider.
- `plan_journey` uses RailRadar and returns normalized route options.

The browser never receives the Cloudflare API token or RailRadar key.

## Configure Cloudflare

1. In Cloudflare, copy the account ID from the account overview.
2. Create an API token restricted to this account with **Workers AI Read** access.
3. Add the following server environment variables to `.env.local` for local
   development and to the Amplify app environment for deployment:

   | Name | Value |
   | --- | --- |
   | `CLOUDFLARE_ACCOUNT_ID` | Your 32-character Cloudflare account ID |
   | `CLOUDFLARE_API_TOKEN` | The API token value |
   | `CLOUDFLARE_AI_MODEL` | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |

`CLOUDFLARE_AI_MODEL` is optional; the assistant uses the value above when it is
not set. Keep all three variables server-only. Do not prefix them with
`NEXT_PUBLIC_`.

The selected model supports function calling. JourneyPilot still runs and
validates each tool itself; the model cannot directly call RailRadar or access
credentials.

## Usage limits

Workers AI usage depends on the Cloudflare plan and selected model. Check the
Workers AI dashboard for current limits and usage. The assistant limits each
request to twelve recent messages and four tool turns.
