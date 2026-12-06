import { sqliteTable, text, integer, real, uniqueIndex, index, primaryKey } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

// ─── Core tables ───

export const books = sqliteTable("books", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  title: text("title").notNull(),
  description: text("description"),
  /** Marks the current description as edition/catalog promo rather than real
      book content. Enrichment pipelines should re-fetch a fresh description
      when they encounter a book with this set. */
  descriptionStale: integer("description_stale", { mode: "boolean" }).notNull().default(false),
  summary: text("summary"),
  publicationYear: integer("publication_year"),
  isbn10: text("isbn_10"),
  isbn13: text("isbn_13"),
  pages: integer("pages"),
  words: integer("words"),
  audioLengthMinutes: integer("audio_length_minutes"),
  coverImageUrl: text("cover_image_url"),
  openLibraryKey: text("open_library_key"),
  asin: text("asin"),
  publicationDate: text("publication_date"), // precise date: "2026-04-01" or "2025-12"
  language: text("language"), // "English", "Spanish", etc.
  publisher: text("publisher"), // primary publisher name
  isFiction: integer("is_fiction", { mode: "boolean" }).default(true),
  isBoxSet: integer("is_box_set", { mode: "boolean" }).notNull().default(false),
  slug: text("slug"),
  coverVerified: integer("cover_verified", { mode: "boolean" }).notNull().default(false),
  coverSource: text("cover_source"), // 'openlibrary' | 'google_books' | 'amazon' | 'brave' | 'manual'
  seriesCoverUrl: text("series_cover_url"), // admin override for series views
  audiobookCoverUrl: text("audiobook_cover_url"), // admin override for audiobook format cover
  needsReview: integer("needs_review", { mode: "boolean" }).notNull().default(false),
  reviewReason: text("review_reason"),
  pacing: text("pacing"), // 'slow' | 'medium' | 'fast' — aggregated from user reviews
  visibility: text("visibility").notNull().default("public"), // 'public' | 'import_only'
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("books_isbn13_unique").on(table.isbn13),
  uniqueIndex("books_ol_key_unique").on(table.openLibraryKey),
  index("idx_books_title").on(table.title),
  // Slug lookups power every book page — without this it was a full table scan.
  index("idx_books_slug").on(table.slug),
  // Sort by publication year (Browse "newest" sort)
  index("books_publication_year_idx").on(table.publicationYear),
  // /admin/covers queue: partial covering index over public books with no
  // cover. The page pins it with INDEXED BY — keep the WHERE in sync with
  // PENDING_FROM in src/app/admin/covers/page.tsx.
  index("idx_books_public_missing_cover")
    .on(table.createdAt, table.id, table.visibility, table.coverImageUrl)
    .where(sql`visibility = 'public' AND (cover_image_url IS NULL OR cover_image_url = '')`),
]);

// ─── NYT bestseller cache ───
// Snapshot of NYT Books API list data: captured nightly from the current lists
// and backfilled retroactively from dated lists. Read by the import + enrichment
// pipelines to fill descriptions/publisher with NYT's curated copy WITHOUT any
// per-book NYT API call (the API is hit only ~10–200×/night by the capture jobs).
// Synced to Turso so production user-import enrichment can read it too. Matched
// by ISBN-13 first, then by normalized titleKey (title|author) as a fallback.
export const nytBestsellers = sqliteTable("nyt_bestsellers", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  isbn13: text("isbn_13"),
  isbn10: text("isbn_10"),
  title: text("title").notNull(),
  author: text("author"),
  titleKey: text("title_key"), // normalized "title|author" for fallback matching
  description: text("description"),
  publisher: text("publisher"),
  bookImage: text("book_image"),
  amazonUrl: text("amazon_url"),
  firstListName: text("first_list_name"), // list it was first captured on
  bestRank: integer("best_rank"), // best (lowest) rank ever observed
  weeksOnList: integer("weeks_on_list"), // max weeks-on-list observed
  firstPublishedDate: text("first_published_date"), // earliest list publish date seen
  capturedAt: text("captured_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("nyt_isbn13_unique").on(table.isbn13),
  index("nyt_title_key_idx").on(table.titleKey),
]);

export const authors = sqliteTable("authors", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  slug: text("slug"),
  bio: text("bio"),
  openLibraryKey: text("open_library_key"),
}, (table) => [
  index("idx_authors_name").on(table.name),
]);

export const bookAuthors = sqliteTable("book_authors", {
  bookId: text("book_id").notNull().references(() => books.id),
  authorId: text("author_id").notNull().references(() => authors.id),
  role: text("role").notNull().default("author"),
}, (table) => [
  index("book_authors_book_idx").on(table.bookId),
  index("book_authors_author_idx").on(table.authorId),
  // Prevent duplicate (book, author, role) inserts — enrichment used to
  // silently accumulate duplicate rows on every re-run.
  uniqueIndex("book_authors_unique").on(table.bookId, table.authorId, table.role),
]);

export const narrators = sqliteTable("narrators", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
});

export const bookNarrators = sqliteTable("book_narrators", {
  bookId: text("book_id").notNull().references(() => books.id),
  narratorId: text("narrator_id").notNull().references(() => narrators.id),
}, (table) => [
  index("book_narrators_book_idx").on(table.bookId),
]);

export const genres = sqliteTable("genres", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  parentGenreId: text("parent_genre_id"),
});

export const bookGenres = sqliteTable("book_genres", {
  bookId: text("book_id").notNull().references(() => books.id),
  genreId: text("genre_id").notNull().references(() => genres.id),
}, (table) => [
  index("book_genres_book_idx").on(table.bookId),
  index("book_genres_genre_idx").on(table.genreId),
  // Covering index for genre-filter subqueries on Browse (genre → book lookup)
  index("book_genres_genre_idx_v2").on(table.genreId, table.bookId),
  // Prevent duplicate (book, genre) inserts
  uniqueIndex("book_genres_unique").on(table.bookId, table.genreId),
]);

export const series = sqliteTable("series", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  slug: text("slug"),
  coverStyle: text("cover_style").notNull().default("default"), // 'default' = base covers, 'format' = user format covers
  parentSeriesId: text("parent_series_id"), // franchise hierarchy: null = standalone/franchise, set = child of franchise
}, (table) => [
  index("idx_series_name").on(table.name),
  index("idx_series_parent").on(table.parentSeriesId),
]);

export const bookSeries = sqliteTable("book_series", {
  bookId: text("book_id").notNull().references(() => books.id),
  seriesId: text("series_id").notNull().references(() => series.id),
  positionInSeries: integer("position_in_series"),
}, (table) => [
  index("book_series_book_idx").on(table.bookId),
  index("book_series_series_idx").on(table.seriesId),
  // Prevent duplicate (book, series) inserts
  uniqueIndex("book_series_unique").on(table.bookId, table.seriesId),
]);

export const links = sqliteTable("links", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  bookId: text("book_id").notNull().references(() => books.id),
  type: text("type").notNull(), // 'amazon' | 'presave' | 'publisher'
  url: text("url").notNull(),
}, (table) => [
  index("links_book_idx").on(table.bookId),
]);

// ─── Taxonomy tables ───

export const taxonomyCategories = sqliteTable("taxonomy_categories", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
});

export const bookCategoryRatings = sqliteTable("book_category_ratings", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  bookId: text("book_id").notNull().references(() => books.id),
  categoryId: text("category_id").notNull().references(() => taxonomyCategories.id),
  intensity: integer("intensity").notNull(), // 0–4
  notes: text("notes"),
  evidenceLevel: text("evidence_level").notNull(), // 'ai_inferred' | 'cited' | 'human_verified'
  updatedByUserId: text("updated_by_user_id"),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  index("idx_bcr_book_id").on(table.bookId),
  uniqueIndex("idx_bcr_book_category").on(table.bookId, table.categoryId),
  // 2026-07-22: sync-pull/push read this table by updated_at delta; without
  // the index that filter full-scans ~500k rows and times out on Turso.
  index("idx_bcr_updated_at").on(table.updatedAt),
]);

// ─── Citations / evidence ───

export const citations = sqliteTable("citations", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  sourceType: text("source_type").notNull(), // 'review' | 'excerpt' | 'publisher' | 'user_report' | 'other'
  url: text("url"),
  quote: text("quote"),
  locator: text("locator"),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
});

export const ratingCitations = sqliteTable("rating_citations", {
  ratingId: text("rating_id").notNull().references(() => bookCategoryRatings.id),
  citationId: text("citation_id").notNull().references(() => citations.id),
}, (table) => [
  index("rating_citations_rating_idx").on(table.ratingId),
]);

// ─── Users & reading state ───

export const users = sqliteTable("users", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash"),
  displayName: text("display_name"),
  username: text("username").unique(),
  avatarUrl: text("avatar_url"),
  bio: text("bio"),
  role: text("role").notNull().default("user"), // 'user' | 'admin' (legacy)
  accountType: text("account_type").notNull().default("reader"), // 'reader' | 'premium' | 'beta_tester' | 'admin' | 'super_admin'
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  emailVerificationToken: text("email_verification_token"),
  emailVerificationExpiresAt: text("email_verification_expires_at"),
  // Google OAuth — Google's stable subject id ('sub'). Nullable: only set for
  // accounts linked to Google. UNIQUE allows many NULLs (email/password users).
  googleSub: text("google_sub").unique(),
  appleSub: text("apple_sub").unique(),
  // Social handles (stored without @)
  instagram: text("instagram"),
  tiktok: text("tiktok"),
  threads: text("threads"),
  twitter: text("twitter"),
  // Location
  location: text("location"),
  locationVisibility: text("location_visibility").default("public"), // 'public' | 'followers'
  // Privacy
  isPrivate: integer("is_private", { mode: "boolean" }).notNull().default(false),
  usernameChangedAt: text("username_changed_at"),
  // Referrals
  referralCode: text("referral_code"),
  referredByUserId: text("referred_by_user_id"),
  // Stripe subscription (2026-07-15). updated_at exists so account_type
  // flips made by the live webhook propagate to the local/app DB via the
  // user-activity sync (users is otherwise pull-only with no timestamp).
  stripeCustomerId: text("stripe_customer_id"),
  // IANA identifier (e.g. "America/Chicago"), reported by the client on
  // sign-in. Reading streaks bucket days in THIS zone — bucketing in UTC
  // credited evening activity to the next calendar day and broke streaks.
  timezone: text("timezone"),
  updatedAt: text("updated_at"),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("users_referral_code_unique").on(table.referralCode),
]);

/**
 * Tracks previous usernames so that old `/u/{oldhandle}` links keep working
 * after a user renames their handle. On handle change, the old username is
 * inserted here pointing at the user's id; the `/u/[username]` route falls
 * back to this table when the current-username lookup misses, then 301
 * redirects to the user's current handle.
 *
 * If a different user later claims an old handle, the row for that username
 * is deleted (the new owner takes it over — no silent shadowing).
 */
export const userPreviousUsernames = sqliteTable("user_previous_usernames", {
  /** The previous username, lowercase — primary key gives O(1) lookup */
  username: text("username").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  changedAt: text("changed_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  index("idx_user_previous_usernames_user").on(table.userId),
]);

export const userBookState = sqliteTable("user_book_state", {
  userId: text("user_id").notNull().references(() => users.id),
  bookId: text("book_id").notNull().references(() => books.id),
  state: text("state"), // 'tbr' | 'currently_reading' | 'completed' | 'paused' | 'dnf' | null
  ownedFormats: text("owned_formats"), // JSON array: ["hardcover","paperback","ebook","audiobook"] | null
  activeFormats: text("active_formats"), // JSON array: ["hardcover","audiobook"] | null
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("user_book_state_unique").on(table.userId, table.bookId),
  // Per-book lookups ("how many readers have this book"); the unique index
  // above leads with user_id so it can't serve them.
  index("idx_user_book_state_book").on(table.bookId),
]);

export const readingSessions = sqliteTable("reading_sessions", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  bookId: text("book_id").notNull().references(() => books.id),
  readNumber: integer("read_number").notNull(), // 1, 2, 3... for re-reads
  state: text("state").notNull(), // 'currently_reading' | 'completed' | 'paused' | 'dnf'
  startedAt: text("started_at").notNull().default(sql`(datetime('now'))`),
  startedAtExplicit: integer("started_at_explicit", { mode: "boolean" }).notNull().default(false), // true if user explicitly set the start date (vs auto-filled)
  completionDate: text("completion_date"), // ISO date '2026-03-14' or null
  completionPrecision: text("completion_precision"), // 'exact' | 'month' | 'year' | null
  activeFormats: text("active_formats"), // JSON array
  pausedAt: text("paused_at"), // ISO datetime when last paused (null if not paused)
  totalPausedDays: integer("total_paused_days").default(0), // Accumulated paused days across all pause periods
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("reading_sessions_user_book_read").on(table.userId, table.bookId, table.readNumber),
  index("reading_sessions_user_book").on(table.userId, table.bookId),
]);

export const userBookRatings = sqliteTable("user_book_ratings", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  bookId: text("book_id").notNull().references(() => books.id),
  rating: real("rating").notNull(), // 0.25 to 5.0 in 0.25 increments
  arcSource: text("arc_source"), // pre-pub ARC source
  arcProofUrl: text("arc_proof_url"), // proof screenshot URL
  arcStatus: text("arc_status"), // 'pending' | 'approved' | 'rejected' | null
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("user_book_ratings_unique").on(table.userId, table.bookId),
  // Aggregate lookups by book (Browse page, book page rating display)
  index("user_book_ratings_book_idx").on(table.bookId),
]);

// ─── Editions ───

export const editions = sqliteTable("editions", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  // Stays NOT NULL UNIQUE. Editions that did NOT come from OpenLibrary carry a
  // synthetic `local:<uuid>` key instead — dropping the constraint would mean
  // rebuilding this table on production Turso (SQLite can't ALTER a column),
  // and a synthetic key buys the same capability with an additive migration.
  // ALWAYS gate OL fetches on `source === 'openlibrary'`, never on this being
  // non-null. See isOpenLibraryEdition() below.
  openLibraryKey: text("open_library_key").notNull().unique(),
  bookId: text("book_id").notNull().references(() => books.id),
  title: text("title"),
  publishDate: text("publish_date"),
  publishers: text("publishers"), // JSON array
  isbn13: text("isbn_13"),
  isbn10: text("isbn_10"),
  pages: integer("pages"),
  coverId: integer("cover_id"), // OpenLibrary cover id — null for local editions
  // ─── Local (non-OL) edition support, added 2026-08-14 ───
  // 'openlibrary' | 'isbndb' | 'google_books' | 'merge' | 'manual'
  source: text("source").notNull().default("openlibrary"),
  /** Absolute cover URL. Local editions have no OL coverId to build one from. */
  coverUrl: text("cover_url"),
  /** hardcover | paperback | ebook | audiobook — known up front for merged rows. */
  format: text("format"),
  /** Display decoration, e.g. "Deluxe Limited Edition". */
  editionLabel: text("edition_label"),
  /** Provenance: the books.id this edition was folded in from, if any. */
  mergedFromBookId: text("merged_from_book_id"),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  index("editions_book_idx").on(table.bookId),
]);

/**
 * Old public slugs that must keep working.
 *
 * Public book URLs are slugs, so anything that changes or removes a slug breaks
 * every existing link, bookmark and indexed search result pointing at it.
 * Two operations do that: merging a duplicate away (its slug 404s) and
 * renaming a book (its old slug 404s).
 *
 * Maps old slug → CURRENT book id rather than → new slug, so a book that is
 * renamed twice, or renamed and later merged, still resolves in one hop
 * without needing the chain rewritten.
 */
export const bookSlugHistory = sqliteTable("book_slug_history", {
  oldSlug: text("old_slug").primaryKey(),
  bookId: text("book_id").notNull().references(() => books.id),
  /** 'merge' | 'rename' — why the slug stopped being current. */
  reason: text("reason"),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  index("book_slug_history_book").on(table.bookId),
]);

/**
 * Where a retired author identifier now lives.
 *
 * An author row disappears when two rows for the same person are merged
 * ("Yarros, Rebecca" into "Rebecca Yarros"), and its slug changes when it is
 * renamed. `old_key` is whatever used to address the row — its old slug, or
 * the UUID of a merged-away row — so links, bookmarks and the iOS app's cached
 * author ids keep resolving. Maps to the CURRENT author id (not a slug), so a
 * second rename still resolves in one hop. Written by
 * scripts/sweep-inverted-authors.ts on local + Turso; not part of sync.
 */
export const authorRedirects = sqliteTable("author_redirects", {
  oldKey: text("old_key").primaryKey(),
  authorId: text("author_id").notNull().references(() => authors.id),
  /** 'merge' | 'rename' */
  reason: text("reason"),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  index("author_redirects_author").on(table.authorId),
]);

/**
 * Where a retired series identifier now lives — same idea as authorRedirects.
 * `old_key` is an old series slug (or a merged-away series UUID); maps to the
 * CURRENT series id. Read by resolveSeries() and src/middleware.ts (301).
 * Created 2026-11-19 (scripts/create-series-redirects-table.ts); first written
 * by scripts/fix-malformed-slugs.ts. Not part of sync — write local + Turso.
 */
export const seriesRedirects = sqliteTable("series_redirects", {
  oldKey: text("old_key").primaryKey(),
  seriesId: text("series_id").notNull().references(() => series.id),
  /** 'merge' | 'rename' | 'malformed-slug' */
  reason: text("reason"),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  index("series_redirects_series").on(table.seriesId),
]);

/** An edition row whose open_library_key is a real OL key, not a synthetic one. */
export function isOpenLibraryEdition(e: { source?: string | null; openLibraryKey?: string | null }) {
  return (e.source ?? "openlibrary") === "openlibrary" && !e.openLibraryKey?.startsWith("local:");
}

export const userOwnedEditions = sqliteTable("user_owned_editions", {
  userId: text("user_id").notNull().references(() => users.id),
  bookId: text("book_id").notNull().references(() => books.id),
  editionId: text("edition_id").notNull().references(() => editions.id),
  format: text("format").notNull(), // "hardcover" | "paperback" | "ebook" | "audiobook"
}, (table) => [
  uniqueIndex("user_owned_editions_unique").on(table.userId, table.bookId, table.editionId, table.format),
  index("user_owned_editions_user_idx").on(table.userId),
  index("user_owned_editions_book_idx").on(table.bookId),
]);

// ─── Reviews ───

export const userBookReviews = sqliteTable("user_book_reviews", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  bookId: text("book_id").notNull().references(() => books.id),
  overallRating: real("overall_rating"), // 0.25–5.0, nullable
  mood: text("mood"), // "lighthearted" | "warm" | "touched" | "emotional" | "devastated"
  moodIntensity: real("mood_intensity"), // 0.0–1.0 raw slider position
  reviewText: text("review_text"),
  didNotFinish: integer("did_not_finish", { mode: "boolean" }).notNull().default(false),
  dnfPercentComplete: integer("dnf_percent_complete"), // 0-100
  isAnonymous: integer("is_anonymous", { mode: "boolean" }).notNull().default(false),
  contentComments: text("content_comments"), // private notes on content details
  finishedMonth: integer("finished_month"), // 1-12
  finishedYear: integer("finished_year"),
  source: text("source").notNull().default("user"), // 'user' | 'goodreads' | 'storygraph'
  arcSource: text("arc_source"), // 'netgalley' | 'publisher_arc' | 'author_copy' | 'booksirens' | 'edelweiss' | 'other'
  arcSourceDetail: text("arc_source_detail"), // free text for "Other" or extra context
  arcProofUrl: text("arc_proof_url"), // Vercel Blob URL of proof screenshot
  arcStatus: text("arc_status"), // 'pending' | 'approved' | 'rejected' | null (null = not ARC)
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("user_book_reviews_unique").on(table.userId, table.bookId),
  index("user_book_reviews_book_idx").on(table.bookId),
]);

export const userBookDimensionRatings = sqliteTable("user_book_dimension_ratings", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  reviewId: text("review_id").notNull().references(() => userBookReviews.id),
  dimension: text("dimension").notNull(), // 'characters' | 'plot' | 'setting' | 'writing_style'
  rating: real("rating").notNull(), // 0.25–5.0
}, (table) => [
  uniqueIndex("dimension_ratings_unique").on(table.reviewId, table.dimension),
]);

export const reviewDescriptorTags = sqliteTable("review_descriptor_tags", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  reviewId: text("review_id").notNull().references(() => userBookReviews.id),
  dimension: text("dimension").notNull(), // 'characters' | 'plot' | 'setting' | 'writing_style' | 'content_warnings'
  tag: text("tag").notNull(),
}, (table) => [
  uniqueIndex("descriptor_tags_unique").on(table.reviewId, table.dimension, table.tag),
]);

export const reviewHelpfulVotes = sqliteTable("review_helpful_votes", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  reviewId: text("review_id").notNull().references(() => userBookReviews.id),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("helpful_votes_unique").on(table.userId, table.reviewId),
]);

// ─── Up Next queue ───

export const upNext = sqliteTable("up_next", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  bookId: text("book_id").notNull().references(() => books.id),
  position: integer("position").notNull(), // 1-5
  addedAt: text("added_at").notNull().default(sql`(datetime('now'))`),
  // Touched on EVERY queue mutation (add/remove/reorder) across ALL of the
  // user's rows — sync-pull/push compare MAX(updated_at) per side to decide
  // which copy of the whole queue is newer (the queue syncs as one unit
  // because deletes/reorders leave no per-row trace).
  updatedAt: text("updated_at"),
}, (table) => [
  uniqueIndex("up_next_user_book_unique").on(table.userId, table.bookId),
  uniqueIndex("up_next_user_position_unique").on(table.userId, table.position),
]);

// ─── Report corrections ───

export const reportCorrections = sqliteTable("report_corrections", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").references(() => users.id),
  bookId: text("book_id").notNull().references(() => books.id),
  categoryId: text("category_id").references(() => taxonomyCategories.id),
  proposedIntensity: integer("proposed_intensity"),
  proposedNotes: text("proposed_notes"),
  message: text("message").notNull(),
  status: text("status").notNull().default("new"), // 'new' | 'triaged' | 'accepted' | 'rejected'
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
});

// ─── Reported issues (admin data quality reports) ───

export const reportedIssues = sqliteTable("reported_issues", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  bookId: text("book_id").references(() => books.id),
  seriesId: text("series_id").references(() => series.id),
  pageUrl: text("page_url"),
  description: text("description").notNull(),
  status: text("status").notNull().default("new"), // 'new' | 'in_progress' | 'resolved' | 'wontfix'
  resolution: text("resolution"),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  resolvedAt: text("resolved_at"),
});

// ─── Reading goals ───

export const readingGoals = sqliteTable("reading_goals", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  year: integer("year").notNull(),
  targetBooks: integer("target_books").notNull(),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("reading_goals_user_year_unique").on(table.userId, table.year),
]);

// ─── Custom goals (premium, 2026-11-19) ───
// Extra yearly goals beside the free books goal: pages read, hours listened,
// days read, books in a genre. One row per (user, year, goal_key); removing a
// goal sets active=0 with a fresh updated_at — the two-way sync never deletes,
// so a hard delete would come back on the next tick.
export const customGoals = sqliteTable("custom_goals", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  year: integer("year").notNull(),
  kind: text("kind").notNull(), // 'pages' | 'hours' | 'days' | 'genre'
  genreName: text("genre_name"), // kind='genre' only: rolled-up genre name
  goalKey: text("goal_key").notNull(), // kind, or 'genre:<lowercased name>'
  target: integer("target").notNull(), // in the kind's unit (pages, hours, days, books)
  active: integer("active").notNull().default(1),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("custom_goals_user_year_key_unique").on(table.userId, table.year, table.goalKey),
]);

// A reader's own audiobook length for a book whose catalog length is unknown
// (about 88% of books in 2026-11). Feeds the Hours listened goal.
export const userAudioLengths = sqliteTable("user_audio_lengths", {
  userId: text("user_id").notNull().references(() => users.id),
  bookId: text("book_id").notNull().references(() => books.id),
  minutes: integer("minutes").notNull(),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  primaryKey({ columns: [table.userId, table.bookId] }),
]);

// A reader's own page count for a book whose catalog page count is missing
// (2026-11-19). Counts toward their Pages read goal only; admins see these as
// suggested values in /admin/book-metadata and decide whether the catalog
// takes them.
export const userPageCounts = sqliteTable("user_page_counts", {
  userId: text("user_id").notNull().references(() => users.id),
  bookId: text("book_id").notNull().references(() => books.id),
  pages: integer("pages").notNull(),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  primaryKey({ columns: [table.userId, table.bookId] }),
]);

// ─── Favorites ───

export const userFavoriteBooks = sqliteTable("user_favorite_books", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  bookId: text("book_id").notNull().references(() => books.id),
  position: integer("position").notNull(),
  addedAt: text("added_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("user_favorite_books_unique").on(table.userId, table.bookId),
]);

// ─── Custom shelves (premium) ───

export const shelves = sqliteTable("shelves", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  description: text("description"),
  color: text("color"), // hex like "#f43f5e", null = default amber
  coverImageUrl: text("cover_image_url"),
  isPublic: integer("is_public", { mode: "boolean" }).notNull().default(false),
  position: integer("position").notNull(),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("shelves_user_slug_unique").on(table.userId, table.slug),
  index("shelves_user_position_idx").on(table.userId, table.position),
]);

export const shelfBooks = sqliteTable("shelf_books", {
  shelfId: text("shelf_id").notNull().references(() => shelves.id, { onDelete: "cascade" }),
  bookId: text("book_id").notNull().references(() => books.id),
  position: integer("position").notNull(),
  note: text("note"),
  addedAt: text("added_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("shelf_books_pk").on(table.shelfId, table.bookId),
  index("shelf_books_shelf_position_idx").on(table.shelfId, table.position),
  index("shelf_books_book_idx").on(table.bookId),
]);

// ─── Shelf follows ───

export const shelfFollows = sqliteTable("shelf_follows", {
  userId: text("user_id").notNull().references(() => users.id),
  shelfId: text("shelf_id").notNull().references(() => shelves.id, { onDelete: "cascade" }),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("shelf_follows_unique").on(table.userId, table.shelfId),
  index("shelf_follows_user_idx").on(table.userId),
  index("shelf_follows_shelf_idx").on(table.shelfId),
]);

// ─── Reading notes / journal ───

export const readingNotes = sqliteTable("reading_notes", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  bookId: text("book_id").notNull().references(() => books.id),
  noteText: text("note_text").notNull(),
  pageNumber: integer("page_number"),
  percentComplete: integer("percent_complete"),
  mood: text("mood"),
  pace: text("pace"),
  isPrivate: integer("is_private", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  index("reading_notes_user_book_idx").on(table.userId, table.bookId),
]);

// ─── Home friend-feed reactions (2026-12-05) ───
// One per reader per feed item. target_key = "<type>:<ownerId>:<bookId>"
// (feed items have no row id of their own); target_user_id = the owner.

export const feedReactions = sqliteTable("feed_reactions", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  targetKey: text("target_key").notNull(),
  targetUserId: text("target_user_id").notNull().references(() => users.id),
  reaction: text("reaction").notNull(),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("feed_reactions_user_target").on(table.userId, table.targetKey),
  index("feed_reactions_target").on(table.targetKey),
]);

// ─── User reading preferences ───

export const userReadingPreferences = sqliteTable("user_reading_preferences", {
  userId: text("user_id").primaryKey().references(() => users.id),
  fictionPreference: text("fiction_preference"), // 'fiction' | 'nonfiction' | 'both' | null
  pageLengthMin: integer("page_length_min"),
  pageLengthMax: integer("page_length_max"),
  pacePreference: text("pace_preference"), // 'slow' | 'medium' | 'fast' | null
  moodPreferences: text("mood_preferences"), // JSON array: ["cozy","dark","funny",...]
  storyFocus: text("story_focus"), // 'worldbuilding' | 'plot' | 'characters' | 'mix' | null
  characterTropes: text("character_tropes"), // JSON array: ["morally-grey","found-family",...] (liked)
  dislikedTropes: text("disliked_tropes"), // JSON array: ["chosen-one",...] (disliked character tropes)
  customContentWarnings: text("custom_content_warnings"), // JSON array of user-typed warnings: ["infidelity","animal death",...]
  textSize: text("text_size"), // 'small' | 'medium' | 'large' | null (null = medium)
  // Reader chose to hide the reading goal / streak (2026-11). Hidden means
  // hidden everywhere — Home, Stats, the widget — but both keep counting, so
  // turning one back on shows the real number.
  hideGoal: integer("hide_goal", { mode: "boolean" }).notNull().default(false),
  hideStreak: integer("hide_streak", { mode: "boolean" }).notNull().default(false),
  onboardingCompleted: integer("onboarding_completed").notNull().default(0),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
});

export const userGenrePreferences = sqliteTable("user_genre_preferences", {
  userId: text("user_id").notNull().references(() => users.id),
  genreName: text("genre_name").notNull(), // Canonical name from genre taxonomy
  preference: text("preference").notNull(), // 'love' | 'dislike'
}, (table) => [
  uniqueIndex("user_genre_pref_unique").on(table.userId, table.genreName),
]);

// Free-tier Discover metering: 3 searches/month (premium = unlimited).
export const discoverUsage = sqliteTable("discover_usage", {
  userId: text("user_id").notNull(),
  month: text("month").notNull(), // 'YYYY-MM'
  count: integer("count").notNull().default(0),
  updatedAt: text("updated_at"),
}, (table) => [
  primaryKey({ columns: [table.userId, table.month] }),
]);

export const userContentPreferences = sqliteTable("user_content_preferences", {
  userId: text("user_id").notNull().references(() => users.id),
  categoryId: text("category_id").notNull(), // e.g. 'violence_gore', 'romance_sex'
  maxTolerance: integer("max_tolerance").notNull(), // 0=none, 1=mild, 2=moderate, 3=heavy, 4=no limit
  // Added 2026-07-15: without it tolerance CHANGES could never sync
  // live<->local (insert-only) — web and app drifted apart.
  updatedAt: text("updated_at"),
}, (table) => [
  uniqueIndex("user_content_pref_unique").on(table.userId, table.categoryId),
]);

// ─── Enrichment status tracking ───

export const enrichmentLog = sqliteTable("enrichment_log", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  bookId: text("book_id").notNull().references(() => books.id),
  status: text("status").notNull(), // "success" | "failed" | "api_exhausted"
  errorMessage: text("error_message"),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  index("enrichment_log_book_idx").on(table.bookId),
  index("enrichment_log_status_idx").on(table.status),
]);

// ─── Hidden books (user-level recommendation exclusion) ───

export const userHiddenBooks = sqliteTable("user_hidden_books", {
  userId: text("user_id").notNull().references(() => users.id),
  bookId: text("book_id").notNull().references(() => books.id),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("user_hidden_books_unique").on(table.userId, table.bookId),
]);

// ─── Social: follows ───

export const userFollows = sqliteTable("user_follows", {
  followerId: text("follower_id").notNull().references(() => users.id),
  followedId: text("followed_id").notNull().references(() => users.id),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("user_follows_unique").on(table.followerId, table.followedId),
  index("user_follows_follower_idx").on(table.followerId),
  index("user_follows_followed_idx").on(table.followedId),
]);

// ─── User blocks ───
// App Review guideline 1.2: readers must be able to block an abusive user.
// One row hides each side from the other (see src/lib/queries/blocks.ts).
// Created by scripts/create-user-blocks-table.ts.

export const userBlocks = sqliteTable("user_blocks", {
  blockerId: text("blocker_id").notNull().references(() => users.id),
  blockedId: text("blocked_id").notNull().references(() => users.id),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("user_blocks_unique").on(table.blockerId, table.blockedId),
  index("user_blocks_blocked_idx").on(table.blockedId),
]);

// ─── Author follows ───

export const authorFollows = sqliteTable("author_follows", {
  userId: text("user_id").notNull().references(() => users.id),
  authorId: text("author_id").notNull().references(() => authors.id),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("author_follows_unique").on(table.userId, table.authorId),
  index("author_follows_user_idx").on(table.userId),
  index("author_follows_author_idx").on(table.authorId),
]);

// ─── TBR Notes (premium) ───

export const tbrNotes = sqliteTable("tbr_notes", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  bookId: text("book_id").notNull().references(() => books.id),
  noteText: text("note_text").notNull(),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("tbr_notes_user_book_unique").on(table.userId, table.bookId),
  index("tbr_notes_user_idx").on(table.userId),
]);

// ─── Notification preferences ───

export const userNotificationPreferences = sqliteTable("user_notification_preferences", {
  userId: text("user_id").primaryKey().references(() => users.id),
  emailNewFollower: integer("email_new_follower", { mode: "boolean" }).notNull().default(true),
  emailNewCorrection: integer("email_new_correction", { mode: "boolean" }).notNull().default(true),
  emailWeeklyDigest: integer("email_weekly_digest", { mode: "boolean" }).notNull().default(false),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  // Push switches (2026-12-05), all on by default.
  pushStreak: integer("push_streak", { mode: "boolean" }).notNull().default(true),
  pushFriendFinished: integer("push_friend_finished", { mode: "boolean" }).notNull().default(true),
  pushReactions: integer("push_reactions", { mode: "boolean" }).notNull().default(true),
  pushWrapped: integer("push_wrapped", { mode: "boolean" }).notNull().default(true),
});

// Who has opened Wrapped, per year — the 12/7 reminder skips them.
export const wrappedViews = sqliteTable("wrapped_views", {
  userId: text("user_id").notNull().references(() => users.id),
  year: integer("year").notNull(),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [primaryKey({ columns: [table.userId, table.year] })]);

// Send log for scheduled notifications: (user, kind, key) is sent at most once.
export const notificationSends = sqliteTable("notification_sends", {
  userId: text("user_id").notNull(),
  kind: text("kind").notNull(),
  key: text("key").notNull(),
  sentAt: text("sent_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [primaryKey({ columns: [table.userId, table.kind, table.key] })]);

// ─── Blocked OpenLibrary keys (prevent re-import of deleted junk) ───

// ─── Landing page curation ───

export const landingPageBooks = sqliteTable("landing_page_books", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  bookSlug: text("book_slug").notNull(),
  type: text("type").notNull().default("parade"), // 'parade' | 'featured'
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
});

export const landingPageCopy = sqliteTable("landing_page_copy", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  sectionKey: text("section_key").notNull().unique(),
  sectionLabel: text("section_label").notNull(),
  content: text("content").notNull(),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
});

// ─── Password reset tokens ───

export const passwordResetTokens = sqliteTable("password_reset_tokens", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  token: text("token").notNull().unique(),
  expiresAt: text("expires_at").notNull(),
  used: integer("used", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
});

export const blockedOlKeys = sqliteTable("blocked_ol_keys", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  openLibraryKey: text("open_library_key").notNull().unique(),
  reason: text("reason"),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
});

// ─── API quota tracking ───
// Daily counter per API (e.g. 'isbndb_search'), used to enforce hard daily limits.
// Primary key is (api_name, date) so we can atomically increment.

export const apiQuotaUsage = sqliteTable("api_quota_usage", {
  apiName: text("api_name").notNull(),
  date: text("date").notNull(), // YYYY-MM-DD in UTC
  count: integer("count").notNull().default(0),
}, (table) => [
  uniqueIndex("api_quota_usage_name_date").on(table.apiName, table.date),
]);

// ─── User notifications ───

export const userNotifications = sqliteTable("user_notifications", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  type: text("type").notNull(), // 'import_complete' | 'enrichment_complete' | etc.
  title: text("title").notNull(),
  message: text("message").notNull(),
  linkUrl: text("link_url"), // optional navigation target when notification is tapped
  read: integer("read", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  index("user_notifications_user_idx").on(table.userId),
]);

// ─── Push devices (2026-12-05) ───
// One row per device token (APNs for now). environment = 'sandbox' for Debug
// builds, 'production' for TestFlight / App Store — they use different APNs
// hosts. Tokens APNs reports as dead are deleted on send.

export const pushDevices = sqliteTable("push_devices", {
  token: text("token").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  platform: text("platform").notNull().default("ios"),
  environment: text("environment").notNull().default("production"),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  index("push_devices_user_idx").on(table.userId),
]);

// ─── Author accounts (2026-11-25) ───
// A reader account linked to an `authors` row, approved by a person on the
// team. Two ways in: the author asks from their author page ("Claim this
// author page", method 'self') or staff link it from /admin/authors
// (method 'staff'). Only 'approved' rows grant the badge and author tools.

export const authorClaims = sqliteTable("author_claims", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  authorId: text("author_id").notNull().references(() => authors.id),
  status: text("status").notNull().default("pending"), // 'pending' | 'approved' | 'rejected' | 'revoked'
  method: text("method").notNull().default("self"), // 'self' | 'staff'
  contactEmail: text("contact_email"),
  evidenceLinks: text("evidence_links"), // free text: website, socials, publisher page
  message: text("message"),
  reviewedBy: text("reviewed_by"),
  reviewedAt: text("reviewed_at"),
  reviewNote: text("review_note"),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  index("author_claims_user_idx").on(table.userId),
  index("author_claims_author_idx").on(table.authorId),
  index("author_claims_status_idx").on(table.status),
]);

// Every change a verified author makes to their own book, with what it
// replaced, so staff can review and revert it (/admin/authors).
export const authorEdits = sqliteTable("author_edits", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id),
  authorId: text("author_id").notNull(),
  bookId: text("book_id").notNull().references(() => books.id),
  kind: text("kind").notNull(), // 'description' | 'rating_confirm' | 'rating_edit'
  categoryId: text("category_id"),
  beforeText: text("before_text"),
  afterText: text("after_text"),
  beforeIntensity: integer("before_intensity"),
  afterIntensity: integer("after_intensity"),
  beforeEvidence: text("before_evidence"),
  revertedAt: text("reverted_at"),
  revertedBy: text("reverted_by"),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  index("author_edits_created_idx").on(table.createdAt),
  index("author_edits_book_idx").on(table.bookId),
]);

// ─── Buddy Reads ───

export const buddyReads = sqliteTable("buddy_reads", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  bookId: text("book_id").notNull().references(() => books.id),
  createdBy: text("created_by").notNull().references(() => users.id),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  description: text("description"),
  status: text("status").notNull().default("active"), // 'active' | 'completed' | 'archived' (= cancelled by the host; hidden from lists)
  isPublic: integer("is_public", { mode: "boolean" }).notNull().default(false),
  inviteCode: text("invite_code").notNull(),
  maxMembers: integer("max_members").notNull().default(20),
  startDate: text("start_date"),
  endDate: text("end_date"),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("buddy_reads_slug_unique").on(table.slug),
  uniqueIndex("buddy_reads_invite_code_unique").on(table.inviteCode),
  index("buddy_reads_book_idx").on(table.bookId),
  index("buddy_reads_created_by_idx").on(table.createdBy),
  index("buddy_reads_status_idx").on(table.status),
]);

export const buddyReadMembers = sqliteTable("buddy_read_members", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  buddyReadId: text("buddy_read_id").notNull().references(() => buddyReads.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id),
  role: text("role").notNull().default("member"), // 'host' | 'member'
  status: text("status").notNull().default("invited"), // 'invited' | 'active' | 'declined' | 'left'
  joinedAt: text("joined_at"),
  premiumRewardClaimed: integer("premium_reward_claimed", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("buddy_read_members_unique").on(table.buddyReadId, table.userId),
  index("buddy_read_members_user_idx").on(table.userId),
]);

export const buddyReadMessages = sqliteTable("buddy_read_messages", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  buddyReadId: text("buddy_read_id").notNull().references(() => buddyReads.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id),
  message: text("message").notNull(),
  // 'message' = typed by a member; 'progress' = a reading update they chose
  // to share; 'status' = an automatic event (started / finished / DNF /
  // paused the book, buddy read finished). Events render as compact rows.
  kind: text("kind").notNull().default("message"),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
}, (table) => [
  index("buddy_read_messages_read_idx").on(table.buddyReadId),
  index("buddy_read_messages_read_created_idx").on(table.buddyReadId, table.createdAt),
]);

// ─── Auth refresh tokens (native app "never log out") ───
// Only the SHA-256 hash of each refresh token is stored (the raw token is a
// high-entropy random string given once to the client). Tokens are rotated on
// use — each refresh revokes the presented token and issues a new one — and
// can be revoked server-side (logout / "log out everywhere"). See
// src/lib/auth/refresh-tokens.ts.
export const authRefreshTokens = sqliteTable("auth_refresh_tokens", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  lastUsedAt: text("last_used_at"),
  revokedAt: text("revoked_at"),
}, (table) => [
  uniqueIndex("auth_refresh_tokens_hash_unique").on(table.tokenHash),
  index("auth_refresh_tokens_user_idx").on(table.userId),
]);

/**
 * Account-deletion audit trail (2026-08-24). NO foreign key to users on
 * purpose — the row is written just before the user record is deleted and
 * must outlive it. Raw email is deliberately not stored; see
 * src/lib/account/deletion-audit.ts for the reasoning.
 */
export const deletedAccounts = sqliteTable("deleted_accounts", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  emailSha256: text("email_sha256").notNull(),
  emailDomain: text("email_domain"),
  username: text("username"),
  source: text("source").notNull(), // 'web' | 'ios'
  accountCreatedAt: text("account_created_at"),
  deletedAt: text("deleted_at").notNull(),
  rowsDeleted: integer("rows_deleted"),
});

// ─── SEO core set ───
// Books whose pages we ask Google to index. Materialised nightly by
// recomputeCoreSet() (src/lib/seo/core-set.ts); pages and sitemaps only read
// it. Not synced: sync-pull/push do not know this table, by design — it is
// derived data and lives on Turso (a local copy only matters for dev).
export const seoIndexBooks = sqliteTable("seo_index_books", {
  bookId: text("book_id").primaryKey(),
  addedAt: text("added_at").notNull().default(sql`(datetime('now'))`),
});
