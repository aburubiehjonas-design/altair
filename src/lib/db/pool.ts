import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { altairPool?: Pool };

function makePool(): Pool {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL manquant : copier .env.example vers .env.local");
  return new Pool({ connectionString: url, max: 10 });
}

export const pool = globalForDb.altairPool ?? makePool();
if (process.env.NODE_ENV !== "production") globalForDb.altairPool = pool;

export const db = drizzle(pool, { schema });
export type DB = typeof db;
export { schema };
