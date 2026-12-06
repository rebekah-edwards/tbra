import { db } from "@/db";
import { books, feedReactions, userFollows, users } from "@/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { notifyUser } from "@/lib/push/notify";
import {
  FEED_REACTIONS,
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
): Promise<{ ok: true; summary: ReactionSummary; notify: (() => Promise<void>) | null } | { ok: false; error: string; status: number }> {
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

  const before = await db
    .select({ reaction: feedReactions.reaction })
    .from(feedReactions)
    .where(and(eq(feedReactions.userId, userId), eq(feedReactions.targetKey, targetKey)))
    .get();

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
  // Tell the owner only about a FIRST reaction from this reader — switching
  // or removing one stays quiet — and never about reacting to yourself.
  const notify = reaction && !before && owner !== userId
    ? () => notifyReactionOwner(userId, owner, targetKey, reaction)
    : null;
  return { ok: true, summary, notify };
}

const ITEM_PHRASE: Record<string, string> = {
  review: "your review of",
  rating: "your rating of",
  completed: "you finishing",
  currently_reading: "your progress in",
  tbr: "you adding",
};

async function notifyReactionOwner(reactorId: string, ownerId: string, targetKey: string, reaction: FeedReactionKey) {
  try {
    const [type, , bookId] = targetKey.split(":");
    const [reactor, book] = await Promise.all([
      db.select({ displayName: users.displayName, username: users.username }).from(users).where(eq(users.id, reactorId)).get(),
      db.select({ title: books.title, slug: books.slug }).from(books).where(eq(books.id, bookId)).get(),
    ]);
    if (!book) return;
    const who = reactor?.displayName || (reactor?.username ? `@${reactor.username}` : "A friend");
    const glyph = FEED_REACTIONS.find((r) => r.key === reaction)?.glyph ?? "";
    const tail = type === "tbr" ? ` to your TBR` : "";
    await notifyUser({
      userId: ownerId,
      type: "feed_reaction",
      title: `${who} reacted ${glyph}`,
      message: `${who} reacted ${glyph} to ${ITEM_PHRASE[type] ?? "your post about"} ${book.title}${tail}.`,
      linkUrl: `/book/${book.slug ?? bookId}`,
      collapseId: `reaction:${targetKey}`,
      pref: "pushReactions",
    });
  } catch (err) {
    console.error("[feed-reactions] notify failed", err);
  }
}
