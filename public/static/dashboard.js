(() => {
  const $ = (id) => document.getElementById(id);
  const stat = (v, l) => `<div class="card stat"><b>${v}</b><span>${l}</span></div>`;

  /* ---------- link list ---------- */
  if ($('links')) {
    let links = [];
    const load = async () => {
      links = await api('/api/links');
      render();
    };
    const render = () => {
      const q = $('search').value.toLowerCase();
      const list = links.filter((l) => !q || l.title.toLowerCase().includes(q) || l.slug.includes(q));
      $('link-count').textContent = links.length;
      const total = links.reduce((a, l) => a + l.views, 0);
      const opened = links.filter((l) => l.views > 0).length;
      const last = Math.max(0, ...links.map((l) => l.last_viewed_at || 0));
      $('stats').innerHTML =
        stat(links.length, 'Links') +
        stat(total, 'Opens in total') +
        stat(opened, 'Links opened') +
        stat(last ? ago(last) : 'None yet', 'Last open');
      $('links').innerHTML = list.length
        ? list
            .map((l) => {
              const f = l.files[0];
              const type = l.kind === 'file' && f ? f.type : l.kind;
              const thumb =
                f && f.type === 'image' && !l.has_password
                  ? `<img src="/f/${l.slug}/${f.id}/x" loading="lazy" alt="">`
                  : ICONS[type] || ICONS.other;
              return `<div class="card lrow" data-slug="${l.slug}">
          <div class="ficon">${thumb}</div>
          <div class="meta"><b>${esc(l.title)} ${l.has_password ? '<span class="pill" style="margin-left:6px">Locked</span>' : ''}</b><a href="${esc(l.url)}" target="_blank">${esc(l.url.replace(/^https?:\/\//, ''))}</a>
            <div class="tiny muted">${l.kind === 'site' ? 'Web page' : l.files.length + ' file' + (l.files.length === 1 ? '' : 's')}, created ${ago(l.created_at)}${l.expires_at ? '. Expires ' + new Date(l.expires_at).toLocaleDateString() : ''}</div></div>
          <div class="vw"><b>${l.views}</b>open${l.views === 1 ? '' : 's'}${l.last_viewed_at ? `<span class="opened">Opened ${ago(l.last_viewed_at)}</span>` : '<span style="display:block">Not opened yet</span>'}</div>
          <div class="acts"><button class="btn sm ghost" data-copy="${esc(l.url)}">Copy</button><button class="btn sm ghost" data-mail="${l.slug}">Email</button><a class="btn sm ghost" href="/dashboard/${l.slug}">Stats</a><button class="btn sm ghost" data-edit="${l.slug}">Edit</button></div>
        </div>`;
            })
            .join('')
        : `<div class="card center"><h3>Nothing sent yet</h3><p class="muted">Upload a file and its link shows up here with every open.</p><a class="btn" href="/#uploader">Upload a file</a></div>`;
    };
    $('search').addEventListener('input', render);
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-edit]');
      if (b) openEdit(links.find((l) => l.slug === b.dataset.edit));
      const m = e.target.closest('[data-mail]');
      if (m) {
        const l = links.find((x) => x.slug === m.dataset.mail);
        openSendDialog(l.slug, l.title);
      }
    });

    const dlg = $('edit-dlg');
    function openEdit(l) {
      const pro = APP.user.plan === 'pro';
      dlg.innerHTML = `<h3>Edit link</h3>
        <label>Title<input id="e-title" value="${esc(l.title)}"></label>
        <label>Link name ${pro ? '' : '<span class="pill pro">Pro</span>'}<input id="e-slug" value="${esc(l.slug)}" ${pro ? '' : 'disabled'}></label>
        <label>Password ${l.has_password ? '(set, leave blank to keep)' : ''}<input id="e-pw" type="password" placeholder="${l.has_password ? '••••••' : 'No password'}"></label>
        ${l.has_password ? '<label class="toggle">Remove password<input type="checkbox" id="e-pw-rm"></label>' : ''}
        <label>Expires<select id="e-exp"><option value="">Keep current${l.expires_at ? ' (' + new Date(l.expires_at).toLocaleDateString() + ')' : ' (never)'}</option><option value="1">In 1 day</option><option value="7">In 7 days</option><option value="30">In 30 days</option>${pro ? '<option value="0">Never</option>' : ''}</select></label>
        <label class="toggle">Allow downloads<input type="checkbox" id="e-dl" ${l.allow_download ? 'checked' : ''}></label>
        ${l.kind === 'album' ? `<label class="toggle">Guests can add photos<input type="checkbox" id="e-guest" ${l.guest_upload ? 'checked' : ''}></label>` : ''}
        <p class="err" id="e-err"></p>
        <div class="row" style="justify-content:space-between"><button class="btn danger" id="e-del">Delete</button><span class="row"><button class="btn ghost" id="e-cancel">Cancel</button><button class="btn" id="e-save">Save</button></span></div>`;
      dlg.showModal();
      $('e-cancel').onclick = () => dlg.close();
      $('e-del').onclick = async () => {
        if (!confirm('Delete this link and its files? This cannot be undone.')) return;
        await api('/api/links/' + l.slug, { method: 'DELETE' });
        dlg.close();
        toast('Deleted');
        load();
      };
      $('e-save').onclick = async () => {
        const body = { title: $('e-title').value, allow_download: $('e-dl').checked };
        if (pro && $('e-slug').value !== l.slug) body.slug = $('e-slug').value;
        if ($('e-pw').value) body.password = $('e-pw').value;
        if ($('e-pw-rm')?.checked) body.password = '';
        if ($('e-exp').value !== '') body.expires_in_days = Number($('e-exp').value);
        if ($('e-guest')) body.guest_upload = $('e-guest').checked;
        try {
          await api('/api/links/' + l.slug, { method: 'PATCH', body });
          dlg.close();
          toast('Saved');
          load();
        } catch (e) {
          $('e-err').textContent = e.message;
        }
      };
    }
    load();
  }

  /* ---------- analytics ---------- */
  if ($('analytics')) {
    const slug = $('analytics').dataset.slug;
    api(`/api/links/${slug}/views`).then(({ link, views, detailed }) => {
      const uniqDays = new Set(views.map((v) => new Date(v.ts).toDateString())).size;
      $('a-stats').innerHTML =
        stat(link.views, 'Total views') +
        stat(link.last_viewed_at ? ago(link.last_viewed_at) : '—', 'Last opened') +
        stat(detailed ? uniqDays : 'Pro', 'Days with views') +
        stat(link.has_password ? 'On' : 'Off', 'Password');
      const days = [...Array(30)].map((_, i) => {
        const d = new Date();
        d.setHours(0, 0, 0, 0);
        d.setDate(d.getDate() - (29 - i));
        return d;
      });
      const counts = days.map((d) => views.filter((v) => v.ts >= +d && v.ts < +d + 864e5).length);
      const max = Math.max(1, ...counts);
      $('chart').innerHTML = counts
        .map(
          (c, i) => `<div style="height:${(c / max) * 100}%" title="${days[i].toLocaleDateString()}: ${c}"></div>`,
        )
        .join('');
      const group = (k) => {
        const m = Object.create(null);
        views.forEach((v) => {
          const x = v[k] || 'Unknown';
          m[x] = (m[x] || 0) + 1;
        });
        return (
          Object.entries(m)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 8)
            .map(([a, b]) => `<div><span>${esc(a)}</span><b>${b}</b></div>`)
            .join('') || '<p class="muted">No views yet</p>'
        );
      };
      const lock =
        '<p class="muted">Country, device and referrer data is a Pro feature. <a href="/settings#plan">Upgrade</a></p>';
      $('countries').innerHTML = detailed ? `<div class="blist">${group('country')}</div>` : lock;
      $('devices').innerHTML = detailed ? `<div class="blist">${group('device')}</div>` : lock;
      const loadShares = () =>
        api(`/api/links/${slug}/shares`).then((sh) => {
          $('shares').innerHTML = sh.length
            ? `<table class="tbl"><tr><th>Sent to</th><th>Sent</th><th>Status</th></tr>${sh.map((x) => `<tr><td class="who">${esc(x.email)}</td><td>${ago(x.sent_at)}</td><td>${x.opened_at ? `<span class="opened">Opened ${ago(x.opened_at)}${x.open_count > 1 ? ` · ${x.open_count} times` : ''}</span>` : '<span class="muted">Not opened yet</span>'}</td></tr>`).join('')}</table>`
            : '<p class="muted">Nobody yet. Use “Email it” to send this link to someone’s inbox and see when they open it.</p>';
        });
      if (!detailed) {
        $('chart').parentElement.hidden = true;
        $('view-list').parentElement.hidden = true;
      }
      loadShares();
      window.addEventListener('shares-changed', loadShares);
      $('send-btn').onclick = () => openSendDialog(link.slug, link.title);
      $('view-list').innerHTML = views.length
        ? `<table class="tbl"><tr><th>When</th>${detailed ? '<th>Where</th><th>Device</th><th>From</th>' : ''}</tr>${views.map((v) => `<tr><td>${new Date(v.ts).toLocaleString()}${v.recipient ? `<div class="who tiny">${esc(v.recipient)}</div>` : ''}</td>${detailed ? `<td>${esc([v.city, v.country].filter(Boolean).join(', ') || '—')}</td><td>${esc(v.device)} · ${esc(v.browser)} · ${esc(v.os)}</td><td>${esc(v.referrer || 'Direct')}</td>` : ''}</tr>`).join('')}</table>`
        : '<p class="muted">Nobody has opened this link yet. Views from you are not counted.</p>';
    });
  }

  /* ---------- settings ---------- */
  if ($('keys')) {
    const loadKeys = async () => {
      const keys = await api('/api/keys');
      $('keys').innerHTML = keys.length
        ? `<table class="tbl" style="margin-top:14px"><tr><th>Name</th><th>Key</th><th>Last used</th><th></th></tr>${keys.map((k) => `<tr><td>${esc(k.name)}</td><td><code>${esc(k.prefix)}…</code></td><td>${ago(k.last_used_at)}</td><td><button class="btn sm danger" data-del-key="${k.id}">Delete</button></td></tr>`).join('')}</table>`
        : '';
    };
    $('key-create').onclick = async () => {
      const { key } = await api('/api/keys', { method: 'POST', body: { name: $('key-name').value || 'API key' } });
      $('new-key').innerHTML =
        `<div class="card" style="margin-top:12px;background:#f6fff9"><b>Copy your key now, it won't be shown again</b><div class="row" style="margin-top:8px"><input readonly id="nk" value="${esc(key)}"><button class="btn" data-copy="#nk">Copy</button></div></div>`;
      $('key-name').value = '';
      loadKeys();
    };
    document.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-del-key]');
      if (b && confirm('Delete this key? Anything using it stops working.')) {
        await api('/api/keys/' + b.dataset.delKey, { method: 'DELETE' });
        loadKeys();
      }
    });
    $('logout').onclick = async () => {
      await api('/api/auth/logout', { method: 'POST' });
      location.href = '/';
    };
    const go = async (url) => {
      try {
        const r = await api(url, { method: 'POST' });
        location.href = r.url;
      } catch (e) {
        toast(e.message);
      }
    };
    if ($('upgrade-btn')) $('upgrade-btn').onclick = () => go('/api/billing/checkout');
    if ($('portal-btn')) $('portal-btn').onclick = () => go('/api/billing/portal');
    if (location.search.includes('upgraded')) toast('Welcome to Pro 🎉');
    loadKeys();
  }
})();

const profile = document.querySelector('#profile');
if (profile)
  profile.onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api('/api/settings', { method: 'PATCH', body: Object.fromEntries(new FormData(profile)) });
      profile.current.value = profile.password.value = '';
      toast('Changes saved');
    } catch (e) {
      toast(e.message);
    }
  };
const historyTable = document.querySelector('#history');
if (historyTable) {
  async function refresh() {
    const rows = await api('/api/shares');
    historyTable.innerHTML = rows.length
      ? `<table class="tbl"><tr><th>File</th><th>Recipient</th><th>Status</th></tr>${rows.map((r) => `<tr><td><a href="/dashboard/${esc(r.slug)}">${esc(r.title)}</a></td><td>${esc(r.email)}</td><td>${r.opened_at ? 'Opened ' + ago(r.opened_at) : r.delivered ? 'Sent ' + ago(r.sent_at) : 'Link created'}</td></tr>`).join('')}</table>`
      : '<p class="muted">Your email shares will appear here.</p>';
  }
  refresh().catch((e) => toast(e.message));
  window.addEventListener('shares-changed', refresh);
}
