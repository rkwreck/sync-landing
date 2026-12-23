# Shop with Sync

A minimal, responsive landing page with an original SVG illustration, accessible waitlist sheet, email/phone choice, and a Vercel function that writes to a private Google Sheet through a server-side webhook. Zero runtime dependencies.

## Run

Node 20 or later:

```sh
npm run dev
npm test
npm run build
```

Open http://localhost:3000. Production output is `dist/`; Vercel serves `api/waitlist.js` as a function. For local endpoint settings on Node 20.6+, create `.env` from `.env.example` and use `node --env-file=.env scripts/dev.mjs`.

## Connect the live waitlist

An existing webhook must accept JSON `{name, method, contact, source, consent, consentVersion, secret}` and respond with JSON `{ "ok": true }` only after durable storage succeeds. The browser never receives the webhook URL or secret. HTTP 200 without this acknowledgement counts as failure.

For Google Sheets:

1. Create a private Google Sheet; copy its spreadsheet ID from the URL.
2. Open **Extensions → Apps Script** and paste `scripts/google-apps-script.gs`.
3. Under **Project Settings → Script properties**, set `SPREADSHEET_ID` and `WAITLIST_SECRET` (a long random secret, also used by Vercel).
4. Deploy as a **Web app**, execute as yourself, access **Anyone**. Authorize Google access in your account. The sheet itself stays private; the endpoint rejects requests without the secret.
5. Add `WAITLIST_WEBHOOK_URL` (the `/exec` deployment URL) and `WAITLIST_WEBHOOK_SECRET` to Vercel's project environment variables. Redeploy after changing variables.

Rows appear immediately in the `Waitlist` tab with UTC timestamp, name, email or phone, contact preference, consent version, and source. The script serializes writes, deduplicates by contact, and escapes spreadsheet formula prefixes. No personal data is written to logs or browser storage. A successful retry for an existing contact does not create another row.

## Deploy

Import `rkwreck/sync-landing` in Vercel. Framework preset: **Other**. The included `vercel.json` configures build and output. Set both webhook environment variables before deploying. Pushes to `main` then trigger deployments through Vercel's Git integration.

Without both environment variables, submission returns an opening-soon error and never claims an entry was saved. Test a real submission and confirm the row in your sheet before sharing the production URL. Unit tests use a mock webhook and do not claim live Google Sheets verification.

The form includes a honeypot, same-origin checks, bounded inputs, and storage deduplication. For a public campaign, configure Vercel Firewall rate limiting for `/api/waitlist`; these application checks alone are not a distributed rate limiter. Google Apps Script has provider quotas.

Review privacy copy for your business before a public campaign. Honor removal requests and opt-outs when sending launch updates. No SMS or email is sent by this code.

Design reference: [Apple Design skill](https://github.com/bowen31337/apple-design/blob/main/SKILL.md). Assets are local, with no tracking, third-party fonts, or external image requests.
