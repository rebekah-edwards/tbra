import { getApiUser } from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/api/http";
import { db } from "@/db";
import { pushDevices } from "@/db/schema";
import { and, eq, sql } from "drizzle-orm";

/**
 * POST   /api/v1/push/register { token, environment }  — save this device
 * DELETE /api/v1/push/register { token }               — forget it (sign-out)
 * environment: "sandbox" (Debug build) | "production" (TestFlight/App Store).
 * A token moves to whoever registers it last (shared device, new sign-in).
 */
export async function POST(req: Request) {
  const user = await getApiUser(req);
  if (!user) return jsonError("Unauthorized.", 401);
  let body: { token?: unknown; environment?: unknown };
  try { body = await req.json(); } catch { return jsonError("Invalid JSON.", 400); }
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!/^[0-9a-fA-F]{32,200}$/.test(token)) return jsonError("Invalid device token.", 400);
  const environment = body.environment === "sandbox" ? "sandbox" : "production";

  await db
    .insert(pushDevices)
    .values({ token, userId: user.userId, platform: "ios", environment })
    .onConflictDoUpdate({
      target: pushDevices.token,
      set: { userId: user.userId, environment, updatedAt: sql`datetime('now')` },
    });
  return jsonOk();
}

export async function DELETE(req: Request) {
  const user = await getApiUser(req);
  if (!user) return jsonError("Unauthorized.", 401);
  let body: { token?: unknown };
  try { body = await req.json(); } catch { return jsonError("Invalid JSON.", 400); }
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!token) return jsonError("token required.", 400);
  await db.delete(pushDevices).where(and(eq(pushDevices.token, token), eq(pushDevices.userId, user.userId)));
  return jsonOk();
}
