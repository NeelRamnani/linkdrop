(() => {
  const $ = (id) => document.getElementById(id);
  const drop = $('drop'),
    input = $('file-input');
  const panels = ['drop-idle', 'rec-panel', 'html-panel', 'progress', 'result'];
  const show = (id) => panels.forEach((p) => $(p).classList.toggle('hidden', p !== id));
  let mode = 'auto';

  document.querySelectorAll('.tab').forEach((t) =>
    t.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      mode = t.dataset.mode;
      if (mode === 'record') return show('rec-panel');
      show('drop-idle');
      $('drop-title').textContent = mode === 'album' ? 'Drop the party photos here' : 'Drop your file here';
      $('drop-sub').innerHTML =
        mode === 'album'
          ? 'You get one album link and a QR code.<br>Guests can add their own photos to it.'
          : 'Drop several at once and they become one album link<br>or paste an image <kbd>Ctrl V</kbd>';
      input.accept = mode === 'album' ? 'image/*,video/*' : '';
    }),
  );

  ['dragenter', 'dragover'].forEach((ev) =>
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.add('over');
    }),
  );
  ['dragleave', 'drop'].forEach((ev) =>
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.remove('over');
    }),
  );
  drop.addEventListener('drop', (e) => e.dataTransfer.files.length && send([...e.dataTransfer.files]));
  input.addEventListener('change', () => input.files.length && send([...input.files]));
  document.addEventListener('paste', (e) => {
    if (e.target.closest('textarea,input')) return;
    const files = [...(e.clipboardData?.files || [])];
    if (files.length)
      send(
        files.map(
          (f, i) =>
            new File(
              [f],
              f.name && f.name !== 'image.png' ? f.name : `pasted-${Date.now()}${i ? '-' + i : ''}.png`,
              { type: f.type },
            ),
        ),
      );
  });

  // HTML paste (Pro)
  $('paste-html').addEventListener('click', () => show('html-panel'));
  $('html-cancel').addEventListener('click', () => show('drop-idle'));
  $('html-go').addEventListener('click', () => {
    const html = $('html-input').value.trim();
    if (!html) return;
    send([], html);
  });

  // Voice recorder
  let rec,
    chunks = [],
    timer,
    started;
  $('rec-btn').addEventListener('click', async () => {
    if (rec && rec.state === 'recording') {
      rec.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      rec = new MediaRecorder(stream, { mimeType: type });
      chunks = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        clearInterval(timer);
        $('rec-dot').classList.remove('on');
        $('rec-btn').textContent = 'Start recording';
        const ext = type.includes('webm') ? 'weba' : 'm4a';
        send([
          new File(chunks, `voice-note-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${ext}`, {
            type,
          }),
        ]);
      };
      rec.start();
      started = Date.now();
      $('rec-dot').classList.add('on');
      $('rec-btn').textContent = 'Stop & create link';
      timer = setInterval(() => {
        const s = Math.floor((Date.now() - started) / 1000);
        $('rec-time').textContent =
          `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
      }, 250);
    } catch {
      toast('Microphone access was blocked');
    }
  });

  let active;
  async function send(files, html) {
    if (active) return;
    input.value = '';
    if (files.some((f) => f.size > APP.maxUpload))
      return toast(`Your plan allows ${fmtSize(APP.maxUpload)} per file.`);
    let kind = mode === 'album' ? 'album' : 'auto';
    if (
      files.length === 1 &&
      /\.zip$/i.test(files[0].name) &&
      APP.user?.plan === 'pro' &&
      confirm('Host as a website? Cancel to share the ZIP file.')
    )
      kind = 'site';
    active = new AbortController();
    $('cancel-upload').onclick = () => active?.abort();
    document.querySelectorAll('.tab').forEach((t) => (t.disabled = true));
    show('progress');
    $('progress-text').textContent = 'Preparing upload…';
    $('bar-fill').style.width = '0%';
    const start = performance.now();
    function progress(bytes, total) {
      const pct = Math.min(100, Math.floor((100 * bytes) / (total || 1)));
      const speed = (1000 * bytes) / Math.max(1, performance.now() - start);
      $('bar-fill').style.width = pct + '%';
      $('progress-text').textContent =
        pct === 100
          ? 'Creating your link…'
          : `${pct}% · ${(speed / 1048576).toFixed(1)} MB/s · ${speed ? Math.ceil((total - bytes) / speed) + 's left' : 'Estimating…'}`;
      $('cancel-upload').disabled = pct === 100;
    }
    try {
      const link = html
        ? await api('/api/upload', {
            method: 'POST',
            body: { html, title: (html.match(/<title>([^<]*)/i) || [])[1] || 'Web page' },
            signal: active.signal,
          })
        : await transfer(files, { mode: kind }, active.signal, progress);
      renderResult(link);
    } catch (e) {
      show(mode === 'record' ? 'rec-panel' : 'drop-idle');
      toast(
        active.signal.aborted
          ? 'Upload canceled.'
          : e instanceof TypeError
            ? 'Connection lost. Check your network and try again.'
            : e.message,
      );
      active.abort();
      if (e.status === 402 && !APP.user) setTimeout(() => (location.href = '/signup'), 2100);
    } finally {
      active = null;
      $('cancel-upload').disabled = false;
      document.querySelectorAll('.tab').forEach((t) => (t.disabled = false));
    }
  }

  function renderResult(l) {
    input.value = '';
    const canPw = !!APP.user;
    $('result').innerHTML = `<div class="result">
      <div class="res-head"><span class="res-check">✓</span><div><h3>Your link is ready</h3><p class="muted">${esc(l.title)} · ${l.files.length || 1} file${l.files.length > 1 ? 's' : ''}${l.expires_at ? ' · kept until ' + new Date(l.expires_at).toLocaleDateString() : ''}</p></div></div>
      <div class="result-grid"><div>
        <div class="row"><input readonly value="${esc(l.url)}" id="res-url" aria-label="Your link"><button class="btn blue" data-copy="#res-url">Copy link</button></div>
        <div class="opts">
          ${canPw ? '<div class="row"><input type="password" id="res-pw" placeholder="Add a password (optional)" aria-label="Password"><button class="btn ghost sm" id="res-pw-go">Set password</button></div>' : ''}
          <div class="row"><button class="btn ghost sm" id="res-mail">Email it</button><a class="btn ghost sm" href="${esc(l.url)}" target="_blank">Open link</a><a class="btn ghost sm" href="${esc(l.qr)}?size=1024&dl=1">Download QR</a><button class="btn ghost sm" id="res-new">Share another</button></div>
        </div>
        ${APP.user ? '' : '<p class="tiny muted" style="margin:12px 0 0"><a href="/signup" style="color:var(--blue);font-weight:600">Create a free account</a> to keep this link, add a password and see who opened it.</p>'}
      </div><img class="qr" src="${esc(l.qr)}?size=256" alt="QR code for this link"></div></div>`;
    show('result');
    copyText(l.url);
    $('res-mail').onclick = () => openSendDialog(l.slug, l.title);
    $('res-new').onclick = () => show(mode === 'record' ? 'rec-panel' : 'drop-idle');
    const pw = $('res-pw-go');
    if (pw && canPw)
      pw.onclick = async () => {
        try {
          await api('/api/links/' + l.slug, { method: 'PATCH', body: { password: $('res-pw').value } });
          toast($('res-pw').value ? 'Password set' : 'Password removed');
        } catch (e) {
          toast(e.message);
        }
      };
  }
  const sd = $('share-data');
  if (sd) {
    const panels = Object.fromEntries(JSON.parse(sd.textContent));
    document.querySelectorAll('#share-list button').forEach((b) =>
      b.addEventListener('click', () => {
        document.querySelectorAll('#share-list button').forEach((x) => x.classList.toggle('active', x === b));
        $('share-panel').innerHTML = panels[b.dataset.k];
      }),
    );
  }
})();
