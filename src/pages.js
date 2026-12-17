const L = require('./lib');
const { esc, APP_NAME, BASE_URL } = L;

const CDN = {
  xlsx: 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
  marked: 'https://cdn.jsdelivr.net/npm/marked@12.0.2/marked.min.js',
  purify: 'https://cdn.jsdelivr.net/npm/dompurify@3/dist/purify.min.js',
  hljs: 'https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11.9.0/highlight.min.js',
  hljsCss: 'https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11.9.0/styles/github.min.css',
};

const ICON = {
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  cloud: '<path d="M4 14.9A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.5 8.2"/><path d="M12 12v9"/><path d="m16 16-4-4-4 4"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/>',
  eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  video: '<path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  arrow: '<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3" fill="currentColor"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V2H6.5A2.5 2.5 0 0 0 4 4.5v15z"/><path d="M6.5 17H20v5H6.5a2.5 2.5 0 0 1 0-5z"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
};
const ic = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;
const logo = `<a class="logo" href="/"><span class="logo-mark">${ic('link')}</span>${esc(APP_NAME)}</a>`;

function nav(user) {
  return `<header class="nav"><div class="wrap nav-in">${logo}
  <nav>${user
    ? `<a href="/dashboard">My links</a><a href="/docs">API</a><a href="/settings">Settings</a>${user.plan === 'pro' ? '<span class="pill pro">Pro</span>' : '<a class="btn sm" href="/settings#plan">Upgrade</a>'}`
    : `<a href="/#formats">Product</a><a href="/#uses">Solutions</a><a href="/#pricing">Pricing</a><a href="/docs">Developers</a><a href="/login">Log in</a><a class="btn sm" href="/signup">Sign up free</a>`}
  </nav></div></header>`;
}

function layout({ title, body, user, head = '', scripts = '', bare = false, desc, cls = '' }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc || 'Upload any file and get a trackable link in seconds.')}">
<meta property="og:title" content="${esc(title)}"><meta property="og:site_name" content="${esc(APP_NAME)}">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='8' fill='%230e7c66'/><text x='16' y='23' font-size='20' text-anchor='middle' fill='white' font-family='Arial'>↗</text></svg>">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/static/style.css">${head}</head><body class="${cls}">
${bare ? '' : nav(user)}${body}
<div id="toast" role="status" aria-live="polite"></div>
<script>window.APP=${JSON.stringify({ base: BASE_URL, name: APP_NAME, maxUpload: L.planOf(user).maxFile, user: user ? { email: user.email, plan: user.plan } : null }).replace(/</g, '\\u003c')}</script>
<script src="/static/app.js"></script>${scripts}</body></html>`;
}

const footer = `<footer class="foot"><div class="wrap foot-in">${logo}<span>Send any file as a link. See when it is opened.</span><nav><a href="/#formats">Product</a><a href="/#pricing">Pricing</a><a href="/docs">API & MCP</a><a href="/login">Log in</a></nav></div></footer>`;

/* ---------------- Home ---------------- */
const TILES = [
  ['product-shot.jpg', 'JPG', 'img', 'linear-gradient(135deg,#f6d365,#fda085)'],
  ['walkthrough.mp4', 'MP4', 'vid', 'linear-gradient(135deg,#2b3a55,#5b6b8c)', '1:08'],
  ['proposal.pdf', 'PDF', 'doc'],
  ['budget.xlsx', 'XLSX', 'grid'],
  ['studio.jpg', 'JPG', 'img', 'linear-gradient(135deg,#a1c4fd,#c2e9fb)'],
  ['demo-track.mp3', 'MP3', 'wave'],
  ['config.json', 'JSON', 'code'],
  ['lookbook.webp', 'WEBP', 'img', 'linear-gradient(135deg,#d4fc79,#96e6a1)'],
  ['contract.docx', 'DOCX', 'doc'],
  ['brand-film.mov', 'MOV', 'vid', 'linear-gradient(135deg,#434343,#7b6f63)', '2:14'],
  ['export.csv', 'CSV', 'grid'],
  ['headshot.png', 'PNG', 'img', 'linear-gradient(135deg,#fbc2eb,#a6c1ee)'],
  ['dist.zip', 'ZIP', 'code'],
  ['master.wav', 'WAV', 'wave'],
];
function tilePreview([, , kind, bg, dur]) {
  if (kind === 'img') return `<div class="pv-img" style="background:${bg}"></div>`;
  if (kind === 'vid') return `<div class="pv-img" style="background:${bg}"></div><span class="pv-play">${ic('play')}</span><span class="pv-dur">${dur}</span>`;
  if (kind === 'doc') return `<div class="pv-doc">${'<i></i>'.repeat(8)}</div>`;
  if (kind === 'grid') return `<div class="pv-grid">${'<i></i>'.repeat(24)}</div>`;
  if (kind === 'wave') return `<div class="pv-wave">${[10, 22, 34, 18, 40, 28, 14, 36, 24, 44, 20, 30, 12, 26, 38, 16, 32, 22, 10].map((h) => `<i style="height:${h}px"></i>`).join('')}</div>`;
  return `<div class="pv-code">${'<i></i>'.repeat(9)}</div>`;
}
const tileRow = (list) => list.concat(list).map((t) => `<div class="ftile"><div class="fprev">${tilePreview(t)}</div><div class="fcap"><span>${t[0]}</span><span>${t[1]}</span></div></div>`).join('');

const SHARE = [
  { key: 'docs', icon: 'doc', label: 'Documents & PDFs', title: 'Documents that open like a web page',
    text: 'PDFs, Word and Excel files render right in the browser. Your client reads the proposal on their phone, with no Office and no sign-up.',
    chips: ['PDF', 'DOCX', 'XLSX', 'Markdown', 'TXT'],
    points: ['Proposals and contracts, and see when they are opened', 'Menus and price lists behind a QR code', 'A resume that is always the latest version'],
    cta: 'Share a PDF as a link', mock: 'doc', url: 'proposal' },
  { key: 'photos', icon: 'image', label: 'Photos & albums', title: 'Albums that look good on any screen',
    text: 'Drop a set of photos and they become one gallery link. Turn on guest uploads and wedding guests add their own with a QR code.',
    chips: ['JPG', 'PNG', 'WEBP', 'HEIC', 'GIF'],
    points: ['Client proof sets, view-only until paid', 'Event and wedding albums guests can add to', 'Product shots for wholesale buyers'],
    cta: 'Share an album', mock: 'img', url: 'b/proofs' },
  { key: 'media', icon: 'video', label: 'Video & audio', title: 'Video and audio that just play',
    text: 'Nobody has to download a big file just to watch ten seconds. Videos and audio stream in the browser, and you can record a voice note right here.',
    chips: ['MP4', 'MOV', 'WebM', 'MP3', 'WAV', 'M4A'],
    points: ['Edits and brand films for client review', 'Music demos that play in one tap', 'Lessons and walkthroughs for a class or team'],
    cta: 'Share a video as a link', mock: 'vid', url: 'brand-film' },
  { key: 'sites', icon: 'globe', label: 'Websites & HTML', title: 'A live page from a ZIP or pasted HTML',
    text: 'Drop a ZIP with an index.html, or paste HTML, and a page goes live on its own address. Perfect for prototypes, landing pages and reports.',
    chips: ['ZIP', 'HTML', 'CSS', 'JS'],
    points: ['Campaign microsites without a deploy', 'Clickable prototypes for client sign-off', 'AI-generated reports, published by your assistant'],
    cta: 'Publish a page', mock: 'code', url: 's/campaign' },
  { key: 'data', icon: 'code', label: 'Data & code', title: 'Data and code people can actually read',
    text: 'CSV and spreadsheets become clean tables with sheet tabs. Code and JSON are syntax-highlighted, and Markdown is typeset.',
    chips: ['CSV', 'XLSX', 'JSON', 'JS', 'PY', 'MD'],
    points: ['Exports and reports for stakeholders', 'Config and snippets for your team', 'Docs and READMEs that render properly'],
    cta: 'Share a data file', mock: 'grid', url: 'export' },
];

function home(user, unavailable=false) {
  const plan = L.planOf(user);
  const host = esc(BASE_URL.replace(/^https?:\/\//, ''));
  const maxNote=`Up to ${L.fmtSize(plan.maxFile)} per file`;

  const uses = [
    ['shield', 'View-only · locked', 'Client proofs & deliverables', 'Send view-only proof sets, password-locked until the invoice clears.', 'b/proofs'],
    ['eye', 'Opened 2 min ago', 'Proposals & contracts', 'See the moment it is opened, instead of sending the “just checking in” email.', 'proposal'],
    ['doc', '3 views · 1 investor', 'Pitch decks', 'One trackable link per investor or client, views counted, password optional.', 'deck'],
    ['image', 'Always live', 'Portfolios & case studies', 'One address for your best work, on a CV, a profile or a business card.', 'portfolio'],
    ['book', 'Always opens', 'Teaching & coursework', 'Hand out course materials as links that open on every student’s device.', 'b/coursework'],
    ['globe', 'Live · SSL', 'Hosted microsites', 'Drop a ZIP and a campaign page goes live on its own address.', 's/campaign'],
  ];
  const first = SHARE[0];
  const sharePanel = (x) => `<div class="share-copy"><span class="eyebrow">${x.label}</span><h3>${x.title}</h3><p class="muted">${x.text}</p>
    <div class="chips">${x.chips.map((c) => `<span>${c}</span>`).join('')}</div>
    <ul>${x.points.map((p) => `<li>${ic('check')}<span>${p}</span></li>`).join('')}</ul>
    <a class="btn" href="#uploader">${x.cta} ${ic('arrow')}</a></div>
    <div class="share-visual"><div class="mock"><div class="mock-bar"><i></i><i></i><i></i><span>${host}/${x.url}</span></div>
    <div class="mock-body">${tilePreview(['', '', x.mock, x.mock === 'img' ? 'linear-gradient(135deg,#a1c4fd,#c2e9fb)' : 'linear-gradient(135deg,#434343,#7b6f63)', '0:42'])}</div>
    <div class="mock-foot"><span class="badge-open">Opened · 2 min ago</span><span class="muted">${ic('lock')}</span></div></div></div>`;

  const body = `
<section class="hero"><div class="wrap hero-in">
  <div>
    <h1>Send files people <span class="accent">actually open</span></h1>
    <p class="lead">Turn any file into one short link named after it. The person you send it to just taps and views: no app, no account. You can track opens from your dashboard.</p>
    <ul class="ticks"><li>${ic('eye')}See which email links were opened</li><li>${ic('lock')}Lock it with a password or an expiry date</li><li>${ic('qr')}Print it or share it as a QR code</li><li>${ic('mail')}Email it straight to their inbox</li></ul>
    <div class="linkdemo"><span class="ld-ic">${ic('link')}</span><span class="ld-url">${host}/q3-proposal<small>q3-proposal.pdf · 2.4 MB</small></span><span class="badge-open">Opened 2 min ago</span></div>
    <div class="hero-foot">
      <a class="btn outline-dark" href="${user ? '/dashboard' : '/signup'}">${user ? 'Go to my links' : 'Create a free account'} ${ic('arrow')}</a>
      <span>${ic('check')}Free to start</span>
    </div>
  </div>
<div class="uploader" id="uploader">
    ${unavailable?'<p class="sd-note" role="status">Uploads are paused while storage is being connected. Please check back soon.</p>':''}
    <div class="tabs" role="tablist">
      <button class="tab active" data-mode="auto"><span class="ic">${ic('upload')}</span>Upload<small>Any file</small></button>
      <button class="tab" data-mode="record"><span class="ic">${ic('mic')}</span>Record<small>Voice note</small></button>
      <button class="tab" data-mode="album"><span class="ic">${ic('users')}</span>Group album<small>Party photos</small></button>
    </div>
    <div id="drop" class="drop">
      <div class="drop-inner" id="drop-idle">
        <div class="drop-icon">${ic('cloud')}</div>
        <strong id="drop-title">Drop your file here</strong>
        <p class="muted" id="drop-sub">Drop several at once and they become one album link<br>or paste an image <kbd>Ctrl V</kbd></p>
        <label class="btn" role="button" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.querySelector('input').click()}" style="margin:8px 0 0">Choose a file<input type="file" id="file-input" multiple hidden></label>
        <div class="typeline"><b>Documents</b>·<b>Images</b>·<b>Video</b>·<b>Audio</b>·<b>Code</b>·<b>Data</b>·<b>Archives</b></div>
        <p class="tiny muted" style="margin-top:4px">${maxNote}${plan.expiryDays ? ` · kept for ${plan.expiryDays} days` : ''}</p>
        <button class="linkbtn tiny" id="paste-html">${ic('code')} paste HTML instead <span class="pill pro">Pro</span></button>
      </div>
      <div class="drop-inner hidden" id="rec-panel">
        <div class="rec-dot" id="rec-dot">${ic('mic')}</div>
        <strong id="rec-time" class="rec-time">00:00</strong>
        <p class="muted">Record a voice note and share it as a link</p>
        <button class="btn" id="rec-btn">Start recording</button>
      </div>
      <div class="drop-inner hidden" id="html-panel">
        <textarea id="html-input" placeholder="Paste a full HTML page"></textarea>
        <div class="row"><button class="btn ghost" id="html-cancel">Cancel</button><button class="btn" id="html-go">Publish page</button></div>
      </div>
      <div class="drop-inner hidden" id="progress">
        <div class="bar"><span id="bar-fill"></span></div><p class="muted" id="progress-text" role="status">Uploading…</p><button id="cancel-upload" class="btn sm ghost">Cancel upload</button>
      </div>
      <div class="drop-inner hidden" id="result"></div>
    </div>
  </div>
</div></section>

<section class="section" id="formats">
  <div class="wrap">
    <div class="sec-head"><span class="eyebrow">40+ formats</span><h2>Whatever you send, it opens in the browser</h2><p>No downloads, no Office, no viewer apps. The other person just sees the file.</p></div>
    <div class="bento">
      <div class="b wide"><div class="pv">${tilePreview(['', '', 'doc'])}</div><div class="bt"><h3>Documents that read like a web page</h3><p>PDF, Word and Excel render right in the browser, even on a phone.</p><div class="fmt"><span>PDF</span><span>DOCX</span><span>XLSX</span><span>MD</span><span>TXT</span></div></div></div>
      <div class="b"><div class="pv">${tilePreview(['', '', 'img', 'linear-gradient(135deg,#d9f99d,#5eead4)'])}</div><div class="bt"><h3>Photos & albums</h3><p>Many photos, one gallery link.</p><div class="fmt"><span>JPG</span><span>PNG</span><span>HEIC</span></div></div></div>
      <div class="b"><div class="pv">${tilePreview(['', '', 'vid', 'linear-gradient(135deg,#0b1215,#0e7c66)', '1:08'])}</div><div class="bt"><h3>Video that streams</h3><p>Plays instantly, no download.</p><div class="fmt"><span>MP4</span><span>MOV</span><span>WEBM</span></div></div></div>
      <div class="b"><div class="pv">${tilePreview(['', '', 'wave'])}</div><div class="bt"><h3>Audio & voice notes</h3><p>Record one right on the page.</p><div class="fmt"><span>MP3</span><span>WAV</span><span>M4A</span></div></div></div>
      <div class="b"><div class="pv">${tilePreview(['', '', 'code'])}</div><div class="bt"><h3>Sites, code & data</h3><p>ZIP sites go live, CSV becomes a table.</p><div class="fmt"><span>HTML</span><span>ZIP</span><span>CSV</span><span>JSON</span></div></div></div>
    </div>
  </div>
</section>

<section class="section soft">
  <div class="wrap">
    <div class="sec-head"><h2>See what they see</h2><p>Pick a file type. This is what the person you send the link to gets, with no app and no account.</p></div>
    <div class="share-tabs" id="share-list">${SHARE.map((x, i) => `<button data-k="${x.key}" class="${i ? '' : 'active'}">${ic(x.icon)}${x.label}</button>`).join('')}</div>
    <div class="share-panel" id="share-panel">${sharePanel(first)}</div>
  </div>
  <script type="application/json" id="share-data">${JSON.stringify(SHARE.map((x) => [x.key, sharePanel(x)])).replace(/</g, '\\u003c')}</script>
</section>

<section class="section" id="uses">
  <div class="wrap">
    <div class="sec-head"><span class="eyebrow">Use cases</span><h2>One link for every job you send</h2><p>Freelancers, studios, photographers, agencies and teachers use it to send work and know it landed.</p></div>
    <div class="grid3">${uses.map(([i, m, h, p, u]) => `<article class="card use"><div class="meta"><span class="ico">${ic(i)}</span><span>${m}</span></div><h3>${h}</h3><p>${p}</p><span class="url">${host}/${u}</span></article>`).join('')}</div>
  </div>
</section>

<section class="section soft">
  <div class="wrap">
    <div class="sec-head"><h2>Made for people who send work</h2></div>
    <div class="aud">
      <div><h3>Freelance designers & studios</h3><p>Portfolios and finished files, one address each.</p></div>
      <div><h3>Photographers</h3><p>Proof sets clients can view but not download.</p></div>
      <div><h3>Agencies & consultants</h3><p>Decks and proposals that report back when opened.</p></div>
      <div><h3>Teachers & trainers</h3><p>Course materials as links that always open.</p></div>
    </div>
  </div>
</section>

<section class="devband">
  <div class="wrap"><div class="dev">
    <div><span class="eyebrow">${ic('terminal')} For AI assistants and developers</span>
      <h2>Let your AI assistant share the link</h2>
      <ul>
        <li><b>Works with Claude, Cursor and VS Code</b><span>Add the MCP server once. Ask your assistant to publish a page, report or file and it replies with the link.</span></li>
        <li><b>Email it from code</b><span>POST /api/v1/links/:slug/send emails the link and tracks each recipient.</span></li>
        <li><b>A simple upload API</b><span>One HTTP call turns any file into a public link from your scripts, builds or backend.</span></li>
        <li><b>Same limits, same safety</b><span>Every upload follows your plan. Delete a key and it stops instantly.</span></li>
      </ul>
      <div class="row"><a class="btn light" href="/settings">Connect your assistant</a><a class="btn outline-dark" href="/docs">API docs</a></div>
    </div>
    <pre><span class="m"># Claude Code</span>
<span class="c">$</span> claude mcp add --transport http ${esc(APP_NAME.toLowerCase())} \\
    ${esc(BASE_URL)}/api/mcp \\
    --header "Authorization: Bearer lis_…"

<span class="c">&gt;</span> Turn this report into a web page and publish it as a link

<span class="g">●</span> ${esc(APP_NAME.toLowerCase())} · upload_file (q3-report.html)
  Published: ${esc(BASE_URL)}/q3-report</pre>
  </div></div>
</section>

<section class="section soft" id="pricing">
  <div class="wrap">
    <div class="sec-head"><span class="eyebrow">Pricing</span><h2>Free to start, $8 when you are serious</h2><p>Start without an account. Upgrade when you send work for a living.</p></div>
    <div class="plans">
      <div class="plan"><h3>Guest</h3><p class="sub">No account needed</p><div class="amt">$0</div><ul><li>${ic('check')}3 links</li><li>${ic('check')}25 MB per file</li><li>${ic('check')}Links last 7 days</li><li>${ic('check')}View counts and QR codes</li></ul><a class="btn ghost wide" href="#uploader">Upload a file</a></div>
      <div class="plan"><h3>Free</h3><p class="sub">With a free account</p><div class="amt">$0</div><ul><li>${ic('check')}15 links</li><li>${ic('check')}100 MB per file</li><li>${ic('check')}Links last 30 days</li><li>${ic('check')}Password protection</li><li>${ic('check')}Albums with guest uploads</li><li>${ic('check')}API and MCP access</li></ul><a class="btn ghost wide" href="/signup">Create free account</a></div>
      <div class="plan featured"><span class="tag">Most popular</span><h3>Pro</h3><p class="sub">For people who send work</p><div class="amt">$8<small> /month</small></div><ul><li>${ic('check')}Unlimited links</li><li>${ic('check')}5 GB per file</li><li>${ic('check')}Links never expire</li><li>${ic('check')}Hosted sites and HTML pages</li><li>${ic('check')}Country, device and source of every open</li><li>${ic('check')}Custom link names</li></ul><a class="btn light wide" href="${user ? '/settings#plan' : '/signup?plan=pro'}">Go Pro</a></div>
    </div>
  </div>
</section>

<section class="section"><div class="wrap"><div class="cta">
  <h2>Stop asking “did you get my file?”</h2><p>Upload it, send the link, and know the moment it is opened.</p>
  <a class="btn light" href="#uploader">Upload a file ${ic('arrow')}</a>
</div></div></section>
${footer}`;
  return layout({ title: `${APP_NAME}: send files as trackable links`, body, user, scripts: '<script src="/static/home.js"></script>' });
}

/* ---------------- Auth ---------------- */
function auth(kind) {
  const signup = kind === 'signup';
  const body = `<main class="auth"><div class="card auth-card light-logo">${logo}
  <h1>${signup ? 'Create your free account' : 'Welcome back'}</h1>
  <p class="muted">${signup ? 'Keep your links, add passwords and see who opened them.' : 'Log in to see your links and who opened them.'}</p>
  <form id="auth-form" data-kind="${kind}">
    ${signup ? '<label>Name<input name="name" autocomplete="name"></label>' : ''}
    <label>Email<input name="email" type="email" required autocomplete="email"></label>
    <label>Password<input name="password" type="password" required minlength="${signup ? 8 : 1}" autocomplete="${signup ? 'new-password' : 'current-password'}"></label>
    <p class="err" id="auth-err"></p>
    <button class="btn wide">${signup ? 'Create account' : 'Log in'}</button>
  </form>
  <p class="muted center">${signup ? 'Already have an account? <a href="/login">Log in</a>' : 'New here? <a href="/signup">Create a free account</a>'}</p>
  </div></main>`;
  return layout({ title: (signup ? 'Sign up' : 'Log in') + ' – ' + APP_NAME, body, bare: true });
}

/* ---------------- Dashboard ---------------- */
function dashboard(user) {
  const plan = L.planOf(user);
  const body = `<main class="wrap dash">
  <div class="dash-head"><div><h1>My links</h1><p class="muted">${plan.name} plan · <span id="link-count">…</span>${plan.maxLinks !== Infinity ? ` of ${plan.maxLinks} links` : ' links'}</p></div>
  <a class="btn" href="/#uploader">Send a file</a></div>
  <div class="stats" id="stats"></div>
  <div class="toolbar"><input class="search" id="search" placeholder="Search links…"></div>
  <div id="links" class="links"><p class="muted">Loading…</p></div>
  </main>
  <section class="wrap card"><h3>Sent by email</h3><div id="history"></div></section><dialog id="edit-dlg" class="card"></dialog>`;
  return layout({ title: 'My links – ' + APP_NAME, body, user, cls: 'app', scripts: '<script src="/static/dashboard.js"></script>' });
}

function analytics(user, l) {
  const body = `<main class="wrap dash" data-slug="${esc(l.slug)}" id="analytics">
  <a href="/dashboard" class="muted">← All links</a>
  <div class="dash-head"><div><h1>${esc(l.title)}</h1><p><a href="/${esc(l.slug)}" target="_blank">${esc(BASE_URL.replace(/^https?:\/\//, ''))}/${esc(l.slug)}</a></p></div>
  <img class="qr-sm" src="/qr/${esc(l.slug)}.png?size=240" alt="QR code"></div>
  <div class="stats" id="a-stats"></div>
  <div class="card"><h3>Views over the last 30 days</h3><div id="chart" class="chart"></div></div>
  <div class="grid2"><div class="card"><h3>Countries</h3><div id="countries"></div></div><div class="card"><h3>Devices</h3><div id="devices"></div></div></div>
  <div class="card"><div class="row" style="justify-content:space-between;margin-bottom:6px"><h3 style="margin:0">Sent by email</h3><button class="btn sm blue" id="send-btn">Email it</button></div><div id="shares"></div></div>
  <div class="card"><h3>Every open</h3><div id="view-list"></div></div>
  </main>`;
  return layout({ title: 'Analytics – ' + APP_NAME, body, user, cls: 'app', scripts: '<script src="/static/dashboard.js"></script>' });
}

function settings(user) {
  const pro = user.plan === 'pro';
  const body = `<main class="wrap dash narrow">
  <h1>Settings</h1>
  <form class="card" id="profile"><h3>Profile</h3>
    <label>Display name<input name="name" maxlength="80" value="${esc(user.name)}" autocomplete="name"></label>
    <label>Current password<input type="password" name="current" autocomplete="current-password"></label>
    <label>New password<input type="password" minlength="8" name="password" autocomplete="new-password" placeholder="Leave blank to keep your password"></label>
    <button class="btn">Save changes</button></form>
  <div class="card" id="plan"><h3>Plan</h3>
    <p>You are on the <b>${pro ? 'Pro' : 'Free'}</b> plan.</p>
    ${pro ? '<button class="btn ghost" id="portal-btn">Manage subscription</button>' : '<p class="muted">Pro: unlimited links, 5 GB files, links that never expire, hosted sites, full analytics, custom link names. $8/mo.</p><button class="btn" id="upgrade-btn">Upgrade to Pro</button>'}
  </div>
  <div class="card"><h3>API keys</h3><p class="muted">Use a key with the <a href="/docs">upload API</a> or the MCP server. Delete a key and it stops working instantly.</p>
    <div class="row"><input id="key-name" placeholder="Key name, e.g. Claude Code"><button class="btn" id="key-create">Create key</button></div>
    <div id="new-key"></div><div id="keys"></div></div>
  <div class="card"><h3>Account</h3><p>${esc(user.email)}</p><button class="btn ghost" id="logout">Log out</button></div>
  </main>`;
  return layout({ title: 'Settings – ' + APP_NAME, body, user, cls: 'app', scripts: '<script src="/static/dashboard.js"></script>' });
}

function docs(user) {
  const b = esc(BASE_URL); const n = esc(APP_NAME.toLowerCase());
  const body = `<main class="wrap dash narrow docs">
  <h1>API & MCP</h1>
  <p class="lead">Turn any file into a public link from your scripts, builds, backend, or AI assistant. Create a key in <a href="/settings">Settings</a>. Every upload follows your plan's limits.</p>
  <h2 class="left">Direct uploads</h2>
  <pre>curl -X POST ${b}/api/v1/uploads/init -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -d '{"name":"report.pdf","size":5242880}'</pre>
  <p>PUT the exact bytes to the returned URL without your API key. For files above 100 MB, request part URLs via POST /api/v1/uploads/part-urls with uploadId, key and partNumbers starting at 1. PUT 10 MB slices and save each ETag.</p>
  <pre>curl -X POST ${b}/api/v1/uploads/complete -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -d '{"uploadId":"ID","key":"KEY"}'</pre>
  <p>For multipart, include parts in order as [{"number":1,"etag":"ETag"}]. To cancel, POST the ID and key to /api/v1/uploads/abort.</p>
  <h2 class="left">Connect your AI assistant (MCP)</h2>
  <h3>Claude Code</h3><pre>claude mcp add --transport http ${n} ${b}/api/mcp \\
  --header "Authorization: Bearer lis_YOUR_KEY"</pre>
  <h3>Cursor / VS Code (mcp.json)</h3><pre>{
  "mcpServers": {
    "${n}": {
      "url": "${b}/api/mcp",
      "headers": { "Authorization": "Bearer lis_YOUR_KEY" }
    }
  }
}</pre>
  <p>Tools: <code>upload_file</code>, <code>email_link</code>, <code>list_links</code>, <code>get_link_views</code>, <code>delete_link</code>.</p>
  <h2 class="left">REST API</h2>
  <h3>Upload one or more files</h3><pre>curl -X POST ${b}/api/v1/upload \\
  -H "Authorization: Bearer lis_YOUR_KEY" \\
  -F "files=@proposal.pdf" \\
  -F "title=Q3 proposal" \\
  -F "password=optional-secret"</pre>
  <p>Several <code>files</code> fields make one album link. Send <code>mode=site</code> with a ZIP, or an <code>html</code> field, to publish a hosted page (Pro).</p>
  <h3>Response</h3><pre>{
  "slug": "proposal",
  "url": "${b}/proposal",
  "qr": "${b}/qr/proposal.png",
  "views": 0,
  "files": [{ "id": 1, "name": "proposal.pdf", "size": 182233, "type": "pdf" }]
}</pre>
  <h3>Other endpoints</h3>
  <table class="tbl"><tr><td><code>GET /api/v1/links</code></td><td>List your links with view counts</td></tr>
  <tr><td><code>GET /api/v1/links/:slug</code></td><td>One link</td></tr>
  <tr><td><code>POST /api/v1/links/:slug/send</code></td><td>Email the link: <code>{"emails": "a@x.com, b@y.com", "message": "…"}</code>. Each person gets their own tracked link.</td></tr>
  <tr><td><code>DELETE /api/v1/links/:slug</code></td><td>Delete a link and its files</td></tr>
  <tr><td><code>GET /qr/:slug.png?size=512</code></td><td>QR code image for any link</td></tr></table>
  </main>${footer}`;
  return layout({ title: 'API & MCP – ' + APP_NAME, body, user, cls: 'app' });
}

/* ---------------- Viewer ---------------- */
function locked(l, err, r) {
  const body = `<main class="auth"><div class="card auth-card center">
  <div class="lock">${ic('lock')}</div><h1>${esc(l.title || 'Protected file')}</h1><p class="muted">This link is password protected.</p>
  <form method="post" action="/${esc(l.slug)}/unlock"><input name="password" type="password" placeholder="Password" required autofocus>${r ? `<input type="hidden" name="r" value="${esc(String(r).replace(/[^\w]/g, ''))}">` : ''}
  ${err ? `<p class="err">${esc(err)}</p>` : ''}<button class="btn wide">Open</button></form>
  <p class="tiny muted light-logo">Shared with ${logo}</p></div></main>`;
  return layout({ title: 'Protected – ' + APP_NAME, body, bare: true });
}

function notFound(msg = 'This link does not exist or was deleted') {
  return layout({ title: 'Not found – ' + APP_NAME, bare: true, body: `<main class="auth"><div class="card auth-card center"><div class="lock">${ic('link')}</div><h1>Link not available</h1><p class="muted">${esc(msg)}</p><a class="btn" href="/">Share your own file</a></div></main>` });
}

function viewer(l, files, { owner, user }) {
  const data = {
    slug: l.slug, title: l.title, kind: l.kind, owner, allowDownload: !!l.allow_download || owner, guestUpload: !!l.guest_upload,
    views: owner ? l.views : undefined,
    files: files.map((f) => ({ id: f.id, name: f.orig_name, size: f.size, ext: f.ext, type: L.fileType(f.orig_name), by: f.contributor, url: `/f/${l.slug}/${f.id}/${encodeURIComponent(f.orig_name)}` })),
  };
  const totalSize = files.reduce((a, f) => a + f.size, 0);
  const sub = l.kind === 'site' ? 'Web page' : files.length > 1 ? `${files.length} files · ${L.fmtSize(totalSize)}` : files[0] ? L.fmtSize(totalSize) : '';
  const body = `<div class="vbar"><div class="vbar-in light-logo">${logo}
    <div class="vtitle"><b>${esc(l.title)}</b><span class="muted">${esc(sub)}</span></div>
    <div class="vactions">
      ${owner ? `<span class="pill">👁 ${l.views} view${l.views === 1 ? '' : 's'}</span><a class="btn sm ghost" href="${user ? '/dashboard/' + esc(l.slug) : '/signup'}">${user ? 'Analytics' : 'Save link'}</a>` : ''}
      <button class="btn sm ghost" id="share-btn">Share</button>
      ${data.allowDownload && l.kind !== 'site' ? `<a class="btn sm" id="dl-all" href="${files.length === 1 ? data.files[0].url + '?dl=1' : '#'}">Download${files.length > 1 ? ' all' : ''}</a>` : ''}
    </div></div></div>
  <main id="viewer" class="viewer"></main>
  <dialog id="share-dlg" class="card share"><h3>Share this link</h3><div class="row"><input readonly value="${esc(BASE_URL)}/${esc(l.slug)}" id="share-url"><button class="btn" data-copy="#share-url">Copy</button></div>
    <img src="/qr/${esc(l.slug)}.png?size=360" alt="QR code" class="qr"><a class="btn ghost wide" href="/qr/${esc(l.slug)}.png?size=1024&dl=1">Download QR code</a><button class="linkbtn" onclick="this.closest('dialog').close()">Close</button></dialog>
  <div id="lightbox" class="lightbox hidden"></div>
  <footer class="vfoot">Shared with <a href="/">${esc(APP_NAME)}</a> · Send your own file as a link in seconds</footer>
  <script>window.LINK=${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
  const head = `<link rel="stylesheet" href="${CDN.hljsCss}">`;
  const scripts = `<script>window.CDN=${JSON.stringify(CDN)}</script><script src="/static/viewer.js"></script>`;
  return layout({ title: `${l.title} – ${APP_NAME}`, body, head, scripts, bare: true });
}

module.exports = { home, auth, dashboard, analytics, settings, docs, viewer, locked, notFound };
