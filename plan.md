# JourneyPilot — Fog Mode Hackathon Plan

## Product goal

JourneyPilot helps a passenger avoid missing a train connection during
winter fog and other delays.

The core user story is:

> A passenger has a multi-leg journey. The first train is delayed or its
> information is uncertain. JourneyPilot explains whether the connection is
> still safe and suggests what the passenger can do next.

The product must focus on one clear decision:

**Can I still make my next train, and what should I do if I cannot?**

The application should remain provider-independent. Railway API responses are
converted into internal JourneyPilot models before reaching the UI or risk
logic.

---

## Phase 1 — Journey setup and real-world testing

Phase 1 establishes the journey data that every later feature depends on.
Testing will use real journeys manually and real booked journeys through PNR
imports. The disruption simulator is intentionally postponed until these flows
are reliable.

### 1. Manual journey creation

- Let a user enter the first boarding station and the next station.
- Search trains for that leg on a selected journey date.
- Let the user choose one train from the results.
- Make the selected train's destination the boarding station for the next leg.
- Continue building connected legs such as:
  - Lucknow → Delhi
  - Delhi → Gwalior
  - Gwalior → another destination
- Preserve each selected leg as an independent internal object.
- Allow the user to edit a leg by changing its destination, date, or train.
- Allow the user to remove a leg and continue from the previous valid leg.

### 2. PNR journey import

- Let the user enter a PNR for an already-booked journey leg.
- Convert the provider response into JourneyPilot's internal leg model.
- Allow multiple PNRs to be added to one journey plan.
- Display train, journey date, boarding point, destination, and booking status.
- Do not retain the raw PNR value or unnecessary passenger information.
- Handle provider-unavailable PNR access clearly.
- Let the user remove an imported leg and re-import it when booking details
  change.

### 3. Journey plan model

- Represent one complete journey as an ordered list of journey legs.
- Support two leg origins:
  - `manual`: selected by the user from train search results
  - `pnr`: imported from a booking
- Store only stable internal models, not provider-specific response objects.
- Keep plan editing operations in a journey-plan service instead of embedding
  business rules inside React components.
- Keep the first version as a draft/session flow; add user persistence only
  when the core experience is proven.

### 4. Phase 1 acceptance test

- Create a real manual journey with at least two connected legs.
- Change the selected train for one leg and verify the final plan updates.
- Remove a middle leg and verify the route remains editable.
- Import one PNR and then add a second PNR to the same plan when provider
  access is available.
- Confirm invalid input and provider errors are visible and understandable.
- Confirm the final review shows the legs in the correct order.

---

## Phase 2 — Deterministic connection risk intelligence

This phase turns JourneyPilot from a journey builder into Fog Mode.
It uses only transparent mathematics and rule-based algorithms. No AI, ML,
agent, or predictive warning is used in this phase.

### 1. Connection buffer calculation

- Identify interchange stations between consecutive legs.
- Compare the estimated arrival of the first leg with the departure of the
  next leg.
- Apply a configurable transfer allowance for changing platforms or moving
  through the station.
- Calculate the remaining connection buffer.
- Explain the calculation in plain language.

Example:

```text
Train arrives: 08:42
Transfer allowance: 12 minutes
Next train departs: 09:00
Usable buffer: 6 minutes
Risk: High
```

### 2. Risk classification

- Classify each connection as:
  - Safe
  - Watch
  - At risk
- Use configurable thresholds rather than hard-coded values in the UI.
- Explain the factors behind every classification:
  - Current delay
  - Scheduled buffer
  - Transfer allowance
  - Data freshness
  - Missing or uncertain provider data
- Distinguish clearly between scheduled, observed, and estimated values.

### 3. Passenger-facing result

- Show one primary status for the next connection.
- Show the reason for that status.
- Show the latest known train position or delay when available.
- Tell the passenger when data is stale or unavailable.
- Give a clear next action rather than only showing numbers.

---

## Phase 3 — Disruption response and alternatives

### 1. Alternative train suggestions

- Search for the next feasible service from the interchange station.
- Compare departure time, arrival time, duration, and transfer requirements.
- Show why an alternative is suggested.
- Mark alternatives as suggestions only; they do not change a ticket or
  guarantee permission to board.
- Automatically search alternatives for watch and at-risk connections.
- Let users manually show or refresh alternatives for every connection,
  including PNR-imported and unknown-data connections.
- Cache each connection search during the current page session to respect
  provider request limits.

## Phase 4 — Opt-in email monitoring

AWS must perform real product work and be visible in the application and demo.

### Suggested architecture

- **DynamoDB**: journey plans, per-journey email preferences, last-check state,
  and alert deduplication.
- **EventBridge Scheduler**: run checks at the interval selected by the user.
- **Lambda**: request live train status, apply deterministic delay and
  connection rules, check alternative feasibility, and send opted-in alerts.
- **Amazon SES**: send personalized transactional email to the user's verified
  Cognito email address.
- **Amplify Hosting**: host the Next.js application and manage the web session.

### Monitoring behavior

- Monitoring is off by default and can be enabled or disabled per journey.
- Let the user select a 30- or 60-minute check interval and choose delay and
  missed-connection email alerts.
- Start with one live status request per check for the next active journey leg;
  only search for alternative trains when a connection is at risk.
- Stop the schedule after all journey legs have completed or the user disables
  monitoring or deletes the journey.
- Record data freshness, delay, risk explanation, and alert deduplication state.
- Send an email only when a new alert condition occurs or its delay severity
  changes, not after every routine check.
- Suggest alternatives only if their arrival leaves a positive transfer buffer
  for every already-planned downstream leg. Prefer connections with at least
  60 scheduled minutes, then the sooner suitable service. If no service keeps
  the remaining route feasible, say that no safe alternative was found.

### Provider resilience

- Keep each external capability behind its own provider interface: train
  search, PNR lookup, and live-status services can use different providers.
- Add a second provider by implementing only the required capability
  interface and registering that adapter.
- Handle provider timeout, rate limit, invalid input, unavailable data, and
  authentication errors consistently.
- Use cached or explicitly simulated data when live data is unavailable.
- Never make the risk engine depend directly on RailRadar field names.
- Normalize provider day numbering into zero-based JourneyPilot date offsets at
  the provider adapter boundary.
- Keep train recommendation behind the strategy interface so the deterministic
  rules can later be replaced by an AI/ML predictor.

---

## Phase 5 — UI and user experience upgrade

The existing single-page interface will be redesigned around the Fog Mode
workflow rather than around generic API forms.

### Journey setup experience

- Clear choice between:
  - Create a new journey
  - Import an existing journey with PNRs
- Step-by-step leg builder for manual journeys.
- Automatic visual connection between consecutive legs.
- Strong empty, loading, error, and provider-unavailable states.
- Clear edit, remove, continue, and start-over actions.

### Risk-first dashboard

- Make the next connection status the most prominent element.
- Use simple Safe, Watch, and At-risk visual states.
- Show the reason before showing technical details.
- Show scheduled time, estimated time, buffer, and data freshness together.
- Make the recommended next action obvious on a mobile screen.

### Demo usability

- A new user should understand the product without explanation.
- The primary workflow should be completable in a few clicks.
- The interface should work well on a phone because passengers use it while
  travelling.
- The recorded demo should show the user journey, not an API response dump.

---

## Phase 6 — Submission and proof

- Deploy a working version with a public URL.
- Keep a public repository with clear setup instructions.
- Record a YouTube demo shorter than three minutes.
- Show:
  1. Who the passenger is and what problem they have.
  2. Manual or PNR journey setup.
  3. A delayed connection.
  4. Risk explanation.
  5. Alternative service or recommended action.
  6. Where AWS is performing the work.
- Write a short technical article covering the problem, architecture, AWS
  decisions, provider limitations, and what was learned.
- List AI coding tools and third-party libraries used.
- Credit all external code, data sources, and open-source components.

---

## Definition of success

JourneyPilot is successful when a passenger can enter or import a realistic
multi-leg journey and receive a clear, explainable answer to:

> “Is my next connection still safe, and what should I do now?”

The project should prioritize one complete, reliable Fog Mode experience over
many incomplete railway features.

---

## Phase 7 — Predictive AI/ML intelligence (later)

This phase is intentionally postponed until the deterministic risk engine has
real usage data and reliable evaluation cases.

- Collect permitted historical train-running and delay observations.
- Train and evaluate a time-aware delay prediction model.
- Predict arrival delay at the interchange and destination.
- Estimate uncertainty and avoid presenting predictions as facts.
- Add an agent that explains risk using live observations, deterministic
  calculations, and model predictions.
- Generate proactive warnings only when confidence, freshness, and configured
  thresholds justify them.
- Clearly label whether a warning is based on scheduled data, live data,
  deterministic rules, or an AI/ML prediction.
