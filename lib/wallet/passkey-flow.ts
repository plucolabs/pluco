/**
 * Passkey flow rules: sign-up CREATES a passkey (Privy
 * useSignupWithPasskey), log-in USES an existing one
 * (useLoginWithPasskey), linking adds one to a signed-in account.
 * A failure never loops on Retry: it names the fallback — email or
 * Google — which always works and can add a passkey afterwards.
 */

export type PasskeyIntent = "signup" | "login";

export function passkeyErrorMessage(error: unknown, intent: PasskeyIntent): string {
  const code = typeof error === "string" ? error : (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const haystack = (String(code ?? "") + " " + message).toLowerCase();
  if (/notallowed|timed out|timeout|abort|cancel|denied|reject|exited|closed/.test(haystack)) {
    return intent === "login"
      ? "Passkey sign-in was cancelled or timed out — no passkey was used. If you have not added a passkey to this account yet, sign in with email or Google above, then add one in Account settings."
      : "Passkey sign-up was cancelled or timed out — nothing was created. Sign up with email or Google above instead, then add a passkey in Account settings.";
  }
  if (/already|exists|duplicate/.test(haystack)) {
    return "That passkey already belongs to an account. Use Log in with passkey instead, or continue with email or Google above.";
  }
  if (/not enabled|disabled|not allowed|invalid_login_method|login method|unsupported|not supported/.test(haystack)) {
    return "Passkeys are not available on this device or browser right now. Continue with email or Google above — you can add a passkey later in Account settings.";
  }
  if (/no.*passkey|not found|credential/.test(haystack)) {
    return "No passkey for this account was found on this device. Sign in with email or Google above, then add a passkey in Account settings.";
  }
  return intent === "login"
    ? "Passkey sign-in did not complete. Continue with email or Google above — no need to keep retrying the passkey."
    : "Passkey sign-up did not complete and nothing was created. Sign up with email or Google above instead.";
}
