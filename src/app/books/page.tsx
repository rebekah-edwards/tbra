import type { Metadata } from "next";
import Link from "next/link";
import { cachedLetterCounts, DIRECTORY_LETTERS } from "@/lib/seo/indexability";

/**
 * /books — every indexable book, A–Z (2026-12-05). A plain, server-rendered
 * crawl path into the SEO core set: Google had found almost no page linking
 * to book pages. Linked from the site footer and Browse.
 */
export const metadata: Metadata = {
  title: "All Books A–Z: Content Warnings & Reviews | tbr*a",
  description: "Every book on tbr*a with full content ratings, A to Z. Know what's in a book before you read it.",
  alternates: { canonical: "https://thebasedreader.app/books" },
};

// Rendered per request, not at build time. Prerendering ran the letter-count
// query against the production database during `next build`, and on
// 2026-12-14 it passed Next's 60 s page limit three times and failed the
// production build. cachedLetterCounts (unstable_cache) still keeps the counts
// for an hour, so this is one query per hour, not one per visit.
export const dynamic = "force-dynamic";

export default async function BooksIndexPage() {
  let counts: Record<string, number> = {};
  try {
    counts = await cachedLetterCounts();
  } catch {
    counts = {};
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold text-foreground">All Books A–Z</h1>
        <p className="mt-1 text-sm text-muted">
          {total > 0 ? `${total.toLocaleString()} books with full content ratings and reader reviews.` : "Books with full content ratings and reader reviews."}
        </p>
      </div>
      <nav aria-label="Books by letter" className="grid grid-cols-4 gap-2 sm:grid-cols-7">
        {DIRECTORY_LETTERS.map((l) => {
          const n = counts[l] ?? 0;
          const label = l === "0-9" ? "0–9" : l.toUpperCase();
          return n > 0 ? (
            <Link
              key={l}
              href={`/books/${l}`}
              className="rounded-xl border border-foreground/10 bg-surface/70 px-3 py-3 text-center transition-colors hover:border-foreground/25"
            >
              <span className="block font-heading text-lg font-bold text-neon-blue">{label}</span>
              <span className="block text-[11px] text-muted">{n.toLocaleString()}</span>
            </Link>
          ) : (
            <span key={l} className="rounded-xl border border-foreground/5 px-3 py-3 text-center text-muted/50">
              <span className="block font-heading text-lg font-bold">{label}</span>
              <span className="block text-[11px]">0</span>
            </span>
          );
        })}
      </nav>
    </div>
  );
}
