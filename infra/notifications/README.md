# JourneyPilot email monitoring setup

This implements per-journey opt-in email monitoring. The web app saves verified
email preferences on the trip item in DynamoDB. EventBridge Scheduler invokes
the checker Lambda every 30 or 60 minutes. The checker reads the trip, makes one
or two live-status requests in a normal check, and searches for alternatives
only when the next connection may be missed. Amazon SES sends the email.

The worker uses deterministic timetable and delay rules. It only lists an
alternative if every already-planned downstream transfer still has a positive
usable buffer. The recommendation strategy is replaceable for later ML work.

All AWS resources below should be created in **Asia Pacific (Mumbai),
`ap-south-1`**.

## 1. Prepare Amazon SES

1. Open the SES console in `ap-south-1`.
2. Verify the sender email address or, preferably, the sending domain. Use an
   address belonging to that verified identity for `SES_FROM_EMAIL`.
3. New SES accounts start in the sandbox. In SES, request production access
   for transactional email before sending to users who have not individually
   been verified in SES. The Cognito email must also be verified in JourneyPilot.

SES sandbox mode is useful for the first check: verify your own recipient
address, then send a test. Production access is required for general users.

## 2. Create the Lambda execution role

In **IAM → Roles → Create role**, choose a custom trust policy and use:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Service": "lambda.amazonaws.com" },
    "Action": "sts:AssumeRole"
  }]
}
```

Attach a new inline permissions policy. Replace `ACCOUNT_ID` and
`VERIFIED_SES_IDENTITY` with your AWS account ID and the verified email/domain
identity in SES.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ReadAndUpdateJourney",
      "Effect": "Allow",
      "Action": ["dynamodb:GetItem", "dynamodb:UpdateItem"],
      "Resource": "arn:aws:dynamodb:ap-south-1:ACCOUNT_ID:table/JourneyPilot"
    },
    {
      "Sid": "SendJourneyEmail",
      "Effect": "Allow",
      "Action": "ses:SendEmail",
      "Resource": "arn:aws:ses:ap-south-1:ACCOUNT_ID:identity/VERIFIED_SES_IDENTITY"
    },
    {
      "Sid": "RemoveCompletedJourneySchedule",
      "Effect": "Allow",
      "Action": "scheduler:DeleteSchedule",
      "Resource": "arn:aws:scheduler:ap-south-1:ACCOUNT_ID:schedule/default/journey-pilot-*"
    },
    {
      "Sid": "WriteLambdaLogs",
      "Effect": "Allow",
      "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
      "Resource": "*"
    }
  ]
}
```

Name the role `JourneyPilotNotificationWorkerRole`.

## 3. Package and create the checker Lambda

From the project root in PowerShell, run:

```powershell
npm install
npm run package:notification-worker
```

This creates `infra/notifications/dist/notification-checker.zip` for upload.
In **Lambda → Create function → Author from scratch**:

- Function name: `JourneyPilotNotificationChecker`
- Runtime: **Node.js 22.x**
- Execution role: `JourneyPilotNotificationWorkerRole`
- Handler: `index.handler`
- Timeout: 30 seconds
- Memory: 256 MB
- Upload `infra/notifications/dist/notification-checker.zip` under **Code →
  Upload from → .zip file**.

Set these Lambda environment variables:

| Name                            | Value                                                                                                      |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `DYNAMODB_TRIPS_TABLE`        | `JourneyPilot`                                                                                           |
| `RailRadarAPI_KEY`            | The server-side RailRadar key; store it as a Lambda environment secret and never expose it to the browser. |
| `SES_FROM_EMAIL`              | The sender address verified in SES.                                                                        |
| `APP_BASE_URL`                | The deployed JourneyPilot URL, including `https://`.                                                     |
| `NOTIFICATION_SCHEDULE_GROUP` | `default`                                                                                                |

Lambda supplies `AWS_REGION` itself. Do not try to set that reserved variable.

## 4. Create the Scheduler invocation role

In IAM, create `JourneyPilotSchedulerInvokeRole` with this custom trust policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Service": "scheduler.amazonaws.com" },
    "Action": "sts:AssumeRole"
  }]
}
```

Attach this policy, replacing `ACCOUNT_ID`:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": "lambda:InvokeFunction",
    "Resource": "arn:aws:lambda:ap-south-1:ACCOUNT_ID:function:JourneyPilotNotificationChecker"
  }]
}
```

## 5. Allow the Amplify app to manage trip schedules

Open **IAM → Roles → JourneyPilotAmplifyComputeRole** and attach this additional
policy. Replace `ACCOUNT_ID` with your account ID. This is separate from the
Lambda execution role: the app creates/deletes schedules, while Lambda checks
the trip and sends email.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ManageJourneyPilotSchedules",
      "Effect": "Allow",
      "Action": ["scheduler:CreateSchedule", "scheduler:UpdateSchedule", "scheduler:DeleteSchedule"],
      "Resource": "arn:aws:scheduler:ap-south-1:ACCOUNT_ID:schedule/default/journey-pilot-*"
    },
    {
      "Sid": "PassOnlyTheSchedulerInvokeRole",
      "Effect": "Allow",
      "Action": "iam:PassRole",
      "Resource": "arn:aws:iam::ACCOUNT_ID:role/JourneyPilotSchedulerInvokeRole",
      "Condition": { "StringEquals": { "iam:PassedToService": "scheduler.amazonaws.com" } }
    }
  ]
}
```

## 6. Configure Amplify and redeploy

In the Amplify app's environment variables, add:

| Name                                       | Value                                              |
| ------------------------------------------ | -------------------------------------------------- |
| `NOTIFICATION_CHECKER_FUNCTION_ARN`      | ARN shown on the Lambda function page.             |
| `NOTIFICATION_SCHEDULER_TARGET_ROLE_ARN` | ARN shown for `JourneyPilotSchedulerInvokeRole`. |
| `NOTIFICATION_SCHEDULE_GROUP`            | `default`                                        |

The app already needs `AWS_REGION=ap-south-1` and
`DYNAMODB_TRIPS_TABLE=JourneyPilot`. Save the variables and redeploy the app.

## 7. Verify the flow

1. Sign in with a Cognito account whose email is verified.
2. Create a journey with at least one leg.
3. Turn on **Email alerts on**, select a 30- or 60-minute interval and choose
   which alerts to receive. Save the settings.
4. Check **EventBridge Scheduler → Schedules → default** for a
   `journey-pilot-...` schedule.
5. For an end-to-end check without waiting, use **Lambda → Test** with this
   event, replacing the IDs with the signed-in user's Cognito `sub` and the
   journey ID shown in DynamoDB:

```json
{
  "userId": "COGNITO_SUB",
  "tripId": "JOURNEY_ID",
  "scheduleName": "SCHEDULE_NAME_FROM_EVENTBRIDGE"
}
```

6. Check the Lambda's **Monitor → View CloudWatch logs** page. SES sandbox mode
   only delivers to verified recipients or the SES mailbox simulator.

Turn off monitoring in the journey card to remove its schedule. Deleting a
journey also removes its schedule. The worker stops monitoring after the final
planned arrival.

## API quota note

Each routine check makes one live-status request, or two when the traveller boards
a run that left its origin on another day. An at-risk check can
make one additional train-search request for alternatives. Checks are staggered
to reduce bursts, but a large number of simultaneously monitored journeys can
still exceed the RailRadar account's per-minute quota. Watch the provider quota
before enabling monitoring for many journeys.
