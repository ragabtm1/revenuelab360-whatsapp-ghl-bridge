import pg from "pg";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

export async function initSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS installations (
      location_id TEXT PRIMARY KEY,
      access_token TEXT NOT NULL,
      refresh_token TEXT NOT NULL,
      expires_at TIMESTAMPTZ,
      conversation_provider_id TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS auth_state (
      session_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value JSONB,
      PRIMARY KEY (session_id, key)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      location_id TEXT,
      direction TEXT NOT NULL,
      wa_number TEXT NOT NULL,
      text TEXT NOT NULL,
      ghl_message_id TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS team_users (
      id SERIAL PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      created_at TIMESTAMPTZ DEFAULT now()
    );

    -- Agency-level (Company) OAuth token — separate from per-location
    -- installations above. Needed only to list all sub-accounts under the
    -- agency; actual messaging still uses a location-level install.
    CREATE TABLE IF NOT EXISTS agency_installations (
      company_id TEXT PRIMARY KEY,
      access_token TEXT NOT NULL,
      refresh_token TEXT NOT NULL,
      expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    -- Simple key-value store for app-wide settings, e.g. which sub-account
    -- the currently-paired WhatsApp number is linked to.
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    -- One row per Custom Workflow Trigger instance a customer has added to a
    -- workflow. HighLevel calls our subscription endpoint on create/update/
    -- delete of a trigger instance (PLAN.md §3.3/§3.6) — this is where we
    -- remember each instance's targetUrl so we know where to POST when the
    -- real-world event later happens.
    CREATE TABLE IF NOT EXISTS trigger_subscriptions (
      id TEXT PRIMARY KEY,
      location_id TEXT NOT NULL,
      workflow_id TEXT,
      trigger_key TEXT NOT NULL,
      target_url TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT now()
    );
  `);
}

export async function getSetting(key: string): Promise<string | null> {
  const res = await pool.query("SELECT value FROM app_settings WHERE key = $1", [key]);
  return res.rows[0]?.value ?? null;
}

export async function setSetting(key: string, value: string) {
  await pool.query(
    `INSERT INTO app_settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = $2`,
    [key, value]
  );
}

export async function deleteSetting(key: string) {
  await pool.query("DELETE FROM app_settings WHERE key = $1", [key]);
}

export async function upsertTriggerSubscription(params: {
  id: string;
  locationId: string;
  workflowId?: string;
  triggerKey: string;
  targetUrl: string;
}) {
  await pool.query(
    `INSERT INTO trigger_subscriptions (id, location_id, workflow_id, trigger_key, target_url)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE
       SET location_id = $2, workflow_id = $3, trigger_key = $4, target_url = $5`,
    [params.id, params.locationId, params.workflowId ?? null, params.triggerKey, params.targetUrl]
  );
}

export async function deleteTriggerSubscription(id: string) {
  await pool.query("DELETE FROM trigger_subscriptions WHERE id = $1", [id]);
}

export async function getTriggerSubscriptions(
  locationId: string,
  triggerKey: string
): Promise<{ id: string; targetUrl: string }[]> {
  const res = await pool.query(
    "SELECT id, target_url FROM trigger_subscriptions WHERE location_id = $1 AND trigger_key = $2",
    [locationId, triggerKey]
  );
  return res.rows.map((r) => ({ id: r.id, targetUrl: r.target_url }));
}
