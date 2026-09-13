import { pool } from "./db.js";

const GHL_API_BASE = "https://services.leadconnectorhq.com";
// White-labeled OAuth domain — marketplace.gohighlevel.com works identically
// but exposes the underlying platform's brand in the browser during install.
const GHL_OAUTH_BASE = "https://marketplace.leadconnectorhq.com/oauth/chooselocation";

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
    "locations.readonly",
  ].join(" ");

  const params = new URLSearchParams({
    response_type: "code",
    redirect_uri: redirectUri ?? "",
    client_id: clientId ?? "",
    scope: scopes,
    loginWindowOpenMode: "self",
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
  const companyId = json.companyId ?? json.company_id;

  if (locationId) {
    await pool.query(
      `INSERT INTO installations (location_id, access_token, refresh_token, expires_at)
       VALUES ($1, $2, $3, now() + ($4 || ' seconds')::interval)
       ON CONFLICT (location_id) DO UPDATE
         SET access_token = $2, refresh_token = $3, expires_at = now() + ($4 || ' seconds')::interval`,
      [locationId, json.access_token, json.refresh_token, json.expires_in]
    );
  } else if (companyId) {
    // Agency-level (Company) install — no single location, but this token
    // is what lets us list all sub-accounts under the agency.
    await pool.query(
      `INSERT INTO agency_installations (company_id, access_token, refresh_token, expires_at)
       VALUES ($1, $2, $3, now() + ($4 || ' seconds')::interval)
       ON CONFLICT (company_id) DO UPDATE
         SET access_token = $2, refresh_token = $3, expires_at = now() + ($4 || ' seconds')::interval`,
      [companyId, json.access_token, json.refresh_token, json.expires_in]
    );
  } else {
    throw new Error(
      `GHL token response had neither locationId nor companyId. Full response logged above.`
    );
  }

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

async function getAgencyToken() {
  const res = await pool.query(
    "SELECT company_id, access_token FROM agency_installations ORDER BY created_at DESC LIMIT 1"
  );
  return res.rows[0] as { company_id: string; access_token: string } | undefined;
}

// --- Locations API (agency-level only) ------------------------------------
// Listing every sub-account under the agency requires a Company-scoped
// token (obtained by installing this app at the agency level, separately
// from installing it on individual sub-accounts for messaging). Per
// HighLevel's public API v2 docs — unverified against a live call until an
// agency-level install actually exists.

export type SubAccount = {
  id: string;
  name: string;
  connected: boolean;
};

export async function listSubAccounts(): Promise<{
  agencyConnected: boolean;
  subAccounts: SubAccount[];
}> {
  const agency = await getAgencyToken();
  if (!agency) {
    return { agencyConnected: false, subAccounts: [] };
  }

  const res = await fetch(
    `${GHL_API_BASE}/locations/search?companyId=${encodeURIComponent(agency.company_id)}`,
    {
      headers: {
        Authorization: `Bearer ${agency.access_token}`,
        Version: "2021-07-28",
      },
    }
  );

  if (!res.ok) {
    throw new Error(`List sub-accounts failed: ${res.status} ${await res.text()}`);
  }

  const json = (await res.json()) as { locations?: { id: string; name: string }[] };
  const connectedRows = await pool.query("SELECT location_id FROM installations");
  const connectedIds = new Set(connectedRows.rows.map((r) => r.location_id));

  const subAccounts = (json.locations ?? []).map((loc) => ({
    id: loc.id,
    name: loc.name,
    connected: connectedIds.has(loc.id),
  }));

  return { agencyConnected: true, subAccounts };
}

export async function disconnectLocation(locationId: string) {
  await pool.query("DELETE FROM installations WHERE location_id = $1", [locationId]);
}

// --- Conversations API ---------------------------------------------------

function toE164(phone: string) {
  return phone.startsWith("+") ? phone : `+${phone}`;
}

// GHL's "Add Inbound Message" endpoint requires an existing contactId or
// conversationId — it won't create a contact from a bare phone number. So we
// upsert (find-or-create) the contact first, then reuse its id.
async function upsertContact(locationId: string, token: string, phone: string): Promise<string> {
  const res = await fetch(`${GHL_API_BASE}/contacts/upsert`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Version: "2021-07-28",
    },
    body: JSON.stringify({ locationId, phone: toE164(phone) }),
  });

  if (!res.ok) {
    throw new Error(`Upsert contact failed: ${res.status} ${await res.text()}`);
  }

  const json = (await res.json()) as { contact?: { id: string } };
  if (!json.contact?.id) {
    throw new Error(`Upsert contact response missing contact.id: ${JSON.stringify(json)}`);
  }
  return json.contact.id;
}

export async function addInboundMessage(params: {
  locationId: string;
  conversationProviderId: string;
  contactPhone: string;
  text: string;
}) {
  const token = await getAccessToken(params.locationId);
  const contactId = await upsertContact(params.locationId, token, params.contactPhone);

  const res = await fetch(`${GHL_API_BASE}/conversations/messages/inbound`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Version: "2021-04-15",
    },
    body: JSON.stringify({
      // The custom Conversation Provider was registered with GHL under
      // their "SMS" channel type (GHL's custom-provider schema has no
      // separate "WhatsApp" type) — conversationProviderId is what makes it
      // show as its own "WhatsApp" channel in the Conversations UI, but the
      // `type` field here must match the provider's registered type or GHL
      // rejects the call with CONVERSATIONS_MSG_CONVERSATION_PROVIDER_MISMATCH.
      type: "SMS",
      conversationProviderId: params.conversationProviderId,
      locationId: params.locationId,
      contactId,
      phone: toE164(params.contactPhone),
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
