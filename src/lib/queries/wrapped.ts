/**
 * tbr*a Wrapped (2026-12-05): a reader's year in books, as story slides.
 *
 * Every number comes from the same queries the Stats page uses (year-reads.ts
 * is THE re-read-aware count), so Wrapped never disagrees with Stats. A slide
 * is included only when the reader has enough data for it to say something —
 * most sessions carry no format, few readers log moods — so every reader
 * gets a different-length story.
 *
 * Images: /api/share/wrapped?year=&slide= renders each slide (9:16) and the
 * 4:5 summary card from this same payload.
 */
import { db } from "@/db";
import { sql } from "drizzle-orm";
import { getYearReads } from "./year-reads";
import { getCompletedBooksByMonth, getGenreBreakdown, getMinutesListened, getMostReadAuthors, getPageStats } from "./stats-detailed";
import { getReadingStreak } from "./reading-streak";
import { getReadingGoal } from "./reading-goals";
import { parseFormats } from "@/lib/reading-formats";

/** Wrapped opens for everyone Dec 7 through Dec 31 (UTC dates). */
export const WRAPPED_YEAR = 2026;
export const WRAPPED_START = "2026-12-07";
export const WRAPPED_END = "2026-12-31";

export function wrappedOpen(now = new Date()): boolean {
  const d = now.toISOString().slice(0, 10);
  return d >= WRAPPED_START && d <= WRAPPED_END;
}

export interface WrappedBook { id: string; title: string; slug: string | null; cover: string | null; authors: string | null }

export interface WrappedData {
  year: number;
  user: { displayName: string | null; username: string | null };
  /** Ordered slide keys this reader gets (see SLIDE_LABELS). */
  slides: WrappedSlide[];
  numbers: { books: number; pages: number; audioHours: number; goalTarget: number | null; goalPct: number | null };
  readerType: { title: string; blurb: string };
  content: { highlights: string[]; mostIntense: (WrappedBook & { label: string }) | null } | null;
  genres: { top: { genre: string; count: number }[]; topAuthor: { author: string; count: number } | null } | null;
  fiveStar: (WrappedBook & { rating: number })[];
  records: {
    longest: (WrappedBook & { pages: number }) | null;
    shortest: (WrappedBook & { pages: number }) | null;
    fastest: (WrappedBook & { pagesPerDay: number; days: number }) | null;
    longestStreak: number;
  };
  months: { counts: number[]; busiest: { month: string; count: number } | null };
  formats: { print: number; ebook: number; audiobook: number } | null;
  moods: { top: { mood: string; emoji: string; label: string; count: number }[]; pace: string | null } | null;
  /** Up to 12 covers from the year, newest finish first (intro/outro art). */
  covers: string[];
}

export type WrappedSlide = "intro" | "numbers" | "type" | "content" | "genres" | "fivestar" | "records" | "months" | "formats" | "moods" | "outro";

export const SLIDE_LABELS: Record<WrappedSlide, string> = {
  intro: "Your year",
  numbers: "By the numbers",
  type: "Reader type",
  content: "What's inside",
  genres: "Genres",
  fivestar: "5-star shelf",
  records: "Records",
  months: "Busiest month",
  formats: "How you read",
  moods: "Moods",
  outro: "That's a wrap",
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const MOODS: Record<string, { emoji: string; label: string }> = {
  excited: { emoji: "🔥", label: "Excited" },
  tense: { emoji: "😰", label: "Tense" },
  emotional: { emoji: "😢", label: "Emotional" },
  bored: { emoji: "😴", label: "Bored" },
  relaxed: { emoji: "😌", label: "Relaxed" },
  curious: { emoji: "🤔", label: "Curious" },
  confused: { emoji: "😵", label: "Confused" },
  nostalgic: { emoji: "🥹", label: "Nostalgic" },
};
const PACES: Record<string, string> = { slow: "Slow", steady: "Steady", fast: "Fast", flying: "Flying" };

/** Content categories that make a "how clean was your year" line — never
 *  representation/religion/politics, which aren't "content to avoid". */
const CLEAN_LINES: Record<string, string> = {
  profanity_language: "profanity",
  romance_sex: "sexual content",
  violence_gore: "violence or gore",
  substance_use: "substance use",
  occult_demonology: "occult content",
};
/** Categories that count toward "most intense read". */
const INTENSE_KEYS = ["violence_gore", "abuse_suffering", "self_harm_suicide", "profanity_language", "substance_use", "romance_sex", "occult_demonology"];
const CATEGORY_NAMES: Record<string, string> = {
  magic_witchcraft: "Magic & witchcraft",
  violence_gore: "Violence & gore",
  profanity_language: "Profanity",
  romance_sex: "Sexual content",
  substance_use: "Substance use",
  abuse_suffering: "Abuse & suffering",
  occult_demonology: "Occult / demonology",
  self_harm_suicide: "Self-harm / suicide",
};
/** "Showed up the most" candidates. Abuse & suffering and self-harm are left
 *  out: they're rated broadly (any grief or death counts) and read badly as
 *  a year headline. */
const PRESENT_KEYS = ["magic_witchcraft", "violence_gore", "profanity_language", "romance_sex", "substance_use", "occult_demonology"];

/** Reader-type nouns by top genre. Falls back to "Book Wanderer". */
const TYPE_NOUN: Record<string, string> = {
  Fantasy: "Realm Walker",
  "Sci-Fi": "Star Chaser",
  LitRPG: "Level Grinder",
  Romance: "Hopeless Romantic",
  Mystery: "Sleuth",
  Thriller: "Thrill Seeker",
  Suspense: "Thrill Seeker",
  Crime: "Sleuth",
  "Crime Fiction": "Sleuth",
  Horror: "Night Owl",
  "Historical Fiction": "Time Traveler",
  "Literary Fiction": "Deep Diver",
  "Contemporary Fiction": "People Watcher",
  Dystopian: "Rebel",
  "Christian Fiction": "Faithful Reader",
  "Christian Nonfiction": "Faithful Reader",
  "Christian Living": "Faithful Reader",
  Christianity: "Faithful Reader",
  Biography: "Life Collector",
  Memoir: "Life Collector",
  Autobiography: "Life Collector",
  History: "Archivist",
  "Self-Help": "Growth Seeker",
  "Action/Adventure": "Adventurer",
  Adventure: "Adventurer",
  Classics: "Classicist",
  Humor: "Joy Finder",
};

type Row = Record<string, unknown>;
const all = async (q: ReturnType<typeof sql>) => (await db.all(q)) as Row[];
const s = (v: unknown) => (v == null ? null : String(v));
const n = (v: unknown) => Number(v ?? 0);

export async function getWrapped(userId: string, year = WRAPPED_YEAR): Promise<WrappedData> {
  const reads = await getYearReads(userId, year);
  const bookIds = [...new Set(reads.map((r) => r.bookId))];

  const [userRow, pageStats, minutes, genreRows, authorRows, monthRows, streak, goal] = await Promise.all([
    all(sql`SELECT display_name, username FROM users WHERE id = ${userId}`),
    getPageStats(userId, year),
    getMinutesListened(userId, year),
    getGenreBreakdown(userId, year),
    getMostReadAuthors(userId, 1, year),
    getCompletedBooksByMonth(userId, year),
    getReadingStreak(userId, year).catch(() => ({ longestStreak: 0 })),
    getReadingGoal(userId, year).catch(() => null),
  ]);

  // Book metadata for everything read this year (one query).
  const idList = bookIds.length ? sql.join(bookIds.map((id) => sql`${id}`), sql`, `) : sql`''`;
  const bookRows = bookIds.length
    ? await all(sql`
        SELECT b.id, b.title, b.slug, b.cover_image_url AS cover,
               CASE WHEN b.pages > 0 THEN b.pages ELSE upc.pages END AS pages,
               (SELECT GROUP_CONCAT(a.name, ', ') FROM book_authors ba JOIN authors a ON a.id = ba.author_id
                 WHERE ba.book_id = b.id AND ba.role = 'author') AS authors
        FROM books b
        LEFT JOIN user_page_counts upc ON upc.book_id = b.id AND upc.user_id = ${userId}
        WHERE b.id IN (${idList})`)
    : [];
  const bookById = new Map(bookRows.map((r) => [String(r.id), r]));
  const toBook = (r: Row): WrappedBook => ({ id: String(r.id), title: String(r.title), slug: s(r.slug), cover: s(r.cover), authors: s(r.authors) });

  // ── Numbers ──
  const books = reads.length;
  const goalTarget = goal?.targetBooks ?? null;
  const numbers = {
    books,
    pages: pageStats.totalPages,
    audioHours: Math.round(minutes / 60),
    goalTarget,
    goalPct: goalTarget ? Math.round((books / goalTarget) * 100) : null,
  };

  // ── Genres / reader type ──
  const topGenres = genreRows.slice(0, 3);
  const topAuthor = authorRows[0] && authorRows[0].count >= 2 ? authorRows[0] : null;
  const genres = topGenres.length ? { top: topGenres, topAuthor } : null;

  const monthsActive = Math.max(1, new Set(reads.map((r) => r.completionDate.slice(0, 7))).size);
  const perMonth = books / Math.max(monthsActive, year === new Date().getFullYear() ? new Date().getMonth() + 1 : 12);
  const audioReads = reads.filter((r) => parseFormats(r.activeFormats).includes("audiobook")).length;
  const lead = topGenres[0];
  // A book can carry several genres, so share is measured against books read.
  const noun = lead && books >= 8 && lead.count / books < 0.25 ? "Genre Hopper" : TYPE_NOUN[lead?.genre ?? ""] ?? "Book Wanderer";
  const adjective = perMonth >= 6 ? "Voracious" : perMonth >= 3 ? "Steady" : "Savoring";
  const audioLed = books >= 5 && audioReads / books > 0.5;
  const readerType = {
    title: `The ${adjective}${audioLed ? " Audio" : ""} ${noun}`,
    blurb: lead
      ? `${books} ${books === 1 ? "book" : "books"}, mostly ${lead.genre.toLowerCase()}, at about ${perMonth < 1 ? "one every few months" : `${Math.round(perMonth)} a month`}.`
      : `${books} ${books === 1 ? "book" : "books"} this year.`,
  };

  // ── Content profile ──
  let content: WrappedData["content"] = null;
  if (bookIds.length) {
    const ratingRows = await all(sql`
      SELECT bcr.book_id, tc.key, bcr.intensity
      FROM book_category_ratings bcr JOIN taxonomy_categories tc ON tc.id = bcr.category_id
      WHERE bcr.book_id IN (${idList})`);
    const byBook = new Map<string, Map<string, number>>();
    for (const r of ratingRows) {
      const m = byBook.get(String(r.book_id)) ?? new Map<string, number>();
      m.set(String(r.key), n(r.intensity));
      byBook.set(String(r.book_id), m);
    }
    const rated = [...byBook.keys()];
    if (rated.length >= 3) {
      const highlights: string[] = [];
      const clean = Object.entries(CLEAN_LINES)
        .map(([key, label]) => {
          const withRating = rated.filter((id) => byBook.get(id)!.has(key));
          const none = withRating.filter((id) => (byBook.get(id)!.get(key) ?? 0) === 0).length;
          return { label, pct: withRating.length ? Math.round((none / withRating.length) * 100) : 0, n: withRating.length };
        })
        .filter((c) => c.n >= 3 && c.pct >= 40)
        .sort((a, b) => b.pct - a.pct);
      for (const c of clean.slice(0, 2)) highlights.push(`${c.pct}% of your books had no ${c.label}.`);

      const present = PRESENT_KEYS
        .map((key) => ({ key, count: rated.filter((id) => (byBook.get(id)!.get(key) ?? 0) >= 2).length }))
        .sort((a, b) => b.count - a.count)[0];
      if (present && present.count >= 2) {
        highlights.push(`${CATEGORY_NAMES[present.key]} showed up the most, in ${present.count} of your books.`);
      }

      let mostIntense: (WrappedBook & { label: string }) | null = null;
      let best = 0;
      for (const id of rated) {
        const m = byBook.get(id)!;
        const score = INTENSE_KEYS.reduce((a, k) => a + (m.get(k) ?? 0), 0);
        if (score > best && bookById.has(id)) {
          best = score;
          const topKey = INTENSE_KEYS.reduce((a, k) => ((m.get(k) ?? 0) > (m.get(a) ?? 0) ? k : a), INTENSE_KEYS[0]);
          mostIntense = { ...toBook(bookById.get(id)!), label: CATEGORY_NAMES[topKey] ?? "Intense" };
        }
      }
      if (best < 4) mostIntense = null;
      if (highlights.length || mostIntense) content = { highlights, mostIntense };
    }
  }

  // ── 5-star shelf ──
  const fiveStar = bookIds.length
    ? (await all(sql`
        SELECT book_id, rating FROM user_book_ratings
        WHERE user_id = ${userId} AND book_id IN (${idList}) AND rating >= 4.5
        ORDER BY rating DESC, updated_at DESC LIMIT 9`))
        .filter((r) => bookById.has(String(r.book_id)))
        .map((r) => ({ ...toBook(bookById.get(String(r.book_id))!), rating: n(r.rating) }))
    : [];

  // ── Records ──
  const paged = bookRows.filter((r) => n(r.pages) >= 20).sort((a, b) => n(b.pages) - n(a.pages));
  const longest = paged[0] ? { ...toBook(paged[0]), pages: n(paged[0].pages) } : null;
  const shortest = paged.length >= 2 ? { ...toBook(paged[paged.length - 1]), pages: n(paged[paged.length - 1].pages) } : null;
  let fastest: WrappedData["records"]["fastest"] = null;
  if (bookIds.length) {
    const sessions = await all(sql`
      SELECT book_id, started_at, started_at_explicit, completion_date FROM reading_sessions
      WHERE user_id = ${userId} AND state = 'completed' AND completion_precision = 'exact'
        AND completion_date LIKE ${`${year}-%`}`);
    for (const r of sessions) {
      const b = bookById.get(String(r.book_id));
      const pages = n(b?.pages);
      if (!b || pages < 100) continue;
      const start = Date.parse(`${String(r.started_at).slice(0, 10)}T00:00:00Z`);
      const end = Date.parse(`${String(r.completion_date).slice(0, 10)}T00:00:00Z`);
      const days = Math.round((end - start) / 86_400_000) + 1;
      if (!Number.isFinite(days) || days < 1 || days > 365) continue;
      // A one-day "finish" with an auto-filled start is usually an import
      // stamping both dates the same day, not a real read — skip those.
      if (days < 2 && !Number(r.started_at_explicit)) continue;
      const ppd = Math.round(pages / days);
      if (!fastest || ppd > fastest.pagesPerDay) fastest = { ...toBook(b), pagesPerDay: ppd, days };
    }
  }
  const records = { longest, shortest, fastest, longestStreak: n((streak as { longestStreak?: number }).longestStreak) };

  // ── Months ──
  const counts = Array(12).fill(0) as number[];
  for (const m of monthRows) {
    const idx = Number(String(m.month).slice(5, 7)) - 1;
    if (idx >= 0 && idx < 12) counts[idx] += m.count;
  }
  const max = Math.max(...counts);
  const months = { counts, busiest: max > 0 ? { month: MONTHS[counts.indexOf(max)], count: max } : null };

  // ── Formats ──
  let print = 0, ebook = 0, audiobook = 0, known = 0;
  for (const r of reads) {
    const f = parseFormats(r.activeFormats);
    if (!f.length) continue;
    known++;
    if (f.some((x) => x === "hardcover" || x === "paperback" || x === "physical")) print++;
    if (f.includes("ebook")) ebook++;
    if (f.includes("audiobook")) audiobook++;
  }
  const formats = known >= 3 ? { print, ebook, audiobook } : null;

  // ── Moods (reading notes logged this year) ──
  const moodRows = await all(sql`
    SELECT mood, pace FROM reading_notes
    WHERE user_id = ${userId} AND created_at LIKE ${`${year}-%`} AND (mood IS NOT NULL OR pace IS NOT NULL)`);
  const moodCounts = new Map<string, number>();
  const paceCounts = new Map<string, number>();
  for (const r of moodRows) {
    if (r.mood && MOODS[String(r.mood)]) moodCounts.set(String(r.mood), (moodCounts.get(String(r.mood)) ?? 0) + 1);
    if (r.pace && PACES[String(r.pace)]) paceCounts.set(String(r.pace), (paceCounts.get(String(r.pace)) ?? 0) + 1);
  }
  const moodTotal = [...moodCounts.values()].reduce((a, b) => a + b, 0);
  const topPace = [...paceCounts].sort((a, b) => b[1] - a[1])[0];
  const moods = moodTotal >= 3
    ? {
        top: [...moodCounts].sort((a, b) => b[1] - a[1]).slice(0, 3)
          .map(([mood, count]) => ({ mood, count, ...MOODS[mood] })),
        pace: topPace ? PACES[topPace[0]] : null,
      }
    : null;

  // ── Cover wall: a smattering from across the whole year ──
  // Evenly spaced picks through the year's finishes (Jan → Dec), then a
  // shuffle seeded by reader + year, so it looks random but is the SAME on
  // every render: the story, the downloads and the video all match.
  const chronological = [...reads]
    .sort((a, b) => a.completionDate.localeCompare(b.completionDate))
    .map((r) => s(bookById.get(r.bookId)?.cover))
    .filter((c): c is string => !!c)
    .filter((c, i, arr) => arr.indexOf(c) === i);
  const want = Math.min(12, chronological.length);
  const spread: string[] = [];
  for (let i = 0; i < want; i++) {
    const idx = Math.floor(((i + 0.5) * chronological.length) / want);
    spread.push(chronological[Math.min(idx, chronological.length - 1)]);
  }
  const covers = seededShuffle(spread, `${userId}:${year}`);

  // ── Which slides this reader gets ──
  const slides: WrappedSlide[] = ["intro", "numbers"];
  if (books >= 1) slides.push("type");
  if (content) slides.push("content");
  if (genres) slides.push("genres");
  if (fiveStar.length) slides.push("fivestar");
  if (records.longest || records.fastest || records.longestStreak >= 3) slides.push("records");
  if (months.busiest && books >= 3) slides.push("months");
  if (formats) slides.push("formats");
  if (moods) slides.push("moods");
  slides.push("outro");

  return {
    year,
    user: { displayName: s(userRow[0]?.display_name), username: s(userRow[0]?.username) },
    slides,
    numbers,
    readerType,
    content,
    genres,
    fiveStar,
    records,
    months,
    formats,
    moods,
    covers,
  };
}

/** Deterministic Fisher–Yates (mulberry32 seeded from a string hash). */
function seededShuffle<T>(list: T[], seed: string): T[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let a = h >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
