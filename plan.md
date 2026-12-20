# JourneyPilot project plan

This is the plan behind [JourneyPilot](README.md): the problem, the decisions we made, what we built during Winter Hacks (17 to 20 December 2026) and what comes next. It was last updated on 20 December 2026 to match the finished project. For setup and usage, see the [README](README.md).

## 1. The problem

Many train journeys in India need a change of trains. When the first train is late, the traveller has to work out alone whether they will still make the next one, and what to take if they won't. Railway apps show the delay, but not what it does to the rest of the trip.

**Goal:** for every change of trains, answer two questions.

1. Will I make it?
2. If not, what should I take instead?

**Who it is for:** anyone whose trip needs more than one train, especially in winter, when fog makes delays common.

## 2. Principles

| Principle | What it means in the app |
| --- | --- |
| Facts come from railway data | The AI never makes up train numbers, times or dates |
| Explain every answer | Each result shows the time left, the time to change and the delay |
| Say when we don't know | Missing information gives "Can't confirm", not a guess |
| Never fix one problem by causing another | Suggested trains are checked against the rest of the journey |
| Let people try it first | Planning works without an account |
| Ask before sending email | Alerts are off until the user turns them on |
| Keep data providers replaceable | RailRadar and Loko sit behind our own interfaces |

## 3. What we built

| Feature | Status |
| --- | --- |
| Build a route one train at a time, and edit it | Done |
| Type a request to the chat assistant | Done |
| Compare routes in Smart Explorer | Done |
| Import a booked train by PNR | Done, depends on Loko |
| Connection check with live delays | Done |
| Expected platforms and platform-based changing times | Done |
| Service notices, such as diversions | Done for trains with a connection after them |
| Other trains, with one-click swapping | Done |
| What-if delay slider with trains to choose | Done |
| Accounts and saved journeys | Done |
| Email alerts | Done for delays and risky connections |

### How it came together

| Date | Work |
| --- | --- |
| 17 December | Project setup, home page, journey model, PNR import |
| 18 December | Cognito sign-in and DynamoDB saved journeys |
| 19 December | Amplify deployment, train suggestions, live delays, risk card, what-if slider, email alerts, Smart Explorer, first chat assistant |
| 20 December | Platforms and changing times, light theme, chat moved from Bedrock to Cloudflare, train swapping, service notices, redesigned cards, fixes |

## 4. Architecture

```text
Browser (Next.js and React)
  ├─ Amazon Cognito: sign-up and sign-in
  ├─ Loko: station suggestions and PNR import
  └─ Next.js server routes on AWS Amplify Hosting
       ├─ RailRadar: trains, live status, platforms, route planner
       ├─ Loko: station search for the chat, with RailRadar as a backup
       ├─ Cloudflare Workers AI: chat assistant
       ├─ Amazon DynamoDB: saved journeys and alert settings
       └─ Amazon EventBridge Scheduler: one schedule per monitored journey
            └─ AWS Lambda: checks the journey
                 ├─ DynamoDB and RailRadar
                 └─ Amazon SES: sends the email
```

### Data

- A **journey** is an ordered list of trains. Every planning tab creates the same structure, so they all share one set of cards and rules.
- Journeys are stored in DynamoDB with `userId` as the partition key and `tripId` as the sort key.
- The user ID always comes from a verified Cognito token, never from the request, so users can only reach their own journeys.
- Secret keys stay on the server. The browser only gets the Cognito IDs, which are not secret.

## 5. Key decisions

**Rules for risk, not AI.** A wrong "you'll make it" can leave someone stuck at a station. Clear rules are easy to check and explain. The current rule needs enough time to change trains plus a 30-minute buffer.

**Platforms change the answer.** Changing on the same platform takes far less time than crossing a large station. We estimate 5 to 20 minutes from OpenStreetMap layouts of 43 major stations, and use 12 minutes when we don't know.

**Work out dates in code.** Language models get dates wrong. Our code turns "tomorrow", "next Friday" or "25 December" into a date in Indian time, and the route search always uses it.

**One schedule per journey.** EventBridge Scheduler runs a check only for journeys with alerts on. There is no job that scans every user.

**Plan for outside services to fail.** Live status falls back to the timetable, station search has a second provider, and repeated lookups are cached to stay within limits.

**Move from Bedrock to Cloudflare.** We built the chat on Amazon Bedrock first. Our student account was refused access to the model even after we set up the IAM policies, so we switched providers to finish on time. The chat has its own module, so the rest of the app did not change.

## 6. How we check it

- Type check, lint and a production build.
- Browser checks of the main flows on desktop and phone sizes, with real train data.
- Simulated provider failures, such as a blocked station search.
- Checks on the deployed site, because outside services can treat a server differently from a laptop.

## 7. What comes next

1. Check the last train of a journey for cancellations and diversions, and include them in email alerts.
2. Use the new time of a rescheduled train to give a real answer instead of "Can't confirm".
3. Keep a guest's route when they sign in.
4. Hide trains that have already left in Smart Explorer.
5. Move the chat back to Amazon Bedrock when we have model access.
6. Deploy the alert Lambda automatically with the web app.
7. Predict delays from past data, with today's rules as a backup. We would only use it after measuring how often it wrongly calls a connection safe.
