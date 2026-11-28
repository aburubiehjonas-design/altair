import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

type Db = NodePgDatabase<typeof schema> & { $client: Pool };
const globalForDb = globalThis as unknown as { altairPool?: Pool; altairDb?: Db };

/** Connexion créée à la première utilisation (et non à l'import) : le build n'exige pas de base. */
function getPool(): Pool {
  if (!globalForDb.altairPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL manquant : copier .env.example vers .env.local");
    globalForDb.altairPool = new Pool({ connectionString: url, max: 10 });
  }
  return globalForDb.altairPool;
}
function getDb(): Db {
  globalForDb.altairDb ??= drizzle(getPool(), { schema });
  return globalForDb.altairDb;
}

function lazy<T extends object>(resolve: () => T): T {
  return new Proxy({} as T, {
    get: (_t, key) => {
      const target = resolve();
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
    set: (_t, key, value) => Reflect.set(resolve(), key, value),
    has: (_t, key) => Reflect.has(resolve(), key),
  });
}

export const pool = lazy(getPool);
export const db = lazy(getDb);
export type DB = Db;
export { schema };
