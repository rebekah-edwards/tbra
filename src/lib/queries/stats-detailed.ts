import { db } from "@/db";
import { readingSessions, books, bookGenres, genres, bookAuthors, authors, userBookRatings } from "@/db/schema";
import { eq, and, like, sql, isNotNull } from "drizzle-orm";
import { SPOILER_GENRE_NAMES_LOWER } from "@/lib/spoiler-genres";
import { getYearReads, getAllTimeReads, type YearRead } from "@/lib/queries/year-reads";

/**
 * Year totals for pages and listening time, counted the same way as the
 * books count and the Pages / Hours goals (custom-goals.ts):
 *  - one entry per distinct READ (year-reads.ts), so a re-read adds its pages
 *    and hours again, just as it adds a book;
 *  - a book with no catalog page count uses the reader's own entry
 *    (user_page_counts), and the reader's own audiobook length
 *    (user_audio_lengths) wins over the catalog one — most catalog books have
 *    no audio length, so without this a finished listen often added 0 hours.
 * Before 2026-12-15 Stats and Wrapped read catalog values only, one row per
 * book, so finishing a re-read or a book with a reader-entered length moved
 * the books count but not pages or hours.
 */
function isAudioOnlyFormats(formats: string | null): boolean {
  if (!formats) return false;
  return (
    formats.includes("audiobook") &&
    !formats.includes("hardcover") &&
    !formats.includes("paperback") &&
    !formats.includes("ebook")
  );
}

async function getReadLengths(
  userId: string,
  reads: YearRead[],
): Promise<Map<string, { pages: number; minutes: number }>> {
  const ids = [...new Set(reads.map((r) => r.bookId))];
  const out = new Map<string, { pages: number; minutes: number }>();
  if (ids.length === 0) return out;
  const rows = (await db.all(sql`
    SELECT b.id, b.pages, b.audio_length_minutes, upc.pages AS own_pages, ual.minutes AS own_minutes
    FROM books b
    LEFT JOIN user_page_counts upc ON upc.book_id = b.id AND upc.user_id = ${userId}
    LEFT JOIN user_audio_lengths ual ON ual.book_id = b.id AND ual.user_id = ${userId}
    WHERE b.id IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
  `)) as { id: string; pages: number | null; audio_length_minutes: number | null; own_pages: number | null; own_minutes: number | null }[];
  for (const r of rows) {
    out.set(r.id, {
      pages: (r.pages && r.pages > 0 ? r.pages : r.own_pages) ?? 0,
      minutes: (r.own_minutes ?? r.audio_length_minutes) ?? 0,
    });
  }
  return out;
}

/** Pages and audiobook minutes from one year's distinct reads. */
export async function getYearReadTotals(
  userId: string,
  year: number,
  reads?: YearRead[],
): Promise<{ pages: number; minutes: number; pagesByMonth: Map<string, number> }> {
  const list = reads ?? (await getYearReads(userId, year));
  const lengths = await getReadLengths(userId, list);
  let pages = 0;
  let minutes = 0;
  const pagesByMonth = new Map<string, number>();
  for (const r of list) {
    const len = lengths.get(r.bookId);
    if (!len) continue;
    if (!isAudioOnlyFormats(r.activeFormats)) {
      pages += len.pages;
      const m = r.completionDate.slice(0, 7);
      pagesByMonth.set(m, (pagesByMonth.get(m) ?? 0) + len.pages);
    }
    if (r.activeFormats?.includes("audiobook")) minutes += len.minutes;
  }
  return { pages, minutes, pagesByMonth };
}

/**
 * Year filter helper: when year is set, filters by year AND excludes synthetic dates.
 * For all-time (no year), includes everything.
 */
const yearFilter = (year: number | undefined, alias = "") => {
  if (!year) return sql``;
  const col = alias ? sql.raw(`${alias}.completion_date`) : sql.raw("completion_date");
  const precCol = alias ? sql.raw(`${alias}.completion_precision`) : sql.raw("completion_precision");
  return sql`AND ${col} LIKE ${year + '-%'} AND ${precCol} IS NOT NULL`;
};

/**
 * Deduplicated completed books subquery.
 * Re-imports can create multiple reading_sessions per book.
 * This CTE selects one row per book_id using the most recent completion_date.
 *
 * `active_formats` is preserved so callers can opt into format-aware accounting
 * (e.g. excluding pages for audio-only sessions in getPageStats / getPagesByMonth).
 */
const deduped = (userId: string, year: number | undefined) => sql`
  deduped_sessions AS (
    SELECT
      book_id,
      MAX(completion_date) as completion_date,
      completion_precision,
      active_formats
    FROM reading_sessions
    WHERE user_id = ${userId}
      AND state = 'completed'
      AND completion_date IS NOT NULL
      ${yearFilter(year)}
    GROUP BY book_id
  )
`;

/**
 * SQL fragment: TRUE when this session represents an audio-only read.
 * Used to suppress page contributions to "Pages read" — the user wants
 * audio-only listens to add to "Listened" minutes instead of pages read.
 * Mixed-format sessions (audio + print/ebook) still count toward pages.
 */
const isAudioOnly = (col: string = "active_formats") => sql.raw(`
  ${col} IS NOT NULL
  AND ${col} LIKE '%audiobook%'
  AND ${col} NOT LIKE '%hardcover%'
  AND ${col} NOT LIKE '%paperback%'
  AND ${col} NOT LIKE '%ebook%'
`);

/** Books completed grouped by month */
export async function getCompletedBooksByMonth(
  userId: string,
  year?: number
): Promise<{ month: string; count: number }[]> {
  // A year view counts reads, like the books total, so the months add up to it
  // and a re-read shows in the month it was finished.
  if (year) {
    const counts = new Map<string, number>();
    for (const r of await getYearReads(userId, year)) {
      const m = r.completionDate.slice(0, 7);
      counts.set(m, (counts.get(m) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => a[0].localeCompare(b[0])).map(([month, count]) => ({ month, count }));
  }
  const rows = await db.all(sql`
    WITH ${deduped(userId, year)}
    SELECT substr(completion_date, 1, 7) as month, count(*) as count
    FROM deduped_sessions
    GROUP BY substr(completion_date, 1, 7)
    ORDER BY month
  `) as { month: string; count: number }[];

  return rows;
}

/**
 * All-time view: books completed grouped by year, plus a "No Year"
 * bucket for completions with no tracked date. Used when the stats
 * page is in "All Time" mode — one bar per year reads much cleaner
 * than one bar per month across a multi-year span.
 */
export async function getCompletedBooksByYear(
  userId: string,
): Promise<{ year: string | null; count: number; pages: number }[]> {
  const tracked = await db.all(sql`
    WITH dedup AS (
      SELECT book_id, MAX(completion_date) as completion_date, active_formats
      FROM reading_sessions
      WHERE user_id = ${userId}
        AND state = 'completed'
        AND completion_date IS NOT NULL
      GROUP BY book_id
    )
    SELECT substr(d.completion_date, 1, 4) as year,
           count(*) as count,
           COALESCE(SUM(
             CASE WHEN ${isAudioOnly("d.active_formats")} THEN 0
                  ELSE b.pages END
           ), 0) as pages
    FROM dedup d
    JOIN books b ON b.id = d.book_id
    GROUP BY substr(d.completion_date, 1, 4)
    ORDER BY year
  `) as { year: string; count: number; pages: number }[];

  const untracked = await db.all(sql`
    WITH dedup AS (
      SELECT book_id, active_formats
      FROM reading_sessions
      WHERE user_id = ${userId}
        AND state = 'completed'
        AND completion_date IS NULL
      GROUP BY book_id
    )
    SELECT count(*) as count,
           COALESCE(SUM(
             CASE WHEN ${isAudioOnly("d.active_formats")} THEN 0
                  ELSE b.pages END
           ), 0) as pages
    FROM dedup d
    JOIN books b ON b.id = d.book_id
  `) as { count: number; pages: number }[];

  const result: { year: string | null; count: number; pages: number }[] = tracked;
  const untrackedCount = untracked[0]?.count ?? 0;
  if (untrackedCount > 0) {
    result.push({
      year: null,
      count: untrackedCount,
      pages: untracked[0]?.pages ?? 0,
    });
  }
  return result;
}

// Spoiler-sensitive tags (lib/spoiler-genres.ts) never appear in genre
// charts — web stats, /api/v1/stats and the home-screen widget all read this.
const spoilerGenreSqlList = sql.join(
  SPOILER_GENRE_NAMES_LOWER.map((name) => sql`${name}`),
  sql`, `,
);

/** Genre breakdown for completed books — rolls up child genres to parent categories */
export async function getGenreBreakdown(
  userId: string,
  year?: number
): Promise<{ genre: string; count: number }[]> {
  const rows = await db.all(sql`
    WITH ${deduped(userId, year)}
    SELECT COALESCE(parent.name, g.name) as genre, count(DISTINCT ds.book_id) as count
    FROM deduped_sessions ds
    JOIN book_genres bg ON ds.book_id = bg.book_id
    JOIN genres g ON bg.genre_id = g.id
    LEFT JOIN genres parent ON g.parent_genre_id = parent.id
    WHERE LOWER(g.name) NOT IN (${spoilerGenreSqlList})
    GROUP BY COALESCE(parent.name, g.name)
    HAVING COALESCE(parent.name, g.name) != 'Own Voices'
    ORDER BY count DESC
    LIMIT 10
  `) as { genre: string; count: number }[];

  return rows;
}

/** Rating distribution (0.5 buckets) */
export async function getRatingDistribution(
  userId: string,
  year?: number
): Promise<{ bucket: string; count: number }[]> {
  const rows = await db.all(sql`
    ${year ? sql`WITH ${deduped(userId, year)}` : sql``}
    SELECT
      CASE
        WHEN r.rating <= 0.5 THEN '0.5'
        WHEN r.rating <= 1.0 THEN '1'
        WHEN r.rating <= 1.5 THEN '1.5'
        WHEN r.rating <= 2.0 THEN '2'
        WHEN r.rating <= 2.5 THEN '2.5'
        WHEN r.rating <= 3.0 THEN '3'
        WHEN r.rating <= 3.5 THEN '3.5'
        WHEN r.rating <= 4.0 THEN '4'
        WHEN r.rating <= 4.5 THEN '4.5'
        ELSE '5'
      END as bucket,
      count(*) as count
    FROM user_book_ratings r
    ${year ? sql`JOIN deduped_sessions ds ON r.book_id = ds.book_id` : sql``}
    WHERE r.user_id = ${userId}
    GROUP BY bucket
    ORDER BY CAST(bucket as REAL)
  `) as { bucket: string; count: number }[];

  return rows;
}

/** Most-read authors */
export async function getMostReadAuthors(
  userId: string,
  limit = 5,
  year?: number
): Promise<{ author: string; count: number }[]> {
  const rows = await db.all(sql`
    WITH ${deduped(userId, year)}
    SELECT a.name as author, count(DISTINCT ds.book_id) as count
    FROM deduped_sessions ds
    JOIN book_authors ba ON ds.book_id = ba.book_id
    JOIN authors a ON ba.author_id = a.id
    GROUP BY a.name
    ORDER BY count DESC
    LIMIT ${limit}
  `) as { author: string; count: number }[];

  return rows;
}

/** Average reading pace (active reading days, excluding paused periods) */
export async function getReadingPace(
  userId: string,
  year?: number
): Promise<{ avgDays: number; totalBooks: number } | null> {
  const rows = await db.all(sql`
    SELECT
      AVG(MAX(julianday(completion_date) - julianday(date(started_at)) - COALESCE(total_paused_days, 0), 0)) as avg_days,
      count(DISTINCT book_id) as total
    FROM reading_sessions
    WHERE user_id = ${userId}
      AND state = 'completed'
      AND completion_date IS NOT NULL
      AND started_at IS NOT NULL
      AND started_at != completion_date
      ${yearFilter(year)}
  `) as { avg_days: number | null; total: number }[];

  if (!rows[0] || !rows[0].avg_days) return null;
  return { avgDays: Math.max(Math.round(rows[0].avg_days), 0), totalBooks: rows[0].total };
}

/** Total pages read.
 * Book count includes audio-only reads. Page total excludes them
 * (audio-only contributes to "Listened" minutes instead).
 */
export async function getPageStats(
  userId: string,
  year?: number
): Promise<{ totalPages: number; bookCount: number }> {
  if (year) {
    const reads = await getYearReads(userId, year);
    const { pages } = await getYearReadTotals(userId, year, reads);
    return { totalPages: pages, bookCount: reads.length };
  }
  const rows = await db.all(sql`
    WITH ${deduped(userId, year)}
    SELECT
      COALESCE(SUM(
        CASE
          WHEN ${isAudioOnly("ds.active_formats")} THEN 0
          WHEN b.pages IS NOT NULL THEN b.pages
          ELSE 0
        END
      ), 0) as total_pages,
      COUNT(*) as book_count
    FROM deduped_sessions ds
    JOIN books b ON ds.book_id = b.id
  `) as { total_pages: number; book_count: number }[];

  // The Books count follows the reading-goal rule (year-reads.ts): re-reads
  // count, near-duplicate import sessions don't, and only dated finishes do.
  // It used COUNT(*) over one-row-per-book sessions, so re-reads vanished and
  // the tile disagreed with the goal card (Rebekah, 2026-11-25).
  const reads = year ? await getYearReads(userId, year) : await getAllTimeReads(userId);
  return { totalPages: rows[0]?.total_pages ?? 0, bookCount: reads.length };
}

/** Pages read grouped by month. Excludes audio-only sessions from page total. */
export async function getPagesByMonth(
  userId: string,
  year?: number
): Promise<{ month: string; pages: number }[]> {
  if (year) {
    const { pagesByMonth } = await getYearReadTotals(userId, year);
    return [...pagesByMonth].sort((a, b) => a[0].localeCompare(b[0])).map(([month, pages]) => ({ month, pages }));
  }
  const rows = await db.all(sql`
    WITH ${deduped(userId, year)}
    SELECT substr(ds.completion_date, 1, 7) as month,
           COALESCE(SUM(
             CASE WHEN ${isAudioOnly("ds.active_formats")} THEN 0
                  ELSE b.pages END
           ), 0) as pages
    FROM deduped_sessions ds
    JOIN books b ON ds.book_id = b.id
    GROUP BY substr(ds.completion_date, 1, 7)
    ORDER BY month
  `) as { month: string; pages: number }[];

  return rows;
}

/** Total audiobook minutes listened for completed sessions where user actually used audiobook format */
export async function getMinutesListened(
  userId: string,
  year?: number
): Promise<number> {
  if (year) return (await getYearReadTotals(userId, year)).minutes;
  const rows = await db.all(sql`
    WITH audio_sessions AS (
      SELECT book_id, MAX(completion_date) as completion_date, completion_precision
      FROM reading_sessions
      WHERE user_id = ${userId}
        AND state = 'completed'
        AND completion_date IS NOT NULL
        AND active_formats LIKE '%audiobook%'
        ${yearFilter(year)}
      GROUP BY book_id
    )
    SELECT COALESCE(SUM(b.audio_length_minutes), 0) as total_minutes
    FROM audio_sessions als
    JOIN books b ON als.book_id = b.id
    WHERE b.audio_length_minutes IS NOT NULL
  `) as { total_minutes: number }[];

  return rows[0]?.total_minutes ?? 0;
}

/** Fiction vs nonfiction split */
export async function getFictionNonfictionSplit(
  userId: string,
  year?: number
): Promise<{ fiction: number; nonfiction: number }> {
  const rows = await db.all(sql`
    WITH ${deduped(userId, year)}
    SELECT
      SUM(CASE WHEN b.is_fiction = 1 THEN 1 ELSE 0 END) as fiction,
      SUM(CASE WHEN b.is_fiction = 0 THEN 1 ELSE 0 END) as nonfiction
    FROM deduped_sessions ds
    JOIN books b ON ds.book_id = b.id
  `) as { fiction: number; nonfiction: number }[];

  return { fiction: rows[0]?.fiction ?? 0, nonfiction: rows[0]?.nonfiction ?? 0 };
}
