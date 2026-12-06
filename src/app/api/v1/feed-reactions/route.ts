import { after } from "next/server";
import { getApiUser } from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/api/http";
import { setFeedReaction } from "@/lib/queries/feed-reactions";
import { isFeedReactionKey } from "@/lib/feed-reaction-types";

/**
 * POST /api/v1/feed-reactions { targetKey, reaction }
 * reaction ∈ heart | shocked | eyes | clap, or null to remove yours.
 * Responds { ok, counts, mine }. Used by iOS (bearer) and the web (cookie).
 */
export async function POST(req: Request) {
  const user = await getApiUser(req);
  if (!user) return jsonError("Unauthorized.", 401);

  let body: { targetKey?: unknown; reaction?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonError("Invalid JSON.", 400);
  }
  const targetKey = typeof body.targetKey === "string" ? body.targetKey.slice(0, 200) : "";
  const reaction = body.reaction === null ? null : isFeedReactionKey(body.reaction) ? body.reaction : undefined;
  if (!targetKey || reaction === undefined) return jsonError("targetKey and a valid reaction are required.", 400);

  const res = await setFeedReaction(user.userId, targetKey, reaction);
  if (!res.ok) return jsonError(res.error, res.status);
  // Bell row + push to the item's owner, after the response goes out.
  if (res.notify) after(res.notify);
  return jsonOk({ counts: res.summary.counts, mine: res.summary.mine });
}
