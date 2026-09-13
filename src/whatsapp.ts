import * as baileys from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import { pino } from "pino";
import { usePostgresAuthState } from "./authStore.js";
import { pool } from "./db.js";
import { addInboundMessage } from "./ghl.js";

const { default: makeWASocket, DisconnectReason } = baileys;

export type BridgeMessage = {
  direction: "in" | "out";
  from: string;
  text: string;
  timestamp: number;
};

export type BridgeState = {
  status: "starting" | "qr" | "connecting" | "open" | "closed";
  qrDataUrl: string | null;
  messages: BridgeMessage[];
  connectedNumber: string | null;
};

const state: BridgeState = {
  status: "starting",
  qrDataUrl: null,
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
    await pool.query(
      "INSERT INTO messages (location_id, direction, wa_number, text) VALUES ($1, $2, $3, $4)",
      [process.env.GHL_LOCATION_ID ?? null, direction, from, text]
    );
  } catch (err) {
    console.error("Failed to persist message to DB:", err);
  }
}

export async function sendMessage(to: string, text: string) {
  if (!sock || state.status !== "open") {
    throw new Error("WhatsApp not connected yet");
  }
  const jid = to.includes("@") ? to : `${to}@s.whatsapp.net`;
  await sock.sendMessage(jid, { text });
  await persistMessage("out", to, text);
}

function isGhlConfigured() {
  return Boolean(
    process.env.GHL_LOCATION_ID && process.env.GHL_CONVERSATION_PROVIDER_ID
  );
}

async function forwardInboundToGhl(from: string, text: string) {
  if (!isGhlConfigured()) {
    // GHL Marketplace app not wired up yet — echo back so the standalone
    // mockup still demonstrates two-way message flow.
    const reply = `Echo from Revenue Lab 360 bridge mockup: "${text}"`;
    const jid = `${from}@s.whatsapp.net`;
    await sock!.sendMessage(jid, { text: reply });
    await persistMessage("out", from, reply);
    return;
  }

  try {
    await addInboundMessage({
      locationId: process.env.GHL_LOCATION_ID!,
      conversationProviderId: process.env.GHL_CONVERSATION_PROVIDER_ID!,
      contactPhone: from,
      text,
    });
  } catch (err) {
    console.error("Failed to forward inbound message to GHL:", err);
  }
}

export async function startWhatsApp() {
  const { state: authState, saveCreds } = await usePostgresAuthState("default");

  sock = makeWASocket({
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
      state.connectedNumber = sock?.user?.id?.split(":")[0] ?? null;
    }

    if (connection === "close") {
      state.status = "closed";
      const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      if (shouldReconnect) {
        startWhatsApp();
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
      const from = m.key.remoteJid?.split("@")[0] ?? "unknown";

      await persistMessage("in", from, text);
      await forwardInboundToGhl(from, text);
    }
  });
}
