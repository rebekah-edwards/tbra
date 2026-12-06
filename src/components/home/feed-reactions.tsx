"use client";

import { useState } from "react";
import {
  FEED_REACTIONS,
  type FeedReactionCounts,
  type FeedReactionKey,
} from "@/lib/feed-reaction-types";

/**
 * Reactions on a Home friend-feed item (2026-12-05): ❤️ 😮 👀 👏, one per
 * reader per item, tapback style — tap yours again to take it back, tap
 * another to switch. Shows the reactions an item already has (with counts)
 * plus an add button; the add button swaps the row for the four choices
 * in place (cards clip overflow, so no popover).
 *
 * Sits above the card's stretched link (relative z-20), like PersonLink.
 */
export function FeedReactions({
  targetKey,
  initialCounts,
  initialMine,
  compact = false,
}: {
  targetKey: string;
  initialCounts: FeedReactionCounts;
  initialMine: FeedReactionKey | null;
  compact?: boolean;
}) {
  const [counts, setCounts] = useState(initialCounts);
  const [mine, setMine] = useState(initialMine);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);

  const choose = async (key: FeedReactionKey) => {
    if (busy) return;
    const next = mine === key ? null : key;
    const prev = { counts, mine };
    // Optimistic: move the viewer's one reaction.
    const c = { ...counts };
    if (mine) c[mine] = Math.max(0, c[mine] - 1);
    if (next) c[next] += 1;
    setCounts(c);
    setMine(next);
    setPicking(false);
    setBusy(true);
    try {
      const res = await fetch("/api/v1/feed-reactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetKey, reaction: next }),
      });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { counts: FeedReactionCounts; mine: FeedReactionKey | null };
      setCounts(data.counts);
      setMine(data.mine);
    } catch {
      setCounts(prev.counts);
      setMine(prev.mine);
    } finally {
      setBusy(false);
    }
  };

  const stop = (e: React.MouseEvent) => {
    // The card behind is one big link — keep reaction taps from opening it.
    e.preventDefault();
    e.stopPropagation();
  };

  // Compact = the 116px home-rail tiles: four 22px choices must fit in ~100px.
  const size = compact ? "h-[22px] min-w-[22px] px-0.5 text-[11px]" : "h-7 min-w-7 px-1.5 text-[13px]";
  const present = FEED_REACTIONS.filter((r) => counts[r.key] > 0);

  return (
    <div className={`relative z-20 flex flex-wrap items-center ${compact ? "gap-0.5" : "gap-1"}`} onClick={stop}>
      {picking ? (
        <>
          {FEED_REACTIONS.map((r) => (
            <button
              key={r.key}
              type="button"
              onClick={() => choose(r.key)}
              aria-label={r.label}
              aria-pressed={mine === r.key}
              className={`${size} inline-flex items-center justify-center rounded-full transition-transform hover:scale-110 ${
                mine === r.key ? "bg-accent/20 ring-1 ring-accent/60" : "bg-surface-alt/80"
              }`}
            >
              {r.glyph}
            </button>
          ))}
          {!compact && <button
            type="button"
            onClick={() => setPicking(false)}
            aria-label="Close reactions"
            className={`${size} inline-flex items-center justify-center rounded-full text-muted hover:text-foreground`}
          >
            ×
          </button>}
        </>
      ) : (
        <>
          {present.map((r) => (
            <button
              key={r.key}
              type="button"
              onClick={() => choose(r.key)}
              aria-label={`${r.label}: ${counts[r.key]}${mine === r.key ? " (yours — tap to remove)" : ""}`}
              aria-pressed={mine === r.key}
              className={`${size} inline-flex items-center gap-0.5 rounded-full ${
                mine === r.key ? "bg-accent/20 ring-1 ring-accent/60" : "bg-surface-alt/80"
              }`}
            >
              <span>{r.glyph}</span>
              <span className="text-[10px] font-semibold text-foreground/80">{counts[r.key]}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPicking(true)}
            aria-label="Add a reaction"
            className={`${size} inline-flex items-center justify-center rounded-full bg-surface-alt/80 text-muted hover:text-foreground`}
          >
            {/* smile-plus line icon */}
            <svg viewBox="0 0 24 24" className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M22 11v1a10 10 0 1 1-9-10" />
              <path d="M8 14s1.5 2 4 2 4-2 4-2" />
              <line x1="9" y1="9" x2="9.01" y2="9" />
              <line x1="15" y1="9" x2="15.01" y2="9" />
              <path d="M16 5h6" />
              <path d="M19 2v6" />
            </svg>
          </button>
        </>
      )}
    </div>
  );
}
