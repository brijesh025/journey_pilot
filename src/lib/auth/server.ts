import { CognitoJwtVerifier } from "aws-jwt-verify";

const poolId = process.env.NEXT_PUBLIC_COGNITO_USER_POOL_ID;
const clientId = process.env.NEXT_PUBLIC_COGNITO_CLIENT_ID;

if (!poolId || !clientId) {
  throw new Error("Cognito user pool configuration is missing.");
}

const verifier = CognitoJwtVerifier.create({
  userPoolId: poolId,
  tokenUse: "id",
  clientId,
});

export async function getAuthenticatedSubject(request: Request): Promise<string | null> {
  return (await getAuthenticatedIdentity(request))?.subject ?? null;
}

export type AuthenticatedIdentity = { subject: string; email: string | null; emailVerified: boolean };

export async function getAuthenticatedIdentity(request: Request): Promise<AuthenticatedIdentity | null> {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return null;

  try {
    const payload = await verifier.verify(authorization.slice("Bearer ".length));
    if (typeof payload.sub !== "string") return null;
    const emailVerified = payload.email_verified === true;
    return {
      subject: payload.sub,
      email: typeof payload.email === "string" ? payload.email : null,
      emailVerified,
    };
  } catch {
    return null;
  }
}
