# Shop with Sync

A monochrome landing page with exactly two visible elements: “Shop with Sync.” and “Join the waitlist.” Editorial serif typography on a dark canvas, with a name and single email-or-phone field shown only after clicking the button. The Vercel function writes to a private Google Sheet through a server-side webhook. Email syntax validation uses validator.js.

## Run

Node 20 or later:

```sh
npm run dev
npm test
npm run build
```

Open http://localhost:3000. Production output is `dist/`; Vercel serves `api/waitlist.js` as a function. Local server settings load automatically from the ignored `.env` file when you run `npm run dev`. Process environment variables take precedence.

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

The form includes a honeypot, same-origin checks, bounded inputs, storage deduplication, and server-side rate limiting. Google Apps Script has provider quotas.

Review privacy copy for your business before a public campaign. Honor removal requests and opt-outs when sending launch updates. No SMS or email is sent by this code.

Design reference: [Apple Design skill](https://github.com/bowen31337/apple-design/blob/main/SKILL.md). Assets are local, with no tracking, third-party fonts, or external image requests.

## Connected Sync sheet

The local waitlist has been connected and verified with a browser signup. Responses are stored in the private [Waitlist tab](https://docs.google.com/spreadsheets/d/1dQks5_uRPdvG5cJi4kAVH2r2NJxXCSChZ3BsV1t--4o/edit#gid=978865635) in the Sync Google account. One labeled test signup remains in row 2.

The deployed script uses a SHA-256 verification hash instead of keeping the raw server secret in Apps Script. The actual secret and endpoint URL are in the ignored local `.env` file. For Vercel, transfer those same two values into the project's server-side environment variables and redeploy; the local `.env` file is intentionally not pushed to GitHub. The generic script setup instructions above remain available for a fresh connection.

Contact validation is shared by browser and server in `public/contact.js`. The server detects the contact type independently and sends the normalized type/value to Sheets. Checks validate basic email syntax or an international phone format (+ followed by 7–15 digits, excluding display separators). They do not verify inbox existence, phone allocation, deliverability, or ownership. No email confirmation or SMS code is sent.

## Layered email checks

Every email signup now passes server-side validator.js syntax validation, a local disposable-domain blocklist, and a DNS MX lookup before any paid API call or spreadsheet write. Phone submissions bypass these email-only checks. The existing combined contact field stays the same.

The blocklist is a 12,731-domain CC0 snapshot from `disposable-email-domains/disposable-email-domains`, pinned to the revision in `data/disposable-email-domains.source.json`. Parent domains are checked so subdomains of disposable services cannot bypass it. Gmail, Outlook, iCloud, and Proton are not blocked. Lists can lag or contain false positives; review upstream changes before refreshing:

```sh
npm run update:disposable-domains -- REVIEWED_40_CHARACTER_COMMIT_SHA
```

MX records advertise domain-level mail handling; they do not prove mailbox existence or mail-server reachability. Missing/null MX is rejected. Temporary DNS failures return a retry message, not a claim the address is nonexistent. This project intentionally requires explicit MX records; it does not implement SMTP's implicit address-record fallback. Working typo domains can pass MX checks, so no automatic address correction is performed.

Optional IPQualityScore mailbox checks are prepared but have not been tested against a paid account. To enable them, set `WAITLIST_EMAIL_PROVIDER=ipqualityscore` and `IPQS_API_KEY` in the ignored local `.env` file and/or Vercel's server environment, then restart/redeploy. Only the email address is submitted to IPQS; names and IP addresses are not sent. Its key is sent in a header, not a URL or browser script. Account credits are required; update your form's data-processing notice before enabling the provider publicly.

When IPQS is enabled, known disposable or invalid mailboxes are rejected. Catch-all addresses, provider timeouts, temporary mail-server issues, and missing evidence are returned as unconfirmed, never reported as nonexistent. Positive results require the provider's mailbox-verification score, not merely `valid: true`. This does not establish ownership or guarantee delivery. No raw SMTP probes are made by this project, and no verification email or SMS is sent.

`WAITLIST_EMAIL_PROVIDER=off` keeps the free syntax/blocklist/MX layers active and makes no paid email calls. `zerobounce` remains available as an alternative adapter. `WAITLIST_EXISTENCE_CHECKS=required` controls the existing Twilio phone lookup and the legacy default email provider when `WAITLIST_EMAIL_PROVIDER` is unset; an explicit email-provider setting takes precedence.

## Frontend secret isolation and repeatable audit

`npm run build` now scans `public/` before copying and scans a clean `dist/` after copying. It rejects known private environment values (including encoded copies), recognizable credential patterns, server-only credential references, dotfiles, private/server directories, and public symlinks. It also scans source maps if any are added in the future. A matching finding fails the build without printing the secret.

To audit current files plus local HTTP responses:

```sh
npm run audit:frontend -- --base-url=http://localhost:3000 --output=../frontend-security-audit.json
```

Add `--check-webhook` to verify the deployed Google endpoint rejects a deliberately incorrect shared secret. The report contains file fingerprints, counts, and HTTP outcomes; it does not contain credentials. Local `.env` settings are never copied to `dist/`. The dev server is bound to loopback, denies private routes, and refuses symlinks escaping the public directory. Vercel serves the static build and separately runs `api/waitlist.js`.

The server validates contact data independently of the browser and ignores client-supplied verification/skip flags and secrets. The Google endpoint authenticates its backend caller before any sheet access. Hiding secrets does not prevent automated submissions through the public signup API. Publish the Vercel firewall rule described below before accepting production signups. Origin checks and a honeypot are not bot authentication.

## Five attempts per minute

Every POST to `/api/waitlist`, including invalid entries, consumes an attempt before contact validation, DNS, optional paid checks, or sheet writes. Local development allows five attempts per IP in a rolling 60-second window; the sixth returns HTTP 429 and a `Retry-After` header. It keys on the socket address and ignores spoofable forwarding headers. Local state resets when the process restarts and is not used for Vercel deployments.

On Vercel the backend calls `@vercel/firewall` with rule ID `sync-waitlist`, the default platform-provided client-IP key, and a three-second timeout. Missing rules, lookup failures, or missing platform IP information block submissions rather than bypassing the limiter. Publish this rule in the target Vercel project before deployment:

1. Open **Firewall → Configure → New Rule**.
2. Select the **@vercel/firewall** condition and use rate limit ID **sync-waitlist**.
3. Set **5 requests per 60 seconds**, bucketed by client IP, with the rate-limit action. Keep the rule applicable to all SDK checks for this ID; do not add conditions that could exclude signup calls.
4. Save, review changes, and publish. Enable automatically exposed system environment variables; preview protection may also require Vercel's automation bypass setting.
5. Verify on the deployed endpoint that five POSTs reach validation and the sixth returns 429, then verify recovery after a minute.

The [Vercel project](https://vercel.com/rinik2-3820s-projects/sync-landing) is connected to `rkwreck/sync-landing`. Its `sync-waitlist` SDK rule was published and reopened to verify the saved configuration: fixed window, 5 requests per 60 seconds, API-controlled key, HTTP 429. The backend uses the SDK's default client-IP key. The updated backend has not yet been deployed, so live enforcement has not been tested. Vercel counters are shared across instances **per region**, not globally across regions. The local rolling window is stricter at window boundaries than the published fixed-window rule. See [Vercel's SDK documentation](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting-sdk).

The form retains entered values on failure and displays exactly `Invalid. Please enter a valid email or phone number.`. It honors `Retry-After` for blocked submissions without automatically retrying. This is a generic failure message, including temporary service failures; it is not proof that an address does not exist. A successful acknowledged sheet save still shows the success view.

Duplicates are checked against the normalized email or international phone value under an Apps Script lock. The same contact with a different name is still a duplicate. Email case and phone display punctuation are normalized, but plus aliases, Gmail dot aliases, and different contacts used by the same person are not merged. Duplicate replies return the same success response without revealing whether a contact was already present. The sheet scan is linear in the number of existing entries.
