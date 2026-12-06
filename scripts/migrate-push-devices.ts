/**
 * One-off migration (2026-12-05): push_devices (APNs device tokens). Turso
 * first, then local. Idempotent.
 */
require('dotenv').config({ path: '.env.vercel.local' });
const Database = require('better-sqlite3');
const path = require('path');
const { createGuardedTurso } = require('./lib/turso-guard');

const DDL = [
  `CREATE TABLE IF NOT EXISTS push_devices (
    token TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    platform TEXT NOT NULL DEFAULT 'ios',
    environment TEXT NOT NULL DEFAULT 'production',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS push_devices_user_idx ON push_devices (user_id)`,
];

(async () => {
  const { remote, shutdown } = await createGuardedTurso({ name: 'migrate-push-devices', maxRuntimeMs: 5 * 60 * 1000, queryTimeoutMs: 30_000 });
  for (const q of DDL) await remote.execute(q);
  console.log('turso:', (await remote.execute(`SELECT 1 FROM sqlite_master WHERE name = 'push_devices'`)).rows.length ? 'ok' : 'MISSING');
  const local = new Database(path.join(process.cwd(), 'data', 'tbra.db'));
  for (const q of DDL) local.exec(q);
  console.log('local:', local.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'push_devices'`).get() ? 'ok' : 'MISSING');
  local.close();
  shutdown();
  process.exit(0);
})();
