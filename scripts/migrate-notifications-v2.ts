/**
 * One-off migration (2026-12-05): push notification switches + Wrapped views
 * + a send log so scheduled notifications never double-send. Turso first,
 * then local. Idempotent (ADD COLUMN errors on an existing column are ignored).
 */
require('dotenv').config({ path: '.env.vercel.local' });
const Database = require('better-sqlite3');
const path = require('path');
const { createGuardedTurso } = require('./lib/turso-guard');

const DDL = [
  `CREATE TABLE IF NOT EXISTS wrapped_views (
    user_id TEXT NOT NULL REFERENCES users(id),
    year INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, year)
  )`,
  `CREATE TABLE IF NOT EXISTS notification_sends (
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    key TEXT NOT NULL,
    sent_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, kind, key)
  )`,
];
const COLUMNS = ['push_streak', 'push_friend_finished', 'push_reactions', 'push_wrapped'].map(
  (c) => `ALTER TABLE user_notification_preferences ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 1`);

(async () => {
  const { remote, shutdown } = await createGuardedTurso({ name: 'migrate-notifications-v2', maxRuntimeMs: 5 * 60 * 1000, queryTimeoutMs: 30_000 });
  const local = new Database(path.join(process.cwd(), 'data', 'tbra.db'));
  for (const q of DDL) { await remote.execute(q); local.exec(q); }
  for (const q of COLUMNS) {
    try { await remote.execute(q); } catch (e: any) { if (!/duplicate column/i.test(e.message)) throw e; }
    try { local.exec(q); } catch (e: any) { if (!/duplicate column/i.test(e.message)) throw e; }
  }
  const cols = (await remote.execute(`PRAGMA table_info(user_notification_preferences)`)).rows.map((r: any) => r.name);
  console.log('turso prefs cols:', cols.join(','));
  console.log('turso tables:', (await remote.execute(`SELECT name FROM sqlite_master WHERE name IN ('wrapped_views','notification_sends')`)).rows.map((r: any) => r.name).join(','));
  console.log('local prefs cols:', (local.prepare(`PRAGMA table_info(user_notification_preferences)`).all() as any[]).map((r) => r.name).join(','));
  local.close();
  shutdown();
  process.exit(0);
})();
