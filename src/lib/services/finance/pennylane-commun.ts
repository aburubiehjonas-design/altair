import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { type BooksPayrollMonth } from "@/lib/finance";
import { type PennylaneKind } from "@/lib/pennylane/client";
import { connexionTenue } from "@/lib/services/core/sync-journal";
import { requireEstablishment } from "@/lib/services/core/scope";

export const PENNYLANE_PROVIDER = "pennylane";

export interface KindSync {
  count: number;
  error: string | null;
  truncated: boolean;
}
export interface LineSync {
  read: number;
  pending: number;
  error: string | null;
}
export interface PennylaneConfig {
  companyId: string | null;
  companyName: string | null;
  tokenHint: string | null;
  lastDiagnostic?: unknown;
  lastSync?: Partial<Record<PennylaneKind, KindSync>>;
  /** Dernière lecture réussie des factures fournisseurs : dit si elles ont manqué longtemps (C07-220). */
  supplierReadAt?: string;
  lastLineSync?: LineSync;
  lastCategorySync?: LineSync;
  lastFileSync?: LineSync;
  /** Noms des fournisseurs Pennylane déjà lus (identifiant → nom), audit Finance F-02. */
  supplierNames?: Record<string, string>;
  /** Jour d'enregistrement du jeton (AAAA-MM-JJ) : rappel avant la fin des 12 mois conseillés (F-24). */
  tokenSavedAt?: string;
  /** Dernière lecture complète réussie (AAAA-MM-JJ) : les suivantes ne relisent que les 400 derniers jours (F-18). */
  fullSyncAt?: string;
  /** Pennylane a refusé une écriture (403) : jeton en lecture seule (F-04). */
  readOnlyToken?: boolean;
  /**
   * Chiffre d'affaires HT du comptable par mois (AAAA-MM → comptes 70 de la balance, null = mois pas encore saisi).
   * Sert quand il n'y a pas de fichier de caisse (vraies données 18/12/2026).
   */
  booksRevenue?: Record<string, string | null>;
  /** Salaires et charges du comptable par mois (comptes 64 de la balance, null = mois sans paie saisie), 20/12/2026. */
  booksPayroll?: Record<string, BooksPayrollMonth | null>;
  booksRevenueError?: string | null;
  /** Jour de la dernière relecture large du CA du comptable (15 mois ou plus, FI-17). */
  booksWideAt?: string | null;
}

/** Connexion Pennylane d'un établissement (établissement contrôlé, filtrée par organisation). */
export async function connection(ctx: AccessContext, establishmentId: string, dbx: DB) {
  await requireEstablishment(ctx, establishmentId, dbx);
  const [c] = await dbx
    .select()
    .from(schema.integrationConnections)
    .where(
      and(
        eq(schema.integrationConnections.organizationId, ctx.organizationId),
        eq(schema.integrationConnections.provider, PENNYLANE_PROVIDER),
        eq(schema.integrationConnections.establishmentId, establishmentId),
      ),
    );
  return c ?? null;
}

/**
 * Audit Finance F-01/F-16 (v0.459) : Pennylane répond pour au moins un établissement de l'organisation.
 * Dans ce cas, l'import de relevés disparaît du menu (il reste en secours, à son adresse, pour un établissement sans Pennylane).
 */
export async function pennylaneAnswers(ctx: AccessContext, dbx: DB = defaultDb): Promise<boolean> {
  assertPermission(ctx, "bank.view");
  const C = schema.integrationConnections;
  const [r] = await dbx
    .select({ id: C.id })
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.provider, PENNYLANE_PROVIDER), eq(C.status, "connected")))
    .limit(1);
  return !!r;
}

/**
 * Établissements demandés dont ALTAIR n'a jamais rien lu dans Pennylane (C19-092) : leurs factures sont inconnues, pas
 * « toutes payées ». Un raccord en panne garde ses factures déjà lues : il n'est pas dans la liste. Droit « finance.view ».
 */
export async function neverReadInPennylane(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  dbx: DB = defaultDb,
): Promise<string[]> {
  assertPermission(ctx, "finance.view");
  const ids = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!ids.length) return [];
  const [C, R] = [schema.integrationConnections, schema.pennylaneRecords];
  const [read, held] = await Promise.all([
    dbx
      .selectDistinct({ id: C.establishmentId })
      .from(C)
      .where(
        and(
          eq(C.organizationId, ctx.organizationId),
          eq(C.provider, PENNYLANE_PROVIDER),
          inArray(C.establishmentId, ids),
          isNotNull(C.lastSyncAt),
          ne(C.status, "disabled"),
        ),
      ),
    dbx
      .selectDistinct({ id: R.establishmentId })
      .from(R)
      .where(and(eq(R.organizationId, ctx.organizationId), inArray(R.establishmentId, ids))),
  ]);
  const known = new Set([...read, ...held].map((r) => r.id));
  return ids.filter((id) => !known.has(id));
}

/** Écrit seulement ces champs de la configuration, sur la valeur en base au moment d'écrire (jamais sur une copie ancienne). */
export const mergeConfig = (patch: Partial<PennylaneConfig>) =>
  sql`coalesce(${schema.integrationConnections.publicConfig}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`;

/** Jour de Paris (AAAA-MM-JJ). */
export const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);

export type Connection = typeof schema.integrationConnections.$inferSelect;

/**
 * Écrit seulement si la connexion est encore celle du début de la lecture (C12-017, C12-036) : tenue jusqu'à la fin de
 * l'écriture, une déconnexion attend puis efface tout. Rend false si elle a été coupée, ou reliée avec un autre jeton : sans
 * cela, les factures d'une société déconnectée revenaient dans les comptes de la suivante.
 */
export async function siTenue(c: Connection, dbx: DB, ecrire: (tx: DB) => Promise<unknown>): Promise<boolean> {
  return dbx.transaction(async (tx) => {
    if (!(await connexionTenue(tx, c))) return false;
    await ecrire(tx);
    return true;
  });
}
