import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

const region = process.env.AWS_REGION;
const tableName = process.env.DYNAMODB_TRIPS_TABLE;

if (!region || !tableName) {
  throw new Error("AWS_REGION and DYNAMODB_TRIPS_TABLE must be configured.");
}

export { tableName };
export const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), {
  marshallOptions: { removeUndefinedValues: true },
});
