/**
 * compare-rating-research.ts — A/B check for the content-ratings research step.
 *
 * For each book id given, runs Grok content analysis twice WITHOUT writing
 * anything to the database:
 *   A) the pre-2026-12-18 research: 4 Brave queries, headline snippet only
 *   B) the current research: genre-aware 3rd query + Brave extra_snippets
 * and prints how many of the 12 categories came back "no evidence found".
 *
 * Costs per book: 5 Brave calls (the 4 shared queries + the old 3rd query) and
 * 2 Grok calls. Brave calls go through braveSearch(), so they count against the
 * shared daily/monthly budget like any other enrichment.
 *
 *   npx tsx scripts/compare-rating-research.ts <bookId> [<bookId> ...]
 *   IDS_FILE=path/to/ids.txt npx tsx scripts/compare-rating-research.ts
 */
import { config } from "dotenv";
config({ path: ".env.local" });

import { readFileSync } from "fs";
import Database from "better-sqlite3";
import { braveSearch } from "../src/lib/enrichment/search";
import { analyzeBookContent } from "../src/lib/enrichment/analyze";
import type { BraveResult, BookContext } from "../src/lib/enrichment/types";

const NO_EVIDENCE = /no evidence found|no information found/i;

function countNoEvidence(ratings: { notes?: string | null }[] | undefined): number {
  return (ratings ?? []).filter((r) => NO_EVIDENCE.test(r.notes ?? "")).length;
}

(async () => {
  const ids = process.env.IDS_FILE
    ? readFileSync(process.env.IDS_FILE, "utf8").split(/\s+/).filter(Boolean)
    : process.argv.slice(2);
  if (ids.length === 0) {
    console.error("Give book ids as arguments or IDS_FILE=…");
    process.exit(1);
  }
  const local = new Database("data/tbra.db", { readonly: true });
  const totals = { a: 0, b: 0, stored: 0, n: 0 };

  for (const id of ids) {
    const book = local.prepare("SELECT id, title, description, is_fiction FROM books WHERE id = ?").get(id) as
      | { id: string; title: string; description: string | null; is_fiction: number | null }
      | undefined;
    if (!book) { console.log(`skip ${id}: not in local db`); continue; }
    const authors = (local.prepare(
      "SELECT a.name FROM book_authors ba JOIN authors a ON a.id = ba.author_id WHERE ba.book_id = ?",
    ).all(id) as { name: string }[]).map((r) => r.name);
    const genres = (local.prepare(
      "SELECT g.name FROM book_genres bg JOIN genres g ON g.id = bg.genre_id WHERE bg.book_id = ?",
    ).all(id) as { name: string }[]).map((r) => r.name);
    const stored = (local.prepare(
      "SELECT notes FROM book_category_ratings WHERE book_id = ?",
    ).all(id) as { notes: string | null }[]);

    const searchName = `"${book.title}" ${authors.join(" ")}`;
    const genreText = `${genres.join(" ")} ${book.title}`.toLowerCase();
    const isRomance = /romance|romantasy|new adult|erotic|love stor/.test(genreText);

    const [warn, review, oldThird, parent] = await Promise.all([
      braveSearch(`${searchName} content warnings trigger warnings`, 8),
      braveSearch(`${searchName} book review content themes`, 8),
      braveSearch(`${searchName} book series reading order synopsis Goodreads`, 6),
      braveSearch(`${searchName} parent guide mature content sexual violence`, 5),
    ]);
    const newThird = isRomance
      ? await braveSearch(`${searchName} spice level tropes content warnings`, 6)
      : oldThird;

    const strip = (rs: BraveResult[]) => rs.map(({ title, url, description }) => ({ title, url, description }));
    const base = {
      title: book.title,
      authors,
      description: book.description,
      genres,
      isFiction: book.is_fiction !== 0,
    };
    const ctxA: BookContext = { ...base, searchResults: strip([...warn, ...review, ...oldThird, ...parent]) };
    const ctxB: BookContext = { ...base, searchResults: [...warn, ...review, ...newThird, ...parent] };

    let ra, rb;
    try {
      [ra, rb] = await Promise.all([analyzeBookContent(ctxA), analyzeBookContent(ctxB)]);
    } catch (err) {
      console.log(`${book.title.slice(0, 45).padEnd(45)} analysis failed: ${(err as Error).message.slice(0, 80)}`);
      continue;
    }
    const a = countNoEvidence(ra.ratings as { notes?: string | null }[]);
    const b = countNoEvidence(rb.ratings as { notes?: string | null }[]);
    const s = countNoEvidence(stored);
    totals.a += a; totals.b += b; totals.stored += s; totals.n++;
    console.log(`${book.title.slice(0, 45).padEnd(45)} stored ${String(s).padStart(2)}  old ${String(a).padStart(2)}  new ${String(b).padStart(2)}${isRomance ? "  (romance query)" : ""}`);
  }
  if (totals.n) {
    console.log(
      `\nAverage "no evidence" of 12 over ${totals.n} books — stored ${(totals.stored / totals.n).toFixed(1)}, ` +
        `old research ${(totals.a / totals.n).toFixed(1)}, new research ${(totals.b / totals.n).toFixed(1)}`,
    );
  }
  process.exit(0);
})();
