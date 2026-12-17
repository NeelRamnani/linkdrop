(() => {
  const L = window.LINK,
    V = document.getElementById('viewer');
  const load = (src) =>
    new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = ok;
      s.onerror = no;
      document.head.append(s);
    });
  const dl = (f) => (L.allowDownload ? `<a class="btn" href="${f.url}?dl=1">Download ${esc(f.name)}</a>` : '');
  const sandboxFrame = (src) =>
    `<iframe class="frame" src="${src}" sandbox="allow-scripts allow-forms allow-popups allow-modals" referrerpolicy="no-referrer"></iframe>`;

  document.getElementById('share-btn').onclick = () => document.getElementById('share-dlg').showModal();
  const dlAll = document.getElementById('dl-all');
  if (dlAll && L.files.length > 1)
    dlAll.onclick = (e) => {
      e.preventDefault();
      L.files.forEach((f, i) =>
        setTimeout(() => {
          const a = document.createElement('a');
          a.href = f.url + '?dl=1';
          a.download = f.name;
          document.body.append(a);
          a.click();
          a.remove();
        }, i * 400),
      );
      toast(`Downloading ${L.files.length} files`);
    };

  async function renderFile(f, el) {
    const ext = (f.ext || '').toLowerCase();
    if (['sheet', 'markdown', 'docx'].includes(f.type) && f.size > 64 * 1048576) {
      el.innerHTML = `<div class="card">This file exceeds the preview limit. ${dl(f)}</div>`;
      return;
    }
    switch (f.type) {
      case 'image':
        el.innerHTML = `<img class="media" src="${f.url}" alt="${esc(f.name)}">`;
        el.querySelector('img').onclick = () => lightbox(0, [f]);
        break;
      case 'video':
        el.innerHTML = `<video class="media" src="${f.url}" controls playsinline preload="metadata"></video>`;
        break;
      case 'audio':
        el.innerHTML = `<div class="card audio-card"><div class="big" style="color:var(--blue)">${ICONS.audio}</div><h3>${esc(f.name)}</h3><audio src="${f.url}" controls preload="metadata"></audio>${dl(f)}</div>`;
        break;
      case 'pdf':
        el.innerHTML = `<iframe class="frame" src="${f.url}#view=FitH" title="${esc(f.name)}"></iframe>`;
        break;
      case 'html':
        el.innerHTML = sandboxFrame(f.url);
        break;
      case 'docx': {
        await load(CDN.purify);
        const response = await fetch(`/x/${L.slug}/${f.id}/docx.html`);
        if (!response.ok) throw Error('Preview unavailable');
        const frame = document.createElement('iframe');
        frame.className = 'frame';
        frame.title = f.name;
        frame.setAttribute('sandbox', '');
        frame.srcdoc =
          '<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; img-src data:; style-src &apos;unsafe-inline&apos;"><style>body{max-width:760px;margin:40px auto;padding:0 24px;font:16px/1.6 Georgia}img{max-width:100%}</style>' +
          DOMPurify.sanitize(await response.text());
        el.replaceChildren(frame);
        break;
      }
      case 'sheet': {
        el.innerHTML = '<p class="muted center">Loading spreadsheet…</p>';
        await Promise.all([load(CDN.xlsx), load(CDN.purify)]);
        const buf = await (await fetch(f.url)).arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array', raw: ext === 'csv' || ext === 'tsv' });
        const show = (name) => {
          const html = XLSX.utils.sheet_to_html(wb.Sheets[name], { header: '', footer: '' });
          const tmp = document.createElement('div');
          tmp.innerHTML = DOMPurify.sanitize(html, {
            ALLOWED_TAGS: ['table', 'tbody', 'tr', 'td', 'th', 'thead'],
            ALLOWED_ATTR: ['colspan', 'rowspan'],
          });
          const t = tmp.querySelector('table');
          t.className = 'sheet';
          el.querySelector('.sheet-wrap').replaceChildren(t);
          el.querySelectorAll('.sheet-tabs .btn').forEach((b) =>
            b.classList.toggle('ghost', b.dataset.s !== name),
          );
        };
        el.innerHTML = `${wb.SheetNames.length > 1 ? `<div class="sheet-tabs">${wb.SheetNames.map((n) => `<button class="btn sm ghost" data-s="${esc(n)}">${esc(n)}</button>`).join('')}</div>` : ''}<div class="sheet-wrap"></div>`;
        el.querySelectorAll('.sheet-tabs .btn').forEach((b) => (b.onclick = () => show(b.dataset.s)));
        show(wb.SheetNames[0]);
        break;
      }
      case 'markdown': {
        await Promise.all([load(CDN.marked), load(CDN.purify)]);
        const txt = await (await fetch(f.url)).text();
        el.innerHTML = `<article class="md">${DOMPurify.sanitize(marked.parse(txt))}</article>`;
        break;
      }
      case 'code':
      case 'text': {
        const txt = await (await fetch(f.url, { headers: { Range: 'bytes=0-1999999' } })).text();
        let body = esc(txt.slice(0, 2_000_000));
        if (f.type === 'code') {
          try {
            await load(CDN.hljs);
            const aliases = {
              mjs: 'javascript',
              cjs: 'javascript',
              jsx: 'javascript',
              mts: 'typescript',
              cts: 'typescript',
              tsx: 'typescript',
              h: 'c',
              hpp: 'cpp',
              cc: 'cpp',
              cxx: 'cpp',
              hh: 'cpp',
              vue: 'xml',
              svelte: 'xml',
              liquid: 'xml',
              ml: 'ocaml',
              m: 'objectivec',
              mm: 'objectivec',
              zsh: 'bash',
              ps1: 'powershell',
              bat: 'dos',
              cmd: 'dos',
              jl: 'julia',
              kt: 'kotlin',
              kts: 'kotlin',
              pl: 'perl',
              pm: 'perl',
              ex: 'elixir',
              exs: 'elixir',
              erl: 'erlang',
              clj: 'clojure',
              cljs: 'clojure',
              fs: 'fsharp',
              fsx: 'fsharp',
              pas: 'delphi',
              proto: 'protobuf',
              gql: 'graphql',
              patch: 'diff',
              styl: 'stylus',
              tex: 'latex',
              vb: 'vbnet',
              asm: 'x86asm',
              hs: 'haskell',
              toml: 'ini',
            };
            const lang = aliases[ext] || ext;
            if (
              !hljs.getLanguage(lang) &&
              /^[a-z0-9]+$/.test(lang) &&
              !['zig', 'sol', 'fish', 'v', 'conf', 'sass', 's'].includes(lang)
            ) {
              await load(CDN.hljs.replace('highlight.min.js', 'languages/' + lang + '.min.js'));
            }
            if (hljs.getLanguage(lang)) body = hljs.highlight(txt.slice(0, 500000), { language: lang }).value;
          } catch {
            /* keep escaped text when a language module fails */
          }
        }
        el.innerHTML = `<pre class="code hljs"><code>${body}</code></pre>`;
        break;
      }
      case 'archive': {
        el.innerHTML = `<div class="card dl-card"><div class="big" style="color:var(--blue)">${ICONS.archive}</div><h3>${esc(f.name)}</h3><p class="muted">${fmtSize(f.size)}</p><div class="ziplist" id="zl">Reading contents…</div>${dl(f)}</div>`;
        if (ext === 'zip') {
          const items = await (await fetch(`/x/${L.slug}/${f.id}/zip.json`)).json();
          el.querySelector('#zl').innerHTML =
            items
              .filter((i) => !i.dir)
              .map((i) => `<div>${esc(i.name)} <span class="muted">${fmtSize(i.size)}</span></div>`)
              .join('') || 'Empty archive';
        } else el.querySelector('#zl').remove();
        break;
      }
      default:
        el.innerHTML = `<div class="card dl-card"><div class="big" style="color:var(--blue)">${ICONS[f.type] || ICONS.other}</div><h3>${esc(f.name)}</h3><p class="muted">${fmtSize(f.size)} · ${esc(ext.toUpperCase())} file</p>${dl(f) || '<p class="muted">The owner turned off downloads for this file.</p>'}</div>`;
    }
  }

  function renderAlbum() {
    const media = L.files.filter((f) => f.type === 'image' || f.type === 'video');
    V.innerHTML =
      (L.guestUpload
        ? `<div class="card contrib"><div><b>Add your photos to this album</b><div class="tiny muted">Anyone with the link can add photos and videos</div></div>
      <div class="row"><input id="g-name" placeholder="Your name" style="max-width:160px"><label class="btn" style="margin:0">Add photos<input type="file" id="g-files" accept="image/*,video/*" multiple hidden></label></div></div>`
        : '') +
      `<div class="gallery">${L.files
        .map((f) => {
          const inner =
            f.type === 'image'
              ? `<img src="${f.url}" loading="lazy" alt="">`
              : f.type === 'video'
                ? `<video src="${f.url}#t=0.1" preload="metadata" muted></video>`
                : `<div class="doc">${ICONS[f.type] || ICONS.other}</div>`;
          return `<div class="tile" data-id="${f.id}">${inner}<div class="cap"><span>${esc(f.name)}</span><span>${f.by ? 'by ' + esc(f.by) : fmtSize(f.size)}</span></div></div>`;
        })
        .join('')}</div>`;
    V.querySelectorAll('.tile').forEach(
      (t) =>
        (t.onclick = () => {
          const f = L.files.find((x) => x.id == t.dataset.id);
          if (f.type === 'image' || f.type === 'video') lightbox(media.indexOf(f), media);
          else location.search = '?f=' + f.id;
        }),
    );
    const gf = document.getElementById('g-files');
    if (gf)
      gf.onchange = async () => {
        const fd = new FormData();
        [...gf.files].forEach((f) => fd.append('files', f));
        fd.append('name', document.getElementById('g-name').value || 'Guest');
        toast('Uploading…');
        try {
          const r = await transfer(
            [...gf.files],
            { target: L.slug, name: fd.get('name') },
            new AbortController().signal,
            (n, t) => toast('Uploading ' + Math.floor((n * 100) / (t || 1)) + '%'),
          );
          toast(`Added ${r.added} file${r.added === 1 ? '' : 's'}`);
          setTimeout(() => location.reload(), 800);
        } catch (e) {
          toast(e.message);
        }
      };
  }

  function lightbox(i, list) {
    const lb = document.getElementById('lightbox');
    const draw = () => {
      const f = list[i];
      lb.innerHTML = `${f.type === 'image' ? `<img src="${f.url}" alt="">` : `<video src="${f.url}" controls autoplay playsinline></video>`}
        <button class="lb-x">✕</button>${list.length > 1 ? '<button class="lb-p">‹</button><button class="lb-n">›</button>' : ''}`;
      lb.querySelector('.lb-x').onclick = close;
      if (list.length > 1) {
        lb.querySelector('.lb-p').onclick = (e) => {
          e.stopPropagation();
          i = (i - 1 + list.length) % list.length;
          draw();
        };
        lb.querySelector('.lb-n').onclick = (e) => {
          e.stopPropagation();
          i = (i + 1) % list.length;
          draw();
        };
      }
    };
    const close = () => {
      lb.classList.add('hidden');
      lb.innerHTML = '';
      document.removeEventListener('keydown', key);
    };
    const key = (e) => {
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowRight') lb.querySelector('.lb-n')?.click();
      if (e.key === 'ArrowLeft') lb.querySelector('.lb-p')?.click();
    };
    lb.onclick = (e) => {
      if (e.target === lb) close();
    };
    document.addEventListener('keydown', key);
    lb.classList.remove('hidden');
    draw();
  }

  const fid = new URLSearchParams(location.search).get('f');
  if (L.kind === 'site')
    V.innerHTML =
      sandboxFrame(`/s/${L.slug}/`) +
      `<p class="center tiny"><a href="/s/${L.slug}/" target="_blank">Open full page ↗</a></p>`;
  else if (fid && L.files.find((f) => f.id == fid)) {
    const f = L.files.find((x) => x.id == fid);
    V.innerHTML = `<p><a href="?" class="muted">← Back to all files</a></p><div id="one"></div>`;
    renderFile(f, document.getElementById('one'));
  } else if (L.kind === 'album' || L.files.length > 1) renderAlbum();
  else if (L.files[0])
    renderFile(L.files[0], V).catch(() => {
      V.innerHTML = '<p class="center muted">Could not preview this file.</p>';
    });
  else V.innerHTML = '<p class="center muted">This link has no files.</p>';
})();
