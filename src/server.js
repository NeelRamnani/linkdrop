const express = require('express');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const QRCode = require('qrcode');
const AdmZip = require('adm-zip');
const mammoth = require('mammoth');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const { db, DATA_DIR } = require('./db');
const L = require('./lib');
const pages = require('./pages');

const FILES_DIR = path.join(DATA_DIR, 'files');
const SITES_DIR = path.join(DATA_DIR, 'sites');
const PROD = process.env.NODE_ENV === 'production';
const STRIPE_KEY = process.env.STRIPE_SECRET_KEY;
const STRIPE_PRICE = process.env.STRIPE_PRICE_ID;
const STRIPE_WH = process.env.STRIPE_WEBHOOK_SECRET;

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Stripe webhook needs the raw body, so it is registered before the JSON parser.
app.post('/api/billing/webhook', express.raw({ type: '*/*' }), (req, res) => {
  if (!STRIPE_WH) return res.status(400).end();
  const sig = req.get('stripe-signature') || '';
  const parts = Object.fromEntries(sig.split(',').map((p) => p.split('=')));
  const expected = crypto.createHmac('sha256', STRIPE_WH).update(`${parts.t}.${req.body}`).digest('hex');
  const given = Buffer.from(parts.v1 || '');
  if (given.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(expected), given)) return res.status(400).send('bad signature');
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return res.status(400).send('stale event');
  const ev = JSON.parse(req.body.toString());
  const obj = ev.data && ev.data.object;
  if (ev.type === 'checkout.session.completed' && obj.client_reference_id) {
    db.prepare("UPDATE users SET plan='pro', stripe_customer=? WHERE id=?").run(obj.customer, Number(obj.client_reference_id));
  } else if (ev.type === 'customer.subscription.deleted') {
    db.prepare("UPDATE users SET plan='free' WHERE stripe_customer=?").run(obj.customer);
  }
  res.json({ received: true });
});

app.use(express.json({ limit: '60mb' }));
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: PROD ? '7d' : 0 }));

/* ---------------- auth ---------------- */
const cookieOpts = { httpOnly: true, sameSite: 'lax', secure: PROD, maxAge: 1000 * 60 * 60 * 24 * 365 };

app.use((req, res, next) => {
  req.user = null;
  const sid = req.cookies.sid;
  if (sid) {
    req.user = db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=?').get(L.sha256(sid)) || null;
  }
  const auth = req.get('authorization') || '';
  if (!req.user && auth.startsWith('Bearer lis_')) {
    const key = db.prepare('SELECT * FROM api_keys WHERE key_hash=?').get(L.sha256(auth.slice(7)));
    if (key) {
      req.user = db.prepare('SELECT * FROM users WHERE id=?').get(key.user_id);
      req.viaApiKey = true;
      db.prepare('UPDATE api_keys SET last_used_at=? WHERE id=?').run(Date.now(), key.id);
    }
  }
  next();
});

// CSRF guard: cookie-authenticated mutations must come from our own JS (custom header).
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.viaApiKey) return next();
  if (req.path.startsWith('/mcp') || req.path.startsWith('/v1')) return next();
  if (req.get('x-requested-with') !== 'app') return res.status(403).json({ error: 'Missing X-Requested-With header' });
  next();
});

function startSession(res, userId, req) {
  const sid = L.tokenGen();
  db.prepare('INSERT INTO sessions (id,user_id,created_at) VALUES (?,?,?)').run(L.sha256(sid), userId, Date.now());
  res.cookie('sid', sid, cookieOpts);
  if (req.cookies.ot) db.prepare('UPDATE links SET user_id=?, expires_at=? WHERE owner_token=? AND user_id IS NULL').run(userId, Date.now() + 30 * 864e5, req.cookies.ot);
}
const requireUser = (req, res, next) => req.user ? next() : (req.path.startsWith('/api') || req.originalUrl.startsWith('/api') ? res.status(401).json({ error: 'Sign in required' }) : res.redirect('/login?next=' + encodeURIComponent(req.originalUrl)));

app.post('/api/auth/signup', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) return res.status(409).json({ error: 'An account with that email exists' });
  const info = db.prepare('INSERT INTO users (email,name,pass_hash,created_at) VALUES (?,?,?,?)').run(email, String(req.body.name || '').slice(0, 80), await bcrypt.hash(password, 10), Date.now());
  startSession(res, info.lastInsertRowid, req);
  res.json({ ok: true });
});
app.post('/api/auth/login', async (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(String(req.body.email || '').trim().toLowerCase());
  if (!u || !(await bcrypt.compare(String(req.body.password || ''), u.pass_hash))) return res.status(401).json({ error: 'Wrong email or password' });
  startSession(res, u.id, req);
  res.json({ ok: true });
});
app.post('/api/auth/logout', (req, res) => {
  if (req.cookies.sid) db.prepare('DELETE FROM sessions WHERE id=?').run(L.sha256(req.cookies.sid));
  res.clearCookie('sid');
  res.json({ ok: true });
});

/* ---------------- link helpers ---------------- */
const getLink = (slug) => db.prepare('SELECT * FROM links WHERE slug=?').get(slug);
const linkFiles = (id) => db.prepare('SELECT * FROM files WHERE link_id=? ORDER BY position, id').all(id);
const isExpired = (l) => l.expires_at && l.expires_at < Date.now();
const isOwner = (req, l) => (req.user && l.user_id === req.user.id) || (!l.user_id && l.owner_token && req.cookies.ot === l.owner_token);
const unlockToken = (l) => L.hmac(l.slug + ':' + l.password_hash);
const isUnlocked = (req, l) => !l.password_hash || isOwner(req, l) || req.cookies['u_' + l.slug] === unlockToken(l);
const linkUrl = (l) => `${L.BASE_URL}/${l.slug}`;

// Links are named after the file: /proposal, then /proposal-k7m2 if that name is taken.
function newSlug(name) {
  const base = L.slugify(name);
  if (base.length >= 3 && !RESERVED.has(base) && !getLink(base)) return base;
  if (base.length >= 2) { let s; for (let i = 0; i < 20; i++) { s = `${base}-${L.shortGen()}`; if (!getLink(s)) return s; } }
  let s; do { s = L.slugGen(); } while (getLink(s)); return s;
}

function removeLinkData(l) {
  for (const f of linkFiles(l.id)) fs.rm(path.join(FILES_DIR, f.stored_name), { force: true }, () => {});
  fs.rm(path.join(SITES_DIR, l.slug), { recursive: true, force: true }, () => {});
  db.prepare('DELETE FROM links WHERE id=?').run(l.id);
}

function extractSite(zipPath, slug) {
  const dest = path.join(SITES_DIR, slug);
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries().filter((e) => !e.isDirectory && !e.entryName.startsWith('__MACOSX'));
  // Strip a single wrapping folder (common when zipping a folder).
  const firsts = new Set(entries.map((e) => e.entryName.split('/')[0]));
  const strip = firsts.size === 1 && entries.every((e) => e.entryName.includes('/')) ? [...firsts][0] + '/' : '';
  if (!entries.some((e) => e.entryName.slice(strip.length).toLowerCase() === 'index.html')) throw new Error('The ZIP needs an index.html at its top level');
  for (const e of entries) {
    const rel = e.entryName.slice(strip.length);
    const out = path.resolve(dest, rel);
    if (!out.startsWith(dest + path.sep)) continue; // zip-slip guard
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, e.getData());
  }
}

/**
 * Create a link from stored files. files: [{orig_name, stored_name, size, mime}]
 * mode: 'auto' | 'album' | 'site'
 */
function createLink({ req, user, files, mode = 'auto', title, html, ownerToken }) {
  const plan = L.planOf(user);
  for (const f of files) if (f.size > plan.maxFile) throw Object.assign(new Error(`${f.orig_name} is over the ${L.fmtSize(plan.maxFile)} limit on the ${plan.name} plan`), { status: 413 });
  const count = user ? db.prepare('SELECT COUNT(*) c FROM links WHERE user_id=?').get(user.id).c
    : db.prepare('SELECT COUNT(*) c FROM links WHERE owner_token=? AND user_id IS NULL').get(ownerToken).c;
  if (count >= plan.maxLinks) throw Object.assign(new Error(user ? `The ${plan.name} plan allows ${plan.maxLinks} links. Upgrade to Pro for unlimited links.` : 'Guests can keep 3 links. Create a free account to keep more.'), { status: 402 });

  const slug = newSlug(title || (files[0] && files[0].orig_name) || 'page');
  let kind = files.length > 1 || mode === 'album' ? 'album' : 'file';
  if (html != null || mode === 'site') {
    if (!plan.sites) throw Object.assign(new Error('Hosted sites and HTML pages are a Pro feature'), { status: 402 });
    kind = 'site';
    const dest = path.join(SITES_DIR, slug);
    if (html != null) { fs.mkdirSync(dest, { recursive: true }); fs.writeFileSync(path.join(dest, 'index.html'), html); }
    else extractSite(path.join(FILES_DIR, files[0].stored_name), slug);
  }
  const autoTitle = title || (kind === 'site' ? (files[0] ? files[0].orig_name.replace(/\.zip$/i, '') : 'Web page') : files.length > 1 ? `${files.length} files` : files[0].orig_name);
  const expires = plan.expiryDays ? Date.now() + plan.expiryDays * 864e5 : null;
  const tx = db.transaction(() => {
    const info = db.prepare(`INSERT INTO links (slug,user_id,owner_token,title,kind,expires_at,guest_upload,created_at) VALUES (?,?,?,?,?,?,?,?)`)
      .run(slug, user ? user.id : null, user ? null : ownerToken, autoTitle.slice(0, 140), kind, expires, mode === 'album' ? 1 : 0, Date.now());
    files.forEach((f, i) => db.prepare('INSERT INTO files (link_id,orig_name,stored_name,mime,ext,size,position,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(info.lastInsertRowid, L.safeName(f.orig_name), f.stored_name, f.mime, path.extname(f.orig_name).slice(1).toLowerCase(), f.size, i, Date.now()));
  });
  tx();
  return getLink(slug);
}

const storage = multer.diskStorage({
  destination: FILES_DIR,
  filename: (req, file, cb) => cb(null, L.tokenGen() + path.extname(file.originalname).toLowerCase().replace(/[^.\w]/g, '')),
});
const upload = multer({ storage, limits: { fileSize: L.PLANS.pro.maxFile, files: 200 } });
const multerFiles = (fl) => (fl || []).map((f) => ({ orig_name: Buffer.from(f.originalname, 'latin1').toString('utf8'), stored_name: f.filename, size: f.size, mime: f.mimetype }));
const cleanup = (fl) => (fl || []).forEach((f) => fs.rm(f.path, { force: true }, () => {}));

// Simple per-IP rate limit for uploads.
const hits = new Map();
function rateLimit(max, windowMs) {
  return (req, res, next) => {
    const k = req.ip + req.path; const now = Date.now();
    const arr = (hits.get(k) || []).filter((t) => now - t < windowMs); arr.push(now); hits.set(k, arr);
    if (arr.length > max) return res.status(429).json({ error: 'Too many uploads, slow down a little' });
    next();
  };
}

function linkJson(l, withFiles = true) {
  const out = {
    slug: l.slug, url: linkUrl(l), title: l.title, kind: l.kind, views: l.views, last_viewed_at: l.last_viewed_at,
    created_at: l.created_at, expires_at: l.expires_at, has_password: !!l.password_hash, allow_download: !!l.allow_download,
    guest_upload: !!l.guest_upload, qr: `${L.BASE_URL}/qr/${l.slug}.png`,
  };
  if (withFiles) out.files = linkFiles(l.id).map((f) => ({ id: f.id, name: f.orig_name, size: f.size, type: L.fileType(f.orig_name) }));
  return out;
}

/* ---------------- web upload API ---------------- */
app.post('/api/upload', rateLimit(30, 60_000), upload.array('files'), (req, res) => {
  try {
    let ot = req.cookies.ot;
    if (!req.user && !ot) { ot = L.tokenGen(); res.cookie('ot', ot, cookieOpts); }
    const files = multerFiles(req.files);
    const html = typeof req.body.html === 'string' && req.body.html.trim() ? req.body.html : null;
    if (!files.length && html == null) return res.status(400).json({ error: 'No file received' });
    const link = createLink({ req, user: req.user, files, mode: req.body.mode, title: req.body.title, html, ownerToken: ot });
    res.json(linkJson(link));
  } catch (e) { cleanup(req.files); res.status(e.status || 400).json({ error: e.message }); }
});

app.get('/api/links', requireUser, (req, res) => {
  res.json(db.prepare('SELECT * FROM links WHERE user_id=? ORDER BY created_at DESC').all(req.user.id).map((l) => linkJson(l)));
});

function ownedLink(req, res) {
  const l = getLink(req.params.slug);
  if (!l || !isOwner(req, l)) { res.status(404).json({ error: 'Link not found' }); return null; }
  return l;
}

app.patch('/api/links/:slug', async (req, res) => {
  const l = ownedLink(req, res); if (!l) return;
  const plan = L.planOf(req.user);
  const b = req.body; const set = {};
  if (b.title != null) set.title = String(b.title).slice(0, 140);
  if (b.allow_download != null) set.allow_download = b.allow_download ? 1 : 0;
  if (b.guest_upload != null) set.guest_upload = b.guest_upload ? 1 : 0;
  if (b.password !== undefined) {
    if (b.password && !plan.passwords) return res.status(402).json({ error: 'Create a free account to add passwords' });
    set.password_hash = b.password ? await bcrypt.hash(String(b.password), 10) : null;
  }
  if (b.expires_in_days !== undefined) {
    const d = Number(b.expires_in_days);
    if (!d && plan.expiryDays) return res.status(402).json({ error: 'Links that never expire are a Pro feature' });
    set.expires_at = d ? Date.now() + d * 864e5 : null;
  }
  if (b.slug && b.slug !== l.slug) {
    if (req.user?.plan !== 'pro') return res.status(402).json({ error: 'Custom link names are a Pro feature' });
    const s = String(b.slug).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{2,39}$/.test(s) || RESERVED.has(s)) return res.status(400).json({ error: 'Use 3–40 letters, numbers or dashes' });
    if (getLink(s)) return res.status(409).json({ error: 'That name is taken' });
    set.slug = s;
    if (l.kind === 'site' && fs.existsSync(path.join(SITES_DIR, l.slug))) fs.renameSync(path.join(SITES_DIR, l.slug), path.join(SITES_DIR, s));
  }
  const keys = Object.keys(set);
  if (keys.length) db.prepare(`UPDATE links SET ${keys.map((k) => k + '=?').join(',')} WHERE id=?`).run(...keys.map((k) => set[k]), l.id);
  res.json(linkJson(db.prepare('SELECT * FROM links WHERE id=?').get(l.id)));
});

app.delete('/api/links/:slug', (req, res) => {
  const l = ownedLink(req, res); if (!l) return;
  removeLinkData(l); res.json({ ok: true });
});

app.delete('/api/links/:slug/files/:id', (req, res) => {
  const l = ownedLink(req, res); if (!l) return;
  const f = db.prepare('SELECT * FROM files WHERE id=? AND link_id=?').get(req.params.id, l.id);
  if (!f) return res.status(404).json({ error: 'File not found' });
  fs.rm(path.join(FILES_DIR, f.stored_name), { force: true }, () => {});
  db.prepare('DELETE FROM files WHERE id=?').run(f.id);
  res.json({ ok: true });
});

app.get('/api/links/:slug/views', (req, res) => {
  const l = ownedLink(req, res); if (!l) return;
  const rows = db.prepare('SELECT ts,country,city,device,browser,referrer,recipient FROM views WHERE link_id=? ORDER BY ts DESC LIMIT 500').all(l.id);
  const detailed = L.planOf(req.user).analytics;
  res.json({ link: linkJson(l, false), detailed, views: detailed ? rows : rows.map((r) => ({ ts: r.ts, recipient: r.recipient })) });
});

// Guests add photos to a shared album.
app.post('/api/links/:slug/contribute', rateLimit(20, 60_000), upload.array('files'), (req, res) => {
  const l = getLink(req.params.slug);
  if (!l || isExpired(l) || !l.guest_upload || !isUnlocked(req, l)) { cleanup(req.files); return res.status(403).json({ error: 'This album is not accepting uploads' }); }
  const files = multerFiles(req.files).filter((f) => ['image', 'video'].includes(L.fileType(f.orig_name)));
  const ownerPlan = L.planOf(l.user_id ? db.prepare('SELECT * FROM users WHERE id=?').get(l.user_id) : null);
  const max = db.prepare('SELECT COALESCE(MAX(position),0) m FROM files WHERE link_id=?').get(l.id).m;
  const who = String(req.body.name || 'Guest').slice(0, 40);
  files.forEach((f, i) => {
    if (f.size > ownerPlan.maxFile) return;
    db.prepare('INSERT INTO files (link_id,orig_name,stored_name,mime,ext,size,contributor,position,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(l.id, L.safeName(f.orig_name), f.stored_name, f.mime, path.extname(f.orig_name).slice(1).toLowerCase(), f.size, who, max + 1 + i, Date.now());
  });
  const kept = new Set(db.prepare('SELECT stored_name FROM files WHERE link_id=?').all(l.id).map((r) => r.stored_name));
  (req.files || []).forEach((f) => { if (!kept.has(f.filename)) fs.rm(f.path, { force: true }, () => {}); });
  res.json({ ok: true, added: files.length });
});

/* ---------------- API keys ---------------- */
app.get('/api/keys', requireUser, (req, res) => res.json(db.prepare('SELECT id,name,prefix,last_used_at,created_at FROM api_keys WHERE user_id=? ORDER BY id DESC').all(req.user.id)));
app.post('/api/keys', requireUser, (req, res) => {
  const key = 'lis_' + L.tokenGen();
  db.prepare('INSERT INTO api_keys (user_id,name,prefix,key_hash,created_at) VALUES (?,?,?,?,?)').run(req.user.id, String(req.body.name || 'API key').slice(0, 60), key.slice(0, 10), L.sha256(key), Date.now());
  res.json({ key });
});
app.delete('/api/keys/:id', requireUser, (req, res) => { db.prepare('DELETE FROM api_keys WHERE id=? AND user_id=?').run(req.params.id, req.user.id); res.json({ ok: true }); });

/* ---------------- Public REST API (v1) ---------------- */
const apiAuth = (req, res, next) => req.user && req.viaApiKey ? next() : res.status(401).json({ error: 'Send Authorization: Bearer lis_… (create a key in Settings)' });
app.post('/api/v1/upload', apiAuth, upload.array('files'), (req, res) => {
  try {
    const files = multerFiles(req.files);
    const html = typeof req.body.html === 'string' && req.body.html ? req.body.html : null;
    if (!files.length && html == null) return res.status(400).json({ error: 'Send one or more "files" fields, or an "html" field' });
    const link = createLink({ req, user: req.user, files, mode: req.body.mode, title: req.body.title, html });
    if (req.body.password) db.prepare('UPDATE links SET password_hash=? WHERE id=?').run(bcrypt.hashSync(String(req.body.password), 10), link.id);
    res.json(linkJson(getLink(link.slug)));
  } catch (e) { cleanup(req.files); res.status(e.status || 400).json({ error: e.message }); }
});
app.get('/api/v1/links', apiAuth, (req, res) => res.json(db.prepare('SELECT * FROM links WHERE user_id=? ORDER BY created_at DESC').all(req.user.id).map((l) => linkJson(l))));
app.get('/api/v1/links/:slug', apiAuth, (req, res) => { const l = ownedLink(req, res); if (l) res.json(linkJson(l)); });
app.delete('/api/v1/links/:slug', apiAuth, (req, res) => { const l = ownedLink(req, res); if (l) { removeLinkData(l); res.json({ ok: true }); } });

/* ---------------- MCP server (Streamable HTTP, JSON responses) ---------------- */
const MCP_TOOLS = [
  { name: 'upload_file', description: 'Publish a file or web page and get back a shareable link. Use content for text (HTML, Markdown, CSV, code…) or content_base64 for binary files.',
    inputSchema: { type: 'object', required: ['filename'], properties: {
      filename: { type: 'string', description: 'File name with extension, e.g. report.html' },
      content: { type: 'string' }, content_base64: { type: 'string' },
      title: { type: 'string' }, password: { type: 'string', description: 'Optional password viewers must enter' } } } },
  { name: 'list_links', description: 'List your published links with view counts.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_link_views', description: 'Get view history for one link.', inputSchema: { type: 'object', required: ['slug'], properties: { slug: { type: 'string' } } } },
  { name: 'email_link', description: 'Email one of your links to people. Each recipient gets their own tracked link.', inputSchema: { type: 'object', required: ['slug', 'emails'], properties: { slug: { type: 'string' }, emails: { type: 'string', description: 'Comma-separated email addresses' }, message: { type: 'string' } } } },
  { name: 'delete_link', description: 'Delete a link and its files.', inputSchema: { type: 'object', required: ['slug'], properties: { slug: { type: 'string' } } } },
];
app.post('/api/mcp', async (req, res) => {
  const msg = req.body || {};
  const reply = (result) => res.json({ jsonrpc: '2.0', id: msg.id, result });
  const fail = (code, message) => res.json({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  if (msg.id === undefined) return res.status(202).end(); // notification
  if (msg.method === 'initialize') return reply({ protocolVersion: msg.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: L.APP_NAME.toLowerCase(), version: '1.0.0' } });
  if (msg.method === 'ping') return reply({});
  if (!req.user || !req.viaApiKey) return fail(-32001, 'Unauthorized: add header Authorization: Bearer lis_…');
  if (msg.method === 'tools/list') return reply({ tools: MCP_TOOLS });
  if (msg.method !== 'tools/call') return fail(-32601, 'Method not found');
  const { name, arguments: a = {} } = msg.params || {};
  const text = (t, isError) => reply({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t, null, 2) }], isError: !!isError });
  try {
    if (name === 'upload_file') {
      const buf = a.content_base64 ? Buffer.from(a.content_base64, 'base64') : Buffer.from(String(a.content ?? ''), 'utf8');
      const ext = path.extname(a.filename || '').toLowerCase();
      const isHtml = ext === '.html' || ext === '.htm';
      let link;
      if (isHtml && L.planOf(req.user).sites) link = createLink({ req, user: req.user, files: [], html: buf.toString('utf8'), title: a.title || a.filename });
      else {
        const stored = L.tokenGen() + ext.replace(/[^.\w]/g, '');
        fs.writeFileSync(path.join(FILES_DIR, stored), buf);
        try { link = createLink({ req, user: req.user, files: [{ orig_name: a.filename, stored_name: stored, size: buf.length, mime: '' }], title: a.title }); }
        catch (e) { fs.rmSync(path.join(FILES_DIR, stored), { force: true }); throw e; }
      }
      if (a.password) db.prepare('UPDATE links SET password_hash=? WHERE id=?').run(bcrypt.hashSync(String(a.password), 10), link.id);
      return text(`Published: ${linkUrl(link)}`);
    }
    if (name === 'list_links') return text(db.prepare('SELECT * FROM links WHERE user_id=? ORDER BY created_at DESC LIMIT 100').all(req.user.id).map((l) => ({ url: linkUrl(l), title: l.title, views: l.views, last_viewed_at: l.last_viewed_at && new Date(l.last_viewed_at).toISOString() })));
    if (name === 'email_link') {
      const l = getLink(a.slug);
      if (!l || l.user_id !== req.user.id) return text('Link not found', true);
      const emails = [...new Set(String(a.emails || '').split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter((e) => EMAIL_RE.test(e)))].slice(0, 20);
      if (!emails.length) return text('Add at least one valid email address', true);
      const r = await sendShareEmails(req.user, l, emails, String(a.message || '').slice(0, 1000));
      return text(r.map((x) => `${x.email}: ${x.delivered ? 'sent' : 'not sent (send this link yourself) ' + x.url}`).join('\n'));
    }
    if (name === 'get_link_views' || name === 'delete_link') {
      const l = getLink(a.slug);
      if (!l || l.user_id !== req.user.id) return text('Link not found', true);
      if (name === 'delete_link') { removeLinkData(l); return text('Deleted ' + a.slug); }
      return text(db.prepare('SELECT ts,country,device,browser FROM views WHERE link_id=? ORDER BY ts DESC LIMIT 100').all(l.id).map((v) => ({ ...v, ts: new Date(v.ts).toISOString() })));
    }
    return fail(-32602, 'Unknown tool ' + name);
  } catch (e) { return text(e.message, true); }
});
app.get('/api/mcp', (req, res) => res.status(405).set('Allow', 'POST').end());


/* ---------------- email sharing ---------------- */
const RESEND_KEY = process.env.RESEND_API_KEY;
const EMAIL_FROM = process.env.EMAIL_FROM || `${L.APP_NAME} <onboarding@resend.dev>`;
const EMAIL_RE = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]{2,}$/;
const DAILY_EMAILS = { free: 30, pro: 500 };

function emailHtml({ sender, link, url, message, files }) {
  const size = L.fmtSize(files.reduce((a, f) => a + f.size, 0));
  const what = link.kind === 'site' ? 'a web page' : files.length > 1 ? `${files.length} files (${size})` : `a file (${size})`;
  return `<!doctype html><html><body style="margin:0;background:#f4f6f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f1a1a">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e2e7e5;border-radius:18px">
<tr><td style="padding:28px 30px 8px"><div style="font-weight:800;font-size:18px;color:#0e7c66">${L.esc(L.APP_NAME)}</div></td></tr>
<tr><td style="padding:8px 30px 0"><p style="font-size:16px;line-height:1.5;margin:0 0 14px"><b>${L.esc(sender)}</b> shared ${what} with you.</p>
${message ? `<div style="background:#f4f6f5;border-radius:12px;padding:14px 16px;font-size:15px;line-height:1.55;white-space:pre-wrap;margin:0 0 18px">${L.esc(message)}</div>` : ''}
<div style="border:1px solid #e2e7e5;border-radius:12px;padding:14px 16px;margin:0 0 22px"><div style="font-weight:700;font-size:15px">${L.esc(link.title)}</div>
<div style="color:#5f6b6a;font-size:13px;margin-top:3px">${files.slice(0, 4).map((f) => L.esc(f.orig_name)).join(', ')}${files.length > 4 ? ` and ${files.length - 4} more` : ''}</div></div>
<a href="${url}" style="display:inline-block;background:#0e7c66;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:13px 22px;border-radius:12px">Open ${link.kind === 'site' ? 'page' : files.length > 1 ? 'files' : 'file'}</a>
<p style="color:#5f6b6a;font-size:12.5px;line-height:1.5;margin:22px 0 0">Opens in your browser. No app or account needed.<br>${url}</p></td></tr>
<tr><td style="padding:22px 30px 26px;color:#98a3a1;font-size:12px">Sent with ${L.esc(L.APP_NAME)} on behalf of ${L.esc(sender)}. Reply to this email to answer them directly.</td></tr>
</table></td></tr></table></body></html>`;
}

async function sendShareEmails(user, link, emails, message) {
  const files = linkFiles(link.id);
  const sender = user.name || user.email;
  const results = [];
  for (const email of emails) {
    const token = L.tokenGen().slice(0, 12);
    const url = `${linkUrl(link)}?r=${token}`;
    let delivered = false, error = null;
    if (RESEND_KEY) {
      try {
        const r = await fetch('https://api.resend.com/emails', {
          method: 'POST', headers: { Authorization: 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: EMAIL_FROM, to: [email], reply_to: user.email, subject: `${sender} shared “${link.title}” with you`,
            html: emailHtml({ sender, link, url, message, files }),
            text: `${sender} shared "${link.title}" with you.\n\n${message ? message + '\n\n' : ''}Open it: ${url}` }),
        });
        const j = await r.json().catch(() => ({}));
        delivered = r.ok; if (!r.ok) error = j.message || 'Email provider rejected the message';
      } catch (e) { error = 'Could not reach the email provider'; }
    }
    db.prepare('INSERT INTO shares (link_id,email,token,message,delivered,sent_at) VALUES (?,?,?,?,?,?)').run(link.id, email, token, message || null, delivered ? 1 : 0, Date.now());
    results.push({ email, url, delivered, error });
  }
  return results;
}

async function handleSend(req, res) {
  const l = getLink(req.params.slug);
  if (!l || !req.user || l.user_id !== req.user.id) return res.status(req.user ? 404 : 401).json({ error: req.user ? 'Link not found' : 'Create a free account to send links by email' });
  const raw = Array.isArray(req.body.emails) ? req.body.emails.join(',') : String(req.body.emails || req.body.to || '');
  const emails = [...new Set(raw.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  const bad = emails.filter((e) => !EMAIL_RE.test(e));
  if (!emails.length) return res.status(400).json({ error: 'Add at least one email address' });
  if (bad.length) return res.status(400).json({ error: `Check these addresses: ${bad.join(', ')}` });
  if (emails.length > 20) return res.status(400).json({ error: 'Send to 20 people or fewer at a time' });
  const today = db.prepare('SELECT COUNT(*) c FROM shares s JOIN links l ON l.id=s.link_id WHERE l.user_id=? AND s.sent_at>?').get(req.user.id, Date.now() - 864e5).c;
  const cap = DAILY_EMAILS[req.user.plan] || DAILY_EMAILS.free;
  if (today + emails.length > cap) return res.status(429).json({ error: `You can email up to ${cap} people a day on your plan` });
  const results = await sendShareEmails(req.user, l, emails, String(req.body.message || '').slice(0, 1000));
  res.json({ configured: !!RESEND_KEY, results });
}
app.post('/api/links/:slug/send', handleSend);
app.post('/api/v1/links/:slug/send', apiAuth, handleSend);

app.get('/api/links/:slug/shares', (req, res) => {
  const l = ownedLink(req, res); if (!l) return;
  res.json(db.prepare('SELECT email,delivered,sent_at,opened_at,open_count FROM shares WHERE link_id=? ORDER BY sent_at DESC').all(l.id));
});

/* ---------------- billing ---------------- */
async function stripe(pathname, params) {
  const r = await fetch('https://api.stripe.com/v1/' + pathname, { method: 'POST', headers: { Authorization: 'Bearer ' + STRIPE_KEY, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || 'Stripe error'); return j;
}
app.post('/api/billing/checkout', requireUser, async (req, res) => {
  if (!STRIPE_KEY || !STRIPE_PRICE) {
    // No Stripe configured: demo mode, upgrade instantly so Pro features can be tested.
    db.prepare("UPDATE users SET plan='pro' WHERE id=?").run(req.user.id); // dev mode: instant upgrade
    return res.json({ url: '/settings?upgraded=1' });
  }
  try {
    const s = await stripe('checkout/sessions', { mode: 'subscription', 'line_items[0][price]': STRIPE_PRICE, 'line_items[0][quantity]': '1', client_reference_id: String(req.user.id), customer_email: req.user.email, success_url: L.BASE_URL + '/settings?upgraded=1', cancel_url: L.BASE_URL + '/settings' });
    res.json({ url: s.url });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/billing/portal', requireUser, async (req, res) => {
  if (!STRIPE_KEY || !req.user.stripe_customer) {
    if (STRIPE_KEY) return res.status(400).json({ error: 'No subscription found' });
    db.prepare("UPDATE users SET plan='free' WHERE id=?").run(req.user.id);
    return res.json({ url: '/settings' });
  }
  try { const s = await stripe('billing_portal/sessions', { customer: req.user.stripe_customer, return_url: L.BASE_URL + '/settings' }); res.json({ url: s.url }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

/* ---------------- pages ---------------- */
app.get('/', (req, res) => res.send(pages.home(req.user)));
app.get('/login', (req, res) => req.user ? res.redirect('/dashboard') : res.send(pages.auth('login')));
app.get('/signup', (req, res) => req.user ? res.redirect('/dashboard') : res.send(pages.auth('signup')));
app.get('/dashboard', requireUser, (req, res) => res.send(pages.dashboard(req.user)));
app.get('/dashboard/:slug', requireUser, (req, res) => {
  const l = getLink(req.params.slug);
  if (!l || l.user_id !== req.user.id) return res.status(404).send(pages.notFound());
  res.send(pages.analytics(req.user, l));
});
app.get('/settings', requireUser, (req, res) => res.send(pages.settings(req.user)));
app.get('/docs', (req, res) => res.send(pages.docs(req.user)));

app.get('/qr/:slug.png', async (req, res) => {
  const l = getLink(req.params.slug); if (!l) return res.status(404).end();
  const buf = await QRCode.toBuffer(linkUrl(l), { width: Math.min(Number(req.query.size) || 512, 2048), margin: 2, color: { dark: '#111111', light: '#ffffff' } });
  res.type('png').set('Cache-Control', 'public, max-age=86400');
  if (req.query.dl) res.attachment(`${l.slug}-qr.png`);
  res.send(buf);
});

/* ---------------- file serving ---------------- */
const SANDBOX_CSP = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads; default-src * data: blob: 'unsafe-inline' 'unsafe-eval'";

function guard(req, res) {
  const l = getLink(req.params.slug);
  if (!l || isExpired(l)) { res.status(404).end(); return null; }
  if (!isUnlocked(req, l)) { res.status(403).end(); return null; }
  return l;
}

app.get('/f/:slug/:id{/:name}', (req, res) => {
  const l = guard(req, res); if (!l) return;
  const f = db.prepare('SELECT * FROM files WHERE id=? AND link_id=?').get(req.params.id, l.id);
  if (!f) return res.status(404).end();
  const p = path.join(FILES_DIR, f.stored_name);
  const wantsDl = req.query.dl && (l.allow_download || isOwner(req, l));
  // User content is sandboxed so it can never run with our origin's cookies.
  // (PDFs are exempt: browsers refuse to render PDFs inside a sandboxed document.)
  const t = L.fileType(f.orig_name);
  if (t !== 'pdf') res.set('Content-Security-Policy', SANDBOX_CSP);
  res.set('X-Content-Type-Options', 'nosniff').set('Cache-Control', 'private, max-age=3600');
  if (wantsDl) return res.download(p, f.orig_name);
  if (['code', 'text', 'markdown'].includes(t) || ['csv', 'tsv'].includes(f.ext)) res.type('text/plain; charset=utf-8');
  res.sendFile(p, { headers: { 'Content-Disposition': `inline; filename="${encodeURIComponent(f.orig_name)}"` } });
});

app.get('/x/:slug/:id/docx.html', async (req, res) => {
  const l = guard(req, res); if (!l) return;
  const f = db.prepare('SELECT * FROM files WHERE id=? AND link_id=?').get(req.params.id, l.id);
  if (!f) return res.status(404).end();
  try {
    const { value } = await mammoth.convertToHtml({ path: path.join(FILES_DIR, f.stored_name) });
    res.set('Content-Security-Policy', "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'")
      .send(`<!doctype html><meta charset="utf-8"><style>body{font:16px/1.6 Georgia,serif;max-width:760px;margin:40px auto;padding:0 24px;color:#1a1a1a}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:6px}</style>${value}`);
  } catch { res.status(500).send('Could not render this document'); }
});

app.get('/x/:slug/:id/zip.json', (req, res) => {
  const l = guard(req, res); if (!l) return;
  const f = db.prepare('SELECT * FROM files WHERE id=? AND link_id=?').get(req.params.id, l.id);
  if (!f) return res.status(404).end();
  try { res.json(new AdmZip(path.join(FILES_DIR, f.stored_name)).getEntries().slice(0, 1000).map((e) => ({ name: e.entryName, size: e.header.size, dir: e.isDirectory }))); }
  catch { res.json([]); }
});

app.get(/^\/s\/([a-z0-9-]+)(\/.*)?$/, (req, res) => {
  const slug = req.params[0]; const rest = req.params[1];
  if (!rest) return res.redirect(301, `/s/${slug}/`);
  req.params.slug = slug;
  const l = getLink(slug);
  if (!l || isExpired(l) || l.kind !== 'site') return res.status(404).send(pages.notFound());
  if (!isUnlocked(req, l)) return res.redirect('/' + slug);
  const root = path.join(SITES_DIR, slug);
  let p = path.resolve(root, '.' + decodeURIComponent(rest));
  if (!p.startsWith(root)) return res.status(404).end();
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!fs.existsSync(p)) return res.status(404).send('Not found');
  res.set('Content-Security-Policy', SANDBOX_CSP).sendFile(p);
});

/* ---------------- viewer ---------------- */
const RESERVED = new Set(['api', 'static', 'login', 'signup', 'dashboard', 'settings', 'docs', 'qr', 'f', 'x', 's', 'pricing', 'admin', 'app', 'www']);

function recordView(req, l) {
  if (isOwner(req, l)) return;
  let recipient = null;
  const tok = String(req.query.r || req.body?.r || '');
  if (tok) {
    const sh = db.prepare('SELECT * FROM shares WHERE token=? AND link_id=?').get(tok, l.id);
    if (sh) { recipient = sh.email; db.prepare('UPDATE shares SET opened_at=COALESCE(opened_at,?), open_count=open_count+1 WHERE id=?').run(Date.now(), sh.id); }
  }
  const ua = req.get('user-agent') || '';
  const { device, browser, bot } = L.parseUA(ua);
  if (bot) return;
  const visitor = L.hmac(req.ip + ua);
  const recent = db.prepare('SELECT 1 FROM views WHERE link_id=? AND visitor=? AND ts>?').get(l.id, visitor, Date.now() - 30 * 60_000);
  if (recent) return;
  const geo = { country: req.get('x-vercel-ip-country') || req.get('cf-ipcountry') || '', city: decodeURIComponent(req.get('x-vercel-ip-city') || '') };
  let ref = ''; try { ref = req.get('referer') ? new URL(req.get('referer')).hostname : ''; } catch {}
  db.prepare('INSERT INTO views (link_id,ts,visitor,country,city,device,browser,referrer,recipient) VALUES (?,?,?,?,?,?,?,?,?)').run(l.id, Date.now(), visitor, geo.country || '', geo.city || '', device, browser, ref, recipient);
  db.prepare('UPDATE links SET views=views+1, last_viewed_at=? WHERE id=?').run(Date.now(), l.id);
}

app.post('/:slug/unlock', async (req, res) => {
  const l = getLink(req.params.slug);
  if (!l || !l.password_hash) return res.redirect('/' + req.params.slug);
  if (await bcrypt.compare(String(req.body.password || ''), l.password_hash)) {
    res.cookie('u_' + l.slug, unlockToken(l), { ...cookieOpts, maxAge: 1000 * 60 * 60 * 24 * 7 });
    const r = String(req.body.r || '').replace(/[^\w]/g, '');
    return res.redirect('/' + l.slug + (r ? '?r=' + r : ''));
  }
  res.status(401).send(pages.locked(l, 'That password is not right', req.body.r));
});

app.get('/:slug', (req, res, next) => {
  const slug = req.params.slug.toLowerCase();
  if (RESERVED.has(slug) || !/^[a-z0-9-]{3,40}$/.test(slug)) return next();
  const l = getLink(slug);
  if (!l) return res.status(404).send(pages.notFound());
  if (isExpired(l)) return res.status(410).send(pages.notFound('This link has expired'));
  if (!isUnlocked(req, l)) return res.send(pages.locked(l, null, req.query.r));
  recordView(req, l);
  res.send(pages.viewer(l, linkFiles(l.id), { owner: isOwner(req, l), user: req.user }));
});

app.use((req, res) => res.status(404).send(pages.notFound()));
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) return res.status(413).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File too large' : err.message });
  console.error(err); res.status(500).json({ error: 'Something went wrong' });
});

// Hourly cleanup of expired links.
setInterval(() => { for (const l of db.prepare('SELECT * FROM links WHERE expires_at IS NOT NULL AND expires_at < ?').all(Date.now() - 864e5)) removeLinkData(l); }, 3600_000).unref();

const PORT = process.env.PORT || 3000;
if (require.main === module) app.listen(PORT, () => console.log(`${L.APP_NAME} running on ${L.BASE_URL} (port ${PORT})`));
module.exports = app;
