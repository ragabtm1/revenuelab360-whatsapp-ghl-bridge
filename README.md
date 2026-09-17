# WhatsApp ⇄ GHL Bridge — Revenue Lab 360

See `../PLAN.md` for the full architecture/decisions. This is the actual
implementation.

**Live (temporary Railway deployment):** https://whatsapp-app-production-dbb4.up.railway.app
**Repo:** https://github.com/ragabtm1/revenuelab360-whatsapp-ghl-bridge (private)
**Railway project:** `wa-ghl-bridge` — two services, `Postgres` and
`whatsapp-app` (deploys automatically on push to `master` via the connected
GitHub repo).

## What's built

- **WhatsApp side (working):** Baileys-based pairing (QR code), inbound/
  outbound messaging, session credentials persisted to Postgres (survives
  restarts/redeploys — important on Railway's ephemeral filesystem).
- **GHL side (code complete, unverified against a live app):** OAuth
  install flow, Conversation Provider "Delivery URL" handler (manual replies
  typed in GHL's Conversations UI), the required "Send WhatsApp Message"
  custom Workflow Action endpoint, Add Inbound Message + Update Message
  Status API calls.
- **Dashboard:** simple status/QR/message-log page at `/`.
- **Interactive button/list messages:** any outbound message whose text
  starts with `#btn|` or `#list|` is decoded (`src/interactiveMessage.ts`)
  into a real WhatsApp interactive button or list message instead of being
  sent as literal text — see PLAN.md §3.4 for the format and where it came
  from. Works through both the Delivery URL and the custom Workflow Action,
  since both just call `sendMessage(phone, message)`.
- **"Send WhatsApp Media" action** (`/ghl/actions/send-whatsapp-media`) and
  **"Check WhatsApp Connection Status" action**
  (`/ghl/actions/check-connection-status`) — see PLAN.md §3.6.
- **"Inbound WhatsApp Message Received" Custom Workflow Trigger** — the
  generic subscription endpoint (`/ghl/triggers/subscribe`) plus this one
  trigger firing on every forwarded inbound message. See PLAN.md §3.6.

**Why "unverified":** the code is written correctly against HighLevel's
public API v2 docs, but a real end-to-end test (an actual message sent
through an actual Revenue Lab 360 workflow) hasn't run yet.

## Marketplace app status (see PLAN.md §3.7 for full detail)

The app (`Revenue Lab 360 for WhatsApp`, private, live, ID
`6aa6c128d324f5b5eb38f9f9`) already exists in
`https://marketplace.gohighlevel.com/my-apps` — this is not a from-scratch
setup anymore:

- **Done and live:** OAuth basic info, "WhatsApp" Conversation Provider,
  "Send WhatsApp Message" action (Approved), "Send WhatsApp Media" action
  (Approved), "Inbound WhatsApp Message Received" trigger (Published,
  subscription URL already set).
- **Configured but stuck in Draft:** "Check WhatsApp Connection Status" —
  fields/branches/execution URL are all filled in correctly, but
  HighLevel's own Marketplace portal throws a JS error
  (`ReferenceError: Cannot access 'a1e' before initialization`) whenever
  "Submit for review" is clicked on any action with branches enabled. This
  is a bug in their frontend, not ours — retry later, or file a HighLevel
  support ticket if it still reproduces.
- **Still needed from a human with account access:** installing the app on
  Revenue Lab 360's actual location (`/oauth/install` → note the
  `locationId` → `GHL_LOCATION_ID`), and setting `GHL_CLIENT_ID`,
  `GHL_CLIENT_SECRET`, `GHL_REDIRECT_URI`, `GHL_WEBHOOK_PUBLIC_KEY`,
  `GHL_CONVERSATION_PROVIDER_ID` as Railway env vars if not already set —
  check the Railway dashboard before assuming these are missing.

## Local development

```bash
cp .env.example .env   # fill in DATABASE_URL at minimum to run locally
npm install
npm run dev
```

Needs a local Postgres — easiest via Docker:

```bash
docker run --name whatsapp-ghl-pg -e POSTGRES_PASSWORD=password -e POSTGRES_DB=whatsapp_ghl -p 5432:5432 -d postgres:16
```

Open `http://localhost:3000`, scan the QR with WhatsApp (Linked Devices).
Without the GHL env vars set, inbound messages just echo back — that's the
fallback for testing WhatsApp pairing standalone.

## Deploying to Railway

```bash
railway login
railway init
railway add          # provision Postgres, sets DATABASE_URL automatically
railway up
railway domain       # get your public URL, use it for OAuth_REDIRECT_URI etc.
```

Then set the remaining env vars (`GHL_CLIENT_ID`, `GHL_CLIENT_SECRET`,
`GHL_REDIRECT_URI`, `GHL_WEBHOOK_PUBLIC_KEY`) via `railway variables set` or
the Railway dashboard, matching whatever you configured in step 1-5 above.

**Note (per PLAN.md §6.2):** Railway is being used **temporarily** — the
plan's cost analysis recommends migrating to a Hostinger VPS (~$8.99/mo vs.
Railway's realistic ~$25-35/mo for this workload) once the setup is stable
and it's worth the one-time migration effort.

## What's NOT built yet (see PLAN.md for the full list)

- Dashboard auth (team login) / multi-tenant support — this build assumes
  one WhatsApp number for one location, matching the current Revenue Lab
  360 scope.
- Rate-limited outbound send queue (anti-ban pacing) — sends go straight to
  Baileys right now.
- Inbound media (attachments arriving *from* a contact aren't forwarded to
  GHL yet — only inbound text). Outbound media is built (§3.6).
- The "number disconnected/banned" and "message delivery/read status
  changed" Custom Triggers — only "Inbound WhatsApp Message Received" was
  confirmed as wanted; the subscription plumbing is generic so either is a
  small follow-up, not a new system.
- A visual builder UI for composing `#btn|`/`#list|` strings (PLAN.md §3.4)
  — for now, compose them by hand or with messagesync.ai's public builder
  and paste the result into the workflow action's message field.
- Delivery/read receipt wiring (the `reportMessageStatus` function in
  `src/routes.ts` exists but isn't called anywhere yet — needs hooking into
  Baileys' `messages.update` event).
