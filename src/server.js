const express = require('express');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const QRCode = require('qrcode');
const AdmZip = require('adm-zip');
const mammoth = require('mammoth');
const path = require('path');

const crypto = require('crypto');

const { db } = require('./db');
const L = require('./lib');
const pages = require('./pages');

const store = require('./storage');
const { fail } = store;
const PROD = L.BASE_URL.startsWith('https:');
const STRIPE_KEY = process.env.STRIPE_SECRET_KEY;
const STRIPE_PRICE = process.env.STRIPE_PRICE_ID;
const STRIPE_WH = process.env.STRIPE_WEBHOOK_SECRET;

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: 0 }));
app.get('/favicon.ico', async (req, res) => res.status(204).end());
const missing = process.env.VERCEL
  ? [
      'APP_SECRET',
      'DATABASE_URL',
      'R2_BUCKET',
      'R2_ACCOUNT_ID',
      'R2_ACCESS_KEY_ID',
      'R2_SECRET_ACCESS_KEY',
    ].filter((k) => !process.env[k])
  : [];
const unavailable = missing.length > 0;
app.use(async (req, res, next) => {
  res.set({
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (unavailable) {
    if (req.path === '/api/health') return res.status(503).json({ ready: false, missing });
    if (['/', '/docs', '/login', '/signup'].includes(req.path) && req.method === 'GET') return next();
    return res.status(503).json({ error: 'Storage is not connected yet. Please try again later.' });
  }
  await db.ready();
  next();
});
app.get('/api/health', async (req, res) => res.json({ ready: true, direct: store.remote }));

// Stripe webhook needs the raw body, so it is registered before the JSON parser.
app.post('/api/billing/webhook', express.raw({ type: '*/*' }), async (req, res) => {
  if (!STRIPE_WH) return res.status(400).end();
  const sig = req.get('stripe-signature') || '';
  const parts = Object.fromEntries(sig.split(',').map((p) => p.split('=')));
  const expected = crypto.createHmac('sha256', STRIPE_WH).update(`${parts.t}.${req.body}`).digest('hex');
  const given = Buffer.from(parts.v1 || '');
  if (given.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(expected), given))
    return res.status(400).send('bad signature');
  if (!Number.isFinite(Number(parts.t)) || Math.abs(Date.now() / 1000 - Number(parts.t)) > 300)
    return res.status(400).send('stale event');
  const ev = JSON.parse(req.body.toString());
  const obj = ev.data && ev.data.object;
  if (ev.type === 'checkout.session.completed' && obj.client_reference_id) {
    await db
      .prepare("UPDATE users SET plan='pro', stripe_customer=? WHERE id=?")
      .run(obj.customer, Number(obj.client_reference_id));
  } else if (ev.type === 'customer.subscription.deleted') {
    await db.prepare("UPDATE users SET plan='free' WHERE stripe_customer=?").run(obj.customer);
  }
  res.json({ received: true });
});

app.use(express.json({ limit: '4mb', type: (req) => req.method !== 'PUT' && req.is('application/json') }));
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());
app.use('/api/auth', rateLimit(18, 'auth'));

/* ---------------- auth ---------------- */
const cookieOpts = { httpOnly: true, sameSite: 'lax', secure: PROD, maxAge: 1000 * 60 * 60 * 24 * 365 };

app.use(async (req, res, next) => {
  req.user = null;
  const sid = req.cookies.sid;
  if (sid && !req.get('authorization')) {
    req.user =
      (await db
        .prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.created_at>?')
        .get(L.sha256(sid), Date.now() - 365 * 864e5)) || null;
  }
  const auth = req.get('authorization') || '';
  if (!req.user && auth.startsWith('Bearer lis_')) {
    const key = await db.prepare('SELECT * FROM api_keys WHERE key_hash=?').get(L.sha256(auth.slice(7)));
    if (key) {
      req.user = await db.prepare('SELECT * FROM users WHERE id=?').get(key.user_id);
      req.viaApiKey = true;
      await db.prepare('UPDATE api_keys SET last_used_at=? WHERE id=?').run(Date.now(), key.id);
    }
  }
  next();
});

// CSRF guard: cookie-authenticated mutations must come from our own JS (custom header).
app.use('/api', async (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.viaApiKey) return next();
  if (req.path === '/mcp' || req.path.startsWith('/v1/')) return next();
  if (req.get('x-requested-with') !== 'app')
    return res.status(403).json({ error: 'Missing X-Requested-With header' });
  next();
});

async function startSession(res, userId, req) {
  const sid = L.tokenGen();
  await db
    .prepare('INSERT INTO sessions (id,user_id,created_at) VALUES (?,?,?)')
    .run(L.sha256(sid), userId, Date.now());
  res.cookie('sid', sid, cookieOpts);
  if (req.cookies.ot) {
    await db
      .prepare(
        'UPDATE links SET user_id=?,owner_token=NULL, expires_at=? WHERE owner_token=? AND user_id IS NULL AND expires_at>?',
      )
      .run(userId, Date.now() + 30 * 864e5, req.cookies.ot, Date.now());
    res.clearCookie('ot');
  }
}
const requireUser = async (req, res, next) =>
  req.user
    ? next()
    : req.path.startsWith('/api') || req.originalUrl.startsWith('/api')
      ? res.status(401).json({ error: 'Sign in required' })
      : res.redirect('/login?next=' + encodeURIComponent(req.originalUrl));

app.post('/api/auth/signup', async (req, res) => {
  const email = String(req.body.email || '')
    .trim()
    .toLowerCase();
  const password = String(req.body.password || '');
  if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (await db.prepare('SELECT 1 FROM users WHERE email=?').get(email))
    return res.status(409).json({ error: 'An account with that email exists' });
  const info = await db
    .prepare('INSERT INTO users (email,name,pass_hash,created_at) VALUES (?,?,?,?)')
    .run(email, String(req.body.name || '').slice(0, 80), await bcrypt.hash(password, 10), Date.now());
  await startSession(res, info.lastInsertRowid, req);
  res.json({ ok: true });
});
app.post('/api/auth/login', async (req, res) => {
  const u = await db.prepare('SELECT * FROM users WHERE email=?').get(
    String(req.body.email || '')
      .trim()
      .toLowerCase(),
  );
  if (!u || !(await bcrypt.compare(String(req.body.password || ''), u.pass_hash)))
    return res.status(401).json({ error: 'Wrong email or password' });
  await startSession(res, u.id, req);
  res.json({ ok: true });
});
app.post('/api/auth/logout', async (req, res) => {
  if (req.cookies.sid) await db.prepare('DELETE FROM sessions WHERE id=?').run(L.sha256(req.cookies.sid));
  res.clearCookie('sid');
  res.json({ ok: true });
});

/* ---------------- link helpers ---------------- */
const getLink = (slug) => db.prepare('SELECT * FROM links WHERE slug=?').get(slug);
const linkFiles = (id) =>
  db.prepare('SELECT *,name AS orig_name FROM files WHERE link_id=? ORDER BY position, id').all(id);
const isExpired = (l) => l.expires_at && l.expires_at < Date.now();
const isOwner = (req, l) =>
  !!((req.user && l.user_id === req.user.id) || (!l.user_id && l.owner_token && req.cookies.ot === l.owner_token));
const unlockToken = (l) => L.hmac(l.slug + ':' + l.password_hash);
const isUnlocked = (req, l) =>
  !l.password_hash || isOwner(req, l) || req.cookies['u_' + l.slug] === unlockToken(l);
const linkUrl = (l) => `${L.BASE_URL}/${l.slug}`;

// Links are named after the file: /proposal, then /proposal-k7m2 if that name is taken.
async function newSlug(name) {
  const base = L.slugify(name);
  if (base.length >= 3 && !RESERVED.has(base) && !(await getLink(base))) return base;
  if (base.length >= 3) {
    let s;
    for (let i = 0; i < 20; i++) {
      s = `${base}-${L.shortGen()}`;
      if (!(await getLink(s))) return s;
    }
  }
  let s;
  do {
    s = L.slugGen();
  } while (await getLink(s));
  return s;
}

async function removeLinkData(l) {
  for (const f of await linkFiles(l.id)) await store.remove(f.storage_key);
  if (l.kind === 'site') await store.removeSite(l.site_prefix || 'sites/' + l.slug + '/');
  await db.prepare('DELETE FROM links WHERE id=?').run(l.id);
}

function checkedZip(buffer) {
  const zip = new AdmZip(buffer);
  const entries = zip.getEntries();
  if (entries.length > 2000 || entries.reduce((sum, e) => sum + e.header.size, 0) > 128 * L.MB)
    fail(413, 'Archive expands beyond preview limits');
  return entries;
}
async function extractSite(file, prefix) {
  const entries = checkedZip(await store.read(file)).filter(
    (e) => !e.isDirectory && !e.entryName.startsWith('__MACOSX'),
  );
  if (entries.length > 300) fail(413, 'Sites support up to 300 assets.');
  const paths = entries.map((e) => e.entryName);
  if (paths.some((p) => /\\|\0|:/.test(p) || p.split('/').some((s) => !s || s === '.' || s === '..')))
    fail(400, 'Unsafe ZIP path');
  const root = paths[0]?.split('/')[0] + '/';
  const strip = paths.every((p) => p.startsWith(root)) ? root.length : 0;
  if (!paths.some((p) => p.slice(strip) === 'index.html')) fail(400, 'Include index.html in your ZIP.');
  for (const entry of entries) await store.put(prefix + entry.entryName.slice(strip), entry.getData());
}
function actor(req, res) {
  if (req.user) return 'user:' + req.user.id;
  if (!/^[a-zA-Z0-9]{32}$/.test(req.cookies.ot || '')) {
    req.cookies.ot = L.tokenGen();
    res.cookie('ot', req.cookies.ot, cookieOpts);
  }
  return 'guest:' + req.cookies.ot;
}
async function validate(req, files, mode, target) {
  let plan = L.planOf(req.user);
  if (target) {
    const album = await getLink(target);
    if (!album || album.kind !== 'album' || !album.guest_upload || isExpired(album) || !isUnlocked(req, album))
      fail(403, 'This album is not accepting uploads');
    if (files.some((f) => !['image', 'video'].includes(L.fileType(f.name)))) fail(400, 'Choose photos or videos.');
    plan = L.planOf(
      album.user_id ? await db.prepare('SELECT plan FROM users WHERE id=?').get(album.user_id) : null,
    );
  } else {
    if (mode === 'site' && !plan.sites) fail(402, 'Upgrade to Pro to host a website.');
    const row = req.user
      ? await db.prepare('SELECT COUNT(*) c FROM links WHERE user_id=?').get(req.user.id)
      : await db
          .prepare('SELECT COUNT(*) c FROM links WHERE owner_token=? AND user_id IS NULL')
          .get(req.cookies.ot);
    if (row.c >= plan.maxLinks)
      fail(
        402,
        req.user
          ? 'Upgrade to Pro or delete a link.'
          : 'Guests can keep 3 links. Create a free account to keep more.',
      );
  }
  for (const f of files) {
    if (!Number.isSafeInteger(f.size) || f.size < 0) fail(400, 'Specify the file size in bytes.');
    if (f.size > plan.maxFile) fail(413, `${plan.name} allows up to ${L.fmtSize(plan.maxFile)} per file.`);
  }
  return plan;
}
async function publish(req, res, files, options = {}, target = null, html = null) {
  const owner = actor(req, res);
  const mode = html != null ? 'site' : options.mode;
  const title = String(options.title || '')
    .trim()
    .slice(0, 140);
  const plan = await validate(req, files, mode, target);
  if (target && html != null) fail(400, 'Only media can be added to albums.');
  if (!files.length && !html) fail(400, 'Choose a file first.');
  if (mode === 'site' && (target || files.length !== (html ? 0 : 1)))
    fail(400, 'Host one ZIP or HTML page at a time.');
  if (options.password && !plan.passwords) fail(402, 'Sign up to set a password.');
  const password = options.password ? await bcrypt.hash(String(options.password), 10) : null;
  const slug = target || (await newSlug(files[0]?.name || title || 'page'));
  const kind = mode === 'site' ? 'site' : files.length > 1 || mode === 'album' ? 'album' : 'file';
  const prefix = kind === 'site' ? `sites/${slug}/${L.tokenGen()}/` : null;
  try {
    if (html) await store.put(prefix + 'index.html', Buffer.from(html));
    else if (prefix) await extractSite(files[0], prefix);
    return await db.transaction(target ? 'album:' + target : owner, async () => {
      await validate(req, files, mode, target);
      const now = Date.now();
      const id = target
        ? (await getLink(target)).id
        : (
            await db
              .prepare(
                `INSERT INTO links
        (slug,user_id,owner_token,title,kind,password_hash,expires_at,guest_upload,created_at,site_prefix)
        VALUES (?,?,?,?,?,?,?,?,?,?)`,
              )
              .run(
                slug,
                req.user?.id || null,
                req.user ? null : req.cookies.ot,
                title || (files.length > 1 ? files.length + ' files' : files[0]?.name || 'Web page'),
                kind,
                password,
                plan.expiryDays ? now + plan.expiryDays * 864e5 : null,
                mode === 'album' ? 1 : 0,
                now,
                prefix,
              )
          ).lastInsertRowid;
      let pos = target
        ? (await db.prepare('SELECT COALESCE(MAX(position),0) m FROM files WHERE link_id=?').get(id)).m + 1
        : 0;
      for (const f of files) {
        await db
          .prepare(
            `INSERT INTO files(link_id,name,storage_key,mime,ext,type,size,contributor,position,created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?)`,
          )
          .run(
            id,
            f.name,
            f.storage_key,
            require('mime-types').lookup(f.name) || 'application/octet-stream',
            path.extname(f.name).slice(1).toLowerCase(),
            L.fileType(f.name),
            f.size,
            target ? String(options.name || 'Guest').slice(0, 40) : null,
            pos++,
            now,
          );
      }
      return target ? { added: files.length, ok: true } : linkJson(await getLink(slug));
    });
  } catch (e) {
    if (prefix) await store.removeSite(prefix);
    throw e;
  }
}
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * L.MB, files: 100, fields: 10, fieldSize: 4 * L.MB },
});
async function smallUpload(req, res) {
  actor(req, res);
  const body = req.body || {};
  const files = (req.files || []).map((f) => ({
    name: store.nameOf(Buffer.from(f.originalname, 'latin1').toString()),
    size: f.size,
    buffer: f.buffer,
  }));
  const target = req.params.slug;
  await validate(req, files, body.mode, target);
  const saved = [];
  try {
    for (const f of files) {
      f.storage_key = store.keyOf(f.name);
      await store.put(f.storage_key, f.buffer);
      saved.push(f.storage_key);
    }
    const html = typeof body.html === 'string' && body.html.trim() ? body.html : null;
    res.json(await publish(req, res, files, body, target, html));
  } catch (e) {
    await Promise.allSettled(saved.map(store.remove));
    throw e;
  }
}
async function hit(key, limit, ms, amount = 1) {
  const now = Date.now();
  const row = await db
    .prepare(
      `INSERT INTO rate_limits(key,hits,until_ms) VALUES (?,?,?)
    ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN rate_limits.until_ms<=? THEN excluded.hits ELSE rate_limits.hits+excluded.hits END,
    until_ms=CASE WHEN rate_limits.until_ms<=? THEN excluded.until_ms ELSE rate_limits.until_ms END RETURNING hits`,
    )
    .get(key, amount, now + ms, now, now);
  if (row.hits > limit) fail(429, 'Limit reached. Please try again later.');
}
function rateLimit(max, group) {
  return async (req, res, next) => {
    await hit(group + L.hmac(req.ip), max, 60000);
    next();
  };
}
function small(req, res, next) {
  if (!(Number(req.headers['content-length']) <= 4 * L.MB + 128 * 1024))
    fail(413, 'Use direct uploads for files over 4 MB.');
  upload.array('files')(req, res, next);
}

async function linkJson(l, withFiles = true) {
  const out = {
    slug: l.slug,
    url: linkUrl(l),
    title: l.title,
    kind: l.kind,
    views: l.views,
    last_viewed_at: l.last_viewed_at,
    created_at: l.created_at,
    expires_at: l.expires_at,
    has_password: !!l.password_hash,
    allow_download: !!l.allow_download,
    guest_upload: !!l.guest_upload,
    qr: `${L.BASE_URL}/qr/${l.slug}.png`,
  };
  if (withFiles)
    out.files = (await linkFiles(l.id)).map((f) => ({
      id: f.id,
      name: f.orig_name,
      size: f.size,
      type: L.fileType(f.orig_name),
    }));
  return out;
}

/* ---------------- web upload API ---------------- */
app.post('/api/upload', rateLimit(30, 'upload'), small, smallUpload);
async function list(req, res) {
  const rows = await db.prepare('SELECT * FROM links WHERE user_id=? ORDER BY created_at DESC').all(req.user.id);
  res.json(await Promise.all(rows.map((l) => linkJson(l))));
}
app.get('/api/links', requireUser, list);
async function ownedLink(req, res) {
  const l = await getLink(req.params.slug);
  if (!l || !isOwner(req, l)) {
    res.status(404).json({ error: 'Link not found' });
    return null;
  }
  return l;
}

app.patch('/api/links/:slug', async (req, res) => {
  const l = await ownedLink(req, res);
  if (!l) return;
  const plan = L.planOf(req.user);
  const b = req.body;
  const set = {};
  if (b.title != null) set.title = String(b.title).slice(0, 140);
  if (b.allow_download != null) set.allow_download = b.allow_download ? 1 : 0;
  if (b.guest_upload != null && l.kind === 'album') set.guest_upload = b.guest_upload ? 1 : 0;
  if (b.password !== undefined) {
    if (b.password && !plan.passwords)
      return res.status(402).json({ error: 'Create a free account to add passwords' });
    set.password_hash = b.password ? await bcrypt.hash(String(b.password), 10) : null;
  }
  if (b.expires_in_days !== undefined) {
    const d = Number(b.expires_in_days);
    if (!Number.isFinite(d) || d < 0 || d > 36500 || (plan.expiryDays && d > plan.expiryDays))
      fail(400, 'Choose a valid expiry for your plan.');
    if (!d && plan.expiryDays) return res.status(402).json({ error: 'Links that never expire are a Pro feature' });
    set.expires_at = d ? Date.now() + d * 864e5 : null;
  }
  if (b.slug && b.slug !== l.slug) {
    if (req.user?.plan !== 'pro') return res.status(402).json({ error: 'Custom link names are a Pro feature' });
    const s = String(b.slug).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{2,39}$/.test(s) || RESERVED.has(s))
      return res.status(400).json({ error: 'Use 3–40 letters, numbers or dashes' });
    if (await getLink(s)) return res.status(409).json({ error: 'That name is taken' });
    set.slug = s;
  }
  const keys = Object.keys(set);
  if (keys.length)
    await db
      .prepare(`UPDATE links SET ${keys.map((k) => k + '=?').join(',')} WHERE id=?`)
      .run(...keys.map((k) => set[k]), l.id);
  res.json(await linkJson(await db.prepare('SELECT * FROM links WHERE id=?').get(l.id)));
});

app.delete('/api/links/:slug', async (req, res) => {
  const l = await ownedLink(req, res);
  if (!l) return;
  await removeLinkData(l);
  res.json({ ok: true });
});

app.delete('/api/links/:slug/files/:id', async (req, res) => {
  const l = await ownedLink(req, res);
  if (!l) return;
  const f = await db
    .prepare('SELECT *,name AS orig_name FROM files WHERE id=? AND link_id=?')
    .get(req.params.id, l.id);
  if (!f) return res.status(404).json({ error: 'File not found' });
  await store.remove(f.storage_key);
  await db.prepare('DELETE FROM files WHERE id=?').run(f.id);
  res.json({ ok: true });
});

app.get('/api/links/:slug/views', async (req, res) => {
  const l = await ownedLink(req, res);
  if (!l) return;
  const rows = await db
    .prepare(
      'SELECT at AS ts,country,city,device,browser,os,referrer,recipient FROM views WHERE link_id=? ORDER BY at DESC',
    )
    .all(l.id);
  const detailed = L.planOf(req.user).analytics;
  res.json({ link: await linkJson(l, false), detailed, views: detailed ? rows : [] });
});

app.post('/api/links/:slug/contribute', rateLimit(20, 'upload'), small, smallUpload);
app.get('/api/shares', requireUser, async (req, res) =>
  res.json(
    await db
      .prepare(
        'SELECT l.slug,l.title,s.email,s.sent_at,s.opened_at,s.delivered FROM shares s JOIN links l ON l.id=s.link_id WHERE l.user_id=? ORDER BY s.sent_at DESC LIMIT 100',
      )
      .all(req.user.id),
  ),
);
app.patch('/api/settings', requireUser, rateLimit(10, 'settings'), async (req, res) => {
  const { name, password, current } = req.body;
  if (password) {
    if (!(await bcrypt.compare(String(current || ''), req.user.pass_hash)))
      fail(403, 'Check your current password.');
    if (String(password).length < 8) fail(400, 'Use at least 8 characters.');
    await db
      .prepare('UPDATE users SET pass_hash=? WHERE id=?')
      .run(await bcrypt.hash(String(password), 10), req.user.id);
    await db
      .prepare('DELETE FROM sessions WHERE user_id=? AND id<>?')
      .run(req.user.id, L.sha256(req.cookies.sid || ''));
  }
  if (name != null)
    await db.prepare('UPDATE users SET name=? WHERE id=?').run(String(name).trim().slice(0, 80), req.user.id);
  res.json({ ok: true });
});
/* ---------------- API keys ---------------- */
app.get('/api/keys', requireUser, async (req, res) =>
  res.json(
    await db
      .prepare('SELECT id,name,prefix,last_used_at,created_at FROM api_keys WHERE user_id=? ORDER BY id DESC')
      .all(req.user.id),
  ),
);
app.post('/api/keys', requireUser, async (req, res) => {
  const key = 'lis_' + L.tokenGen();
  await db
    .prepare('INSERT INTO api_keys (user_id,name,prefix,key_hash,created_at) VALUES (?,?,?,?,?)')
    .run(
      req.user.id,
      String(req.body.name || 'API key').slice(0, 60),
      key.slice(0, 10),
      L.sha256(key),
      Date.now(),
    );
  res.json({ key });
});
app.delete('/api/keys/:id', requireUser, async (req, res) => {
  await db.prepare('DELETE FROM api_keys WHERE id=? AND user_id=?').run(req.params.id, req.user.id);
  res.json({ ok: true });
});

/* ---------------- Public REST API (v1) ---------------- */
const apiAuth = async (req, res, next) =>
  req.user && req.viaApiKey
    ? next()
    : res.status(401).json({ error: 'Send Authorization: Bearer lis_… (create a key in Settings)' });
app.post('/api/v1/upload', apiAuth, rateLimit(30, 'upload'), small, smallUpload);
app.get('/api/v1/links', apiAuth, list);
require('./uploads')(app, { actor, validate, publish, apiAuth, rateLimit, removeLinkData });
app.get('/api/v1/links/:slug', apiAuth, async (req, res) => {
  const l = await ownedLink(req, res);
  if (l) res.json(await linkJson(l));
});
app.delete('/api/v1/links/:slug', apiAuth, async (req, res) => {
  const l = await ownedLink(req, res);
  if (l) {
    await removeLinkData(l);
    res.json({ ok: true });
  }
});

/* ---------------- MCP server (Streamable HTTP, JSON responses) ---------------- */
const MCP_TOOLS = [
  {
    name: 'upload_file',
    description:
      'Publish a file or web page and get back a shareable link. Use content for text (HTML, Markdown, CSV, code…) or content_base64 for binary files.',
    inputSchema: {
      type: 'object',
      required: ['filename'],
      properties: {
        filename: { type: 'string', description: 'File name with extension, e.g. report.html' },
        content: { type: 'string' },
        content_base64: { type: 'string' },
        title: { type: 'string' },
        password: { type: 'string', description: 'Optional password viewers must enter' },
      },
    },
  },
  {
    name: 'list_links',
    description: 'List your published links with view counts.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_link_views',
    description: 'Get view history for one link.',
    inputSchema: { type: 'object', required: ['slug'], properties: { slug: { type: 'string' } } },
  },
  {
    name: 'email_link',
    description: 'Email one of your links to people. Each recipient gets their own tracked link.',
    inputSchema: {
      type: 'object',
      required: ['slug', 'emails'],
      properties: {
        slug: { type: 'string' },
        emails: { type: 'string', description: 'Comma-separated email addresses' },
        message: { type: 'string' },
      },
    },
  },
  {
    name: 'delete_link',
    description: 'Delete a link and its files.',
    inputSchema: { type: 'object', required: ['slug'], properties: { slug: { type: 'string' } } },
  },
];
app.post('/api/mcp', rateLimit(60, 'mcp'), async (req, res) => {
  const msg = req.body || {};
  const reply = (result) => res.json({ jsonrpc: '2.0', id: msg.id, result });
  const fail = (code, message) => res.json({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  if (msg.id === undefined) return res.status(202).end(); // notification
  if (msg.method === 'initialize')
    return reply({
      protocolVersion: msg.params?.protocolVersion || '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: L.APP_NAME.toLowerCase(), version: '1.0.0' },
    });
  if (msg.method === 'ping') return reply({});
  if (!req.user || !req.viaApiKey) return fail(-32001, 'Unauthorized: add header Authorization: Bearer lis_…');
  if (msg.method === 'tools/list') return reply({ tools: MCP_TOOLS });
  if (msg.method !== 'tools/call') return fail(-32601, 'Method not found');
  const { name, arguments: a = {} } = msg.params || {};
  const text = (t, isError) =>
    reply({
      content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t, null, 2) }],
      isError: !!isError,
    });
  try {
    if (name === 'upload_file') {
      const buf = a.content_base64
        ? Buffer.from(a.content_base64, 'base64')
        : Buffer.from(String(a.content ?? ''), 'utf8');
      const ext = path.extname(a.filename || '').toLowerCase();
      const isHtml = ext === '.html' || ext === '.htm';
      const site = isHtml && L.planOf(req.user).sites;
      const f = { name: store.nameOf(a.filename), size: buf.length, storage_key: store.keyOf(a.filename) };
      if (!site) await store.put(f.storage_key, buf);
      try {
        const l = await publish(req, res, site ? [] : [f], a, null, site ? buf.toString() : null);
        return text('Published: ' + l.url);
      } catch (e) {
        if (!site) await store.remove(f.storage_key);
        throw e;
      }
    }
    if (name === 'list_links')
      return text(
        (
          await db
            .prepare('SELECT * FROM links WHERE user_id=? ORDER BY created_at DESC LIMIT 100')
            .all(req.user.id)
        ).map((l) => ({
          url: linkUrl(l),
          title: l.title,
          views: l.views,
          last_viewed_at: l.last_viewed_at && new Date(l.last_viewed_at).toISOString(),
        })),
      );
    if (name === 'email_link') {
      await hit('mail' + L.hmac(req.ip), 15, 60000);
      const l = await getLink(a.slug);
      if (!l || l.user_id !== req.user.id) return text('Link not found', true);
      const emails = [
        ...new Set(
          String(a.emails || '')
            .split(/[\s,;]+/)
            .map((e) => e.trim().toLowerCase())
            .filter(Boolean),
        ),
      ];
      if (!emails.length) return text('Add at least one valid email address', true);
      const r = await sendShareEmails(req.user, l, emails, String(a.message || '').slice(0, 1000));
      return text(
        r
          .map((x) => `${x.email}: ${x.delivered ? 'sent' : 'not sent (send this link yourself) ' + x.url}`)
          .join('\n'),
      );
    }
    if (name === 'get_link_views' || name === 'delete_link') {
      const l = await getLink(a.slug);
      if (!l || l.user_id !== req.user.id) return text('Link not found', true);
      if (name === 'delete_link') {
        await removeLinkData(l);
        return text('Deleted ' + a.slug);
      }
      if (!L.planOf(req.user).analytics) return text({ views: l.views });
      return text(
        (
          await db
            .prepare(
              'SELECT at AS ts,country,city,device,browser,os,referrer,recipient FROM views WHERE link_id=? ORDER BY at DESC LIMIT 100',
            )
            .all(l.id)
        ).map((v) => ({ ...v, ts: new Date(v.ts).toISOString() })),
      );
    }
    return fail(-32602, 'Unknown tool ' + name);
  } catch (e) {
    return text(e.status && e.status < 500 ? e.message : 'Unable to complete the request', true);
  }
});
app.get('/api/mcp', async (req, res) => res.status(405).set('Allow', 'POST').end());

/* ---------------- email sharing ---------------- */
const RESEND_KEY = process.env.RESEND_API_KEY;
const EMAIL_FROM = process.env.EMAIL_FROM || `${L.APP_NAME} <onboarding@resend.dev>`;
const EMAIL_RE = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]{2,}$/;
const DAILY_EMAILS = { free: 30, pro: 500 };

function emailHtml({ sender, link, url, message, files }) {
  const size = L.fmtSize(files.reduce((a, f) => a + f.size, 0));
  const what =
    link.kind === 'site'
      ? 'a web page'
      : files.length > 1
        ? `${files.length} files (${size})`
        : `a file (${size})`;
  return `<!doctype html><html><body style="margin:0;background:#f4f6f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f1a1a">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e2e7e5;border-radius:18px">
<tr><td style="padding:28px 30px 8px"><div style="font-weight:800;font-size:18px;color:#0e7c66">${L.esc(L.APP_NAME)}</div></td></tr>
<tr><td style="padding:8px 30px 0"><p style="font-size:16px;line-height:1.5;margin:0 0 14px"><b>${L.esc(sender)}</b> shared ${what} with you.</p>
${message ? `<div style="background:#f4f6f5;border-radius:12px;padding:14px 16px;font-size:15px;line-height:1.55;white-space:pre-wrap;margin:0 0 18px">${L.esc(message)}</div>` : ''}
<div style="border:1px solid #e2e7e5;border-radius:12px;padding:14px 16px;margin:0 0 22px"><div style="font-weight:700;font-size:15px">${L.esc(link.title)}</div>
<div style="color:#5f6b6a;font-size:13px;margin-top:3px">${files
    .slice(0, 4)
    .map((f) => L.esc(f.orig_name))
    .join(', ')}${files.length > 4 ? ` and ${files.length - 4} more` : ''}</div></div>
<a href="${url}" style="display:inline-block;background:#0e7c66;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:13px 22px;border-radius:12px">Open ${link.kind === 'site' ? 'page' : files.length > 1 ? 'files' : 'file'}</a>
<p style="color:#5f6b6a;font-size:12.5px;line-height:1.5;margin:22px 0 0">Opens in your browser. No app or account needed.<br>${url}</p></td></tr>
<tr><td style="padding:22px 30px 26px;color:#98a3a1;font-size:12px">Sent with ${L.esc(L.APP_NAME)} on behalf of ${L.esc(sender)}. Reply to this email to answer them directly.</td></tr>
</table></td></tr></table></body></html>`;
}

async function sendShareEmails(user, link, emails, message) {
  if (isExpired(link)) fail(410, 'This link has expired.');
  if (emails.length > 20 || emails.some((e) => !EMAIL_RE.test(e)))
    fail(400, 'Choose up to 20 valid email addresses.');
  await db.transaction('mail:' + user.id, async () => {
    await hit('mail:' + user.id, DAILY_EMAILS[user.plan], 864e5, emails.length);
  });
  const files = await linkFiles(link.id);
  const sender = user.name || user.email;
  const results = [];
  for (const email of emails) {
    const token = L.tokenGen().slice(0, 12);
    const url = `${linkUrl(link)}?r=${token}`;
    let delivered = false,
      error = null;
    if (RESEND_KEY) {
      try {
        const r = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: EMAIL_FROM,
            to: [email],
            reply_to: user.email,
            subject: `${sender} shared “${link.title}” with you`,
            html: emailHtml({ sender, link, url, message, files }),
            text: `${sender} shared "${link.title}" with you.\n\n${message ? message + '\n\n' : ''}Open it: ${url}`,
          }),
        });
        const j = await r.json().catch(() => ({}));
        delivered = r.ok;
        if (!r.ok) error = j.message || 'Email provider rejected the message';
      } catch (e) {
        error = 'Could not reach the email provider';
      }
    }
    await db
      .prepare('INSERT INTO shares (link_id,email,token,message,delivered,sent_at) VALUES (?,?,?,?,?,?)')
      .run(link.id, email, token, message || null, delivered ? 1 : 0, Date.now());
    results.push({ email, url, delivered, error });
  }
  return results;
}

async function handleSend(req, res) {
  const l = await getLink(req.params.slug);
  if (!l || !req.user || l.user_id !== req.user.id)
    return res
      .status(req.user ? 404 : 401)
      .json({ error: req.user ? 'Link not found' : 'Create a free account to send links by email' });
  const raw = Array.isArray(req.body.emails)
    ? req.body.emails.join(',')
    : String(req.body.emails || req.body.to || '');
  const emails = [
    ...new Set(
      raw
        .split(/[\s,;]+/)
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  const bad = emails.filter((e) => !EMAIL_RE.test(e));
  if (!emails.length) return res.status(400).json({ error: 'Add at least one email address' });
  if (bad.length) return res.status(400).json({ error: `Check these addresses: ${bad.join(', ')}` });
  if (emails.length > 20) return res.status(400).json({ error: 'Send to 20 people or fewer at a time' });
  const results = await sendShareEmails(req.user, l, emails, String(req.body.message || '').slice(0, 1000));
  res.json({ configured: !!RESEND_KEY, results });
}
app.post('/api/links/:slug/send', rateLimit(15, 'mail'), handleSend);
app.post('/api/v1/links/:slug/send', apiAuth, rateLimit(15, 'mail'), handleSend);

app.get('/api/links/:slug/shares', async (req, res) => {
  const l = await ownedLink(req, res);
  if (!l) return;
  res.json(
    await db
      .prepare(
        'SELECT email,delivered,sent_at,opened_at,open_count FROM shares WHERE link_id=? ORDER BY sent_at DESC',
      )
      .all(l.id),
  );
});

/* ---------------- billing ---------------- */
async function stripe(pathname, params) {
  const r = await fetch('https://api.stripe.com/v1/' + pathname, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + STRIPE_KEY, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || 'Stripe error');
  return j;
}
app.post('/api/billing/checkout', requireUser, async (req, res) => {
  if (!STRIPE_KEY && !STRIPE_PRICE) {
    // No Stripe configured: demo mode, upgrade instantly so Pro features can be tested.
    await db.prepare("UPDATE users SET plan='pro' WHERE id=?").run(req.user.id); // dev mode: instant upgrade
    return res.json({ url: '/settings?upgraded=1' });
  }
  if (!STRIPE_KEY || !STRIPE_PRICE || !STRIPE_WH) fail(400, 'Billing is not fully configured.');
  try {
    const s = await stripe('checkout/sessions', {
      mode: 'subscription',
      'line_items[0][price]': STRIPE_PRICE,
      'line_items[0][quantity]': '1',
      client_reference_id: String(req.user.id),
      customer_email: req.user.email,
      success_url: L.BASE_URL + '/settings?upgraded=1',
      cancel_url: L.BASE_URL + '/settings',
    });
    res.json({ url: s.url });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
app.post('/api/billing/portal', requireUser, async (req, res) => {
  if (!STRIPE_KEY || !req.user.stripe_customer) {
    if (STRIPE_KEY) return res.status(400).json({ error: 'No subscription found' });
    await db.prepare("UPDATE users SET plan='free' WHERE id=?").run(req.user.id);
    return res.json({ url: '/settings' });
  }
  try {
    const s = await stripe('billing_portal/sessions', {
      customer: req.user.stripe_customer,
      return_url: L.BASE_URL + '/settings',
    });
    res.json({ url: s.url });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ---------------- pages ---------------- */
app.get('/', async (req, res) => res.send(pages.home(req.user, unavailable)));
app.get('/login', async (req, res) => (req.user ? res.redirect('/dashboard') : res.send(pages.auth('login'))));
app.get('/signup', async (req, res) => (req.user ? res.redirect('/dashboard') : res.send(pages.auth('signup'))));
app.get('/dashboard', requireUser, async (req, res) => res.send(pages.dashboard(req.user)));
app.get('/dashboard/:slug', requireUser, async (req, res) => {
  const l = await getLink(req.params.slug);
  if (!l || l.user_id !== req.user.id) return res.status(404).send(pages.notFound());
  res.send(pages.analytics(req.user, l));
});
app.get('/settings', requireUser, async (req, res) => res.send(pages.settings(req.user)));
app.get('/docs', async (req, res) => res.send(pages.docs(req.user)));

app.get('/qr/:slug.png', async (req, res) => {
  const l = await getLink(req.params.slug);
  if (!l) return res.status(404).end();
  const buf = await QRCode.toBuffer(linkUrl(l), {
    width: Math.min(Number(req.query.size) || 512, 2048),
    margin: 2,
    color: { dark: '#111111', light: '#ffffff' },
  });
  res.type('png').set('Cache-Control', 'public, max-age=86400');
  if (req.query.dl) res.attachment(`${l.slug}-qr.png`);
  res.send(buf);
});

/* ---------------- file serving ---------------- */
const SANDBOX_CSP =
  "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads; default-src * data: blob: 'unsafe-inline' 'unsafe-eval'";

async function guard(req, res) {
  const l = await getLink(req.params.slug);
  if (!l || isExpired(l)) {
    res.status(404).end();
    return null;
  }
  if (!isUnlocked(req, l)) {
    res.status(403).end();
    return null;
  }
  return l;
}

app.get('/f/:slug/:id{/:name}', async (req, res) => {
  const l = await guard(req, res);
  if (!l) return;
  const f = await db
    .prepare('SELECT *,name AS orig_name FROM files WHERE id=? AND link_id=?')
    .get(req.params.id, l.id);
  if (!f) return res.status(404).end();
  if (req.query.dl && !l.allow_download && !isOwner(req, l)) return res.sendStatus(403);
  await recordView(req, l);
  const wantsDl = req.query.dl && (l.allow_download || isOwner(req, l));
  // User content is sandboxed so it can never run with our origin's cookies.
  // (PDFs are exempt: browsers refuse to render PDFs inside a sandboxed document.)
  const t = L.fileType(f.orig_name);
  if (t !== 'pdf') res.set('Content-Security-Policy', SANDBOX_CSP);
  if (!l.allow_download && !isOwner(req, l) && ['other', 'doc', 'slides', 'archive'].includes(t))
    return res.sendStatus(403);
  res.type(
    ['code', 'text', 'markdown'].includes(t) || ['csv', 'tsv'].includes(f.ext)
      ? 'text/plain'
      : require('mime-types').lookup(f.name) || 'application/octet-stream',
  );
  res.set('Content-Disposition', `${wantsDl ? 'attachment' : 'inline'}; filename="${store.nameOf(f.name)}"`);
  return store.serve(req, res, f.storage_key, wantsDl);
});

app.get('/x/:slug/:id/docx.html', async (req, res) => {
  const l = await guard(req, res);
  if (!l) return;
  const f = await db
    .prepare('SELECT *,name AS orig_name FROM files WHERE id=? AND link_id=?')
    .get(req.params.id, l.id);
  if (!f) return res.status(404).end();
  try {
    const buffer = await store.read(f);
    checkedZip(buffer);
    const { value } = await mammoth.convertToHtml({ buffer });
    res
      .set('Content-Security-Policy', "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'")
      .send(
        `<!doctype html><meta charset="utf-8"><style>body{font:16px/1.6 Georgia,serif;max-width:760px;margin:40px auto;padding:0 24px;color:#1a1a1a}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:6px}</style>${value}`,
      );
  } catch {
    res.status(500).send('Could not render this document');
  }
});

app.get('/x/:slug/:id/zip.json', async (req, res) => {
  const l = await guard(req, res);
  if (!l) return;
  const f = await db
    .prepare('SELECT *,name AS orig_name FROM files WHERE id=? AND link_id=?')
    .get(req.params.id, l.id);
  if (!f) return res.status(404).end();
  try {
    res.json(
      checkedZip(await store.read(f))
        .slice(0, 1000)
        .map((e) => ({ name: e.entryName, size: e.header.size, dir: e.isDirectory })),
    );
  } catch {
    res.json([]);
  }
});

app.get(/^\/s\/([a-z0-9-]+)(\/.*)?$/, async (req, res) => {
  const slug = req.params[0];
  const rest = req.params[1];
  if (!rest) return res.redirect(301, `/s/${slug}/`);
  req.params.slug = slug;
  const l = await getLink(slug);
  if (!l || isExpired(l) || l.kind !== 'site') return res.status(404).send(pages.notFound());
  if (!isUnlocked(req, l)) return res.redirect('/' + slug);
  const rel = rest.slice(1) + (rest.endsWith('/') ? 'index.html' : '');
  if (rel.split('/').some((s) => !s || s === '.' || s === '..' || s.includes('\\'))) return res.sendStatus(404);
  if (rel.endsWith('.html')) await recordView(req, l);
  res.set('Content-Security-Policy', SANDBOX_CSP).type(path.extname(rel) || 'application/octet-stream');
  return store.serve(req, res, (l.site_prefix || 'sites/' + slug + '/') + rel);
});

/* ---------------- viewer ---------------- */
const RESERVED = new Set([
  'api',
  'static',
  'login',
  'signup',
  'dashboard',
  'settings',
  'docs',
  'qr',
  'f',
  'x',
  's',
  'pricing',
  'admin',
  'app',
  'www',
]);

async function recordView(req, l) {
  const ua = req.get('user-agent') || '';
  const { device, browser, bot, os } = L.parseUA(ua);
  if (bot || req.method === 'HEAD' || isOwner(req, l)) return;
  const visitor = L.hmac(req.ip + ua);
  await db.transaction('view:' + l.id + visitor, async () => {
    const now = Date.now();
    const token = String(req.query.r || '');
    const share = token
      ? await db.prepare('SELECT * FROM shares WHERE token=? AND link_id=?').get(token, l.id)
      : null;
    const recent = await db
      .prepare('SELECT id,recipient FROM views WHERE link_id=? AND visitor=? AND at>? ORDER BY at DESC LIMIT 1')
      .get(l.id, visitor, now - 1800000);
    if (share && (!recent || recent.recipient !== share.email))
      await db
        .prepare('UPDATE shares SET opened_at=COALESCE(opened_at,?),open_count=open_count+1 WHERE id=?')
        .run(now, share.id);
    if (recent) {
      if (share && !recent.recipient)
        await db.prepare('UPDATE views SET recipient=? WHERE id=?').run(share.email, recent.id);
      return;
    }
    let city = '',
      ref = '';
    try {
      city = decodeURIComponent(req.get('x-vercel-ip-city') || '');
    } catch {}
    try {
      ref = new URL(req.get('referer')).hostname;
    } catch {}
    await db
      .prepare(
        'INSERT INTO views (link_id,at,visitor,country,city,device,browser,os,referrer,recipient) VALUES (?,?,?,?,?,?,?,?,?,?)',
      )
      .run(
        l.id,
        now,
        visitor,
        req.get('x-vercel-ip-country') || '',
        city,
        device,
        browser,
        os,
        ref,
        share?.email || null,
      );
    await db.prepare('UPDATE links SET views=views+1,last_viewed_at=? WHERE id=?').run(now, l.id);
  });
}

app.post('/:slug/unlock', rateLimit(15, 'unlock'), async (req, res) => {
  const l = await getLink(req.params.slug);
  if (!l || !l.password_hash || isExpired(l)) return res.redirect('/');
  if (await bcrypt.compare(String(req.body.password || ''), l.password_hash)) {
    res.cookie('u_' + l.slug, unlockToken(l), { ...cookieOpts, maxAge: 1000 * 60 * 60 * 24 * 7 });
    const r = String(req.body.r || '').replace(/[^\w]/g, '');
    return res.redirect('/' + l.slug + (r ? '?r=' + r : ''));
  }
  res.status(401).send(pages.locked(l, 'That password is not right', req.body.r));
});

app.get('/:slug', async (req, res, next) => {
  const slug = req.params.slug.toLowerCase();
  if (RESERVED.has(slug) || !/^[a-z0-9-]{3,40}$/.test(slug)) return next();
  const l = await getLink(slug);
  if (!l) return res.status(404).send(pages.notFound());
  if (isExpired(l)) return res.status(410).send(pages.notFound('This link has expired'));
  if (!isUnlocked(req, l)) return res.send(pages.locked(l, null, req.query.r));
  await recordView(req, l);
  res.send(pages.viewer(l, await linkFiles(l.id), { owner: isOwner(req, l), user: req.user }));
});

app.use(async (req, res) => res.status(404).send(pages.notFound()));
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError)
    return res.status(413).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File too large' : err.message });
  if (res.headersSent) return next(err);
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  if (err.code === '23505' || err.code === 'SQLITE_CONSTRAINT_UNIQUE')
    return res.status(409).json({ error: 'Already exists. Please try again.' });
  console.error(err.name, err.code, err.$metadata?.httpStatusCode);
  res.status(503).json({ error: 'Storage unavailable. Check the connection and try again.' });
});

const PORT = process.env.PORT || 3000;
if (require.main === module && !process.env.VERCEL)
  db.ready().then(() =>
    app.listen(PORT, () => console.log(`${L.APP_NAME} running on ${L.BASE_URL} (port ${PORT})`)),
  );
module.exports = app;
