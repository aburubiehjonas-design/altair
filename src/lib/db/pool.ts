import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import * as schema from "./schema";
import { currentTenant, rlsEnabled, syncConnection } from "./tenant";

type Db = NodePgDatabase<typeof schema> & { $client: Pool };
const globalForDb = globalThis as unknown as { altairPool?: Pool; altairDb?: Db };

type ConnectCallback = (err: Error | undefined, client: PoolClient | undefined, done: (release?: unknown) => void) => void;

/**
 * Pool qui applique l'isolation des restaurants (tenant.ts) à chaque connexion prise : rôle altair_tenant et
 * organisation courante si une organisation est liée, rôle propriétaire sinon. pool.query passe aussi par connect().
 */
class TenantPool extends Pool {
  override connect(): Promise<PoolClient>;
  override connect(cb: ConnectCallback): void;
  override connect(cb?: ConnectCallback): Promise<PoolClient> | void {
    // Lu AVANT d'attendre une connexion libre : la file d'attente du pool ne garde pas le contexte asynchrone.
    const orgId = rlsEnabled() ? currentTenant() : null;
    if (cb) {
      super.connect((err, client, done) => {
        if (err || !client) return cb(err, client, done);
        syncConnection(client, orgId).then(() => cb(undefined, client, done), (e: Error) => { done(e); cb(e, undefined, () => {}); });
      });
      return;
    }
    return super.connect().then(async (client) => {
      try { await syncConnection(client, orgId); } catch (e) { client.release(e as Error); throw e; }
      return client;
    });
  }
}

/** Connexion créée à la première utilisation (et non à l'import) : le build n'exige pas de base. */
function getPool(): Pool {
  if (!globalForDb.altairPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL manquant : copier .env.example vers .env.local");
    globalForDb.altairPool = new TenantPool({ connectionString: url, max: 10 });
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
