import { SignJWT, importPKCS8 } from "jose";

/**
 * Sign in with Apple token revocation, required by App Review guideline
 * 5.1.1(v) when a reader who signed in with Apple deletes their account.
 *
 * The app re-runs Sign in with Apple at deletion time and sends the fresh
 * one-time `authorizationCode`. We exchange it for a refresh token and
 * revoke that, which ends tbr*a's link to the reader's Apple ID (it also
 * disappears from Settings > Apple Account > Sign in with Apple).
 *
 * Needs a Sign in with Apple key from the Apple Developer account:
 *   APPLE_TEAM_ID          e.g. E5ZFZ263ET
 *   APPLE_SIWA_KEY_ID      the key's 10-character id
 *   APPLE_SIWA_PRIVATE_KEY the .p8 contents (PEM; literal "\n" is accepted)
 * Without them this returns "not-configured" and deletion still goes ahead.
 */

const CLIENT_ID = "app.tbra.ios";
const APPLE = "https://appleid.apple.com";

export type AppleRevokeResult = "revoked" | "not-configured" | "failed";

async function clientSecret(): Promise<string | null> {
  const teamId = process.env.APPLE_TEAM_ID?.trim();
  const keyId = process.env.APPLE_SIWA_KEY_ID?.trim();
  const pem = process.env.APPLE_SIWA_PRIVATE_KEY?.replace(/\\n/g, "\n").trim();
  if (!teamId || !keyId || !pem) return null;
  const key = await importPKCS8(pem, "ES256");
  return new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: keyId })
    .setIssuer(teamId)
    .setSubject(CLIENT_ID)
    .setAudience(APPLE)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(key);
}

async function postForm(path: string, form: Record<string, string>): Promise<Response> {
  return fetch(APPLE + path, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(10_000),
  });
}

export async function revokeAppleAuthorization(authorizationCode: string): Promise<AppleRevokeResult> {
  let secret: string | null;
  try {
    secret = await clientSecret();
  } catch (err) {
    console.error("[apple-revoke] could not build client secret", err);
    return "failed";
  }
  if (!secret) return "not-configured";

  try {
    const tokenRes = await postForm("/auth/token", {
      client_id: CLIENT_ID,
      client_secret: secret,
      code: authorizationCode,
      grant_type: "authorization_code",
    });
    if (!tokenRes.ok) {
      console.error("[apple-revoke] token exchange failed", tokenRes.status, await tokenRes.text());
      return "failed";
    }
    const tokens = (await tokenRes.json()) as { refresh_token?: string; access_token?: string };
    const token = tokens.refresh_token ?? tokens.access_token;
    if (!token) return "failed";

    const revokeRes = await postForm("/auth/revoke", {
      client_id: CLIENT_ID,
      client_secret: secret,
      token,
      token_type_hint: tokens.refresh_token ? "refresh_token" : "access_token",
    });
    if (!revokeRes.ok) {
      console.error("[apple-revoke] revoke failed", revokeRes.status, await revokeRes.text());
      return "failed";
    }
    return "revoked";
  } catch (err) {
    console.error("[apple-revoke] request error", err);
    return "failed";
  }
}
