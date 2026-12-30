import type { Readable } from "node:stream";
import { drizzle, type NodePgDatabase, type NodePgQueryResultHKT } from "drizzle-orm/node-postgres";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { Pool, type PoolClient } from "pg";
import * as schema from "./schema";
import { differerJournal } from "./journal-differe";
import { poserGardeFichiers } from "./garde-fichiers";
import { lireParMorceaux } from "./grosses-reponses";
import { currentTenant, rlsEnabled, syncConnection } from "./tenant";
import { suivreEmprunt } from "./travail-demande";

type Db = NodePgDatabase<typeof schema> & { $client: Pool };
const globalForDb = globalThis as unknown as { altairPool?: Pool; altairDb?: Db; altairDbACote?: Db };

type ConnectCallback = (
  err: Error | undefined,
  client: PoolClient | undefined,
  done: (release?: unknown) => void,
) => void;

/**
 * Rend la connexion quand l'ouverture d'une transaction échoue (CA12-01). Drizzle lance « begin » avant son `try … finally` :
 * une connexion coupée à cet instant n'était jamais rendue, et après une dizaine de coupures de la base plus rien ne
 * répondait jusqu'au redémarrage. Seule la première requête de l'emprunt est surveillée.
 */
export function rendreSiOuvertureEchoue(client: PoolClient): PoolClient {
  client.query = ((...args: unknown[]) => {
    // Retiré dès la première requête : la suivante retrouve la méthode d'origine du pilote.
    delete (client as Partial<PoolClient>).query;
    const resultat: unknown = Reflect.apply(client.query, client, args);
    const premier = args[0] as string | { text?: string };
    const texte = typeof premier === "string" ? premier : premier?.text;
    if (!/^\s*begin\b/i.test(texte ?? "") || !(resultat instanceof Promise)) return resultat;
    return resultat.catch((e: Error) => {
      client.release(e);
      throw e;
    });
  }) as typeof client.query;
  return client;
}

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
    const suivre = suivreEmprunt();
    if (cb) {
      super.connect((err, client, done) => {
        suivre(client);
        if (err || !client) return cb(err, client, done);
        syncConnection(client, orgId).then(
          () => cb(undefined, client, (e) => client.release(e as Error)),
          (e: Error) => {
            client.release(e);
            cb(e, undefined, () => {});
          },
        );
      });
      return;
    }
    return super.connect().then(
      async (client) => {
        suivre(client);
        try {
          await syncConnection(client, orgId);
        } catch (e) {
          client.release(e as Error);
          throw e;
        }
        return rendreSiOuvertureEchoue(client);
      },
      (e: Error) => {
        suivre();
        throw e;
      },
    );
  }
}

/**
 * Limites des connexions (TEC-004) : une requête ne monopolise plus une connexion sans fin (délai maximal, 30 s par défaut,
 * réglable par ALTAIR_DB_STATEMENT_TIMEOUT_MS de 1 s à 2 min ; une valeur sous 1 s ou invalide revient à 30 s), une transaction oubliée est coupée, une page n'attend pas indéfiniment
 * une connexion libre. Les migrations et sauvegardes passent par leurs propres connexions, sans ce délai.
 */
export function poolLimits(env: Record<string, string | undefined> = process.env) {
  const raw = Number(env.ALTAIR_DB_STATEMENT_TIMEOUT_MS);
  // Plafonné à 2 min ; sous 1 s ou invalide (0 = illimité) : 30 s. Une connexion n'est jamais monopolisable sans fin.
  const statementTimeout = Number.isInteger(raw) && raw >= 1000 ? Math.min(raw, 120_000) : 30_000;
  return {
    max: 10,
    // Base sur SSD et tenue en mémoire : aller chercher une ligne au hasard y coûte à peine plus que lire à la suite (4 par
    // défaut, prévu pour un disque à plateaux). Avec 4, PostgreSQL relisait toutes les lignes de l'entreprise pour compter
    // celles de chaque commande (C12-339, 15 % de temps de base en moins sur 11 pages).
    // Compilation à la volée (JIT) coupée, comme sur le serveur de production (PERF-18) : le règlement des alertes, une seule
    // grosse requête, passait de 40 ms à 10 s quand PostgreSQL la compilait, et faisait échouer les essais au hasard.
    options: "-c random_page_cost=1.1 -c jit=off",
    statement_timeout: statementTimeout,
    idle_in_transaction_session_timeout: 60_000,
    connectionTimeoutMillis: 15_000,
  };
}

/** Connexion créée à la première utilisation (et non à l'import) : le build n'exige pas de base. */
function getPool(): Pool {
  if (!globalForDb.altairPool) {
    poserGardeFichiers();
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL manquant : copier .env.example vers .env.local");
    globalForDb.altairPool = new TenantPool({ connectionString: url, ...poolLimits() });
    // Connexion coupée par la base (redémarrage, délai) : sans écouteur, Node arrête le processus. Le pool en ouvre une
    // autre à la demande suivante ; celle qui était prise fait échouer sa requête, pas le serveur (C12-082).
    const coupee = (e: Error) => console.warn(`[base] connexion coupée : ${e.message}`);
    globalForDb.altairPool.on("error", coupee);
    globalForDb.altairPool.on("connect", (client) => {
      client.on("error", coupee);
      lireParMorceaux((client as unknown as { connection: { stream: Readable } }).connection.stream);
    });
  }
  return globalForDb.altairPool;
}
function getDb(): Db {
  if (!globalForDb.altairDb) {
    globalForDb.altairDb = drizzle(getPool(), { schema });
    differerJournal(globalForDb.altairDb);
  }
  return globalForDb.altairDb;
}

/**
 * Petite réserve à part, pour ce qu'une transaction doit lire hors de sa propre connexion (réglages de la plateforme, que le
 * restaurant n'a pas le droit de lire). Prise dans le pool principal, cette deuxième connexion pouvait ne jamais venir : dix
 * enregistrements à la même seconde tenaient les dix connexions et s'attendaient les uns les autres 15 s, tout ALTAIR avec eux
 * (C10-184). Lectures courtes et sans verrou seulement ; fermée après une minute sans servir.
 */
function getDbACote(): Db {
  if (!globalForDb.altairDbACote) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL manquant : copier .env.example vers .env.local");
    const pool = new TenantPool({
      connectionString: url,
      ...poolLimits(),
      max: 2,
      idleTimeoutMillis: 60_000,
      allowExitOnIdle: true,
    });
    const coupee = (e: Error) => console.warn(`[base] connexion à part coupée : ${e.message}`);
    pool.on("error", coupee);
    pool.on("connect", (client) => client.on("error", coupee));
    globalForDb.altairDbACote = drizzle(pool, { schema });
  }
  return globalForDb.altairDbACote;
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
/** Pour lire hors de la transaction en cours sans jamais bloquer les autres : voir `getDbACote`. */
export const dbACote = lazy(getDbACote);
/**
 * Base OU transaction (audit d'architecture ARC-12, v0.620) : les services reçoivent `dbx: DB` et peuvent être appelés
 * dans la transaction d'un autre service sans conversion de type. Une transaction Drizzle est une PgDatabase.
 */
export type DB = PgDatabase<NodePgQueryResultHKT, typeof schema, ExtractTablesWithRelations<typeof schema>>;
export { schema };
