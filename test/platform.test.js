const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Zip = require('adm-zip');
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'linkdrop-'));
const env = process.env;
if (env.VERCEL || env.DATABASE_URL || env.R2_BUCKET) throw Error('Run tests with an empty local environment.');
Object.assign(env, {
  DATA_DIR: tmp,
  BASE_URL: 'http://localhost',
  RESEND_API_KEY: '',
  STRIPE_SECRET_KEY: '',
  CRON_SECRET: crypto.randomUUID(),
  STRIPE_WEBHOOK_SECRET: crypto.randomUUID(),
});
const app = require('../src/server');
const { db } = require('../src/db');
let server, base;
test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
function client(agent = 'Chrome/120 Windows') {
  const jar = {};
  return async (route, body, expected = 200, method = body ? 'POST' : 'GET', headers = {}) => {
    const form = body instanceof FormData || body instanceof URLSearchParams;
    const r = await fetch(base + route, {
      method,
      redirect: 'manual',
      headers: {
        'user-agent': agent,
        cookie: Object.entries(jar)
          .map(([k, v]) => k + '=' + v)
          .join('; '),
        'x-requested-with': 'app',
        ...(!form && body ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: form ? body : JSON.stringify(body ?? undefined),
    });
    for (const v of r.headers.getSetCookie()) {
      const [k, x] = v.split(';')[0].split('=');
      jar[k] = x;
    }
    const raw = await r.text();
    assert.equal(r.status, expected, route + ' ' + raw.slice(0, 100));
    return r.headers.get('content-type')?.includes('application/json') ? JSON.parse(raw) : raw;
  };
}
function file(name, bytes = 'test', mode) {
  const form = new FormData();
  form.append('files', new Blob([bytes]), name);
  if (mode) form.append('mode', mode);
  return form;
}
const signup = (c, email) => c('/api/auth/signup', { email, password: 'testing123' });
test('claim, limits, email attribution, bot filtering, locking, Range and expiry', async () => {
  const a = client(),
    b = client(),
    bot = client('Slackbot');
  await a('/api/uploads/init', { name: 'large', size: 26 * 1048576 }, 413);
  const l = await a('/api/upload', file('Q3 Proposal (final).pdf', 'example'));
  assert.equal(l.slug, 'q3-proposal-final');
  const url = '/' + l.slug,
    api = '/api/links' + url,
    f = '/f' + url + '/' + l.files[0].id;
  await a(api + '/send', { emails: 'a@example.net' }, 401);
  assert.match((await a('/api/upload', file('Q3 Proposal (final).pdf'))).slug, /^q3-proposal-final-\w{4}$/);
  assert.equal((await a('/api/upload', file('ab.pdf'))).slug.length, 7);
  await a('/api/upload', file('another.txt'), 402);
  await signup(a, 'owner@example.net');
  const claimed = await a('/api/links');
  assert.equal(claimed.length, 3);
  assert.ok(claimed.every((l) => l.expires_at > Date.now() + 29 * 864e5));
  await a('/api/uploads/init', { size: 101 * 1048576 }, 413);
  await a('/api/upload', { html: '<h1>Test</h1>' }, 402);
  await a(api + '/send', { emails: 'oops' }, 400);
  const mail = await a(api + '/send', { emails: ['one@example.net', 'two@example.net'] });
  assert.equal(mail.configured, false);
  assert.notEqual(mail.results[0].url, mail.results[1].url);
  const tracked = mail.results[0].url.replace(env.BASE_URL, '');
  await bot(tracked);
  await a(tracked);
  assert.equal((await a(api + '/views')).link.views, 0);
  await a(api, { password: 'pass', allow_download: false }, 200, 'PATCH');
  assert.match(await b(tracked), /password/i);
  await b(f, null, 403);
  await b(url + '/unlock', new URLSearchParams({ password: 'pass' }), 302);
  await b(tracked);
  await b(tracked);
  await b(f + '?dl=1', null, 403);
  assert.equal(await b(f, null, 206, 'GET', { range: 'bytes=1-3' }), 'xam');
  const shares = await a(api + '/shares');
  assert.equal(shares.find((x) => x.email.startsWith('one')).open_count, 1);
  assert.equal(shares.find((x) => x.email.startsWith('two')).opened_at, null);
  assert.equal((await a(api + '/views')).views.length, 0);
  await a('/api/billing/checkout', {});
  const stats = await a(api + '/views');
  assert.equal(stats.link.views, 1);
  assert.equal(stats.views[0].recipient, 'one@example.net');
  assert.equal(stats.views[0].os, 'Windows');
  const key = (await db.prepare('SELECT storage_key FROM files WHERE id=?').get(l.files[0].id)).storage_key;
  await db.prepare('UPDATE links SET expires_at=1 WHERE slug=?').run(l.slug);
  await b(url, null, 410);
  await a('/api/cron/purge', null, 401);
  await a('/api/cron/purge', null, 200, 'GET', { authorization: 'Bearer ' + env.CRON_SECRET });
  assert.ok(!fs.existsSync(path.join(tmp, 'files', key)));
  await b(url, null, 404);
});
test('albums, settings, API keys, REST, MCP and signed billing', async () => {
  const a = client(),
    b = client();
  const l = await a('/api/upload', file('holiday.png', 'photo', 'album'));
  await b('/api/links/' + l.slug + '/contribute', file('new.jpg'));
  await signup(a, 'album@example.net');
  assert.equal((await a('/api/links'))[0].files.length, 2);
  await a('/api/settings', { name: 'New', current: 'testing123', password: 'newpassword' }, 200, 'PATCH');
  await a('/api/keys', {}, 403, 'POST', { 'x-requested-with': '' });
  const auth = { authorization: 'Bearer ' + (await a('/api/keys', {})).key, 'x-requested-with': '' };
  const post = (url, data) => b(url, data, 200, 'POST', auth);
  const uploaded = await post('/api/v1/upload', file('rest.txt'));
  const route = '/api/v1/links/' + uploaded.slug;
  await b(route, null, 200, 'GET', auth);
  await post(route + '/send', { emails: 'ok@example.net' });
  const tools = await post('/api/mcp', { id: 1, method: 'tools/list' });
  assert.equal(tools.result.tools.length, 5);
  const call = await post('/api/mcp', {
    id: 2,
    method: 'tools/call',
    params: { name: 'upload_file', arguments: { filename: 'mcp.txt', content: 'hello' } },
  });
  assert.equal(call.result.isError, false);
  await b(route, null, 200, 'DELETE', auth);
  await b(route, null, 404, 'GET', auth);
  const start = await post('/api/v1/uploads/init', { name: 'hello.txt', size: 3 });
  const info = { uploadId: start.uploadId, key: start.key };
  await b('/api/v1/uploads/complete', { ...info, key: 'bad' }, 400, 'POST', auth);
  const put = await fetch(base + start.url, { method: 'PUT', body: 'abc', headers: auth });
  assert.equal(put.status, 200);
  assert.equal((await post('/api/v1/uploads/complete', info)).slug, 'hello');
  const id = (await db.prepare('SELECT id FROM users WHERE email=?').get('album@example.net')).id;
  const event = {
    type: 'checkout.session.completed',
    data: { object: { customer: 'demo', client_reference_id: id } },
  };
  const webhook = (
    t,
    status,
    signature = crypto
      .createHmac('sha256', env.STRIPE_WEBHOOK_SECRET)
      .update(t + '.' + JSON.stringify(event))
      .digest('hex'),
  ) => b('/api/billing/webhook', event, status, 'POST', { 'stripe-signature': `t=${t},v1=${signature}` });
  await webhook(1, 400);
  await webhook(1, 400, 'x');
  await webhook(Math.floor(Date.now() / 1000), 200);
  const z = new Zip();
  z.addFile('project/index.html', Buffer.from('hello!'));
  const site = await a('/api/upload', file('website.zip', z.toBuffer(), 'site'));
  assert.equal(await b('/s/' + site.slug + '/'), 'hello!');
  await a('/api/links/' + site.slug, { slug: 'custom-site' }, 200, 'PATCH');
  assert.equal(await b('/s/custom-site/'), 'hello!');
  await a('/api/links/custom-site', null, 200, 'DELETE');
  event.type = 'customer.subscription.deleted';
  await webhook(Math.floor(Date.now() / 1000), 200);
  await a('/api/upload', { html: 'demo' }, 402);
  await a('/api/auth/logout', {});
  await a('/api/auth/login', { email: 'album@example.net', password: 'newpassword' });
});

test('cancel, invalid size, media controls and guest isolation', async () => {
  const a = client(),
    b = client();
  const start = await a('/api/uploads/init', { name: 'size.txt', size: 12 });
  await b('/api/uploads/abort', start, 400);
  await a('/api/uploads/abort', start);
  await a('/api/uploads/complete', start, 400);
  const next = await a('/api/uploads/init', { name: 'wrong.bin', size: 3 });
  const p = await db.prepare('SELECT * FROM pending_uploads WHERE id=?').get(next.uploadId);
  await require('../src/storage').put(p.storage_key, Buffer.from('four'));
  await a('/api/uploads/complete', next, 413);
  assert.equal(fs.existsSync(path.join(tmp, 'files', p.storage_key)), false);
  const html = await a('/api/upload', file('content.html', '<h1>Sample</h1>'));
  const f = await fetch(base + '/f/' + html.slug + '/' + html.files[0].id);
  assert.match(f.headers.get('content-security-policy'), /^sandbox/);
  await b('/api/links/' + html.slug, { title: 'changed' }, 404, 'PATCH');
  const qr = await fetch(base + '/qr/' + html.slug + '.png?size=1024');
  assert.equal(qr.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await qr.arrayBuffer()).readUInt32BE(16), 1024);
});
