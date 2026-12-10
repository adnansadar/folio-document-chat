import { Pool, type PoolClient } from "pg";
import { config } from "./config";

export const db = new Pool({
  connectionString: config.DATABASE_URL,
  max: 8,
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 10_000,
});

db.on("error", () => console.error("An idle database connection closed unexpectedly."));

export async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}
