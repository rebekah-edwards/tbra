import { getApiUser } from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/api/http";
import { db } from "@/db";
import { wrappedViews } from "@/db/schema";
import { sql } from "drizzle-orm";
import { WRAPPED_YEAR } from "@/lib/queries/wrapped";

/** POST /api/v1/wrapped/seen { year } — the reader opened their Wrapped. */
export async function POST(req: Request) {
  const user = await getApiUser(req);
  if (!user) return jsonError("Unauthorized.", 401);
  let year = WRAPPED_YEAR;
  try {
    const body = await req.json();
    if (Number.isInteger(body?.year)) year = body.year;
  } catch { /* default year */ }
  await db
    .insert(wrappedViews)
    .values({ userId: user.userId, year })
    .onConflictDoUpdate({ target: [wrappedViews.userId, wrappedViews.year], set: { updatedAt: sql`datetime('now')` } });
  return jsonOk();
}
