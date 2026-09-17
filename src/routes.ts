import { Router } from "express";
import {
  exchangeCodeForTokens,
  getInstallUrl,
  updateMessageStatus,
  INBOUND_MESSAGE_TRIGGER_KEY,
} from "./ghl.js";
import { verifyGhlSignature } from "./verifySignature.js";
import { sendMessage, sendMedia, getState } from "./whatsapp.js";
import { pool, upsertTriggerSubscription, deleteTriggerSubscription } from "./db.js";

export const router = Router();

// TEMPORARY diagnostic route — remove once install flow is confirmed working.
router.get("/debug/installations", async (_req, res) => {
  const locations = await pool.query(
    "SELECT location_id, expires_at, created_at FROM installations ORDER BY created_at DESC"
  );
  const agencies = await pool.query(
    "SELECT company_id, expires_at, created_at FROM agency_installations ORDER BY created_at DESC"
  );
  res.json({ installations: locations.rows, agency_installations: agencies.rows });
});

// --- Install flow --------------------------------------------------------

router.get("/oauth/install", (_req, res) => {
  res.redirect(getInstallUrl());
});

router.get("/oauth/callback", async (req, res) => {
  const code = req.query.code as string | undefined;
  if (!code) {
    res.status(400).send("Missing code");
    return;
  }
  try {
    await exchangeCodeForTokens(code);
    res.send("WhatsApp app installed. You can close this tab.");
  } catch (err: any) {
    console.error(err);
    res.status(500).send(`Install failed: ${err.message}`);
  }
});

// --- Conversation Provider "Delivery URL" ---------------------------------
// Fires when someone manually types a reply in GHL's Conversations UI on
// the WhatsApp channel. NOT the path for workflow-triggered sends — that's
// the custom Workflow Action below. Payload shape is best-effort against
// HighLevel's public docs; verify against real payloads once the
// Marketplace app is live.

router.post(
  "/ghl/delivery",
  // capture raw body for signature verification
  (req, _res, next) => {
    let data = "";
    req.on("data", (chunk) => (data += chunk));
    req.on("end", () => {
      (req as any).rawBody = data;
      next();
    });
  },
  async (req, res) => {
    try {
      const rawBody = (req as any).rawBody as string;
      const signature = req.header("X-GHL-Signature");
      const valid = await verifyGhlSignature(rawBody, signature);
      if (!valid) {
        res.status(401).send("Invalid signature");
        return;
      }

      const payload = JSON.parse(rawBody);
      const { phone, message } = payload;
      await sendMessage(phone, message);
      res.json({ ok: true });
    } catch (err: any) {
      console.error("Delivery URL handling failed:", err);
      res.status(500).json({ error: err.message });
    }
  }
);

// --- Custom Workflow Action: "Send WhatsApp Message" ----------------------
// This is the REQUIRED path for any workflow-triggered outbound send, since
// GHL's built-in "Send SMS" action cannot target a custom Conversation
// Provider (see PLAN.md §3.1/§3.3). Field names below (`data.phone`,
// `data.message`) are placeholders — set them to match whatever field keys
// get configured for this action in the HighLevel developer portal.

router.post("/ghl/actions/send-whatsapp", async (req, res) => {
  try {
    const { data } = req.body ?? {};
    const phone = data?.phone;
    const message = data?.message;
    if (!phone || !message) {
      res.status(400).json({ error: "phone and message fields are required" });
      return;
    }
    await sendMessage(phone, message);
    res.json({ success: true });
  } catch (err: any) {
    console.error("Send WhatsApp Message action failed:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// --- Custom Workflow Action: "Send WhatsApp Media" -------------------------
// Separate from "Send WhatsApp Message" so a workflow can attach an image/
// video/document directly via dedicated fields instead of going through the
// #btn|/#list| text DSL (PLAN.md §3.4), which isn't meant for plain media.

router.post("/ghl/actions/send-whatsapp-media", async (req, res) => {
  try {
    const { data } = req.body ?? {};
    const phone = data?.phone;
    const mediaUrl = data?.mediaUrl;
    const mediaType = data?.mediaType;
    const caption = data?.caption;

    if (!phone || !mediaUrl || !mediaType) {
      res.status(400).json({ error: "phone, mediaUrl and mediaType fields are required" });
      return;
    }
    if (mediaType !== "image" && mediaType !== "video" && mediaType !== "document") {
      res.status(400).json({ error: `mediaType must be "image", "video" or "document" (got "${mediaType}")` });
      return;
    }

    await sendMedia(phone, mediaType, mediaUrl, caption);
    res.json({ success: true });
  } catch (err: any) {
    console.error("Send WhatsApp Media action failed:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// --- Custom Workflow Action: "Check WhatsApp Connection Status" ------------
// No input fields — lets a workflow branch on whether the paired WhatsApp
// number is currently connected before attempting to send anything.
//
// Per HighLevel's own "Expected Response" documentation on this action's
// Configuration tab: "the contact will be moved to provided branch using
// `branchId` property from API response". The two predefined branches were
// created in the developer portal named exactly "Connected" and
// "Disconnected" (PLAN.md §3.6) — the portal never surfaces a separate
// internal id for a branch the way it does for actions/triggers (which both
// have an explicit "Key" field), so the branch name itself is what's sent
// back as `branchId`. Update these two literals if a live test ever shows
// otherwise.

router.post("/ghl/actions/check-connection-status", async (_req, res) => {
  try {
    const { status, connectedNumber } = getState();
    const connected = status === "open";
    res.json({
      success: true,
      data: { connected, status, connectedNumber },
      branchId: connected ? "Connected" : "Disconnected",
    });
  } catch (err: any) {
    console.error("Check Connection Status action failed:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// --- Custom Workflow Trigger subscription lifecycle -------------------------
// HighLevel calls this whenever a customer adds/edits/removes an instance of
// one of our triggers in a workflow (PLAN.md §3.3/§3.6). Shape per HighLevel's
// docs: { triggerData: { id, key, eventType, targetUrl }, meta: { key },
// extras: { locationId, workflowId } }. Currently the only trigger key we
// register is INBOUND_MESSAGE_TRIGGER_KEY — this handler is generic so a
// future second trigger can reuse the same subscription endpoint.

router.post("/ghl/triggers/subscribe", async (req, res) => {
  try {
    const { triggerData, meta, extras } = req.body ?? {};
    const id = triggerData?.id;
    const eventType = triggerData?.eventType;
    const targetUrl = triggerData?.targetUrl;
    const triggerKey = meta?.key;
    const locationId = extras?.locationId;

    if (!id || !eventType || !triggerKey || !locationId) {
      res.status(400).json({ error: "Missing required trigger subscription fields" });
      return;
    }

    if (eventType === "DELETED") {
      await deleteTriggerSubscription(id);
    } else {
      if (!targetUrl) {
        res.status(400).json({ error: "targetUrl is required for CREATED/UPDATED" });
        return;
      }
      await upsertTriggerSubscription({
        id,
        locationId,
        workflowId: extras?.workflowId,
        triggerKey,
        targetUrl,
      });
    }

    res.json({ success: true });
  } catch (err: any) {
    console.error("Trigger subscription handling failed:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Sample payload HighLevel shows customers when they map trigger fields to
// workflow variables while setting up "Inbound WhatsApp Message Received".
// Not called by HighLevel itself — for reference during the manual trigger
// setup in the developer portal (PLAN.md §3.6).
export const inboundMessageTriggerSamplePayload = {
  key: INBOUND_MESSAGE_TRIGGER_KEY,
  sample: { phone: "+15551234567", message: "Hi, is this available?", contactName: "Jane Doe", timestamp: Date.now() },
};

// --- Delivery/read receipts back to GHL ------------------------------------
// Call this once WhatsApp confirms delivery/read (wire into Baileys'
// `messages.update` event as a follow-up — not yet connected).

export async function reportMessageStatus(
  locationId: string,
  ghlMessageId: string,
  status: "delivered" | "read" | "failed"
) {
  await updateMessageStatus({ locationId, ghlMessageId, status });
}
