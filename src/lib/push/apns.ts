/**
 * Apple Push Notification service sender (2026-12-05).
 *
 * Token-based auth: an ES256 JWT signed with the APNs key (.p8), reused for
 * up to 50 min (Apple rejects tokens older than an hour and throttles
 * re-minting). Talks HTTP/2 to api.push.apple.com (production: TestFlight +
 * App Store builds) or api.sandbox.push.apple.com (Debug builds).
 *
 * Env: APNS_KEY_ID, APNS_TEAM_ID, APNS_KEY_P8 (the .p8 contents; literal \n
 * allowed), APNS_BUNDLE_ID (default app.tbra.ios). Missing key → every send
 * is a silent no-op, so nothing breaks before the key exists.
 */
import http2 from "node:http2";
import { importPKCS8, SignJWT } from "jose";

export interface ApnsMessage {
  title: string;
  body: string;
  /** In-app route opened on tap, e.g. "tbra://book/<slug>". */
  link?: string | null;
  /** Collapses repeats on the lock screen (same id replaces the old one). */
  collapseId?: string;
}

export type ApnsResult = { ok: true } | { ok: false; status: number; reason: string; deadToken: boolean };

let cachedJwt: { token: string; at: number } | null = null;

export function apnsConfigured(): boolean {
  return !!(process.env.APNS_KEY_ID && process.env.APNS_TEAM_ID && process.env.APNS_KEY_P8);
}

async function providerToken(): Promise<string> {
  if (cachedJwt && Date.now() - cachedJwt.at < 50 * 60 * 1000) return cachedJwt.token;
  const pem = process.env.APNS_KEY_P8!.replace(/\\n/g, "\n");
  const key = await importPKCS8(pem, "ES256");
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: process.env.APNS_KEY_ID! })
    .setIssuer(process.env.APNS_TEAM_ID!)
    .setIssuedAt()
    .sign(key);
  cachedJwt = { token, at: Date.now() };
  return token;
}

/** Send to many tokens over one HTTP/2 session per environment. */
export async function sendApns(
  targets: { token: string; environment: string }[],
  msg: ApnsMessage,
): Promise<Map<string, ApnsResult>> {
  const results = new Map<string, ApnsResult>();
  if (!apnsConfigured() || targets.length === 0) return results;

  const jwt = await providerToken();
  const topic = process.env.APNS_BUNDLE_ID || "app.tbra.ios";
  const payload = JSON.stringify({
    aps: { alert: { title: msg.title, body: msg.body }, sound: "default" },
    ...(msg.link ? { link: msg.link } : {}),
  });

  const byEnv = new Map<string, string[]>();
  for (const t of targets) {
    const env = t.environment === "sandbox" ? "sandbox" : "production";
    byEnv.set(env, [...(byEnv.get(env) ?? []), t.token]);
  }

  for (const [env, tokens] of byEnv) {
    const host = env === "sandbox" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
    const session = http2.connect(host);
    session.on("error", () => {});
    try {
      await Promise.all(
        tokens.map(
          (token) =>
            new Promise<void>((resolve) => {
              const headers: http2.OutgoingHttpHeaders = {
                ":method": "POST",
                ":path": `/3/device/${token}`,
                authorization: `bearer ${jwt}`,
                "apns-topic": topic,
                "apns-push-type": "alert",
                "apns-priority": "10",
              };
              if (msg.collapseId) headers["apns-collapse-id"] = msg.collapseId.slice(0, 64);
              const req = session.request(headers);
              let status = 0;
              let body = "";
              const timer = setTimeout(() => {
                req.close();
                results.set(token, { ok: false, status: 0, reason: "timeout", deadToken: false });
                resolve();
              }, 8000);
              req.on("response", (h) => { status = Number(h[":status"] ?? 0); });
              req.setEncoding("utf8");
              req.on("data", (c) => { body += c; });
              req.on("end", () => {
                clearTimeout(timer);
                if (status === 200) {
                  results.set(token, { ok: true });
                } else {
                  let reason = "";
                  try { reason = JSON.parse(body).reason ?? ""; } catch {}
                  const dead = status === 410 || reason === "BadDeviceToken" || reason === "Unregistered";
                  results.set(token, { ok: false, status, reason, deadToken: dead });
                }
                resolve();
              });
              req.on("error", () => {
                clearTimeout(timer);
                results.set(token, { ok: false, status: 0, reason: "stream-error", deadToken: false });
                resolve();
              });
              req.end(payload);
            }),
        ),
      );
    } finally {
      session.close();
    }
  }
  return results;
}
