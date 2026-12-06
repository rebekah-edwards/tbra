/**
 * One-off migration (2026-12-05): feed_reactions table for Home friend-feed
 * reactions (heart / shocked / eyes / clap). Creates it on Turso AND local —
 * the schema rule is Turso first, before any code that reads it deploys.
 * Idempotent (IF NOT EXISTS).
 */
require('dotenv').config({ path: '.env.vercel.local' });
const Database = require('better-sqlite3');
const path = require('path');
const { createGuardedTurso } = require('./lib/turso-guard');

const DDL = [
  `CREATE TABLE IF NOT EXISTS feed_reactions (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    target_key TEXT NOT NULL,
    target_user_id TEXT NOT NULL REFERENCES users(id),
    reaction TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS feed_reactions_user_target ON feed_reactions (user_id, target_key)`,
  `CREATE INDEX IF NOT EXISTS feed_reactions_target ON feed_reactions (target_key)`,
];

(async () => {
  const { remote, shutdown } = await createGuardedTurso({ name: 'migrate-feed-reactions', maxRuntimeMs: 5 * 60 * 1000, queryTimeoutMs: 30_000 });
  for (const q of DDL) await remote.execute(q);
  const t = await remote.execute(`SELECT sql FROM sqlite_master WHERE name = 'feed_reactions'`);
  console.log('turso:', t.rows.length ? 'ok' : 'MISSING');
  const local = new Database(path.join(process.cwd(), 'data', 'tbra.db'));
  for (const q of DDL) local.exec(q);
  console.log('local:', local.prepare(`SELECT name FROM sqlite_master WHERE name = 'feed_reactions'`).get() ? 'ok' : 'MISSING');
  local.close();
  shutdown();
  process.exit(0);
})();
