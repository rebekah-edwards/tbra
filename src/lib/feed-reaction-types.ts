/**
 * Home friend-feed reactions (2026-12-05). Shared by server + client; the iOS
 * twin is `FeedReaction` in native-ios/Models.swift — keep the order and keys
 * in step. One reaction per reader per item (tapback style).
 */
export const FEED_REACTIONS = [
  { key: "heart", glyph: "❤️", label: "Love" },
  { key: "shocked", glyph: "😮", label: "Shocked" },
  { key: "eyes", glyph: "👀", label: "Eyes on it" },
  { key: "clap", glyph: "👏", label: "Applause" },
] as const;

export type FeedReactionKey = (typeof FEED_REACTIONS)[number]["key"];
export type FeedReactionCounts = Record<FeedReactionKey, number>;

export const isFeedReactionKey = (v: unknown): v is FeedReactionKey =>
  typeof v === "string" && FEED_REACTIONS.some((r) => r.key === v);

export const emptyReactionCounts = (): FeedReactionCounts => ({ heart: 0, shocked: 0, eyes: 0, clap: 0 });

/** Stable id for a feed item: "<type>:<ownerId>:<bookId>". */
export const feedItemKey = (type: string, ownerId: string, bookId: string) => `${type}:${ownerId}:${bookId}`;

/** Owner id out of a feed item key, or null when it isn't one. */
export function feedKeyOwner(key: string): string | null {
  const parts = key.split(":");
  if (parts.length !== 3 || !parts[1]) return null;
  if (!["completed", "review", "rating", "currently_reading", "tbr"].includes(parts[0])) return null;
  return parts[1];
}
