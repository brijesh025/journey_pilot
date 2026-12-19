# JourneyPilot Bedrock assistant setup

The chat assistant uses Amazon Bedrock Converse API from the Next.js server.
The model can call two server-controlled tools:

- `search_stations` uses the existing station provider.
- `plan_journey` uses RailRadar and returns normalized route options.

The browser never receives AWS credentials or the RailRadar key.

## Amplify environment variables

Add these to the Amplify app environment variables:

| Name                 | Value                     |
| -------------------- | ------------------------- |
| `BEDROCK_REGION`   | `ap-south-1`            |
| `BEDROCK_MODEL_ID` | `amazon.nova-lite-v1:0` |

The model ID is configurable so another Bedrock model can be selected later.
Amazon Nova Lite is available in `ap-south-1`; check the Bedrock model card if
you decide to change the model.

## Amplify IAM permission

Add this inline policy to `JourneyPilotAmplifyComputeRole`:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Sid": "InvokeJourneyPilotAssistantModel",
    "Effect": "Allow",
    "Action": "bedrock:InvokeModel",
    "Resource": "arn:aws:bedrock:ap-south-1::foundation-model/amazon.nova-lite-v1:0"
  }]
}
```

If you later use a different model ID, update the resource ARN to match it.
The role already used by the Amplify server must be the role receiving this
permission; this is not a browser permission.

## Local development

The local server credentials need the same `bedrock:InvokeModel` permission.
Set `BEDROCK_REGION` and optionally `BEDROCK_MODEL_ID` in `.env.local`. Do not
prefix either variable with `NEXT_PUBLIC_`.

Bedrock inference is billed according to the selected model and token usage.
The application limits each request to twelve recent messages and four model
tool turns. Add a budget alarm before opening the assistant to many users.
