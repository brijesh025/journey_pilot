# JourneyPilot --- Development Plan

## Phase 1: Journey Planning

### 1. Train Search Between Stations

- Search trains between a boarding station and the next station for a
  selected journey date.
- Show train number, name, departure and arrival times, duration,
  distance, and running days.
- Handle empty results, invalid station/date input, rate limits, and
  provider failures.

### 2. PNR Journey Import

- Accept one PNR at a time and add each successful lookup as a journey
  leg.
- Allow the user to keep adding PNRs to the same journey plan.
- Convert provider data into a stable internal leg model containing the
  train, journey date, boarding point, destination, and booking status.
- Do not retain raw PNR values or unnecessary passenger information.
- Handle invalid PNRs, unavailable PNR access, and provider failures.

### 3. Manual Multi-Leg Journey Builder

- Let the user start with a boarding station and the next station.
- Search trains for the current leg and let the user select one train.
- Automatically use the selected train's destination as the boarding
  station for the next leg.
- Let the user keep adding legs such as Lucknow → Delhi → Gwalior →
  another destination.
- Keep each selected leg independent so it can be edited or removed.

### 4. Journey Review and Editing

- Show the complete ordered journey as a list of legs.
- Display the selected train, source, destination, date, timings, and
  booking status for every leg.
- Allow manual legs to be edited by searching and selecting a different
  train or destination.
- Allow imported legs to be removed and re-imported when their booking
  details change.
- Allow the user to restart the plan without mixing data from an older
  draft.

### 5. Railway Provider Boundary and Extensibility

- Encapsulate train search and PNR lookup behind a provider interface.
- Convert provider responses into JourneyPilot's internal models before
  they reach the UI.
- Keep provider-specific paths, authentication, error mapping, and
  response parsing inside the adapter.
- Make adding another provider a registry/adapter change rather than a
  UI or journey-model rewrite.
- Handle timeouts, rate limits, unavailable services, and stable error
  responses at the provider boundary.
- Keep the journey planner independent from whether a leg came from a
  PNR or a manually selected train.

---

## Phase 2: Journey Intelligence

### 1. Live Train Tracking Module

- Fetch the latest available running status for a train on a journey
  date.
- Display current location, last reported station, next station,
  delay, and estimated arrival.
- Display data freshness and indicate when live tracking is
  unavailable.
- Reuse cached status for users tracking the same train and date.

### 2. Journey Monitoring Module

- Monitor active journey legs.
- Refresh train status at controlled intervals.
- Stop monitoring completed journeys and journeys that are not yet
  active.
- Handle provider failures and rate limits without unnecessary
  repeated requests.

### 3. Delay and Risk Analysis Module

- Compare live estimates with scheduled timings.
- Estimate arrival time at the destination or interchange station.
- Calculate connection buffer after accounting for transfer time.
- Classify connections as low, medium, or high risk using configurable
  application thresholds.
- Explain the factors contributing to each risk result.

### 4. Notification Module

- Generate notifications for delays, risky connections, cancellations,
  and major journey updates.
- Prevent duplicate notifications for the same event.
- Show notifications in the user's dashboard.
- Support read and unread notification states.

### 5. Alternative Journey Module

- Search for alternative trains or routes when a journey is disrupted.
- Compare estimated arrival time, total duration, transfers, and
  connection feasibility.
- Suggest alternatives from the affected point onward.
- Clearly state that an alternative suggestion does not change the
  user's ticket or guarantee permission to board another train.

---

## Phase 3: Predictive Travel Intelligence

### 1. Historical Data Collection Module

- Collect and organise historical train running and delay data from
  permitted sources.
- Store features such as train, route, station, scheduled time, date,
  and observed delay.
- Validate, clean, and prepare data for model training.

### 2. Delay Prediction Module

- Train a machine-learning model to estimate delays at upcoming
  stations or the destination.
- Use historical running data and relevant contextual features where
  available.
- Return predicted delay, expected arrival time, and prediction
  confidence or uncertainty.
- Evaluate predictions on time-separated test data and track model
  performance.

### 3. Predictive Risk Analysis Module

- Use predicted arrival times alongside current live delay.
- Estimate the likelihood that a passenger will miss a connection.
- Update journey risk as new live observations become available.
- Explain whether a risk estimate is based on live observations, model
  predictions, or both.

### 4. Intelligent Route Planning Module

- Represent stations as nodes and train services as time-dependent
  connections.
- Find feasible routes for a selected date and departure time.
- Compare routes by arrival time, journey duration, transfers, and
  predicted disruption.
- Return multiple viable route options where possible.

### 5. Dynamic Replanning Module

- Recalculate the remaining journey when a train is delayed,
  cancelled, or disrupted.
- Support partial replanning from the next feasible station.
- Support full replanning from the original source to the destination.
- Preserve completed journey legs and identify proposed replacement
  legs.
- Show the reason for each replanning suggestion.
