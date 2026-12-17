const fs = require('node:fs/promises');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { nanoid } = require('nanoid');
const S3 = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { DATA_DIR } = require('./db');
const { MB, safeName } = require('./lib');
const env = process.env;
const Bucket = env.R2_BUCKET;
const remote = !!(
  Bucket &&
  (env.R2_ACCOUNT_ID || env.R2_ENDPOINT) &&
  env.R2_ACCESS_KEY_ID &&
  env.R2_SECRET_ACCESS_KEY
);
const client =
  remote &&
  new S3.S3Client({
    region: env.R2_ENDPOINT ? 'us-east-1' : 'auto',
    forcePathStyle: true,
    endpoint: env.R2_ENDPOINT || `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
const nameOf = (n) => safeName(String(n || 'file')).replace(/^[. ]+|[. ]+$/g, '') || 'file';
const keyOf = (n) => `u/${new Date().toISOString().slice(0, 7).replace('-', '/')}/${nanoid()}/${nameOf(n)}`;
function local(key) {
  if (!key || /(^|\/)\.\.?(\/|$)|\\|^\/|\0/.test(key)) fail(400, 'Invalid file path');
  return path.join(DATA_DIR, key.startsWith('sites/') ? '' : 'files', key);
}
function command(op, Key, options) {
  return new S3[op + 'Command']({ Bucket, Key, ...options });
}
const send = (...args) => client.send(command(...args));
const sign = (...args) => getSignedUrl(client, command(...args), { expiresIn: 900 });
async function put(key, Body) {
  if (remote) return send('PutObject', key, { Body });
  await fs.mkdir(path.dirname(local(key)), { recursive: true });
  await fs.writeFile(local(key), Body);
}
async function remove(key) {
  if (remote) return send('DeleteObject', key);
  await fs.rm(local(key), { force: true });
}
async function removeSite(prefix) {
  if (!remote) return fs.rm(local(prefix), { recursive: true, force: true });
  for (;;) {
    const { Contents } = await send('ListObjectsV2', undefined, { Prefix: prefix });
    if (!Contents?.length) return;
    const out = await send('DeleteObjects', undefined, {
      Delete: { Objects: Contents.map(({ Key }) => ({ Key })) },
    });
    if (out.Errors?.length) fail(502, 'Could not remove site files. Try again.');
  }
}
async function read(f) {
  if (f.size > 64 * MB) fail(413, 'This preview or site exceeds the 64 MB processing limit.');
  if (!remote) return fs.readFile(local(f.storage_key));
  const { Body } = await send('GetObject', f.storage_key);
  return Buffer.from(await Body.transformToByteArray());
}
async function serve(req, res, key, attachment = false) {
  if (!remote) return res.sendFile(local(key), { cacheControl: false });
  if (attachment) {
    const cmd = command('GetObject', key, {
      ResponseContentDisposition: res.get('Content-Disposition'),
      ResponseContentType: res.get('Content-Type'),
    });
    const url = await getSignedUrl(client, cmd, { expiresIn: 300 });
    res.removeHeader('Content-Disposition');
    res.removeHeader('Content-Type');
    return res.redirect(url);
  }
  try {
    const o = await send(req.method === 'HEAD' ? 'HeadObject' : 'GetObject', key, { Range: req.get('Range') });
    res.set({ 'Accept-Ranges': 'bytes', 'Content-Length': String(o.ContentLength) });
    if (o.ContentRange) res.status(206).set('Content-Range', o.ContentRange);
    if (!o.Body) return res.end();
    await pipeline(o.Body, res);
  } catch (e) {
    if (res.destroyed) return;
    if ([404, 416].includes(e.$metadata?.httpStatusCode)) return res.status(e.$metadata.httpStatusCode).end();
    throw e;
  }
}
const partSize = 10 * MB;
async function begin(key, size) {
  if (!remote) return {};
  if (size <= 100 * MB) return { url: await sign('PutObject', key, { ContentLength: size }) };
  const { UploadId } = await send('CreateMultipartUpload', key);
  return { multipart: UploadId, partSize, partCount: Math.ceil(size / partSize) };
}
async function part(p, number) {
  if (!p.multipart || !Number.isInteger(number) || number < 1 || number > Math.ceil(p.size / partSize))
    fail(400, 'Invalid part number');
  const ContentLength = Math.min(partSize, p.size - (number - 1) * partSize);
  return {
    number,
    url: await sign('UploadPart', p.storage_key, { UploadId: p.multipart, PartNumber: number, ContentLength }),
  };
}
async function abort(p) {
  if (p.multipart) {
    try {
      await send('AbortMultipartUpload', p.storage_key, { UploadId: p.multipart });
    } catch (e) {
      if (e.$metadata?.httpStatusCode !== 404) throw e;
    }
  }
  await remove(p.storage_key);
}
async function finish(p, parts, limit) {
  const key = p.storage_key;
  if (!remote) {
    const stat = await fs.stat(local(key));
    if (stat.size !== p.size || stat.size > limit) fail(413, 'File size mismatch');
    const dest = keyOf(p.name);
    await fs.mkdir(path.dirname(local(dest)), { recursive: true });
    await fs.rename(local(key), local(dest));
    return dest;
  }
  if (p.multipart) {
    if (!Array.isArray(parts) || parts.length !== Math.ceil(p.size / partSize)) fail(400, 'Missing upload parts');
    const Parts = parts.map((item, i) => {
      const PartNumber = item.PartNumber ?? item.number,
        ETag = item.ETag ?? item.etag;
      if (PartNumber !== i + 1 || typeof ETag !== 'string' || !ETag) fail(400, 'Invalid part list');
      return { PartNumber, ETag };
    });
    await send('CompleteMultipartUpload', key, { UploadId: p.multipart, MultipartUpload: { Parts } });
  }
  const head = await send('HeadObject', key);
  if (head.ContentLength !== p.size || head.ContentLength > limit) {
    await remove(key);
    fail(413, 'Stored size differs from the declared size or exceeds your plan.');
  }
  if (p.multipart) return key;
  // Never publish a key still writable with a replayed PUT URL.
  const dest = keyOf(p.name);
  await send('CopyObject', dest, {
    CopySource: Bucket + '/' + key.split('/').map(encodeURIComponent).join('/'),
    CopySourceIfMatch: head.ETag,
  });
  await remove(key);
  return dest;
}
async function localPut(req, p) {
  if (remote || Number(req.headers['content-length']) !== p.size || p.created_at < Date.now() - 900000)
    fail(413, 'Size mismatch or expired upload');
  const file = local(p.storage_key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.' + nanoid();
  try {
    await pipeline(req, require('node:fs').createWriteStream(temp, { flags: 'wx' }));
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}
module.exports = {
  localPut,
  remote,
  put,
  remove,
  removeSite,
  read,
  serve,
  begin,
  part,
  finish,
  abort,
  keyOf,
  nameOf,
  fail,
};
