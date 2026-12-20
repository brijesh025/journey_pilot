# JourneyPilot — build plan from the beginning

This plan describes how to build JourneyPilot from an empty repository into the current product, in an order that keeps the railway integrations replaceable and makes each stage reviewable. It also records the design direction for later improvements.

## 1. Product goal

Build a web app that helps people plan a complete Indian train journey, including transfers between trains. The app should make the itinerary and its risks easy to understand, find safer alternatives when useful, and let a signed-in user save and optionally monitor a journey.

The user should be able to:

1. Find trains between two stations and build a route with one or more transfers.
2. Import an already-booked train using a PNR.
3. Ask an assistant to find route options from a natural-language request.
4. Compare route choices using practical factors such as travel time, transfers, wait time, and connection risk.
5. See why a connection is considered safe, at risk, or unknown, and inspect alternate trains.
6. Use the app as a guest, then sign in to save journeys and enable email alerts.

## 2. Product principles

- **Keep railway providers replaceable.** UI components call app-owned API routes. Server routes use provider interfaces and a registry instead of embedding vendor calls in components.
- **Use exact data for train facts.** Train numbers, dates, times, station codes, and options must come from railway-provider results. The language model can interpret a request and explain options, but it must not invent timetable data.
- **Make risk explainable.** Start with a deterministic calculation and show the underlying arrival, departure, delay, and transfer buffer. Keep the recommendation boundary replaceable so an ML scorer can be introduced later.
- **Keep auth optional for exploration.** Guest users can plan; account-backed operations such as saving trips and monitoring require sign-in.
- **Treat monitoring as opt-in.** Users choose whether to receive email, what alerts to receive, and how often checks run.
- **Handle missing data openly.** Show unavailable times or unknown risk instead of guessing.
- **Design for small screens and both themes.** Forms, station suggestions, journey cards, and action buttons should remain legible and usable across viewport sizes and theme modes.

## 3. Scope

### First product scope

- One responsive Next.js application with a single workspace and four tools: Build my route, ChatJourney AI, Smart Explorer AI, and Import with PNR.
- Train search, journey construction, route planner results, PNR import, timetable/live connection risk, alternatives, saved journeys, Cognito authentication, and optional SES email monitoring.
- A simple math-based recommendation strategy.

### Later scope

- ML-based delay prediction and itinerary recommendation behind existing service/strategy interfaces.
- More railway data providers, notification channels, and richer trip sharing only after their requirements are established.
- SNS is not part of the current notification design. Add it only if a future requirement needs fan-out or downstream subscribers.

## 4. Architecture

```text
Browser (Next.js / React)
  ├─ Guest planning UI
  ├─ AWS Amplify Auth client ── Amazon Cognito
  └─ Next.js server routes
       ├─ Provider registry ── RailRadar (search, live, planner)
       │                   └─ Loko (station search, PNR)
       ├─ Cloudflare Workers AI (chat orchestration and tool calls)
       ├─ Cognito JWT verification
       ├─ DynamoDB (per-user journeys and monitoring preferences)
       └─ EventBridge Scheduler (opt-in monitoring schedules)
            └─ AWS Lambda checker ── DynamoDB + RailRadar + Amazon SES
```

The browser must never receive railway or Cloudflare secrets. Cognito identifiers used by the browser are configuration values, not secret credentials. The deployed Next.js server uses an Amplify compute IAM role for AWS calls; local development uses the AWS SDK credential provider chain.

## 5. Data model and boundaries

### Journey domain

Define a provider-independent journey model before building the main UI:

- `JourneyPlan`: stable journey ID, source mode, and ordered train transfers.
- `JourneyPlanLeg`: train number/name, source and destination stations, journey date, departure/arrival clock times and day offsets, duration, source mode, and optional booking status.
- `ConnectionRisk`: interchange station, scheduled buffer, delay assumption or live delay, usable buffer, and risk level.
- `TripMonitoringPreferences`: enabled state, 30/60-minute interval, delay-alert choice, and connection-risk-alert choice.

Persist a journey under DynamoDB keys `userId` (partition key) and `tripId` (sort key). Store the journey plan, update time, schema/time-model version, and monitoring preferences. Keep the notification destination email on the server-side record and omit it from normal trip API responses.

### Provider boundaries

Create interfaces for train search, PNR import, station search, live status, and route planning. Implement adapters for RailRadar and Loko. A registry selects providers with server environment settings. Map provider errors into a small app-owned set such as invalid input, rate limit, unavailable, and access denied.

### Recommendation boundary

Define a `TrainRecommendationStrategy` that accepts candidate trains and connection risk and returns an ordered list plus suggested train identifiers. The first implementation should:

1. Put candidates with a positive usable buffer first.
2. Prioritize a scheduled buffer of at least 60 minutes.
3. Prefer the earlier suitable onward train to reduce unnecessary wait.
4. Keep risky or unknown options visible but clearly labeled.

Later, a model can provide a score or delay forecast through this interface without changing journey storage or UI contracts.

## 6. Build phases

### Phase 0 — Validate requirements and provider access

1. List real user tasks: search, manual route creation, PNR import, AI route request, saved journeys, and alerts.
2. Read current provider documentation and identify endpoint coverage, quota, response shape, authentication, and access-plan limits.
3. Test a small set of known stations, train searches, live-status records, planner queries, and PNR behavior within provider quotas.
4. Record unavailable data explicitly, especially fares, PNR restrictions, and live-status coverage.
5. Choose app-owned interfaces before binding UI code to any provider response.

**Exit check:** a provider matrix identifies which service can support each user task and what fallback/message is needed when it cannot.

### Phase 1 — Scaffold the web app and define domain contracts

1. Create the Next.js App Router application with TypeScript and Tailwind CSS.
2. Set up a single responsive workspace with a navbar, theme control, four persistent tool tabs, and guest state.
3. Define and validate the station, train, journey, risk, and provider error types.
4. Add shared form, date-picker, station-picker, status, and journey-card components.
5. Keep all external requests behind Next.js route handlers.

**Exit check:** the application starts and builds; domain types do not depend on a railway vendor's raw JSON.

### Phase 2 — Railway data adapters and basic manual route creation

1. Implement RailRadar train search and normalize results into the journey types.
2. Implement Loko station suggestions and display the best five matches with station name and code.
3. Build the station/date form and search results UI.
4. Add the selected train to the route and use its destination as the next boarding station.
5. Support adding transfers in sequence and restarting the form.
6. Translate provider errors, rate limits, and empty results into clear UI messages.

**Exit check:** a user can search by station name, choose a station, find a train, and create a route with multiple transfers.

### Phase 3 — PNR import and journey editing

1. Add the PNR route and map provider output into a booked journey leg.
2. Let users add multiple PNRs into a single plan.
3. Show booked train, route, date/time when returned, and booking status when available.
4. Permit removing an imported train and handle missing timetable details without fabricating values.
5. Implement middle-station/train editing as a route rebuild: preserve valid earlier trains, find trains for the edited segment, then rebuild later segments one at a time.

**Exit check:** imported and manually created legs use the same journey display and risk pipeline.

### Phase 4 — Journey timeline, transfer risk, and alternatives

1. Render the route as a vertical sequence with each train's departure and arrival date/time, travel duration, station codes, and transfer details.
2. Calculate scheduled transfer gap from absolute date/time values, including overnight and cross-day trips.
3. Incorporate available live delay data; fall back to timetable-only status when a live provider request fails.
4. Classify a connection as safe, at risk, or unconfirmed using configurable transfer and buffer thresholds.
5. Explain the result in user-readable time units and show the arrival/departure trains involved.
6. Search alternatives when the user asks or when a connection is at risk.
7. Reject an alternative if it makes a later planned transfer infeasible; do not show a “fix” that breaks a downstream transfer.
8. Add a what-if delay control and keep its result separate from the real journey state.

**Exit check:** time gaps never become negative because of date-offset mistakes, unknown inputs are labeled unknown, and every proposed alternative is checked against downstream connections.

### Phase 5 — Deterministic route planner and ranking

1. Connect Smart Explorer AI to the provider's journey-planner endpoint.
2. Normalize provider itineraries into the same journey model used by manual planning.
3. Rank options with the recommendation strategy using transfers, total time, wait, and connection risk.
4. Show multiple options in compact cards with route, transfer count, elapsed duration, wait, and risk.
5. Expand an option into the existing journey timeline and provide an action to use it as the active plan.

**Exit check:** users can compare direct and multi-transfer itineraries without the UI maintaining a second incompatible journey format.

### Phase 6 — ChatJourney AI with verified tools

1. Configure Cloudflare Workers AI server-side with a model ID, account ID, and token.
2. Add a server endpoint that accepts bounded conversation history and validates every message.
3. Resolve terms such as today and tomorrow using the current `Asia/Kolkata` date in application code.
4. Give the model two tools: station search and journey planning.
5. Validate tool arguments on the server; resolve station names against real search results and pass only station codes to the route planner.
6. Return structured route options to the UI separately from the assistant's explanation.
7. Render concise route cards with clear expansion controls. Keep the user's submitted query visible after submission.
8. Handle model/provider errors, no-route results, and missing fare data without generating unsupported facts.

**Exit check:** AI explanations are grounded in actual station/planner results; natural-language dates do not depend on model memory.

### Phase 7 — Cognito authentication and DynamoDB persistence

1. Create a Cognito user pool and web app client with email sign-in, self-registration, confirmation, and account recovery.
2. Implement sign-up, verification-code resend, sign-in, sign-out, forgot password, and reset confirmation.
3. Verify Cognito access tokens on server routes and derive the user ID from the verified token, never from request input.
4. Support guest route building and prompt for a guest name or account only when the user first requests account-backed behavior.
5. Create the DynamoDB table with `userId` partition key and `tripId` sort key, on-demand capacity, and point-in-time recovery.
6. Add save/list/delete trip APIs. Scope every read and write by verified user ID.
7. Show saved journeys with concise route and transfer information; restore a selected journey into the timeline.

**Exit check:** one user cannot read or alter another user's journey by changing a request ID; guest route creation continues to work.

### Phase 8 — Opt-in email monitoring

1. Verify the SES sender identity and confirm whether the account is in the SES sandbox.
2. Create an EventBridge Scheduler invocation role limited to the checker Lambda.
3. Create a Lambda execution role with only required DynamoDB, SES, schedule-delete, and log permissions.
4. Package and deploy the Node.js checker from `infra/notifications/checker.mjs`.
5. Add schedule create/update/delete operations to the Next.js server, using stable per-user/per-trip schedule names.
6. Require a verified Cognito email, at least one alert type, a saved journey, and explicit opt-in before creating a schedule.
7. On each scheduled check, read the latest saved journey, query live status, evaluate delays and transfers, and search alternatives only when needed.
8. Validate alternatives across all downstream transfers before including them in an email.
9. Send concise email through SES and stop schedules for disabled, deleted, or completed trips.
10. Document operational logs, provider quota impacts, retries, and SES delivery limitations.

**Exit check:** opting out or deleting a journey removes its schedule; the worker does not notify for a deleted/disabled journey; generated alternatives do not break a later connection.

### Phase 9 — Deployment and release readiness

1. Configure AWS Amplify Hosting for the supported Next.js build and connect the main branch.
2. Set environment variables separately for local and deployed environments; do not commit `.env` files.
3. Attach narrowly scoped DynamoDB and Scheduler policies to the Amplify compute role.
4. Configure Cloudflare Workers AI and railway provider values in server environments.
5. Deploy and verify registration, confirmation, sign-in, route search, station lookup, AI route search, persistence, and monitoring as separate flows.
6. Check small-screen layout, both themes, error/loading/empty states, keyboard navigation, and disabled-button contrast.
7. Observe provider quotas, Lambda logs, Scheduler schedules, DynamoDB writes, and SES delivery outcomes.

**Exit check:** production build succeeds and each enabled integration has been exercised with real credentials and a real service response.

## 7. Verification approach

Use small focused checks at each phase rather than waiting until the end:

- Unit checks for journey normalization, date/day offsets, connection math, candidate ranking, and downstream-alternative feasibility.
- API checks for validation, provider error mapping, authentication, and user scoping.
- Manual browser checks for all four tabs, station selection, calendar behavior, journey editing, theme switching, and responsive order.
- Integration checks with actual Cognito, DynamoDB, railway providers, Cloudflare Workers AI, Scheduler, Lambda, and SES configuration.
- Never treat a production build alone as proof that a paid/provider-dependent API or complete notification flow works.

## 8. Future ML extension

When suitable delay history and evaluation data exist:

1. Define a prediction target and time horizon (for example, arrival delay at a transfer station).
2. Collect permissible historical and live observations with source, timestamp, and outcome labels.
3. Establish a simple baseline and evaluate calibration and false-safe rates.
4. Put the prediction behind a provider interface and keep current deterministic transfer checks as a fallback.
5. Explain predictions with source and confidence; never present a probabilistic prediction as a guarantee.
6. Roll out gradually and compare measured outcomes before making model ranking the default.

## 9. Current implementation snapshot

The current repository already contains the Next.js application, manual route builder, PNR flow, RailRadar/Loko adapters, route-planner and AI tabs, deterministic connection risk and alternatives, Cognito integration, DynamoDB trip APIs, optional Scheduler/SES Lambda monitoring, responsive UI, and theme selection. AWS resources, provider account access, and SES permissions remain environment/account configuration and must be verified in the target deployment. This document is a reconstruction of the full build sequence, not a claim that every external integration is currently enabled in production.

