# LinkDrop

Share a file, a group album or a sandboxed site with a short URL. Node 22 and Express 5 render HTML on the server. Browser code lives in `public/static` and needs no build. The [production project](https://linkdrop-jade.vercel.app) deploys from `main`. See [the API guide](https://linkdrop-jade.vercel.app/docs) for curl examples and MCP client configuration.

## Run locally

Use Node 22 with Python, make and a C++ compiler for the native SQLite dependency. From a clean checkout run the following.

```sh
npm ci
npm test
cp .env.example .env
node --env-file=.env src/server.js
```

Open [localhost](http://localhost:3000). With no environment file, `npm start` uses defaults. The test suite creates its own disposable SQLite directory and refuses a configured database or bucket. Set `APP_SECRET` to a stable private random value to keep unlock cookies and visitor hashes valid after restarts. A missing local secret defaults to a new random value per process.

Docker self-hosting uses a volume for SQLite and files. Remove the `DATA_DIR` line from the local environment file so the image keeps its `/data` default. Configure `BASE_URL` for the externally reachable HTTPS origin and put the app behind one trusted proxy. The default HTTP URL is for localhost.

```sh
docker build -t linkdrop .
docker run --rm -p 3000:3000 --env-file .env -e DATA_DIR=/data -v linkdrop:/data linkdrop
```

For a self-hosted Postgres deployment, set `DATABASE_URL`. Set the R2 variables together to replace the file volume. Back up the database and objects together. A new Postgres database does not import any prior SQLite rows or files.

## Configure production

1. **Cloudflare R2.** In R2 Object Storage, create a private bucket. Keep public bucket access disabled. Under Manage R2 API Tokens, create an Object Read & Write token scoped to this bucket. Save its access key ID, secret access key, account ID and bucket name directly in your secret manager. Under the bucket's Settings, add this CORS policy. Replace the origin if you use a custom domain. Use a separate preview bucket with its own exact, stable preview origin.

```json
[
  {
    "AllowedOrigins": ["https://linkdrop-jade.vercel.app"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

2. **Neon.** Create a Postgres project near the Vercel function region. In Connect, select the database and enable connection pooling. Copy the pooled URL including its TLS settings into `DATABASE_URL`. The database role needs DDL permissions. The app initializes tables and indexes idempotently on first use. Use an isolated Neon branch for previews.
3. **Vercel.** Open [LinkDrop environment variables](https://vercel.com/neelramnani44444-gmailcoms-projects/linkdrop/settings/environment-variables). Set the following for Production and Preview with separate service credentials. Generate separate random secrets for a new installation using `openssl rand -hex 32` twice. Preserve any existing secrets. Redeploy each environment after saving changes. Check [readiness](https://linkdrop-jade.vercel.app/api/health). A 503 with `missing` lists required names only. A 200 indicates the database initialized and storage configuration was detected. Confirm R2 access by uploading and downloading a test file.
4. **Resend.** Add your sending domain in Resend, publish its DNS records and wait for verification. Create a sending key and set `RESEND_API_KEY` and `EMAIL_FROM`. Redeploy. Without a key, the email dialog generates separate personal links for manual sharing. A provider acceptance is not proof of inbox delivery.
5. **Optional Stripe billing.** Create a recurring USD 8 monthly price. Set the secret key and price ID, enable the customer portal and add `https://linkdrop-jade.vercel.app/api/billing/webhook` as a webhook for `checkout.session.completed` and `customer.subscription.deleted`. Set its signing secret and redeploy. Use test keys in Preview. **Without Stripe keys anyone can enable Pro for free**, including on a public deployment.

| Variable | Value |
| --- | --- |
| `PORT`, `DATA_DIR` | Local defaults are 3000 and ./data |
| `APP_NAME` | LinkDrop |
| `BASE_URL` | Exact scheme and host without a trailing slash. Falls back to HTTPS with `VERCEL_PROJECT_PRODUCTION_URL`, then localhost |
| `APP_SECRET` | Private random secret for visitor and unlock signatures |
| `DATABASE_URL` | Neon pooled connection URL |
| `R2_ACCOUNT_ID`, `R2_BUCKET` | Cloudflare account and private bucket |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Bucket-scoped S3 credentials |
| `CRON_SECRET` | Separate random bearer secret for cleanup |
| `RESEND_API_KEY`, `EMAIL_FROM` | Optional sending key and verified identity such as `LinkDrop <links@neelkumar.de>` |
| `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET` | Optional billing configuration |

Never put secrets in browser code, commit an environment file or log signed URLs. The server refuses to use temporary local storage on Vercel.

## Expiry and cleanup

Link access stops at expiry. The protected cleanup endpoint deletes expired objects and rows, cancels pending uploads older than 24 hours and removes expired sessions and rate limits. One run handles up to 100 links and 200 pending uploads. Repeat for a backlog. Configure a separate R2 lifecycle rule to abort incomplete multipart operations as a safety net.

```sh
curl -fsS -H "Authorization: Bearer $CRON_SECRET" "$BASE_URL/api/cron/purge"
```

Self-hosted processes run cleanup hourly. The checked-in Vercel schedule runs daily in the 03:00 UTC hour because the hourly deployment failed. For [Vercel plans supporting hourly jobs](https://vercel.com/docs/cron-jobs/usage-and-pricing) set the schedule in `vercel.json` to `0 * * * *` and redeploy. Alternatively invoke the protected endpoint hourly from an existing scheduler. Never publish its secret.

## Upload protocol

Guest, Free and Pro limits are defined in `src/lib.js`. File sizes use binary units. Guests get three 25 MB links for seven days, Free gets fifteen 100 MB links for thirty days, and Pro gets unlimited links up to 5 GB per file with no default expiry. Daily email allowances are 30 and 500 per account. The guest owner cookie claims unexpired links at signup. Anonymous views identify a device and approximate location when available. A recipient token identifies the shared URL, even if forwarded.

Use bearer keys from Settings with `/api/v1` and `/api/mcp`. Cookie API mutations need `X-Requested-With: app`. Use `POST /api/v1/upload` for small multipart forms up to about 4 MB in total. REST clients should use direct upload above that limit. JSON requests including MCP and pasted HTML have a 4 MB limit.

1. POST `/api/v1/uploads/init` with `{"name":"report.pdf","size":5242880}`. Preserve the exact returned `uploadId` and `key`.
2. PUT bytes to the returned R2 URL with no app credentials. For local disk the URL is relative and requires normal app authentication. For files above 100 MB in R2, request `/api/v1/uploads/part-urls` with `uploadId`, `key` and `partNumbers` starting at 1. PUT 10 MB parts, retaining each response ETag including quotes. Only the last part can be shorter. URLs last 15 minutes.
3. POST `/api/v1/uploads/complete` with `uploadId` and `key`. For multipart, include `parts` with ordered `number` and `etag` pairs. For one album send `{"uploads":[...],"mode":"album"}` with one such object per file. Set `mode` to `site` for one Pro ZIP. The response contains the share URL and QR URL.
4. POST `/api/v1/uploads/abort` with `uploadId` and `key` to cancel. Browser transfers use four workers and three tries per part. Reloading the tab loses in-memory retry state.

## Content and operations

- Hosted ZIPs require an index.html at root or under a single wrapper. Processing is bounded to 64 MB input, 128 MB declared expanded content, 2,000 archive entries and 300 site assets. Use relative asset URLs. Large ordinary files can still be shared. Unsupported formats use a download card.
- Downloads use five-minute signed URLs. Inline file streaming supports Range and applies sandbox CSP to non-PDF content. Disabling downloads removes the direct download option. A recipient can still save visible preview bytes. Use a separate isolated domain for `/f/*` and `/s/*` before opening hosting to untrusted users, with an access gateway for password-protected URLs.
- Verify each deployment using a disposable account, a guest link claimed on signup and a second browser for access checks. Compare downloaded bytes, test a Range GET, then redeploy the same commit and check the same session and URL again. Test email with controlled addresses and payment flows with Stripe test mode.
