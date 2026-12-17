const path = require('node:path');
const fs = require('node:fs');
const { AsyncLocalStorage } = require('node:async_hooks');
const context = new AsyncLocalStorage();
const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
const postgres = !!process.env.DATABASE_URL;
const pg = require('pg');
pg.types.setTypeParser(20, Number); // timestamps, byte counts and IDs fit safely
const pool =
  postgres &&
  new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    connectionTimeoutMillis: 10000,
    allowExitOnIdle: true,
  });
let sqlite;
let queue = Promise.resolve();
function serial(fn) {
  const task = queue.then(fn);
  queue = task.catch(() => {});
  return task;
}

const schema = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT,
  pass_hash TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free',
  stripe_customer TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS links (
  id INTEGER PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
  owner_token TEXT,
  title TEXT,
  kind TEXT NOT NULL DEFAULT 'file',          -- file | album | site
  password_hash TEXT,
  expires_at BIGINT,
  allow_download BIGINT NOT NULL DEFAULT 1,
  guest_upload BIGINT NOT NULL DEFAULT 0,
  notify_email BIGINT NOT NULL DEFAULT 1,
  views BIGINT NOT NULL DEFAULT 0,
  last_viewed_at BIGINT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY,
  link_id BIGINT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  mime TEXT,
  ext TEXT,
  type TEXT,
  size BIGINT NOT NULL,
  contributor TEXT,
  position BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS views (
  id INTEGER PRIMARY KEY,
  link_id BIGINT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  at BIGINT NOT NULL,
  visitor TEXT,
  country TEXT,
  city TEXT,
  device TEXT,
  browser TEXT,
  referrer TEXT
);
CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT,
  prefix TEXT NOT NULL,
  key_hash TEXT UNIQUE NOT NULL,
  last_used_at BIGINT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS shares (
  id INTEGER PRIMARY KEY,
  link_id BIGINT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  token TEXT UNIQUE NOT NULL,
  message TEXT,
  delivered BIGINT NOT NULL DEFAULT 0,
  sent_at BIGINT NOT NULL,
  opened_at BIGINT,
  open_count BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_shares_link ON shares(link_id);
CREATE INDEX IF NOT EXISTS idx_links_user ON links(user_id);
CREATE INDEX IF NOT EXISTS idx_links_owner ON links(owner_token);
CREATE INDEX IF NOT EXISTS idx_files_link ON files(link_id);
CREATE INDEX IF NOT EXISTS idx_views_link ON views(link_id, at);
CREATE TABLE IF NOT EXISTS pending_uploads (
 id TEXT PRIMARY KEY, actor TEXT NOT NULL, storage_key TEXT UNIQUE NOT NULL,
 name TEXT NOT NULL, size BIGINT NOT NULL, multipart TEXT,
 target TEXT, created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS rate_limits (
 key TEXT PRIMARY KEY, hits INTEGER NOT NULL, until_ms BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS pending_age ON pending_uploads(created_at);
CREATE INDEX IF NOT EXISTS visitor_time ON views(link_id,visitor,at);
`;

async function migrate() {
  if (postgres) {
    await transaction('migrate', async () => {
      const client = context.getStore();
      await client.query(schema.replaceAll('id INTEGER PRIMARY KEY', 'id BIGSERIAL PRIMARY KEY'));
      await client.query(
        'ALTER TABLE views ADD COLUMN IF NOT EXISTS recipient TEXT, ADD COLUMN IF NOT EXISTS os TEXT; ALTER TABLE links ADD COLUMN IF NOT EXISTS site_prefix TEXT',
      );
    });
    return;
  }
  if (process.env.VERCEL) throw new Error('Configure DATABASE_URL');
  fs.mkdirSync(path.join(DATA_DIR, 'files'), { recursive: true });
  sqlite = new (require('better-sqlite3'))(path.join(DATA_DIR, 'app.db'));
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  function has(table, name) {
    return sqlite
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .some((c) => c.name === name);
  }
  sqlite.transaction(() => {
    for (const [table, old, name] of [
      ['files', 'orig_name', 'name'],
      ['files', 'stored_name', 'storage_key'],
      ['views', 'ts', 'at'],
    ]) {
      if (has(table, old)) sqlite.exec(`ALTER TABLE ${table} RENAME COLUMN ${old} TO ${name}`);
    }
    sqlite.exec(schema);
    for (const [table, name] of [
      ['views', 'recipient'],
      ['views', 'os'],
      ['files', 'type'],
      ['links', 'site_prefix'],
    ]) {
      if (!has(table, name)) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${name} TEXT`);
    }
  })();
}

async function transaction(lock, fn) {
  if (context.getStore()) return fn();
  if (!postgres)
    return serial(async () => {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const result = await context.run(sqlite, fn);
        sqlite.exec('COMMIT');
        return result;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lock]);
    const result = await context.run(client, fn);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

function prepare(sql) {
  async function execute(method, values) {
    if (!postgres) {
      const run = () => sqlite.prepare(sql)[method](...values);
      return context.getStore() ? run() : serial(run);
    }
    let n = 0;
    const returning = method === 'run' && /^INSERT INTO (users|links)\s/i.test(sql);
    const result = await (context.getStore() || pool).query(
      sql.replace(/\?/g, () => '$' + ++n) + (returning ? ' RETURNING id' : ''),
      values,
    );
    if (method === 'run') return { changes: result.rowCount, lastInsertRowid: result.rows[0]?.id };
    return method === 'all' ? result.rows : result.rows[0];
  }
  return Object.fromEntries(['get', 'all', 'run'].map((m) => [m, (...v) => execute(m, v)]));
}
let boot;
const ready = () =>
  (boot ||= migrate().catch((e) => {
    boot = null;
    throw e;
  }));
module.exports = { db: { prepare, transaction, ready }, DATA_DIR };
