/** Sign-in and sign-up errors in words that tell the user what to do next. */
const messages: Record<string, string> = {
  NotAuthorizedException: "That email and password don't match. Check both and try again, or reset your password.",
  UserNotFoundException: "We couldn't find an account with that email. Check the spelling, or sign up.",
  UserNotConfirmedException: "Your email isn't confirmed yet. Enter the code we sent you, or ask for a new one.",
  UsernameExistsException: "You already have an account with this email. Sign in, or reset your password.",
  AliasExistsException: "This email is already used by another account. Sign in with that account instead.",
  CodeMismatchException: "That code isn't right. Check the latest email from us and try again.",
  ExpiredCodeException: "That code has expired. Ask for a new one below.",
  CodeDeliveryFailureException: "We couldn't send the email. Check the address and try again.",
  LimitExceededException: "Too many attempts. Wait a few minutes, then try again.",
  TooManyRequestsException: "Too many attempts. Wait a few minutes, then try again.",
  TooManyFailedAttemptsException: "Too many attempts. Wait a few minutes, then try again.",
  InvalidPasswordException: "That password isn't strong enough. Use at least 8 characters, with an uppercase letter, a lowercase letter, a number and a symbol.",
  PasswordResetRequiredException: "You need to set a new password. Select \"Forgot password?\" to get a code.",
  InvalidParameterException: "Some details aren't valid. Check your email and password, then try again.",
  NetworkError: "We can't reach the sign-in service. Check your internet connection and try again.",
};

export function errorName(error: unknown): string {
  return typeof error === "object" && error !== null && "name" in error ? String(error.name) : "";
}

export function authMessage(error: unknown): string {
  const name = errorName(error);
  const detail = error instanceof Error ? error.message : "";
  // Cognito uses one error name for several problems, so a few need the text too.
  if (name === "NotAuthorizedException" && /attempts exceeded/i.test(detail)) return messages.TooManyRequestsException;
  if (name === "NotAuthorizedException" && /disabled/i.test(detail)) return "This account has been turned off.";
  if (name === "NotAuthorizedException" && /current status is confirmed/i.test(detail)) return "This email is already confirmed. You can sign in.";
  return messages[name] ?? "Something went wrong on our side. Try again in a moment.";
}

/** What the password still needs, or an empty list when it is strong enough. */
export function missingFromPassword(password: string): string[] {
  return [
    password.length < 8 && "at least 8 characters",
    !/[A-Z]/.test(password) && "an uppercase letter",
    !/[a-z]/.test(password) && "a lowercase letter",
    !/\d/.test(password) && "a number",
    !/[^A-Za-z0-9\s]/.test(password) && "a symbol, such as @ or !",
  ].filter((rule): rule is string => Boolean(rule));
}
