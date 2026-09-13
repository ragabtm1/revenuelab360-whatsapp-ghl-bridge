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
