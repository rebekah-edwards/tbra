import type { Metadata } from "next";
import Link from "next/link";
import {
  cachedLetterCounts,
  DIRECTORY_LETTERS,
  listIndexableBooksByLetter,
  NOINDEX_FOLLOW,
} from "@/lib/seo/indexability";

/** /books/<letter>?page=N — one letter of the A–Z directory (see ../page.tsx). */
const PER_PAGE = 200;
const BASE = "https://thebasedreader.app";

type Params = Promise<{ letter: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

function parse(letterRaw: string, pageRaw: string | string[] | undefined) {
  const letter = decodeURIComponent(letterRaw).toLowerCase();
  const valid = (DIRECTORY_LETTERS as readonly string[]).includes(letter);
  const p = parseInt(Array.isArray(pageRaw) ? pageRaw[0] : pageRaw ?? "1", 10);
  return { letter, valid, page: Number.isFinite(p) && p > 0 ? p : 1 };
}

const labelOf = (l: string) => (l === "0-9" ? "0–9" : l.toUpperCase());

export async function generateMetadata({ params, searchParams }: { params: Params; searchParams: Search }): Promise<Metadata> {
  const [{ letter: raw }, sp] = await Promise.all([params, searchParams]);
  const { letter, valid, page } = parse(raw, sp.page);
  if (!valid) return { title: "Books | tbr*a", robots: NOINDEX_FOLLOW };
  const suffix = page > 1 ? ` (page ${page})` : "";
  return {
    title: `Books Starting With ${labelOf(letter)}${suffix}: Content Warnings & Reviews | tbr*a`,
    description: `Books starting with ${labelOf(letter)} on tbr*a, each with full content ratings and reader reviews.`,
    alternates: { canonical: `${BASE}/books/${letter}${page > 1 ? `?page=${page}` : ""}` },
  };
}

export default async function BooksLetterPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  const [{ letter: raw }, sp] = await Promise.all([params, searchParams]);
  const { letter, valid, page } = parse(raw, sp.page);

  let books: Awaited<ReturnType<typeof listIndexableBooksByLetter>> = [];
  let total = 0;
  if (valid) {
    try {
      const [rows, counts] = await Promise.all([
        listIndexableBooksByLetter(letter, PER_PAGE, (page - 1) * PER_PAGE),
        cachedLetterCounts(),
      ]);
      books = rows;
      total = counts[letter] ?? 0;
    } catch {
      books = [];
    }
  }
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));

  return (
    <div className="space-y-6">
      <div>
        <Link href="/books" className="text-sm text-neon-blue">← All books A–Z</Link>
        <h1 className="mt-2 font-heading text-2xl font-bold text-foreground">
          Books Starting With {valid ? labelOf(letter) : "…"}
          {page > 1 && <span className="text-muted font-normal"> · page {page}</span>}
        </h1>
      </div>

      {/* Letter strip — every letter is one click from every other. */}
      <nav aria-label="Books by letter" className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
        {DIRECTORY_LETTERS.map((l) => (
          <Link key={l} href={`/books/${l}`} className={l === letter ? "font-bold text-foreground" : "text-neon-blue"}>
            {labelOf(l)}
          </Link>
        ))}
      </nav>

      {books.length === 0 ? (
        <p className="text-sm text-muted">No books here yet.</p>
      ) : (
        <ul className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
          {books.map((b) => (
            <li key={b.slug} className="min-w-0">
              <Link href={`/book/${b.slug}`} className="text-[15px] text-neon-blue hover:underline">{b.title}</Link>
              {b.authors && <span className="text-sm text-muted"> by {b.authors}</span>}
            </li>
          ))}
        </ul>
      )}

      {pages > 1 && (
        <nav aria-label="Pages" className="flex flex-wrap items-center gap-2 text-sm">
          {page > 1 && (
            <Link href={`/books/${letter}${page - 1 > 1 ? `?page=${page - 1}` : ""}`} className="text-neon-blue">← Previous</Link>
          )}
          {Array.from({ length: pages }, (_, i) => i + 1).map((n) =>
            n === page ? (
              <span key={n} className="rounded-full bg-surface-alt px-2.5 py-0.5 font-semibold text-foreground">{n}</span>
            ) : (
              <Link key={n} href={`/books/${letter}${n > 1 ? `?page=${n}` : ""}`} className="px-2.5 py-0.5 text-neon-blue">{n}</Link>
            ),
          )}
          {page < pages && (
            <Link href={`/books/${letter}?page=${page + 1}`} className="text-neon-blue">Next →</Link>
          )}
        </nav>
      )}
    </div>
  );
}
