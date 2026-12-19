/**
 * Isolation des restaurants dans la base (Row Level Security, K-003, ADR-180) : seconde barrière derrière le filtrage
 * `organization_id` des services.
 *
 * Principe : quand une organisation est « liée » à la requête en cours (mémoire de requête de Next.js, SEC-001) (page ou action d'une personne connectée,
 * ou bloc `withTenant`), chaque connexion prise dans le pool passe sous le rôle PostgreSQL `altair_tenant`, avec
 * `app.org_id` = l'organisation. Les politiques `tenant_isolation` (migration 0121) ne laissent alors voir et écrire
 * QUE les lignes de cette organisation, même si une requête oublie son filtre.
 *
 * Sans organisation liée (planificateur, scripts, migrations, inscription, pages publiques), la connexion garde le rôle
 * propriétaire : rien ne change par rapport à avant. Les traitements qui traversent volontairement plusieurs
 * organisations depuis une page (console de la plateforme, bouton « Démonstration », boîte d'envoi de la plateforme)
 * s'exécutent dans `withoutTenant`.
 *
 * Interrupteur d'urgence : ALTAIR_RLS=off (aucun changement de rôle, comportement d'avant la v0.165).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { cache } from "react";
// Mémoire de requête de Next.js (partagée par le serveur et le code de l'application, fichier « .external ») : c'est elle
// que suivent cookies() et headers(), donc elle couvre toute la requête, pages rendues en parallèle, actions et routes
// comprises (SEC-001 : un enterWith fait dans une fonction appelée ne remonte pas toujours à l'appelant).
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";

type Scope = { orgId: string | null };

/**
 * État partagé par TOUTES les copies de ce module (ARC-07, v0.619). Next.js compile les pages et les routes (`route.ts`)
 * dans des paquets séparés : chacun a sa propre copie de tenant.ts, alors que le pool de connexions est unique
 * (globalThis). Sans état commun, une route liait l'organisation dans sa copie et le pool, créé par une page, lisait
 * l'autre : les routes (téléchargements, exports, PDF) tournaient sans isolation, vu par la sonde e2e du 19/12.
 */
type TenantState = {
  explicit: AsyncLocalStorage<Scope>;
  bound: AsyncLocalStorage<Scope>;
  byRequest: WeakMap<object, Scope>;
};
const SHARED = Symbol.for("altair.tenant.state");
const state: TenantState = ((globalThis as unknown as Record<symbol, TenantState | undefined>)[SHARED] ??= {
  explicit: new AsyncLocalStorage<Scope>(),
  bound: new AsyncLocalStorage<Scope>(),
  byRequest: new WeakMap<object, Scope>(),
});

/** Bloc explicite (withTenant / withoutTenant) : prioritaire sur tout le reste. */
const explicit = state.explicit;
/** Organisation liée par la session (enterWith) : suit la suite de la page ou de l'action en cours. */
const bound = state.bound;
/**
 * Organisation liée pour toute la requête (mémoire de requête de React) : couvre aussi les composants rendus en
 * parallèle de celui qui a ouvert la session. Hors requête React, chaque appel rend un objet neuf (donc vide).
 */
const requestScope = cache((): Scope => ({ orgId: null }));

/** Organisation liée à chaque requête Next.js en cours (la requête est la clé : rien ne survit à sa fin). */
const byRequest = state.byRequest;
function nextRequest(): object | null {
  try {
    const s = workUnitAsyncStorage.getStore() as { type?: string } | undefined;
    return s && s.type === "request" ? s : null;
  } catch {
    return null;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function rlsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.ALTAIR_RLS ?? "on").trim().toLowerCase() !== "off";
}

/** Lie l'organisation de la session à la suite de la requête (appelé par la session, une fois l'accès vérifié). */
export function bindTenant(orgId: string): void {
  if (!UUID.test(orgId)) return;
  const req = nextRequest();
  if (req) byRequest.set(req, { orgId });
  try {
    requestScope().orgId = orgId;
  } catch {
    /* hors rendu React */
  }
  bound.enterWith({ orgId });
}

/** Exécute fn avec l'isolation de cette organisation (tests, tâches planifiées qui travaillent pour une organisation). */
export function withTenant<T>(orgId: string, fn: () => PromiseLike<T>): Promise<T> {
  if (!UUID.test(orgId)) throw new Error("Organisation invalide.");
  // await DANS le bloc : une requête Drizzle ne part qu'au premier then(), qui doit avoir lieu sous ce contexte.
  return explicit.run({ orgId }, async () => await fn());
}

/**
 * Exécute fn sans isolation (rôle propriétaire) : réservé aux traitements de la plateforme qui lisent ou écrivent
 * volontairement dans plusieurs organisations. Chaque appel doit dire pourquoi en commentaire.
 */
export function withoutTenant<T>(fn: () => PromiseLike<T>): Promise<T> {
  return explicit.run({ orgId: null }, async () => await fn());
}

/** Organisation dont l'isolation s'applique à la requête SQL qui part maintenant (null = aucune). */
export function currentTenant(): string | null {
  const e = explicit.getStore();
  if (e) return e.orgId;
  // Dans une requête Next.js, seule la liaison de CETTE requête compte (aucun reste d'une autre exécution).
  const req = nextRequest();
  if (req) return byRequest.get(req)?.orgId ?? null;
  const b = bound.getStore();
  if (b) return b.orgId;
  try {
    return requestScope().orgId;
  } catch {
    return null;
  }
}

/** État mémorisé sur chaque connexion du pool, pour ne changer de rôle que si nécessaire. */
const STATE = Symbol.for("altair.tenant");
type Queryable = { query: (text: string, values?: unknown[]) => Promise<unknown>; [STATE]?: string };

/** Met la connexion dans l'état voulu : rôle altair_tenant + app.org_id, ou rôle propriétaire sans organisation. */
export async function syncConnection(client: Queryable, orgId: string | null): Promise<void> {
  const want = orgId && UUID.test(orgId) ? orgId.toLowerCase() : "";
  if ((client[STATE] ?? "") === want) return;
  delete client[STATE];
  // Un seul aller-retour (protocole simple, plusieurs instructions) ; l'identifiant est un uuid vérifié, sans guillemet possible.
  await client.query(
    want
      ? `SET ROLE altair_tenant; SELECT set_config('app.org_id', '${want}', false)`
      : "RESET ROLE; SELECT set_config('app.org_id', '', false)",
  );
  client[STATE] = want;
}

/** Diagnostic de la sonde e2e (ARC-07) : organisation retenue et type de la mémoire de requête de Next vue ici. */
export function tenantDiagnostic(): { tenant: string | null; nextStore: string | null } {
  let nextStore: string | null = null;
  try {
    nextStore = (workUnitAsyncStorage.getStore() as { type?: string } | undefined)?.type ?? null;
  } catch {
    nextStore = "erreur";
  }
  return { tenant: currentTenant(), nextStore };
}
