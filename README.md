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

**Why "unverified":** the GHL-side code is written correctly against
HighLevel's public API v2 docs, but none of it can be truly tested until a
real HighLevel Marketplace app exists (Client ID/Secret, registered
Conversation Provider, registered custom Workflow Action) — that setup has
to happen in HighLevel's own developer portal, by a human with access to
it. Treat the GHL integration as "ready to wire up," not "confirmed
working," until that's done and a real end-to-end test has run.

## One-time setup you need to do (can't be automated)

1. **Create a HighLevel Marketplace app**: go to
   `https://marketplace.gohighlevel.com/manage-apps`, create a new **Private**
   app (instant approval, no public review).
2. **OAuth**: set the redirect URI to `https://<your-railway-domain>/oauth/callback`,
   copy the Client ID/Secret into your `.env` (see `.env.example`).
3. **Conversation Provider**: in the app's settings, add a Conversation
   Provider — Type `SMS`, **check** "Is this a Custom Conversation
   Provider", enable "Always show this Conversation Provider", set **Alias**
   to `WhatsApp`, Delivery URL = `https://<your-railway-domain>/ghl/delivery`.
   Copy the Conversation Provider ID into `GHL_CONVERSATION_PROVIDER_ID`.
4. **Custom Workflow Actions**: add three actions —
   - "Send WhatsApp Message" — fields `phone`, `message`; execution URL
     `https://<your-railway-domain>/ghl/actions/send-whatsapp`.
   - "Send WhatsApp Media" — fields `phone`, `mediaUrl`,
     `mediaType` (select: image/video/document), `caption` (optional);
     execution URL `https://<your-railway-domain>/ghl/actions/send-whatsapp-media`.
   - "Check WhatsApp Connection Status" — no input fields; execution URL
     `https://<your-railway-domain>/ghl/actions/check-connection-status`;
     define two branches with ids **exactly** `connected` and
     `disconnected`.
5. **Custom Workflow Trigger**: add a trigger named "Inbound WhatsApp
   Message Received" with key **exactly**
   `inbound_whatsapp_message_received` (must match
   `INBOUND_MESSAGE_TRIGGER_KEY` in `src/ghl.ts`), subscription URL
   `https://<your-railway-domain>/ghl/triggers/subscribe`. Sample payload
   for the field-mapping UI: `{"phone": "+15551234567", "message": "Hi, is
   this available?", "contactName": "Jane Doe", "timestamp": 1737000000000}`.
6. **Webhook signature key**: copy the Ed25519 public key HighLevel
   documents for Delivery URL verification into `GHL_WEBHOOK_PUBLIC_KEY`.
7. **Install the app** on Revenue Lab 360's location: visit
   `https://<your-railway-domain>/oauth/install`, approve, note the
   `locationId` GHL redirects back with — put it in `GHL_LOCATION_ID`.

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
