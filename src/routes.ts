import { Router } from "express";
import { exchangeCodeForTokens, getInstallUrl, updateMessageStatus } from "./ghl.js";
import { verifyGhlSignature } from "./verifySignature.js";
import { sendMessage } from "./whatsapp.js";
import { pool } from "./db.js";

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
