import { pool } from "./db.js";

const GHL_API_BASE = "https://services.leadconnectorhq.com";
const GHL_OAUTH_BASE = "https://marketplace.gohighlevel.com/oauth/chooselocation";

// --- OAuth -------------------------------------------------------------
// NOTE: none of this can be exercised end-to-end until a real HighLevel
// Marketplace private app exists (Client ID/Secret, redirect URI, scopes,
// Conversation Provider config). Until then these functions are correct
// per HighLevel's public API v2 docs but unverified against a live app.

export function getInstallUrl() {
  const clientId = process.env.GHL_CLIENT_ID;
  const redirectUri = process.env.GHL_REDIRECT_URI;
  const scopes = [
    "conversations/message.write",
    "conversations.readonly",
    "conversations.write",
    "contacts.readonly",
    "contacts.write",
  ].join(" ");

  const params = new URLSearchParams({
    response_type: "code",
    redirect_uri: redirectUri ?? "",
    client_id: clientId ?? "",
    scope: scopes,
  });

  return `${GHL_OAUTH_BASE}?${params.toString()}`;
}

export async function exchangeCodeForTokens(code: string) {
  const res = await fetch(`${GHL_API_BASE}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GHL_CLIENT_ID ?? "",
      client_secret: process.env.GHL_CLIENT_SECRET ?? "",
      grant_type: "authorization_code",
      code,
      redirect_uri: process.env.GHL_REDIRECT_URI ?? "",
    }),
  });

  if (!res.ok) {
    throw new Error(`GHL token exchange failed: ${res.status} ${await res.text()}`);
  }

  const json = (await res.json()) as Record<string, any>;
  console.log("GHL token exchange response:", JSON.stringify(json));

  const locationId = json.locationId ?? json.location_id;
  if (!locationId) {
    throw new Error(
      `GHL token response had no locationId (userType=${json.userType}, companyId=${json.companyId}). Full response logged above.`
    );
  }

  await pool.query(
    `INSERT INTO installations (location_id, access_token, refresh_token, expires_at)
     VALUES ($1, $2, $3, now() + ($4 || ' seconds')::interval)
     ON CONFLICT (location_id) DO UPDATE
       SET access_token = $2, refresh_token = $3, expires_at = now() + ($4 || ' seconds')::interval`,
    [locationId, json.access_token, json.refresh_token, json.expires_in]
  );

  return json;
}

async function getAccessToken(locationId: string) {
  const res = await pool.query(
    "SELECT access_token FROM installations WHERE location_id = $1",
    [locationId]
  );
  if (res.rowCount === 0) throw new Error(`No installation found for location ${locationId}`);
  return res.rows[0].access_token as string;
}

// --- Conversations API ---------------------------------------------------

export async function addInboundMessage(params: {
  locationId: string;
  conversationProviderId: string;
  contactPhone: string;
  text: string;
}) {
  const token = await getAccessToken(params.locationId);

  const res = await fetch(`${GHL_API_BASE}/conversations/messages/inbound`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Version: "2021-04-15",
    },
    body: JSON.stringify({
      type: "WhatsApp",
      conversationProviderId: params.conversationProviderId,
      locationId: params.locationId,
      phone: params.contactPhone,
      message: params.text,
    }),
  });

  if (!res.ok) {
    throw new Error(`Add Inbound Message failed: ${res.status} ${await res.text()}`);
  }

  return res.json();
}

export async function updateMessageStatus(params: {
  locationId: string;
  ghlMessageId: string;
  status: "delivered" | "read" | "failed";
}) {
  const token = await getAccessToken(params.locationId);

  const res = await fetch(
    `${GHL_API_BASE}/conversations/messages/${params.ghlMessageId}/status`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Version: "2021-04-15",
      },
      body: JSON.stringify({ status: params.status }),
    }
  );

  if (!res.ok) {
    throw new Error(`Update Message Status failed: ${res.status} ${await res.text()}`);
  }
}
