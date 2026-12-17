# JourneyPilot --- Development Plan

## Phase 1: Journey Management

### 1. Station Search Module

-   Search stations by name or station code.
-   Return matching stations with their names and codes.
-   Let users select source and destination stations.

### 2. Train Search Module

-   Find trains operating between selected stations on a chosen date.
-   Show train number, name, departure and arrival times, duration, and
    running days.
-   Handle empty results and provider errors.

### 3. Train Schedule Module

-   Fetch and display a train's complete route.
-   Show each stop, arrival time, departure time, halt duration, and
    station.
-   Identify the selected boarding and destination stops.

### 4. PNR Import Module

-   Accept a PNR and request booking details from the railway data
    provider.
-   Convert the provider response into JourneyPilot's internal journey
    format.
-   Extract train, journey date, source, destination, and relevant
    booking status.
-   Handle invalid PNRs, unavailable data, and provider failures.
-   Do not retain raw PNR data or unnecessary passenger information.

### 5. Manual Journey Creation Module

-   Let users create a journey when PNR lookup is unavailable.
-   Collect train number, journey date, source, and destination.
-   Retrieve the train schedule and associate it with the journey.

### 6. Trip and Journey-Leg Management Module

-   A **Trip** represents the user's overall itinerary.
-   A **Journey Leg** represents one booked or planned train segment
    within a trip.
-   Allow users to create trips and add multiple journey legs, including
    legs imported through separate PNRs.
-   Allow users to view, edit, and delete trips and journey legs.
-   Maintain the relationship between trips and their journey legs.

### 7. Journey Dashboard Module

-   Show all trips and their journey legs.
-   Display train details, route, journey date, and booking/import
    status.
-   Provide access to each journey leg's detailed schedule.
-   Include loading, empty, and error states.

### 8. Railway Provider Integration Module

-   Encapsulate the external railway API behind a provider adapter.
-   Implement station search, train search, train details, schedule, and
    PNR lookup operations.
-   Convert external responses into stable internal data models.
-   Keep API credentials on the backend and handle rate limits,
    timeouts, and provider errors.

------------------------------------------------------------------------

## Phase 2: Journey Intelligence

### 1. Live Train Tracking Module

-   Fetch the latest available running status for a train on a journey
    date.
-   Display current location, last reported station, next station,
    delay, and estimated arrival.
-   Display data freshness and indicate when live tracking is
    unavailable.
-   Reuse cached status for users tracking the same train and date.

### 2. Journey Monitoring Module

-   Monitor active journey legs.
-   Refresh train status at controlled intervals.
-   Stop monitoring completed journeys and journeys that are not yet
    active.
-   Handle provider failures and rate limits without unnecessary
    repeated requests.

### 3. Delay and Risk Analysis Module

-   Compare live estimates with scheduled timings.
-   Estimate arrival time at the destination or interchange station.
-   Calculate connection buffer after accounting for transfer time.
-   Classify connections as low, medium, or high risk using configurable
    application thresholds.
-   Explain the factors contributing to each risk result.

### 4. Notification Module

-   Generate notifications for delays, risky connections, cancellations,
    and major journey updates.
-   Prevent duplicate notifications for the same event.
-   Show notifications in the user's dashboard.
-   Support read and unread notification states.

### 5. Alternative Journey Module

-   Search for alternative trains or routes when a journey is disrupted.
-   Compare estimated arrival time, total duration, transfers, and
    connection feasibility.
-   Suggest alternatives from the affected point onward.
-   Clearly state that an alternative suggestion does not change the
    user's ticket or guarantee permission to board another train.

------------------------------------------------------------------------

## Phase 3: Predictive Travel Intelligence

### 1. Historical Data Collection Module

-   Collect and organise historical train running and delay data from
    permitted sources.
-   Store features such as train, route, station, scheduled time, date,
    and observed delay.
-   Validate, clean, and prepare data for model training.

### 2. Delay Prediction Module

-   Train a machine-learning model to estimate delays at upcoming
    stations or the destination.
-   Use historical running data and relevant contextual features where
    available.
-   Return predicted delay, expected arrival time, and prediction
    confidence or uncertainty.
-   Evaluate predictions on time-separated test data and track model
    performance.

### 3. Predictive Risk Analysis Module

-   Use predicted arrival times alongside current live delay.
-   Estimate the likelihood that a passenger will miss a connection.
-   Update journey risk as new live observations become available.
-   Explain whether a risk estimate is based on live observations, model
    predictions, or both.

### 4. Intelligent Route Planning Module

-   Represent stations as nodes and train services as time-dependent
    connections.
-   Find feasible routes for a selected date and departure time.
-   Compare routes by arrival time, journey duration, transfers, and
    predicted disruption.
-   Return multiple viable route options where possible.

### 5. Dynamic Replanning Module

-   Recalculate the remaining journey when a train is delayed,
    cancelled, or disrupted.
-   Support partial replanning from the next feasible station.
-   Support full replanning from the original source to the destination.
-   Preserve completed journey legs and identify proposed replacement
    legs.
-   Show the reason for each replanning suggestion.
