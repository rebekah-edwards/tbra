# SEO playbook: what went wrong, what we changed, how to build it right next time

Written 2026-12-05. Covers thebasedreader.app (Next.js 16 App Router on Vercel, Turso). The
mechanics of the current setup are summarized in `CLAUDE.md` → "SEO indexing: the core set";
this document is the history and the rules behind it.

---

## 1. What happened

| When | What |
|---|---|
| Spring 2026 | ~104,000 templated book/author/series URLs submitted in sitemaps on a brand-new domain (Ahrefs domain rating ≈ 2). |
| Apr 28–29 | Search impressions (200–1,590/day) fell off a cliff. By July: ~zero. |
| Nov 16 | Search Console showed **1 indexed page** (the homepage). Most book URLs were "unknown to Google" or "Crawled – currently not indexed". |
| Nov 16 → Dec 5 | The fixes below. As of Dec 5, indexing had not visibly improved yet. |

**Diagnosis.** Google decided the site was a large pile of thin, near-duplicate pages from a
domain with no authority, and stopped indexing it. Several technical problems made the pages
look worse than they are (soft 404s, metadata in the wrong place, client-only lists, malformed
slugs). Fixing those is necessary but not enough on its own: authority (other sites linking in)
is still the bottleneck, and only outreach builds that.

---

## 2. Everything we changed

### Nov 16: shrink to a "core set" Google can trust
- **Only complete pages are offered for indexing.** `seo_index_books` (Turso) holds books a
  reader has shelved or reviewed whose page is complete: a cover, a description of 200+
  characters, 6+ real content ratings, public, English, a valid slug. The thresholds live in
  `CORE_GATE` (`src/lib/seo/core-set.ts`) and the table is rebuilt daily by the
  `/api/cron/seo-index` cron. About 8,500 books today.
- **Everything else renders `noindex, follow`.** Series and author pages need 2+ core books.
  The check **fails open**: if the table is missing or tiny, no page gets noindex. A broken job
  must never de-index the site.
- **Sitemaps list only indexable URLs** with a real `lastmod` (the book's `updated_at` date,
  never the request time). There's no `changefreq` or `priority`, since Google ignores both.
- **Real status codes from middleware.** Every page streams (root `loading.tsx`), so a
  `notFound()` or `redirect()` inside a page still answers **HTTP 200**, which Google reads as a
  soft 404. `src/middleware.ts` now answers real 404s and 301s (UUID URLs → slug, retired
  slugs → current one).
- **Title, canonical and robots in `<head>` for Googlebot.** Next streams metadata into
  `<body>` for bots it thinks run JavaScript. `htmlLimitedBots` in `next.config.ts` adds
  Googlebot. It *replaces* Next's default list, so keep the defaults in the regex.
- **No crawlable content behind `/api/`.** robots.txt disallows `/api/`, so a list fetched
  client-side from it is invisible to Google. `/browse` went from "Loading books…" (soft 404)
  to a server-rendered first page; Similar Books is server-rendered too.

### Nov 19: page quality
- Placeholder content ratings ("No evidence found") are hidden server-side for non-admins.
  43% of rating rows were placeholders.
- The logged-out "No reviews yet" block was removed (empty-state text on thousands of pages).
- 166 malformed book slugs, 2 author slugs and 9 series slugs were renamed, with 301s from the
  old ones. Slugify now transliterates Hebrew and Cyrillic.

### Nov 25–27: titles and data
- The book page title became `{Title} by {Author}: Content Warnings & Reviews | tbr*a` (it was
  `What's Inside {book}`, which matched no real search). ` | tbr*a` is dropped past 60
  characters.
- **4,037 public books had no slug.** The nightly import never assigned one. They were fixed
  on both databases.
- Descriptions are now checked for language; 1,296 non-English descriptions were replaced.

### Dec 5: crawl paths and sitemap freshness
- **A–Z book directory**, `/books` and `/books/<letter>?page=N`. The homepage linked about 18
  books and Browse 24 (it's infinite scroll, and `?page=2` just showed page 1), so Google had
  almost no links into the 8,500 indexable books. The directory is server-rendered, 200 books
  per page with numbered pagination, and linked from the footer of every page and from Browse.
  Every indexable book is now two clicks from anywhere.
- **The sitemap index carries a real `<lastmod>`** for each child sitemap: the newest
  `books.updated_at` inside it.
- **www → apex** was already a permanent 308 for every path, including `/sitemap-index.xml`.
  Google treats 308 the same as 301, so nothing needed changing. Remove the old www sitemap in
  Search Console (Sitemaps → the www entry → ⋮ → Remove).

### Dec 16: submit far less
- Search Console showed 4 indexed pages and 1,164 "Crawled – currently not indexed". Google
  had last read the book sitemaps on **June 6** and the sitemap index (Dec 5) reported 0 pages.
- The sitemaps now list only the **500 most-read** core-set books, the authors and series with
  3+ of them, and the static pages (the 27 A–Z letter pages dropped; `/books` stays).
  Nothing new is noindexed: other core-set pages stay indexable and linked, just unsubmitted.
  Knobs: `SITEMAP_BOOK_LIMIT`, `SITEMAP_MIN_BOOKS_FOR_LIST_PAGE` in `src/lib/seo/indexability.ts`.

### Ongoing
- The `seo-request-indexing` daily task submits about 11 top pages a day through Search Console's
  "Request indexing". It needs Chrome signed in to Google and has been **stalled since Nov 29**
  (signed out).

---

## 3. The rules: how to avoid all of this in a cleaner build

Do these from day one on any new site or app web build.

### Indexing strategy
1. **Launch small.** Submit only your best few hundred to few thousand pages. Grow the set as
   Google indexes them. Never submit tens of thousands of templated pages on a new domain.
2. **Gate indexability on completeness.** A page goes into the sitemap only if it has
   real content: no placeholders, no empty states, no "Loading…". Everything else is
   `noindex, follow` until it qualifies. Keep the gate in one file, and make it fail open.
3. **Sitemaps = exactly the indexable set**, with real content dates as `lastmod` (never
   `new Date()`), and a sitemap index whose children carry their own newest date.

### Rendering and HTTP
4. **Decide status codes before streaming starts.** With App Router + `loading.tsx`, a page
   can't change its status once it streams. Put 404/301/410 logic in middleware (or avoid a
   root `loading.tsx` on public content routes). Test with `curl -I`, not a browser.
5. **Server-render everything you want crawled.** Lists, reviews, related books, pagination
   links all go in the first HTML response. Nothing crawlable is fetched client-side, and
   nothing comes from a robots-disallowed path.
6. **Metadata in `<head>` for crawlers.** Check with `curl -A Googlebot` that `<title>`,
   `rel=canonical` and robots meta sit before `</head>`. In Next 15/16, set `htmlLimitedBots`
   to include Googlebot (and keep Next's default list).
7. **One canonical host and protocol.** Redirect www/http permanently at the edge and
   self-canonical every page. Submit only the canonical sitemap.

### URLs and data
8. **Every public entity gets a slug at creation, in every code path**: web actions, imports,
   nightly jobs, admin tools. Add a database check or a daily job that flags any public row with
   a NULL or malformed slug.
9. **Slugs never change silently.** Renames write a history row that middleware turns into
   a 301 (`book_slug_history`, `series_redirects`, `author_redirects`).
10. **Public links use slugs, never UUIDs.** UUID URLs 301 to the slug.
11. **Language and quality gates on every write path** (descriptions, summaries). A
    bulk import must not create pages that fail the indexability gate and then sit there.

### Internal linking
12. **Every indexable page needs a static, server-rendered link path from the homepage.**
    Infinite scroll and client-side "load more" don't count. Give large catalogs an A–Z or
    category directory with numbered pagination, linked site-wide (footer).
13. **Link related entities both ways**: book ↔ author ↔ series, all server-rendered.

### Titles and descriptions
14. **Titles match how people search** (`{Title} by {Author}: Content Warnings & Reviews`),
    unique per page, ≤ 60 characters where possible.
15. **Meta descriptions are unique and written from the page's own data**, never a
    shared template sentence.

### Performance
16. **Cold renders must be fast.** On Nov 19 uncached book pages took 20–40 s to finish
    streaming. Googlebot gets the cold render. Pre-render or cache public pages (ISR) and watch
    cold-load time, not just warm.

### Process
17. **Verify every SEO change against production with curl**, as Googlebot, after deploy:
    status code, `<head>` contents, link counts, sitemap XML. Browser checks hide streaming and
    hydration differences.
18. **Watch Search Console weekly**: indexed count, "Crawled – currently not indexed" and
    "Duplicate without user-selected canonical". Treat a drop as an incident.
19. **Authority is a separate workstream.** Technical fixes don't earn links. Plan outreach
    (book bloggers, BookTok/Bookstagram creators, Christian reading communities, author
    partnerships) alongside launch, not after a collapse.

---

## 4. Quick verification commands

```bash
UA="Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
# Status code + redirects
curl -sI https://www.thebasedreader.app/sitemap-index.xml | head -3
# Title / canonical / robots inside <head>
curl -s -A "$UA" https://thebasedreader.app/book/project-hail-mary-andy-weir | sed -n '1,/<\/head>/p' | grep -oE '<title>[^<]*|rel="canonical"[^>]*|name="robots"[^>]*'
# Crawlable book links on a page
curl -s -A "$UA" https://thebasedreader.app/books/a | grep -o 'href="/book/[^"]*"' | sort -u | wc -l
# Sitemap index with lastmod
curl -s https://thebasedreader.app/sitemap-index.xml
```

---

## 5. Still open

- **Authority / backlinks.** This is the main bottleneck, and only outreach builds it.
- **Search Console:** remove the old www sitemap, then sign Chrome back into Google so the
  daily request-indexing task resumes.
- **Cold render speed** of uncached book pages (Nov 19 finding, not yet investigated).
- **Grow the core set** by loosening `CORE_GATE` once the indexed share holds. Check Search
  Console 4–8 weeks after Dec 5.
- **Series pages:** a short server-rendered intro line, so they aren't just a cover grid.
