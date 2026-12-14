# LinkDrop — send any file as a trackable link

A self-hostable SaaS in the style of LinkInSeconds: upload a file → get a short link with view tracking, password, expiry and QR code. Node + Express + SQLite, no build step.

## Run it

```bash
npm install
cp .env.example .env      # optional; defaults work for local dev
npm start                 # http://localhost:3000
```

Or with Docker: `docker build -t linkdrop . && docker run -p 3000:3000 -v linkdrop:/data -e BASE_URL=https://your.domain -e APP_SECRET=… linkdrop`

## Features

- **Upload anything** — drag & drop, multi-file (becomes an album), paste an image (Ctrl/⌘V), record a voice note, paste HTML
- **In-browser viewers** — images (lightbox), video, audio, PDF, DOCX, XLSX/CSV (sheet tabs), Markdown, 60+ code formats with highlighting, ZIP contents, sandboxed HTML
- **Hosted sites** — upload a ZIP with `index.html` (or paste HTML) → live page at `/s/<slug>/` (Pro)
- **Group albums** — guests add their own photos via the link / QR code
- **Tracking** — every open logged (time, country, city, device, browser, referrer); owner views and bots excluded; 30-min de-dupe
- **Link controls** — password, expiry, download on/off, custom slug (Pro), delete
- **QR codes** — `/qr/<slug>.png?size=1024`
- **Accounts** — guests can upload (3 links, 7 days); links are claimed automatically on sign-up
- **Plans** — Guest / Free / Pro limits in `src/lib.js` (`PLANS`)
- **Stripe billing** — Checkout + Customer Portal + webhook. Without Stripe keys (dev), “Upgrade” switches to Pro instantly
- **REST API** — `POST /api/v1/upload`, `GET/DELETE /api/v1/links/:slug` with `Bearer lis_…` keys
- **MCP server** — `POST /api/mcp` (tools: `upload_file`, `list_links`, `get_link_views`, `delete_link`) for Claude, Cursor, VS Code
- **Dashboard** — stats, search, edit dialog, per-link analytics (30-day chart, countries, devices, every open)

## Security notes

- User content (raw files, hosted sites) is served with `Content-Security-Policy: sandbox`, so uploaded HTML/SVG can't touch your session cookies. For extra isolation, put `/f/*` and `/s/*` on a separate domain.
- Cookie-authenticated API mutations require `X-Requested-With: app` (CSRF guard); API keys are stored hashed.
- Zip-slip protection on site extraction; per-IP upload rate limits; expired links purged hourly.

## Stripe setup

1. Create a recurring Price → set `STRIPE_PRICE_ID`, `STRIPE_SECRET_KEY`.
2. Add a webhook to `https://your.domain/api/billing/webhook` for `checkout.session.completed` and `customer.subscription.deleted` → set `STRIPE_WEBHOOK_SECRET`.

## Deploy

Needs a persistent disk (SQLite + files): Railway, Render, Fly.io, a VPS, or Docker. Set `NODE_ENV=production`, `BASE_URL`, `APP_SECRET`. For scale, swap `data/files` for S3/R2 and SQLite for Postgres.

## Layout

```
src/server.js   routes, upload, viewer, API, MCP, billing
src/pages.js    server-rendered HTML
src/db.js       SQLite schema
src/lib.js      plans, file types, helpers
public/         style.css, app.js, home.js, dashboard.js, viewer.js
```
