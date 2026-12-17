// Shared helpers
window.api = async (url, opts = {}) => {
  const o = { ...opts, headers: { 'X-Requested-With': 'app', ...(opts.headers || {}) } };
  if (o.body && !(o.body instanceof FormData)) {
    o.headers['Content-Type'] = 'application/json';
    o.body = JSON.stringify(o.body);
  }
  const r = await fetch(url, o);
  const j = await r.json().catch(() => ({}));
  if (!r.ok)
    throw Object.assign(new Error(j.error || (r.status === 413 ? 'File too large.' : 'Request failed')), {
      status: r.status,
    });
  return j;
};
window.toast = (msg) => {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('show'), 2200);
};
window.esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
window.fmtSize = (n) =>
  n < 1024
    ? n + ' B'
    : n < 1048576
      ? (n / 1024).toFixed(0) + ' KB'
      : n < 1073741824
        ? (n / 1048576).toFixed(1) + ' MB'
        : (n / 1073741824).toFixed(2) + ' GB';
window.ago = (ts) => {
  if (!ts) return 'never';
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  if (s < 2592000) return Math.floor(s / 86400) + ' d ago';
  return new Date(ts).toLocaleDateString();
};
const _svg = (d) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const _doc =
  '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>';
window.ICONS = {
  image: _svg(
    '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  ),
  video: _svg('<path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2"/>'),
  audio: _svg('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'),
  pdf: _svg(_doc + '<line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>'),
  docx: _svg(_doc + '<line x1="16" y1="13" x2="8" y2="13"/><line x1="12" y1="17" x2="8" y2="17"/>'),
  doc: _svg(_doc),
  text: _svg(_doc),
  markdown: _svg(_doc),
  sheet: _svg('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/>'),
  slides: _svg('<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>'),
  html: _svg(
    '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  ),
  code: _svg('<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>'),
  archive: _svg(
    '<rect x="2" y="4" width="20" height="5" rx="1"/><path d="M4 9v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9M10 13h4"/>',
  ),
  other: _svg(
    '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  ),
  album: _svg(
    '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  ),
};
window.ICONS.site = window.ICONS.html;
window.copyText = async (t) => {
  try {
    await navigator.clipboard.writeText(t);
  } catch {
    const i = document.createElement('textarea');
    i.value = t;
    document.body.append(i);
    i.select();
    document.execCommand('copy');
    i.remove();
  }
  toast('Link copied');
};

document.addEventListener('click', (e) => {
  const c = e.target.closest('[data-copy]');
  if (c) {
    const v = c.dataset.copy;
    copyText(v.startsWith('#') ? document.querySelector(v).value : v);
  }
});

// Login / signup form
const af = document.getElementById('auth-form');
if (af)
  af.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = document.getElementById('auth-err');
    err.textContent = '';
    try {
      await api('/api/auth/' + af.dataset.kind, { method: 'POST', body: Object.fromEntries(new FormData(af)) });
      const p = new URLSearchParams(location.search);
      location.href =
        p.get('plan') === 'pro'
          ? '/settings#plan'
          : ['/settings', '/dashboard'].includes(p.get('next'))
            ? p.get('next')
            : '/dashboard';
    } catch (x) {
      err.textContent = x.message;
    }
  });

// "Email it" dialog, used on the upload result and in the dashboard
window.openSendDialog = (slug, title) => {
  if (!APP.user) {
    toast('Create a free account to send links by email');
    setTimeout(() => (location.href = '/signup'), 1400);
    return;
  }
  let dlg = document.getElementById('send-dlg');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'send-dlg';
    dlg.className = 'card send-dlg';
    document.body.append(dlg);
  }
  dlg.innerHTML = `<h3>Email this link</h3><p class="muted tiny" style="margin-top:-6px">${esc(title)}</p>
    <label>To<input id="sd-to" type="text" placeholder="client@company.com, team@studio.com" autocomplete="email"></label>
    <label>Message <span class="muted" style="font-weight:400">(optional)</span><textarea id="sd-msg" rows="4" placeholder="Hi! Here's the proposal we discussed."></textarea></label>
    <p class="tiny muted" style="margin:-4px 0 14px">Each person gets their own tracked link, so you'll see exactly who opened it.</p>
    <p class="err" id="sd-err"></p><div id="sd-out"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn ghost" id="sd-cancel">Close</button><button class="btn blue" id="sd-go">Send email</button></div>`;
  dlg.showModal();
  dlg.querySelector('#sd-to').focus();
  dlg.querySelector('#sd-cancel').onclick = () => dlg.close();
  dlg.querySelector('#sd-go').onclick = async () => {
    const go = dlg.querySelector('#sd-go');
    dlg.querySelector('#sd-err').textContent = '';
    go.disabled = true;
    go.textContent = 'Sending…';
    try {
      const r = await api(`/api/links/${slug}/send`, {
        method: 'POST',
        body: { emails: dlg.querySelector('#sd-to').value, message: dlg.querySelector('#sd-msg').value },
      });
      const ok = r.results.filter((x) => x.delivered);
      if (r.configured && ok.length === r.results.length) {
        dlg.close();
        toast(`Sent to ${ok.length} ${ok.length === 1 ? 'person' : 'people'}`);
        window.dispatchEvent(new Event('shares-changed'));
        return;
      }
      const subject = encodeURIComponent(`Sharing “${title}” with you`);
      const msg = dlg.querySelector('#sd-msg').value;
      dlg.querySelector('#sd-out').innerHTML =
        `<div class="sd-note">${r.configured ? 'Some emails could not be delivered.' : 'Automatic email isn’t switched on for this site yet, so send these personal links from your own email. Opens are still tracked per person.'}</div>
        ${r.results.map((x) => `<div class="sd-row"><span>${esc(x.email)}</span>${x.delivered ? '<span class="pill ok">Sent</span>' : `<a class="btn sm ghost" href="mailto:${encodeURIComponent(x.email)}?subject=${subject}&body=${encodeURIComponent((msg ? msg + '\n\n' : '') + x.url)}">Open in mail app</a><button class="btn sm ghost" data-copy="${esc(x.url)}">Copy link</button>`}</div>`).join('')}`;
      window.dispatchEvent(new Event('shares-changed'));
    } catch (e) {
      dlg.querySelector('#sd-err').textContent = e.message;
    }
    go.disabled = false;
    go.textContent = 'Send email';
  };
};

// Only metadata goes through Express for direct uploads.
window.transfer = async function (files, options, signal, progress) {
  const total = files.reduce((n, f) => n + f.size, 0);
  const pending = [];
  const post = (step, body) => api('/api/uploads/' + step, { method: 'POST', body, signal });
  let done = 0;
  const working = new Map();
  function report(id, bytes) {
    working.set(id, bytes);
    progress(done + [...working.values()].reduce((a, b) => a + b, 0), total);
  }
  function put(url, blob, id) {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const xhr = new XMLHttpRequest();
      const cancel = () => xhr.abort();
      signal.addEventListener('abort', cancel, { once: true });
      xhr.open('PUT', url);
      if (url.startsWith('/')) {
        xhr.setRequestHeader('X-Requested-With', 'app');
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      }
      xhr.upload.onprogress = (e) => report(id, e.loaded);
      xhr.onloadend = () => signal.removeEventListener('abort', cancel);
      xhr.onabort = () => reject(signal.reason);
      xhr.onerror = xhr.ontimeout = () => reject(new Error('Connection lost. Check your network and retry.'));
      xhr.onload = () => {
        if (xhr.status < 200 || xhr.status >= 300)
          return reject(new Error('Storage rejected the upload. Please retry.'));
        const tag = xhr.getResponseHeader('ETag');
        if (id && !tag) return reject(new Error('Storage did not return an ETag. Check bucket CORS.'));
        working.delete(id);
        done += blob.size;
        report(id, 0);
        resolve(tag);
      };
      xhr.send(blob);
    });
  }
  async function retry(fn) {
    for (let i = 0; ; i++) {
      signal.throwIfAborted();
      try {
        return await fn();
      } catch (e) {
        if (signal.aborted || i === 2 || (e.status && e.status < 500)) throw e;
        await new Promise((r) => setTimeout(r, 700 * 2 ** i));
      }
    }
  }
  try {
    for (const file of files) {
      const info = await post('init', {
        name: file.name,
        size: file.size,
        mode: options.mode,
        target: options.target,
      });
      const item = { uploadId: info.uploadId, key: info.key };
      pending.push(item);
      if (info.url) await retry(() => put(info.url, file, 0));
      else {
        const parts = [];
        let next = 1;
        async function worker() {
          while (next <= info.partCount) {
            const number = next++;
            const blob = file.slice((number - 1) * info.partSize, number * info.partSize);
            const etag = await retry(async () => {
              const {
                parts: [part],
              } = await post('part-urls', { uploadId: item.uploadId, key: item.key, partNumbers: [number] });
              return put(part.url, blob, number);
            });
            parts[number - 1] = { number, etag };
          }
        }
        await Promise.all(Array.from({ length: 4 }, worker));
        item.parts = parts;
      }
    }
    return await post('complete', { ...options, uploads: pending });
  } catch (e) {
    await Promise.allSettled(
      pending.map(({ uploadId, key }) => api('/api/uploads/abort', { method: 'POST', body: { uploadId, key } })),
    );
    throw e;
  }
};
