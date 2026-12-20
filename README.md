# JourneyPilot

JourneyPilot helps travellers plan multi-train journeys in India and understand the risk of missing a connection. It combines railway timetable/provider data, explainable connection checks, an AI-assisted route search, and optional email monitoring in one web app.

## Features

### Build my route

- Search stations by name or code and pick from suggestions.
- Choose a journey date from the calendar and find trains between the selected stations.
- Add trains one transfer at a time to build a multi-train itinerary.
- Edit a train or middle station and rebuild the affected onward connections.
- See each train in a vertical journey view, including departure/arrival date and time, travel duration, and booking status when available.
- Get timetable-based connection risk explanations and alternative trains. Suggestions prefer a positive connection buffer and give priority to connections with at least 60 minutes of scheduled buffer.
- Use the what-if delay control to see how a delay changes connection risk.

### ChatJourney AI

Describe a trip in natural language, including preferences such as a preferred arrival time, fewer transfers, or a longer transfer buffer. The assistant resolves relative dates using the current date in India, looks up station names, calls the route planner, and returns route options. It must use returned railway data for train and timetable facts; it does not invent fares or train details.

### Smart Explorer AI

Choose an origin, destination, and date to compare direct and connecting options returned by the RailRadar journey planner. The app ranks and highlights options using journey time, transfers, wait time, and connection risk. Expand an option to inspect its trains and transfers in the journey view.

### Import with PNR

Import booked train details using a 10-digit PNR. Multiple PNRs can be added to the same journey. PNR data availability depends on the configured provider.

### Accounts and saved journeys

- Visitors can explore the planner as guests. The app prompts for a guest name or account when a guest first tries an account-backed action.
- Users can register, verify their email, sign in, and recover a forgotten password through Amazon Cognito.
- Signed-in users can save, reopen, and remove journeys. Journey records are stored in DynamoDB and scoped to the authenticated Cognito user.
- The selected workspace tab and theme are remembered in the browser.

### Optional email monitoring

Signed-in users with a verified email can opt into per-journey monitoring, choose 30- or 60-minute checks, and select delay alerts, connection-risk alerts, or both. EventBridge Scheduler invokes a Lambda checker. The checker uses timetable and live-status data, looks for safe alternatives when a connection may be missed, and sends email through Amazon SES. Monitoring can be turned off from the journey settings.

## Technology and services

| Area | Technology/service | Purpose |
| --- | --- | --- |
| Web application | Next.js 16, React 19, TypeScript | Single-page journey planning experience and server API routes |
| Styling | Tailwind CSS 4 | Responsive interface and light/dark themes |
| Railway train search and live status | RailRadar API | Trains between stations, live running data, and planner results |
| Route planning | RailRadar planner endpoint | Direct and multi-transfer itinerary options |
| Station lookup and PNR | Loko API | Station suggestions and booked journey import |
| AI assistant | Cloudflare Workers AI | Natural-language requests and tool calls to station search and route planning |
| Authentication | Amazon Cognito | Registration, email verification, sign-in, and password recovery |
| Journey persistence | Amazon DynamoDB | User-owned saved trip records, keyed by `userId` and `tripId` |
| Web hosting | AWS Amplify Hosting | Build and host the Next.js application |
| Scheduled monitoring | Amazon EventBridge Scheduler | Invoke the notification checker on each user's selected interval |
| Monitoring worker | AWS Lambda, Node.js 22 | Check journey status and decide whether an alert is due |
| Transactional email | Amazon SES | Send opted-in delay and connection-risk alerts |

Amazon SNS is not currently used. Recommendation ranking is deterministic and explainable; an ML-based scorer is a future extension behind the recommendation strategy boundary.

## Architecture overview

```text
Browser
  ├─ Cognito sign-up/sign-in (AWS Amplify Auth)
  └─ Next.js app and API routes
       ├─ RailRadar: train search, live status, and journey planner
       ├─ Loko: station suggestions and PNR import
       ├─ Cloudflare Workers AI: chat + station/planner tool calls
       ├─ DynamoDB: authenticated users' saved journeys/preferences
       └─ EventBridge Scheduler: create/update/delete opted-in schedules
            └─ Lambda checker ── RailRadar + DynamoDB ── SES email
```

Provider adapters are under `src/lib/providers`. Provider choice is configured centrally in `src/lib/providers/registry.ts`, so railway-provider changes do not require changing the UI or journey domain logic. The recommendation contract is in `src/lib/journey/recommendations.ts`.

## Run locally

### Requirements

- Node.js 22 or later and npm.
- Provider credentials for services you want to exercise. Chat, RailRadar-backed features, and AWS persistence each need their relevant configuration.
- For local DynamoDB and EventBridge Scheduler calls, configure AWS credentials using the AWS SDK's normal credential provider chain (for example, a local AWS profile). Deployed Amplify server routes use the Amplify compute role.

### Install and start

```powershell
npm ci
npm run dev
```

Open `http://localhost:3000`.

### Environment variables

Create `.env.local` for local-only values. Do not commit secrets. Values below are names and examples/placeholders; use the values from your own AWS, Cloudflare, and provider accounts.

| Variable | Needed for | Example/value |
| --- | --- | --- |
| `NEXT_PUBLIC_COGNITO_USER_POOL_ID` | Cognito web authentication | Your Cognito user pool ID |
| `NEXT_PUBLIC_COGNITO_CLIENT_ID` | Cognito web authentication | Your Cognito app client ID |
| `AWS_REGION` | DynamoDB and Scheduler SDK clients | `ap-south-1` |
| `DYNAMODB_TRIPS_TABLE` | Saved trips and monitoring | `JourneyPilot` |
| `RailRadarAPI_KEY` | RailRadar train search, live status, planner, and worker checks | Server-side API key; never use a `NEXT_PUBLIC_` prefix |
| `TRAIN_SEARCH_PROVIDER` | Provider registry; defaults to RailRadar | `railradar` |
| `PNR_PROVIDER` | PNR provider; defaults to Loko | `loko` or `railradar` |
| `STATION_SEARCH_PROVIDER` | Station lookup provider; defaults to Loko | `loko` |
| `CLOUDFLARE_ACCOUNT_ID` | ChatJourney AI | Cloudflare account ID |
| `CLOUDFLARE_API_TOKEN` | ChatJourney AI | Token with Workers AI access; keep server-side |
| `CLOUDFLARE_AI_MODEL` | Optional Workers AI model override | Defaults to `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
| `NOTIFICATION_CHECKER_FUNCTION_ARN` | App-managed monitoring schedules | ARN of `JourneyPilotNotificationChecker` |
| `NOTIFICATION_SCHEDULER_TARGET_ROLE_ARN` | App-managed monitoring schedules | ARN of the Scheduler invocation role |
| `NOTIFICATION_SCHEDULE_GROUP` | Monitoring schedule group | `default` |

The notification Lambda has its own environment: `DYNAMODB_TRIPS_TABLE`, `RailRadarAPI_KEY`, `SES_FROM_EMAIL`, `APP_BASE_URL`, and optionally `NOTIFICATION_SCHEDULE_GROUP`. AWS supplies `AWS_REGION` to Lambda. See [notification setup](infra/notifications/README.md) for roles, policies, deployment, and verification.

## Deploy to AWS Amplify

1. Connect the repository and production branch in Amplify Hosting.
2. Confirm the build uses the checked-in `amplify.jsonc` configuration.
3. Add the environment variables required by the features you enable. Keep provider tokens and API keys in server-side variables; only Cognito pool/client identifiers use `NEXT_PUBLIC_` here.
4. Attach the required permissions to the Amplify compute role. DynamoDB permissions are needed for saved trips; EventBridge Scheduler permissions and `iam:PassRole` are needed for monitoring schedules.
5. Deploy and check the Amplify build/runtime logs. Test auth, station lookup, route search, and saved journeys separately; test monitoring only after its Lambda, SES identity, and IAM roles are configured.

The detailed email-monitoring setup is in [infra/notifications/README.md](infra/notifications/README.md). SES sandbox restrictions may prevent delivery to arbitrary recipients until SES production access is granted.

## Useful commands

```powershell
npm run dev
npm run build
npm run lint
npm test
npm run package:notification-worker
```

`package:notification-worker` builds `infra/notifications/dist/notification-checker.zip` for Lambda upload.

## Main source areas

```text
src/app/page.tsx                  Main workspace and planner UI
src/app/api/                      Server endpoints for trains, PNR, live, risk, trips, assistant, and planner
src/components/ConnectionCard.tsx Transfer risk, alternatives, and delay simulation
src/lib/providers/                Railway provider contracts, adapters, and registry
src/lib/journey/                  Journey model, risk rules, planner, and recommendations
src/lib/assistant/cloudflare.ts   Chat orchestration and tool calls
src/lib/auth/                     Cognito client setup and server token verification
src/lib/db/                       DynamoDB client
src/lib/notifications/            Schedule creation and monitoring types
infra/notifications/checker.mjs   Scheduled delay and connection-risk checker
infra/notifications/README.md     AWS notification infrastructure guide
```

## Current limits

- Railway data and availability depend on external provider uptime, coverage, quotas, and account plans.
- PNR import is implemented, but whether it can be exercised depends on the PNR provider's current access and response data.
- Connection risk is based on timetable/live delay values and explicit transfer-buffer rules. It is not a guarantee that a train will be caught.
- Fare data is not consistently available, so the assistant should say when it cannot compare cost.
- Email monitoring is opt-in and depends on complete AWS IAM, Scheduler, Lambda, DynamoDB, and SES configuration. SES sandbox mode restricts recipients.
- The app does not use SNS today.

