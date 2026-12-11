/**
 * Refresh-token rotation for the native app's "never log out" experience.
 *
 * The access token (a short-lived JWT, see NATIVE_ACCESS_DURATION) is what the
 * app sends on every request. When it expires, the app posts its refresh token
 * to /api/v1/auth/refresh to get a fresh access token + a NEW refresh token.
 *
 * Security properties:
 * - Only the SHA-256 hash of each refresh token is stored. The raw token is a
 *   256-bit random string handed to the client once; a DB leak can't be
 *   replayed.
 * - Rotation on use: presenting a refresh token revokes it and issues a new
 *   one, so a stolen token is usable at most once before the legitimate client
 *   invalidates it.
 * - Server-side revocation: logout (and "log out everywhere") flip revokedAt,
 *   which stateless JWTs can't offer on their own.
 */
import crypto from "node:crypto";
import { eq, and, isNull } from "drizzle-orm";
import { db } from "@/db";
import { authRefreshTokens } from "@/db/schema";

export const REFRESH_TOKEN_TTL_DAYS = 60;

function sha256(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function generateRawToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/**
 * Mint a new refresh token for a user; returns the raw token (store the hash).
 * `createdAt` is set explicitly when the token replaces another one, so the
 * successor can be found from its predecessor's `revokedAt` (see below).
 */
export async function issueRefreshToken(userId: string, createdAt?: string): Promise<string> {
  const raw = generateRawToken();
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 86_400_000).toISOString();
  await db.insert(authRefreshTokens).values({
    userId,
    tokenHash: sha256(raw),
    expiresAt,
    ...(createdAt ? { createdAt } : {}),
  });
  return raw;
}

/**
 * How long after a rotation the client may still present the old token, as
 * long as it never received (or never used) what replaced it.
 */
const LOST_RESPONSE_GRACE_MS = 7 * 86_400_000;
const MAX_CHAIN = 20;

type RefreshRow = typeof authRefreshTokens.$inferSelect;

/**
 * An ISO timestamp with three random sub-millisecond digits, so two rotations
 * in the same millisecond never share a link value. Still parses with Date.
 */
function linkTimestamp(): string {
  const extra = crypto.randomInt(0, 1000).toString().padStart(3, "0");
  return new Date().toISOString().replace("Z", `${extra}Z`);
}

/**
 * Replacement links, recorded with no schema change:
 * - A token replaced by a rotation gets revokedAt = T, and its successor gets
 *   createdAt = T (same ISO string). Login-issued tokens use SQLite's
 *   datetime('now') format, so they never match an ISO revokedAt by accident.
 * - A normal rotation (the client used the token) also sets lastUsedAt = T.
 * - A token retired by the lost-response path below gets revokedAt = T and
 *   lastUsedAt left NULL: it was issued but the client never presented it.
 * - Logout sets revokedAt only and creates no successor.
 */
async function findSuccessor(row: RefreshRow): Promise<RefreshRow | undefined> {
  if (!row.revokedAt) return undefined;
  return db
    .select()
    .from(authRefreshTokens)
    .where(and(
      eq(authRefreshTokens.userId, row.userId),
      eq(authRefreshTokens.createdAt, row.revokedAt),
    ))
    .get();
}

/**
 * Lost-response recovery. On a weak connection the server can rotate a token
 * and the response never reaches the phone, so the app still holds the old
 * (now revoked) token and the next refresh signed the user out. Accept the old
 * token if every token issued after it was never used by the client and the
 * newest one is still active. If any later token WAS used, the old token is a
 * replay, and it is refused as before.
 * Returns the active tail token to retire, or null to refuse.
 */
async function findUnclaimedTail(presented: RefreshRow): Promise<RefreshRow | null> {
  if (!presented.revokedAt) return null;
  if (Date.now() - new Date(presented.revokedAt).getTime() > LOST_RESPONSE_GRACE_MS) return null;

  let cur = presented;
  for (let i = 0; i < MAX_CHAIN; i++) {
    const next = await findSuccessor(cur);
    if (!next) return null; // logout, or a pre-fix rotation with no link
    if (!next.revokedAt) {
      // The active tail: usable only if the client has never presented it.
      if (next.lastUsedAt) return null;
      if (new Date(next.expiresAt).getTime() < Date.now()) return null;
      return next;
    }
    // A later token that was revoked: fine only if it was retired by this
    // path (never used). Used by the client, or logged out → refuse.
    if (next.lastUsedAt) return null;
    if (!(await findSuccessor(next))) return null;
    cur = next;
  }
  return null;
}

/**
 * Validate a presented refresh token and rotate it: the old token is revoked
 * and a new one issued. Returns { userId, refreshToken } on success, or null if
 * the token is unknown, revoked (logout or replay), or expired.
 */
export async function rotateRefreshToken(
  raw: string,
): Promise<{ userId: string; refreshToken: string } | null> {
  const row = await db
    .select()
    .from(authRefreshTokens)
    .where(eq(authRefreshTokens.tokenHash, sha256(raw)))
    .get();

  if (!row) return null;
  if (new Date(row.expiresAt).getTime() < Date.now()) return null;

  const now = linkTimestamp();

  if (row.revokedAt) {
    const tail = await findUnclaimedTail(row);
    if (!tail) return null;
    // Retire the token the client never received; lastUsedAt stays NULL.
    await db
      .update(authRefreshTokens)
      .set({ revokedAt: now })
      .where(and(eq(authRefreshTokens.id, tail.id), isNull(authRefreshTokens.revokedAt)));
    const refreshToken = await issueRefreshToken(row.userId, now);
    return { userId: row.userId, refreshToken };
  }

  await db
    .update(authRefreshTokens)
    .set({ revokedAt: now, lastUsedAt: now })
    .where(eq(authRefreshTokens.id, row.id));

  const refreshToken = await issueRefreshToken(row.userId, now);
  return { userId: row.userId, refreshToken };
}

/** Revoke a single refresh token (logout on one device). Idempotent. */
export async function revokeRefreshToken(raw: string): Promise<void> {
  await db
    .update(authRefreshTokens)
    .set({ revokedAt: new Date().toISOString() })
    .where(and(eq(authRefreshTokens.tokenHash, sha256(raw)), isNull(authRefreshTokens.revokedAt)));
}

/** Revoke every active refresh token for a user ("log out everywhere"). */
export async function revokeAllForUser(userId: string): Promise<void> {
  await db
    .update(authRefreshTokens)
    .set({ revokedAt: new Date().toISOString() })
    .where(and(eq(authRefreshTokens.userId, userId), isNull(authRefreshTokens.revokedAt)));
}
