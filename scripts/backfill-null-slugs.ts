/**
 * Backfill NULL slugs for PUBLIC books, on BOTH Turso and local data/tbra.db.
 *
 * Public book links are slug-based, so a public book with slug=NULL has no
 * shareable URL (and a NULL slug once broke the iOS profile decode). sync-push
 * NEVER writes slug, so this has to dual-write: Turso directly + local.
 *
 * Additive only: fills NULL slugs, never changes an existing one.
 *
 *   - Slug format is generateBookSlug() from src/lib/utils/slugify.ts (the
 *     helper assignBookSlug() uses), with the same -2, -3 … collision suffix.
 *   - Uniqueness is checked against the union of BOTH databases' books.slug
 *     AND book_slug_history.old_slug — a retired slug 301s to another book in
 *     middleware, so reusing one would hijack an old link.
 *   - If one side already has a slug and the other is NULL, the NULL side
 *     adopts the existing slug instead of minting a new one, so the two
 *     databases converge.
 *   - Each write sets updated_at to the same timestamp on both sides.
 *   - --meili sends a partial {id, slug} update to the Meilisearch books index
 *     for every book written, so search results link to the slug at once.
 *
 * Usage:
 *   npx tsx scripts/backfill-null-slugs.ts            # dry run (default)
 *   npx tsx scripts/backfill-null-slugs.ts --apply    # write both DBs
 *   npx tsx scripts/backfill-null-slugs.ts --apply --meili
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env.vercel.local" });

import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { createGuardedTurso } from "./lib/turso-guard";
import { generateBookSlug } from "../src/lib/utils/slugify";

const APPLY = process.argv.includes("--apply");
const MEILI = process.argv.includes("--meili");
const PAGE = 10_000; // full-books-table queries against Turso must be paged

type Plan = {
  id: string;
  title: string;
  author: string;
  slug: string;
  source: "generated" | "adopt-local" | "adopt-turso";
  writeTurso: boolean;
  writeLocal: boolean;
};

const AUTHOR_SQL = `(SELECT a.name FROM book_authors ba JOIN authors a ON a.id = ba.author_id
   WHERE ba.book_id = b.id
   ORDER BY CASE WHEN ba.role = 'author' THEN 0 ELSE 1 END, ba.rowid LIMIT 1)`;

(async () => {
  const { remote } = await createGuardedTurso({
    name: "backfill-null-slugs",
    maxRuntimeMs: 45 * 60 * 1000,
    queryTimeoutMs: 300_000, // the NULL-slug candidate scan is a full books scan on Turso
  });
  const local = new Database(path.join(process.cwd(), "data", "tbra.db"));
  local.pragma("journal_mode = WAL");
  local.pragma("busy_timeout = 30000");

  console.log(`Mode: ${APPLY ? "APPLY" : "DRY RUN"}${MEILI ? " + meili" : ""}`);

  // 1. Every book's slug on Turso (paged by id) → map + taken set.
  console.log("[1/5] Paging Turso books(id, slug)...");
  const tursoSlug = new Map<string, string | null>();
  let after = "";
  for (;;) {
    const r = await remote.execute({
      sql: `SELECT id, slug FROM books WHERE id > ? ORDER BY id LIMIT ${PAGE}`,
      args: [after],
    });
    for (const row of r.rows) tursoSlug.set(String(row.id), row.slug == null ? null : String(row.slug));
    if (r.rows.length < PAGE) break;
    after = String(r.rows[r.rows.length - 1].id);
  }
  console.log(`  ${tursoSlug.size} Turso books`);

  const localSlug = new Map<string, string | null>();
  for (const r of local.prepare(`SELECT id, slug FROM books`).all() as { id: string; slug: string | null }[]) {
    localSlug.set(r.id, r.slug);
  }
  console.log(`  ${localSlug.size} local books`);

  const taken = new Set<string>();
  for (const s of tursoSlug.values()) if (s) taken.add(s);
  for (const s of localSlug.values()) if (s) taken.add(s);
  const tursoHist = await remote.execute(`SELECT old_slug FROM book_slug_history`);
  for (const r of tursoHist.rows) taken.add(String(r.old_slug));
  for (const r of local.prepare(`SELECT old_slug FROM book_slug_history`).all() as { old_slug: string }[]) {
    taken.add(r.old_slug);
  }
  console.log(`  ${taken.size} taken slugs (books + slug history, both DBs)`);

  // 2. Candidates: public NULL-slug on either side.
  console.log("[2/5] Loading public NULL-slug books...");
  const tCand = await remote.execute(
    `SELECT b.id, b.title, ${AUTHOR_SQL} AS author_name, b.created_at
     FROM books b WHERE b.visibility = 'public' AND b.slug IS NULL`,
  );
  const lCand = local
    .prepare(
      `SELECT b.id, b.title, ${AUTHOR_SQL} AS author_name, b.created_at
       FROM books b WHERE b.visibility = 'public' AND b.slug IS NULL`,
    )
    .all() as { id: string; title: string; author_name: string | null; created_at: string | null }[];
  console.log(`  Turso: ${tCand.rows.length}   local: ${lCand.length}`);

  const cand = new Map<string, { title: string; author: string; created: string }>();
  for (const r of tCand.rows) {
    cand.set(String(r.id), {
      title: String(r.title ?? ""),
      author: String(r.author_name ?? ""),
      created: String(r.created_at ?? ""),
    });
  }
  for (const r of lCand) {
    if (!cand.has(r.id)) cand.set(r.id, { title: r.title ?? "", author: r.author_name ?? "", created: r.created_at ?? "" });
  }

  // Root-cause hint: when were these created?
  const byMonth = new Map<string, number>();
  for (const c of cand.values()) byMonth.set(c.created.slice(0, 7), (byMonth.get(c.created.slice(0, 7)) ?? 0) + 1);
  console.log("  created_at by month:", [...byMonth.entries()].sort().map(([m, n]) => `${m}:${n}`).join(" "));

  // 3. Plan.
  console.log("[3/5] Planning slugs...");
  const plans: Plan[] = [];
  let skipped = 0;
  // Deterministic order so a re-run makes the same choices.
  for (const id of [...cand.keys()].sort()) {
    const c = cand.get(id)!;
    const onTurso = tursoSlug.has(id);
    const onLocal = localSlug.has(id);
    const tS = tursoSlug.get(id) ?? null;
    const lS = localSlug.get(id) ?? null;

    if (tS && !lS) {
      plans.push({ id, title: c.title, author: c.author, slug: tS, source: "adopt-turso", writeTurso: false, writeLocal: onLocal });
      continue;
    }
    if (lS && !tS) {
      // Only adopt local's slug on Turso if no OTHER Turso book holds it.
      plans.push({ id, title: c.title, author: c.author, slug: lS, source: "adopt-local", writeTurso: onTurso, writeLocal: false });
      continue;
    }
    const base = generateBookSlug(c.title.trim(), c.author.trim());
    if (!base) { skipped++; continue; }
    let slug = base;
    let n = 2;
    while (taken.has(slug)) slug = `${base}-${n++}`;
    taken.add(slug);
    plans.push({ id, title: c.title, author: c.author, slug, source: "generated", writeTurso: onTurso, writeLocal: onLocal });
  }

  // adopt-local safety: the slug must not belong to a different Turso book.
  const tursoOwner = new Map<string, string>();
  for (const [id, s] of tursoSlug) if (s) tursoOwner.set(s, id);
  const conflicts = plans.filter((p) => p.source === "adopt-local" && tursoOwner.has(p.slug) && tursoOwner.get(p.slug) !== p.id);
  for (const p of conflicts) p.writeTurso = false;

  const counts = {
    generated: plans.filter((p) => p.source === "generated").length,
    adoptTurso: plans.filter((p) => p.source === "adopt-turso").length,
    adoptLocal: plans.filter((p) => p.source === "adopt-local").length,
    suffixed: plans.filter((p) => p.source === "generated" && /-\d+$/.test(p.slug) && !/-\d+$/.test(generateBookSlug(p.title, p.author))).length,
    noAuthor: plans.filter((p) => !p.author).length,
    untitled: plans.filter((p) => p.slug.startsWith("untitled")).length,
    tursoWrites: plans.filter((p) => p.writeTurso).length,
    localWrites: plans.filter((p) => p.writeLocal).length,
    adoptLocalConflicts: conflicts.length,
    skippedEmpty: skipped,
  };
  console.log(" ", counts);

  // Sample of 20 spread across the list.
  const step = Math.max(1, Math.floor(plans.length / 20));
  console.log("  sample:");
  for (let i = 0; i < plans.length && i / step < 20; i += step) {
    const p = plans[i];
    console.log(`    [${p.source}] "${p.title}" / ${p.author || "(no author)"} → ${p.slug}`);
  }
  const suffixedSample = plans.filter((p) => p.source === "generated" && p.slug !== generateBookSlug(p.title, p.author)).slice(0, 8);
  if (suffixedSample.length) {
    console.log("  collision-suffixed examples:");
    for (const p of suffixedSample) console.log(`    "${p.title}" / ${p.author} → ${p.slug}`);
  }

  fs.mkdirSync("reports", { recursive: true });
  const reportPath = `reports/backfill-null-slugs-${APPLY ? "applied" : "dryrun"}-${new Date().toISOString().slice(0, 10)}.json`;
  fs.writeFileSync(reportPath, JSON.stringify({ counts, plans }, null, 2));
  console.log(`  plan written to ${reportPath}`);

  if (!APPLY) { console.log("DRY RUN — no writes. Re-run with --apply."); local.close(); process.exit(0); }

  // 4. Write. Same updated_at on both sides.
  const stamp = new Date().toISOString(); // ISO, matching what the app writes; same value on both sides
  console.log(`[4/5] Writing (updated_at=${stamp})...`);
  const tPlans = plans.filter((p) => p.writeTurso);
  const CHUNK = 200;
  let tursoUpdated = 0;
  for (let i = 0; i < tPlans.length; i += CHUNK) {
    const chunk = tPlans.slice(i, i + CHUNK);
    const res = await remote.batch(
      chunk.map((p) => ({
        sql: `UPDATE books SET slug = ?, updated_at = ? WHERE id = ? AND slug IS NULL`,
        args: [p.slug, stamp, p.id],
      })),
      "write",
    );
    tursoUpdated += res.reduce((n, r) => n + (r.rowsAffected ?? 0), 0);
    console.log(`  Turso ${Math.min(i + CHUNK, tPlans.length)}/${tPlans.length}`);
  }
  console.log(`  Turso rows updated: ${tursoUpdated}`);

  const stmt = local.prepare(`UPDATE books SET slug = ?, updated_at = ? WHERE id = ? AND slug IS NULL`);
  let localUpdated = 0;
  local.transaction((rows: Plan[]) => {
    for (const p of rows) localUpdated += stmt.run(p.slug, stamp, p.id).changes;
  })(plans.filter((p) => p.writeLocal));
  console.log(`  Local rows updated: ${localUpdated}`);

  // 5. Meilisearch partial update.
  if (MEILI) {
    console.log("[5/5] Meilisearch partial {id, slug} update...");
    const { Meilisearch } = await import("meilisearch");
    const host = process.env.MEILISEARCH_HOST;
    const key = process.env.MEILISEARCH_ADMIN_KEY;
    if (!host || !key) {
      console.log("  ! MEILISEARCH_HOST / MEILISEARCH_ADMIN_KEY missing — skipped");
    } else {
      const index = new Meilisearch({ host, apiKey: key }).index("books");
      // updateDocuments UPSERTS: an id not already in the index becomes a
      // title-less {id, slug} stub that shows up in search (the 2026-11-27 run
      // made 21, all box sets, which sync-meilisearch.ts deliberately leaves
      // out). So only patch ids the index already holds; anything missing gets
      // a full document from the nightly sync.
      const present = new Set<string>();
      const ids = plans.map((p) => p.id);
      for (let i = 0; i < ids.length; i += 500) {
        const res = await fetch(`${host}/indexes/books/documents/fetch`, {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({ ids: ids.slice(i, i + 500), fields: ["id"], limit: 1000 }),
          signal: AbortSignal.timeout(60_000),
        });
        if (!res.ok) throw new Error(`meili fetch ${res.status}: ${await res.text()}`);
        for (const d of ((await res.json()) as { results: { id: string }[] }).results) present.add(d.id);
      }
      const docs = plans.filter((p) => present.has(p.id)).map((p) => ({ id: p.id, slug: p.slug }));
      console.log(`  ${docs.length} of ${plans.length} are in the index; patching those only`);
      for (let i = 0; i < docs.length; i += 1000) {
        const task = await index.updateDocuments(docs.slice(i, i + 1000));
        console.log(`  queued ${Math.min(i + 1000, docs.length)}/${docs.length} (task ${task.taskUid})`);
      }
    }
  }

  const tLeft = await remote.execute(`SELECT COUNT(*) AS n FROM books WHERE visibility='public' AND slug IS NULL`);
  const lLeft = local.prepare(`SELECT COUNT(*) AS n FROM books WHERE visibility='public' AND slug IS NULL`).get() as { n: number };
  console.log(`Done. Public NULL-slug books — Turso: ${tLeft.rows[0].n}, local: ${lLeft.n}`);
  local.close();
  process.exit(0);
})();
