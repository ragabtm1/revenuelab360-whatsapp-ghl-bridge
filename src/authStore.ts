import * as baileys from "@whiskeysockets/baileys";
import { pool } from "./db.js";

const { initAuthCreds, BufferJSON, proto } = baileys as any;

// Postgres-backed equivalent of Baileys' useMultiFileAuthState, so the
// paired-session credentials survive container restarts/redeploys on
// Railway's ephemeral filesystem instead of living only in ./auth on disk.
export async function usePostgresAuthState(sessionId: string) {
  const readData = async (key: string) => {
    const res = await pool.query(
      "SELECT value FROM auth_state WHERE session_id = $1 AND key = $2",
      [sessionId, key]
    );
    if (res.rowCount === 0) return null;
    return JSON.parse(JSON.stringify(res.rows[0].value), BufferJSON.reviver);
  };

  const writeData = async (key: string, value: unknown) => {
    const json = JSON.parse(JSON.stringify(value, BufferJSON.replacer));
    await pool.query(
      `INSERT INTO auth_state (session_id, key, value) VALUES ($1, $2, $3)
       ON CONFLICT (session_id, key) DO UPDATE SET value = $3`,
      [sessionId, key, json]
    );
  };

  const removeData = async (key: string) => {
    await pool.query("DELETE FROM auth_state WHERE session_id = $1 AND key = $2", [
      sessionId,
      key,
    ]);
  };

  const creds = (await readData("creds")) || initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async (type: string, ids: string[]): Promise<any> => {
          const data: Record<string, unknown> = {};
          await Promise.all(
            ids.map(async (id) => {
              let value = await readData(`${type}-${id}`);
              if (type === "app-state-sync-key" && value) {
                value = proto.Message.AppStateSyncKeyData.fromObject(value);
              }
              if (value) data[id] = value;
            })
          );
          return data;
        },
        set: async (data: Record<string, Record<string, unknown>>) => {
          const tasks: Promise<void>[] = [];
          for (const category in data) {
            for (const id in data[category]) {
              const value = data[category][id];
              const key = `${category}-${id}`;
              tasks.push(value ? writeData(key, value) : removeData(key));
            }
          }
          await Promise.all(tasks);
        },
      },
    },
    saveCreds: () => writeData("creds", creds),
  };
}
