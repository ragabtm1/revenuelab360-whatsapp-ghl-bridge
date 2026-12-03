import * as baileys from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import { pino } from "pino";
import { usePostgresAuthState } from "./authStore.js";
import { getSetting, pool } from "./db.js";
import { addInboundMessage, fireInboundMessageTrigger } from "./ghl.js";
import { buildInteractiveMessageContent, isInteractiveMessageString } from "./interactiveMessage.js";

const ACTIVE_LOCATION_KEY = "active_location_id";

const { default: makeWASocket, DisconnectReason, fetchLatestBaileysVersion } = baileys;

export type BridgeMessage = {
  direction: "in" | "out";
  from: string;
  text: string;
  timestamp: number;
};

export type BridgeState = {
  status: "starting" | "qr" | "connecting" | "open" | "closed";
  qrDataUrl: string | null;
  pairingCode: string | null;
  messages: BridgeMessage[];
  connectedNumber: string | null;
};

const state: BridgeState = {
  status: "starting",
  qrDataUrl: null,
  pairingCode: null,
  messages: [],
  connectedNumber: null,
};

let sock: ReturnType<typeof makeWASocket> | null = null;

export function getState(): BridgeState {
  return state;
}

async function persistMessage(direction: "in" | "out", from: string, text: string) {
  state.messages.unshift({ direction, from, text, timestamp: Date.now() });
  state.messages = state.messages.slice(0, 100);
  try {
    const locationId = await getSetting(ACTIVE_LOCATION_KEY);
    await pool.query(
      "INSERT INTO messages (location_id, direction, wa_number, text) VALUES ($1, $2, $3, $4)",
      [locationId, direction, from, text]
    );
  } catch (err) {
    console.error("Failed to persist message to DB:", err);
  }
}

export async function sendMessage(to: string, text: string) {
  if (!sock || state.status !== "open") {
    throw new Error("WhatsApp not connected yet");
  }
  // GHL sends phone numbers in E.164 with a leading "+" (e.g. "+201091466812").
  // A "+" in the JID's number part isn't a valid WhatsApp JID — Baileys can't
  // resolve devices for it and the send just hangs until it times out.
  const jid = to.includes("@") ? to : `${to.replace(/[^\d]/g, "")}@s.whatsapp.net`;

  // A `#btn|...` / `#list|...` prefixed message (see interactiveMessage.ts)
  // lets a workflow's plain-text message field carry an interactive
  // WhatsApp button/list message — GHL's custom Workflow Action has no
  // structured field for this otherwise.
  if (isInteractiveMessageString(text)) {
    const content = await buildInteractiveMessageContent(text, sock.waUploadToServer);
    if (content) {
      const waMessage = baileys.generateWAMessageFromContent(jid, content, { userJid: sock.user!.id });
      await sock.relayMessage(jid, waMessage.message!, { messageId: waMessage.key.id! });
      await persistMessage("out", to, text);
      return;
    }
  }

  await sock.sendMessage(jid, { text });
  await persistMessage("out", to, text);
}

export async function sendMedia(
  to: string,
  mediaType: "image" | "video" | "document",
  url: string,
  caption?: string
) {
  if (!sock || state.status !== "open") {
    throw new Error("WhatsApp not connected yet");
  }
  const jid = to.includes("@") ? to : `${to.replace(/[^\d]/g, "")}@s.whatsapp.net`;

  if (mediaType === "image") {
    await sock.sendMessage(jid, { image: { url }, caption });
  } else if (mediaType === "video") {
    await sock.sendMessage(jid, { video: { url }, caption });
  } else {
    const fileName = url.split("/").pop() || "file";
    await sock.sendMessage(jid, { document: { url }, mimetype: "application/octet-stream", fileName, caption });
  }

  await persistMessage("out", to, caption ? `[${mediaType}] ${caption}` : `[${mediaType}]`);
}

async function forwardInboundToGhl(from: string, text: string, contactName?: string) {
  const locationId = await getSetting(ACTIVE_LOCATION_KEY);
  const conversationProviderId = process.env.GHL_CONVERSATION_PROVIDER_ID;

  if (!locationId || !conversationProviderId) {
    // No sub-account linked yet — echo back so the dashboard still
    // demonstrates two-way message flow while unconfigured.
    const reply = `Echo (no sub-account linked yet): "${text}"`;
    const jid = `${from}@s.whatsapp.net`;
    await sock!.sendMessage(jid, { text: reply });
    await persistMessage("out", from, reply);
    return;
  }

  try {
    await addInboundMessage({
      locationId,
      conversationProviderId,
      contactPhone: from,
      contactName,
      text,
    });
  } catch (err) {
    console.error("Failed to forward inbound message to GHL:", err);
    return;
  }

  await fireInboundMessageTrigger(locationId, {
    phone: from,
    message: text,
    contactName,
    timestamp: Date.now(),
  });
}

// Alternative to scanning the QR: WhatsApp shows an 8-character code that is
// typed into Linked devices > Link with phone number instead.
export async function requestPairingCode(phone: string) {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) {
    throw new Error("Enter the full number with country code, digits only (e.g. 201012345678)");
  }
  if (!sock || state.status !== "qr") {
    throw new Error("WhatsApp isn't ready yet — wait until the status shows 'qr', then try again");
  }
  if (sock.authState.creds.registered) {
    throw new Error("Already paired — use Reset connection first");
  }
  const code = await sock.requestPairingCode(digits);
  state.pairingCode = `${code.slice(0, 4)}-${code.slice(4)}`;
  return state.pairingCode;
}

export async function resetWhatsAppSession() {
  try {
    await sock?.logout();
  } catch (err) {
    console.error("Error logging out old WhatsApp session (continuing anyway):", err);
  }
  sock = null;
  await pool.query("DELETE FROM auth_state WHERE session_id = $1", ["default"]);
  state.status = "starting";
  state.qrDataUrl = null;
  state.pairingCode = null;
  state.connectedNumber = null;
  await startWhatsApp();
}

export async function startWhatsApp() {
  const { state: authState, saveCreds } = await usePostgresAuthState("default");

  // Baileys' bundled WhatsApp Web version goes stale and WhatsApp then rejects
  // the connection with a 405 (no QR is ever issued), so ask for the current one.
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

  sock = makeWASocket({
    version,
    auth: authState,
    logger: pino({ level: "silent" }),
  });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      state.status = "qr";
      state.qrDataUrl = await QRCode.toDataURL(qr);
    }

    if (connection === "connecting") {
      state.status = "connecting";
    }

    if (connection === "open") {
      state.status = "open";
      state.qrDataUrl = null;
      state.pairingCode = null;
      state.connectedNumber = sock?.user?.id?.split(":")[0] ?? null;
    }

    if (connection === "close") {
      state.status = "closed";
      state.pairingCode = null;
      const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      console.log(`WhatsApp connection closed (status ${statusCode}); reconnect=${shouldReconnect}`);
      if (shouldReconnect) {
        // Brief delay so a persistent failure can't spin in a hot loop.
        setTimeout(() => startWhatsApp(), 3000);
      }
    }
  });

  sock.ev.on("messages.upsert", async ({ messages: msgs, type }) => {
    if (type !== "notify") return;
    for (const m of msgs) {
      if (m.key.fromMe) continue;
      const text =
        m.message?.conversation ?? m.message?.extendedTextMessage?.text ?? "";
      if (!text) continue;

      // WhatsApp's privacy "LID" system can make remoteJid a linked ID
      // rather than the real phone number (e.g. "266932351676460@lid")
      // for some contacts. senderPn, when present, carries the real
      // phone-number JID — prefer it whenever it's available.
      const from = (m.key.senderPn || m.key.remoteJid)?.split("@")[0] ?? "unknown";
      const contactName = m.pushName || undefined;

      await persistMessage("in", from, text);
      await forwardInboundToGhl(from, text, contactName);
    }
  });
}
