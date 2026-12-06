import { db } from "@/db";
import { feedReactions, userFollows } from "@/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  emptyReactionCounts,
  feedKeyOwner,
  isFeedReactionKey,
  type FeedReactionCounts,
  type FeedReactionKey,
} from "@/lib/feed-reaction-types";

export interface ReactionSummary { counts: FeedReactionCounts; mine: FeedReactionKey | null }

/** Counts + the viewer's own reaction for each feed item key. */
export async function getReactionSummaries(keys: string[], viewerId: string): Promise<Map<string, ReactionSummary>> {
  const out = new Map<string, ReactionSummary>();
  const unique = [...new Set(keys)];
  for (const k of unique) out.set(k, { counts: emptyReactionCounts(), mine: null });
  if (unique.length === 0) return out;
  try {
    const rows = await db
      .select({ key: feedReactions.targetKey, userId: feedReactions.userId, reaction: feedReactions.reaction })
      .from(feedReactions)
      .where(inArray(feedReactions.targetKey, unique))
      .all();
    for (const r of rows) {
      const s = out.get(r.key);
      if (!s || !isFeedReactionKey(r.reaction)) continue;
      s.counts[r.reaction as FeedReactionKey] += 1;
      if (r.userId === viewerId) s.mine = r.reaction as FeedReactionKey;
    }
  } catch {
    // Reactions are decoration — never let them break the feed.
  }
  return out;
}

/**
 * Set (or clear, with null) the viewer's reaction on a feed item. Allowed on
 * your own items and on items of people you follow — the same set of people
 * whose items the feed shows you.
 */
export async function setFeedReaction(
  userId: string,
  targetKey: string,
  reaction: FeedReactionKey | null,
): Promise<{ ok: true; summary: ReactionSummary } | { ok: false; error: string; status: number }> {
  const owner = feedKeyOwner(targetKey);
  if (!owner) return { ok: false, error: "Unknown feed item.", status: 400 };
  if (owner !== userId) {
    const follows = await db
      .select({ f: userFollows.followerId })
      .from(userFollows)
      .where(and(eq(userFollows.followerId, userId), eq(userFollows.followedId, owner)))
      .get();
    if (!follows) return { ok: false, error: "You can only react to people you follow.", status: 403 };
  }

  if (reaction === null) {
    await db.delete(feedReactions).where(and(eq(feedReactions.userId, userId), eq(feedReactions.targetKey, targetKey)));
  } else {
    await db
      .insert(feedReactions)
      .values({ userId, targetKey, targetUserId: owner, reaction })
      .onConflictDoUpdate({
        target: [feedReactions.userId, feedReactions.targetKey],
        set: { reaction, updatedAt: sql`datetime('now')` },
      });
  }
  const summary = (await getReactionSummaries([targetKey], userId)).get(targetKey)!;
  return { ok: true, summary };
}
