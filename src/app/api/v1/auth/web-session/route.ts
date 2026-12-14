import { NextResponse } from "next/server";
import { decodeJwt } from "jose";
import { verifySessionToken, setSessionCookie, createSession } from "@/lib/auth";

/**
 * GET /api/v1/auth/web-session?token=<jwt>&next=<relative path>
 *
 * Bridge for the native app's in-app webviews (Admin, cover picker): turns
 * the app's bearer token into the web session cookie SERVER-SIDE, then
 * redirects to `next`. Client-side cookie injection via WKHTTPCookieStore
 * proved unreliable when the host is a raw IP (the phone reaches the dev
 * server over Tailscale), which left the webview signed out — the server's
 * own Set-Cookie always sticks.
 *
 * The token is the same jose JWT the cookie carries, and it already travels
 * to this server in headers on every API call; `next` is constrained to
 * relative paths to prevent open redirects.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";
  const next = url.searchParams.get("next") ?? "/";

  const user = await verifySessionToken(token);
  if (!user) {
    return NextResponse.json({ error: "Invalid session token." }, { status: 401 });
  }

  // Relative-path-only redirect target ("/x" but not "//host/x").
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/";

  // Mint a normal-length web session. The incoming token is the app's
  // 1-hour access JWT; putting it in the 60-day cookie signed the webview out
  // after an hour, and the middleware can't renew an expired JWT.
  const verified = decodeJwt(token).verified !== false;
  const webToken = await createSession(user.userId, user.email, verified);
  await setSessionCookie(webToken);
  // Redirect to the host THE CLIENT called, not url.origin — behind the dev
  // proxy url.origin is always localhost:3000, which sent the phone's
  // webview (reaching us via the Tailscale IP) to its own localhost: an
  // eternal black screen (found 2026-07-12).
  const host = req.headers.get("host") ?? url.host;
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return NextResponse.redirect(`${proto}://${host}${safeNext}`);
}
