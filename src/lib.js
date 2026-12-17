const crypto = require('crypto');
const path = require('path');
const { customAlphabet } = require('nanoid');

const SECRET = process.env.APP_SECRET || crypto.randomBytes(32).toString('hex');
const BASE_URL = (
  process.env.BASE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL
    : 'http://localhost:3000')
).replace(/\/$/, '');
const APP_NAME = process.env.APP_NAME || 'LinkDrop';

const MB = 1024 * 1024;
const PLANS = {
  anon: {
    name: 'Guest',
    maxFile: 25 * MB,
    maxLinks: 3,
    expiryDays: 7,
    passwords: false,
    sites: false,
    analytics: false,
  },
  free: {
    name: 'Free',
    maxFile: 100 * MB,
    maxLinks: 15,
    expiryDays: 30,
    passwords: true,
    sites: false,
    analytics: false,
  },
  pro: {
    name: 'Pro',
    maxFile: 5120 * MB,
    maxLinks: Infinity,
    expiryDays: null,
    passwords: true,
    sites: true,
    analytics: true,
    price: '$8/mo',
  },
};
const planOf = (user) => PLANS[user ? user.plan : 'anon'] || PLANS.free;

const slugGen = customAlphabet('abcdefghjkmnpqrstuvwxyz23456789', 7);
const shortGen = customAlphabet('abcdefghjkmnpqrstuvwxyz23456789', 4);
const tokenGen = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz0123456789', 32);

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hmac = (s) => crypto.createHmac('sha256', SECRET).update(s).digest('hex').slice(0, 32);

const TYPES = {
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico', 'heic'],
  video: ['mp4', 'mov', 'webm', 'm4v', 'ogv'],
  audio: ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus', 'weba'],
  pdf: ['pdf'],
  docx: ['docx'],
  sheet: ['xlsx', 'xls', 'ods', 'csv', 'tsv'],
  markdown: ['md', 'markdown'],
  html: ['html', 'htm'],
  code: [
    'js',
    'ts',
    'jsx',
    'tsx',
    'py',
    'rb',
    'go',
    'rs',
    'java',
    'c',
    'cpp',
    'h',
    'cs',
    'php',
    'swift',
    'kt',
    'sql',
    'sh',
    'css',
    'scss',
    'json',
    'xml',
    'yaml',
    'yml',
    'toml',
    'ini',
    'liquid',
    'vue',
    'svelte',
    ...'mjs cjs mts cts hpp hh cc cxx scala pl pm lua r dart ex exs erl hs clj cljs fs fsx ml m mm asm s bash zsh fish ps1 bat cmd groovy gradle kts vb vbs pas proto graphql gql diff patch less sass styl tex nginx conf properties jl sol zig nim d v sql wasm'.split(
      ' ',
    ),
  ],
  text: ['txt', 'log', 'rtf'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz'],
  slides: ['pptx', 'ppt', 'key', 'odp'],
  doc: ['doc', 'odt', 'pages'],
};
function fileType(name) {
  const ext = path
    .extname(name || '')
    .slice(1)
    .toLowerCase();
  for (const [t, list] of Object.entries(TYPES)) if (list.includes(ext)) return t;
  return 'other';
}
const ALL_EXT = Object.values(TYPES).flat();

function parseUA(ua = '') {
  const device = /iPad|Tablet/i.test(ua) ? 'Tablet' : /Mobi|Android|iPhone/i.test(ua) ? 'Mobile' : 'Desktop';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Other';
  const bot = /bot|crawl|spider|preview|slack|whatsapp|facebookexternal|discord|telegram|curl|wget/i.test(ua);
  const os = /iPhone|iPad/i.test(ua)
    ? 'iOS'
    : ['Android', 'Windows', 'Macintosh', 'Linux'].find((s) => ua.includes(s)) || 'Other';
  return { device, browser, bot, os: os === 'Macintosh' ? 'macOS' : os };
}

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const fmtSize = (n) =>
  n < 1024
    ? n + ' B'
    : n < MB
      ? (n / 1024).toFixed(0) + ' KB'
      : n < 1024 * MB
        ? (n / MB).toFixed(1) + ' MB'
        : (n / 1024 / MB).toFixed(2) + ' GB';
// "Q3 Proposal (final).pdf" -> "q3-proposal-final"
const slugify = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\.[a-z0-9]{1,5}$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/, '');
const safeName = (n) => (n || 'file').replace(/[^\w.\- ]+/g, '_').slice(0, 120);

module.exports = {
  SECRET,
  BASE_URL,
  APP_NAME,
  PLANS,
  planOf,
  slugGen,
  shortGen,
  slugify,
  tokenGen,
  sha256,
  hmac,
  fileType,
  ALL_EXT,
  parseUA,
  esc,
  fmtSize,
  safeName,
  MB,
};
