# JourneyPilot

**Know if you'll make your next train, and what to take if you won't.**

Your first train is running 50 minutes late. Your next one leaves from another platform at a station you've never been to. Will you make it?

Railway apps can tell you that a train is late. JourneyPilot tells you what that does to the rest of your trip. It checks every change of trains, explains the risk in plain words and suggests other trains when a connection looks tight.

**Live app:** https://journey-pilot.amplify.app/

Built for [Winter Hacks](https://www.wemakedevs.org/aws/winter), the third hackathon of the Bharat Builds Tour by WeMakeDevs and AWS, 17 to 20 December 2026.

| Your journey | What if my train is late? |
| --- | --- |
| ![A two-train journey with times, expected platforms and a connection marked not risky](docs/images/journey.png) | ![The what-if slider at 2h 10m late, showing a risky connection and other trains to choose](docs/images/what-if.png) |

## Contents

- [Who it is for](#who-it-is-for)
- [What it does](#what-it-does)
- [Try it](#try-it)
- [How we use AWS](#how-we-use-aws)
- [How the connection check works](#how-the-connection-check-works)
- [Run it locally](#run-it-locally)
- [Deploy](#deploy)
- [Project structure](#project-structure)
- [Limits](#limits)
- [Team](#team)
- [AI tools and credits](#ai-tools-and-credits)

## Who it is for

Anyone in India whose trip needs more than one train: students going home, families, and people travelling to places with no direct train. It matters most in winter, when fog in the north makes delays common.

## What it does

**Checks every connection**

- Says "Not risky", "Risky" or "Can't confirm" for each change, with the reason.
- Uses live running status when it is available, and the timetable when it is not.
- Estimates the time to change trains from the expected platforms.
- Shows service notices, such as a diverted or rescheduled train.

**Helps when something goes wrong**

- Suggests other trains that fit the rest of the journey. One click swaps the train and keeps everything else.
- Offers a route with changes, or a train the next day, when no single train fits.
- Has a what-if slider: make your train 2 hours late, see if you would still make it, and choose a train that works.
- Emails you about delays and risky connections, if you turn on alerts for a saved journey.

**Gives you four ways to plan**

| Tab | What you do |
| --- | --- |
| Build my route | Search stations and add trains one at a time |
| ChatJourney AI | Type a request, such as "Lucknow to Rajahmundry on 25 December, at most 1 change" |
| Smart Explorer AI | Compare direct and connecting routes by time, waiting and risk |
| Import with PNR | Add a booked train using its 10-digit PNR |

You can plan without an account. Sign in first if you want to save your journey or get email alerts.

## Try it

1. Open the [live app](https://journey-pilot.amplify.app/) and choose **ChatJourney AI**.
2. Ask for "Lucknow to Rajahmundry on 25 December, at most 1 change".
3. Open a route and select **Use this journey**.
4. On the transfer card, open **Try a what-if delay** and drag the slider until the connection becomes risky.
5. Select **Use this train** on one of the suggestions.

To try email alerts, **sign in before you plan**, because signing in starts a new journey. Your journey then saves by itself. Turn on **Email alerts** and select **Save email settings**.

## How we use AWS

| Service | Its job in JourneyPilot |
| --- | --- |
| AWS Amplify Hosting | Builds and hosts the Next.js app and its server routes from GitHub |
| Amazon Cognito | Sign-up, email verification, sign-in and password reset |
| Amazon DynamoDB | Stores each user's saved journeys and alert settings |
| Amazon EventBridge Scheduler | Runs one schedule for each monitored journey, every 30 or 60 minutes |
| AWS Lambda | Checks the journey's live status and decides whether to send an alert |
| Amazon SES | Sends the delay or connection email |
| AWS IAM | Separate roles for the web app, the scheduler and the Lambda |

**AWS open source:** [aws-amplify](https://github.com/aws-amplify/amplify-js) connects the browser to Cognito, [aws-jwt-verify](https://github.com/awslabs/aws-jwt-verify) checks Cognito tokens on the server, and the [AWS SDK for JavaScript v3](https://github.com/aws/aws-sdk-js-v3) works with DynamoDB, EventBridge Scheduler and SES.

```mermaid
flowchart LR
  User([Traveller]) --> Web[Next.js app<br/>Amplify Hosting]
  User --> Cognito[Amazon Cognito]
  Web --> Data[RailRadar and Loko<br/>train data]
  Web --> AI[Cloudflare Workers AI<br/>chat]
  Web --> DB[(Amazon DynamoDB)]
  Web --> Scheduler[EventBridge Scheduler]
  Scheduler -->|every 30 or 60 min| Checker[AWS Lambda]
  Checker --> DB
  Checker --> Data
  Checker --> SES[Amazon SES]
  SES -->|email alert| User
```

**How an alert works**

1. A signed-in user with a verified email turns on alerts for a saved journey.
2. The app creates an EventBridge schedule for that journey.
3. On each run, the Lambda reads the journey from DynamoDB and checks the train's live status.
4. If there is a delay or a connection at risk, it looks for other trains that do not break the rest of the trip, then sends an email with SES.
5. Turning alerts off or deleting the journey removes the schedule. It also stops by itself when the journey is over.

**What about Amazon Bedrock?** We first built the chat assistant on Amazon Bedrock with Amazon Nova Lite and tool calling. Our student account was refused access to the model even after we set up the IAM policies, so we moved the assistant to Cloudflare Workers AI. The Bedrock version is still in the commit history.

## How the connection check works

A connection is **not risky** when the time between trains covers both of these:

- **Time to change trains:** from 5 minutes on the same platform up to 20 minutes across a large station, using station layouts from OpenStreetMap. It is 12 minutes when the platforms or layout are not known.
- **A safety buffer:** 30 minutes for extra delay.

A live delay is taken off the time available. If important information is missing, or the arriving train has a service notice, the app says "Can't confirm" instead of guessing.

The AI does not decide any of this. It only understands the request and looks up routes. Train numbers and times come from railway data, and risk comes from these rules.

## Run it locally

You need Node.js 22 or later, npm, and your own keys for the services you want to use.

```powershell
npm ci
npm run dev
```

Then open http://localhost:3000.

### Environment variables

Put these in `.env.local`. Never commit real values.

| Variable | Used for |
| --- | --- |
| `NEXT_PUBLIC_COGNITO_USER_POOL_ID` | Cognito user pool ID (required) |
| `NEXT_PUBLIC_COGNITO_CLIENT_ID` | Cognito app client ID (required) |
| `AWS_REGION` | Region for DynamoDB and Scheduler, such as `ap-south-1` |
| `DYNAMODB_TRIPS_TABLE` | Table for saved journeys, such as `JourneyPilot` |
| `RailRadarAPI_KEY` | Train search, live status, platforms and route planning. Server only |
| `CLOUDFLARE_ACCOUNT_ID` | Chat assistant |
| `CLOUDFLARE_API_TOKEN` | Chat assistant. Needs Workers AI access. Server only |
| `CLOUDFLARE_AI_MODEL` | Optional. Defaults to `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
| `NOTIFICATION_CHECKER_FUNCTION_ARN` | Email alerts: the Lambda's ARN |
| `NOTIFICATION_SCHEDULER_TARGET_ROLE_ARN` | Email alerts: the role that lets Scheduler run the Lambda |
| `NOTIFICATION_SCHEDULE_GROUP` | Optional. Defaults to `default` |
| `TRAIN_SEARCH_PROVIDER` | Optional. Defaults to `railradar` |
| `PNR_PROVIDER` | Optional. Server PNR provider, defaults to `loko` |
| `STATION_SEARCH_PROVIDER` | Optional. Defaults to `loko`, with RailRadar as a backup |

For local DynamoDB and Scheduler calls, set up AWS credentials in the usual way, such as an AWS profile. The deployed app uses the Amplify compute role, so no AWS keys are stored in it.

### Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server |
| `npm run build` | Creates a production build |
| `npm run lint` | Checks the code |
| `npm run package:notification-worker` | Builds the alert Lambda zip |

## Deploy

1. Connect the repository to AWS Amplify Hosting. It uses the included `amplify.jsonc`.
2. Add the environment variables above.
3. Create the Cognito user pool and a DynamoDB table with `userId` as the partition key and `tripId` as the sort key.
4. Give the Amplify compute role access to the table.
5. For email alerts, follow the [email alert setup guide](infra/notifications/README.md).

Amplify redeploys the web app on each push to `main`. The alert Lambda is separate: build its zip and upload it again whenever `infra/notifications/checker.mjs` changes.

## Project structure

```text
src/app/page.tsx              Main page and the four planning tabs
src/app/api/                  Server routes: trains, live status, platforms, PNR, trips, chat
src/components/               Journey, transfer and train option cards, sign-in, theme
src/lib/journey/              Journey model, connection rules, train options, ranking
src/lib/live/                 Live status lookups and caching
src/lib/platforms/            Platforms, station layouts and changing times
src/lib/providers/            RailRadar and Loko adapters
src/lib/assistant/            Chat assistant and its tools
src/lib/auth/, src/lib/db/    Cognito and DynamoDB
src/lib/notifications/        EventBridge schedules
infra/notifications/          Alert Lambda and its setup guide
scripts/                      Builds the station layout data
```

The [project plan](plan.md) covers our goals, design decisions and what comes next.

## Limits

- Platforms are the expected ones and can change on the day.
- Station layouts cover 43 major stations. Others use the standard 12 minutes to change.
- Live status, train search and PNR import depend on outside services and their limits. A PNR can take up to 25 seconds.
- Service notices are checked for trains that have a connection after them, not for the last train of a journey.
- Email alerts cover delays and risky connections, not cancellations or diversions.
- We do not show fares or seat availability.
- A "not risky" result is an estimate, not a promise. Check official railway information before you travel.

## Team

| Member | Work |
| --- | --- |
| [Brijesh Singh](https://github.com/brijesh025) (team leader) | Next.js app, route builder, station search, PNR import, Smart Explorer, chat assistant, AWS setup and email alerts, train swapping, journey card design |
| [Enumarthy Prasuna](https://github.com/PrasunaEnumarthy) | Live connection check, what-if delay slider, risk card, platform-based changing times, overnight connection fix, light theme |

## AI tools and credits

**AI tools we used to build this:** Brijesh used Codex (Luna 5.6 and Luna 6) and Claude Code. Prasuna used Claude.

**AI in the app:** the chat assistant runs Llama 3.3 70B on Cloudflare Workers AI.

**Data:** [RailRadar](https://railradar.in) for trains, live status, platforms and routes. Loko for station search and PNR. Station layouts © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the ODbL.

**Built with:** Next.js 16, React 19, TypeScript and Tailwind CSS 4.
