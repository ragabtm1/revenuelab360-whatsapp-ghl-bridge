# WhatsApp ⇄ GHL Bridge — Revenue Lab 360

WhatsApp (Baileys) bridge for HighLevel (GHL). This README is the project's
status and plan; see "Next time" below for what is deferred.

**Live:** https://wa.revenuelab360.com (self-hosted on a VPS; previously a
temporary Railway deployment)
**Repo:** https://github.com/ragabtm1/revenuelab360-whatsapp-ghl-bridge (private)

## What's built

- **WhatsApp side (working):** Baileys-based pairing (QR code), inbound/
  outbound messaging, session credentials persisted to Postgres (survives
  restarts/redeploys — so a redeploy never loses the pairing).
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

## Marketplace app status

The app (`Revenue Lab 360 for WhatsApp`, private, live, ID
`6aa6c128d324f5b5eb38f9f9`, currently **v1.1.0**) lives in the GHL
Marketplace developer portal:

- **Moved to the VPS (`wa.revenuelab360.com`):** OAuth redirect URL,
  conversation provider Delivery URL, "Send WhatsApp Message" action
  (v1.1) and the "Inbound WhatsApp Message Received" trigger (v1.1).
- **Still pointing at the old Railway domain (dead — see "Next time"):**
  "Send WhatsApp Media" action (v1.0) and "Check WhatsApp Connection
  Status" action (v1.0, Draft). Both fail inside workflows until updated.
- **Installs:** HighLevel only issues Location-level tokens for this app
  (`userType: Location`, even when installed from the agency), so the
  Sub-accounts page lists installed locations from the database instead of
  the agency API. Tokens last ~24h and are refreshed automatically
  (`src/ghl.ts`).
- **Configured but stuck in Draft:** "Check WhatsApp Connection Status" —
  fields/branches/execution URL are all filled in correctly, but
  HighLevel's own Marketplace portal throws a JS error
  (`ReferenceError: Cannot access 'a1e' before initialization`) whenever
  "Submit for review" is clicked on any action with branches enabled. This
  is a bug in their frontend, not ours — retry later, or file a HighLevel
  support ticket if it still reproduces.
- **Environment (VPS `/opt/wabridge/.env`):** `GHL_CLIENT_ID`,
  `GHL_CLIENT_SECRET`, `GHL_REDIRECT_URI`, `GHL_CONVERSATION_PROVIDER_ID`,
  `DATABASE_URL`, `SESSION_SECRET`, `PORT`. `GHL_WEBHOOK_PUBLIC_KEY` and
  `GHL_LOCATION_ID` are not used by the code (the webhook key is hardcoded
  in `src/verifySignature.ts`; location ids come from the `installations`
  table).

## Next time

Deferred on purpose — do these when picking the project back up:

1. **Move the remaining actions to the VPS.** In the Marketplace portal
   (app → Modules → Workflows → Actions → View details → New version), set
   the execution URL and submit, as was done for "Send WhatsApp Message":
   - "Send WhatsApp Media" → `https://wa.revenuelab360.com/ghl/actions/send-whatsapp-media`
   - "Check WhatsApp Connection Status" →
     `https://wa.revenuelab360.com/ghl/actions/check-connection-status`
     (still blocked by HighLevel's "Submit for review" JS bug on actions
     with branches; retry or file a support ticket).
2. **End-to-end test** of a real workflow send and an inbound message once
   WhatsApp is paired (QR on the dashboard) and the location is installed.
3. Server hygiene: rotate the VPS root password, remove any extra SSH keys
   from `/root/.ssh/authorized_keys`.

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

## Deploying (VPS)

Production runs at `https://wa.revenuelab360.com` on a VPS with Postgres.
Required environment: `DATABASE_URL`, `PORT`, `GHL_CLIENT_ID`,
`GHL_CLIENT_SECRET`, `GHL_REDIRECT_URI`
(`https://wa.revenuelab360.com/oauth/callback`), `GHL_WEBHOOK_PUBLIC_KEY`,
`GHL_LOCATION_ID`, `GHL_CONVERSATION_PROVIDER_ID`.

```bash
npm install
npm start
```

Run it under a process manager (pm2/systemd) behind a reverse proxy
(nginx/Caddy) that terminates TLS for `wa.revenuelab360.com` and forwards to
`PORT`.

Every URL registered in the GHL Marketplace app (OAuth redirect, Delivery
URL, action execution URLs, trigger subscription URL) must point at
`https://wa.revenuelab360.com`, not the old Railway domain.

## What's NOT built yet

- Multi-tenant support — this build assumes one WhatsApp number for one
  location, matching the current Revenue Lab 360 scope. (Dashboard login
  and team management exist.)
- Rate-limited outbound send queue (anti-ban pacing) — sends go straight to
  Baileys right now.
- Inbound media (attachments arriving *from* a contact aren't forwarded to
  GHL yet — only inbound text). Outbound media is built (§3.6).
- The "number disconnected/banned" and "message delivery/read status
  changed" Custom Triggers — only "Inbound WhatsApp Message Received" was
  confirmed as wanted; the subscription plumbing is generic so either is a
  small follow-up, not a new system.
- A visual builder UI for composing `#btn|`/`#list|` strings — for now, compose them by hand or with messagesync.ai's public builder
  and paste the result into the workflow action's message field.
- Delivery/read receipt wiring (the `reportMessageStatus` function in
  `src/routes.ts` exists but isn't called anywhere yet — needs hooking into
  Baileys' `messages.update` event).
