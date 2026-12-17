const { db } = require('./db');
const store = require('./storage');
const { fail } = store;
const { tokenGen } = require('./lib');

async function discard(p) {
  await store.abort(p);
  await db.prepare('DELETE FROM pending_uploads WHERE id=?').run(p.id);
}

module.exports = function mount(app, { actor, validate, publish, apiAuth, rateLimit, removeLinkData }) {
  async function init(req, res) {
    const owner = actor(req, res);
    const { name, filename, size, mode, target = null } = req.body;
    const file = { name: store.nameOf(name || filename), size };
    await validate(req, [file], mode, target);
    const key = store.keyOf(file.name),
      uploadId = tokenGen();
    const { multipart, ...fields } = await store.begin(key, size);
    try {
      await db
        .prepare(
          `INSERT INTO pending_uploads(id,actor,storage_key,name,size,multipart,target,created_at)
        VALUES (?,?,?,?,?,?,?,?)`,
        )
        .run(uploadId, owner, key, file.name, size, multipart || null, target, Date.now());
    } catch (e) {
      await store.abort({ storage_key: key, multipart });
      throw e;
    }
    if (!store.remote) fields.url = req.baseUrl + req.path.replace(/init$/, 'local/') + uploadId;
    res.json({ uploadId, key, ...fields });
  }
  async function lookup(req, res, item) {
    const p = await db
      .prepare('SELECT * FROM pending_uploads WHERE id=? AND actor=?')
      .get(item.uploadId, actor(req, res));
    if (!p || p.storage_key !== item.key) fail(400, 'Unknown upload or mismatched key.');
    return p;
  }
  async function urls(req, res) {
    const p = await lookup(req, res, req.body);
    const numbers = req.body.partNumbers;
    if (!Array.isArray(numbers) || numbers.length > 100) fail(400, 'Request up to 100 part numbers.');
    res.json({ parts: await Promise.all(numbers.map((n) => store.part(p, n))) });
  }
  async function complete(req, res) {
    const items = req.body.uploads || [req.body];
    if (
      !Array.isArray(items) ||
      !items.length ||
      items.length > 100 ||
      new Set(items.map((i) => i.uploadId)).size !== items.length
    )
      fail(400, 'Choose 1 to 100 distinct files.');
    const files = await Promise.all(items.map((item) => lookup(req, res, item)));
    const target = files[0].target;
    if (files.some((f) => f.target !== target)) fail(400, 'Album mismatch.');
    const plan = await validate(req, files, req.body.mode, target);
    // Atomically claim the batch before any operation that could race abort.
    await db.transaction('pending:' + actor(req, res), async () => {
      for (const f of files) {
        const row = await db.prepare('DELETE FROM pending_uploads WHERE id=?').run(f.id);
        if (!row.changes) fail(409, 'This upload is already being processed.');
      }
    });
    try {
      for (const [i, f] of files.entries()) f.storage_key = await store.finish(f, items[i].parts, plan.maxFile);
      res.json(await publish(req, res, files, req.body, target));
    } catch (e) {
      await Promise.allSettled(files.map(store.abort));
      throw e;
    }
  }
  async function abort(req, res) {
    const p = await lookup(req, res, req.body);
    await db.transaction('pending:' + p.actor, async () => {
      if (await db.prepare('SELECT id FROM pending_uploads WHERE id=?').get(p.id)) await discard(p);
    });
    res.json({ ok: true });
  }
  for (const prefix of ['/api/uploads', '/api/v1/uploads']) {
    if (prefix.includes('/v1/')) app.use(prefix, apiAuth);
    if (!store.remote)
      app.put(prefix + '/local/:id', rateLimit(120, 'local'), async (req, res) => {
        const p = await db
          .prepare('SELECT * FROM pending_uploads WHERE id=? AND actor=?')
          .get(req.params.id, actor(req, res));
        if (!p) fail(404, 'Unknown upload.');
        await store.localPut(req, p);
        res.sendStatus(200);
      });
    app.post(prefix + '/init', rateLimit(120, 'init'), init);
    app.post(prefix + '/part-urls', rateLimit(300, 'parts'), urls);
    app.post(prefix + '/complete', rateLimit(35, 'finish'), complete);
    app.post(prefix + '/abort', abort);
  }
  async function purge() {
    const now = Date.now();
    const expired = await db.prepare('SELECT * FROM links WHERE expires_at<? LIMIT 100').all(now);
    for (const l of expired) await removeLinkData(l);
    const abandoned = await db
      .prepare('SELECT * FROM pending_uploads WHERE created_at<? LIMIT 200')
      .all(now - 864e5);
    for (const p of abandoned)
      await db.transaction('pending:' + p.actor, async () => {
        if (await db.prepare('SELECT id FROM pending_uploads WHERE id=?').get(p.id)) await discard(p);
      });
    await db.prepare('DELETE FROM rate_limits WHERE until_ms<?').run(now);
    await db.prepare('DELETE FROM sessions WHERE created_at<?').run(now - 365 * 864e5);
    return { expired: expired.length, abandoned: abandoned.length };
  }
  app.get('/api/cron/purge', async (req, res) => {
    if (!process.env.CRON_SECRET || req.get('authorization') !== 'Bearer ' + process.env.CRON_SECRET)
      return res.sendStatus(401);
    res.json(await purge());
  });
  if (!process.env.VERCEL)
    setInterval(
      () =>
        db
          .ready()
          .then(purge)
          .catch((e) => console.error(e.name)),
      3600000,
    ).unref();
};
