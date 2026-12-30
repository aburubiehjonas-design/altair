/**
 * Pennylane en lecture seule (lot 7, étape 2).
 * Un jeton d'entreprise Pennylane « Lecture seule » par établissement (une société Pennylane = un établissement),
 * saisi dans ALTAIR et chiffré (secret-box). ALTAIR lit les factures fournisseurs, les factures clients et les transactions,
 * en garde une copie, et les compare à ses propres factures d'achat. Rien n'est jamais écrit dans Pennylane :
 * Pennylane reste la comptabilité officielle.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { siLibre } from "@/lib/db/verrou";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { openPennylaneToken } from "@/lib/pennylane/token";
import { syncChargeRateFromBooks } from "@/lib/services/team/payroll-cost";
import {
  type Fetcher,
  PennylaneError,
  type PennylaneKind,
  PAID_PAYMENT_STATUSES,
  PENNYLANE_KINDS,
  pennylaneList,
  DATE_FILTERED_KINDS,
  sinceFilter,
  mapRecord,
} from "@/lib/pennylane/client";
import { addDays } from "@/lib/reservations/rules";
import { syncOutcome, nextSyncAfter } from "@/lib/integrations/health";
import { refreshPennylanePricesUnchecked } from "@/lib/services/finance/pennylane-prices";
import { autoLinkInvoices } from "@/lib/services/compliance/maintenance-factures";
import { writeAudit } from "@/lib/services/core/audit";
import { lectureTropAncienne, reclasserAvisPaiement } from "@/lib/services/purchasing/avis-paiement-reprise";
import { autreSocieteJusqua, rattacherBiens } from "@/lib/services/finance/pennylane-societe";
import { rendreTravail } from "@/lib/services/finance/pennylane-reprise";
import { connexionTenue } from "@/lib/services/core/sync-journal";
import { booksMonthsToRead, lastMonths, readBooksRevenue, BOOKS_RECENT_MONTHS } from "@/lib/pennylane/trial-balance";
import {
  connection,
  type Connection,
  PENNYLANE_PROVIDER,
  type KindSync,
  type LineSync,
  type PennylaneConfig,
  parisDay,
  siTenue,
} from "@/lib/services/finance/pennylane-commun";
import {
  type FileFetcher,
  CATEGORY_SYNC_DAYS,
  upsertRecords,
  recheckUnlisted,
  syncSupplierNames,
  syncInvoiceLines,
  syncInvoiceCategories,
  syncInvoiceFiles,
} from "@/lib/services/finance/pennylane-synchro";

/**
 * Lit les trois listes et met à jour la copie locale (insertion ou mise à jour par identifiant Pennylane).
 * Un droit manquant sur une liste n'empêche pas de lire les autres : il est signalé pour cette liste seulement.
 */
export async function syncPennylane(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  assertPermission(ctx, "bank.manage");
  const c = await connection(ctx, establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled")
    throw new PennylaneError("Pennylane n'est pas connecté pour cet établissement.");
  return runPennylaneSync(c, { userId: ctx.userId, trigger: "manual" }, dbx, fetcher);
}

/**
 * Lecture d'une connexion déjà chargée (manuelle ou planificateur interne). Écrit une ligne d'historique
 * (integration_sync_runs), met à jour la santé (échecs consécutifs) et la prochaine lecture automatique.
 * Le planificateur l'appelle sans personne connectée : la connexion vient d'une requête filtrée par organisation.
 */
export async function runPennylaneSync(
  c: Connection,
  by: { userId: string | null; trigger: "manual" | "auto" },
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
  now: Date = new Date(),
  fileFetcher?: FileFetcher,
  /** Audit Finance FI-12 (v0.601) : ne relire que ces listes (journaux de changements) ; absent = tout relire. */
  only?: readonly PennylaneKind[],
) {
  if (!c.secretEnc || !c.establishmentId || c.provider !== PENNYLANE_PROVIDER)
    throw new PennylaneError("Pennylane n'est pas connecté pour cet établissement.");
  // FIN-03 : jamais deux lectures en même temps pour une connexion (bouton manuel et lecture automatique).
  // Verrou en base, vu par toutes les copies du serveur (C12-002) : l'ancienne garde en mémoire n'en protégeait qu'une.
  const r = await siLibre(`pennylane:${c.id}`, () =>
    runPennylaneSyncLocked(c, by, dbx, fetcher, now, fileFetcher, only),
  );
  if (r.pris) return r.valeur;
  if (by.trigger === "manual")
    throw new PennylaneError(
      "Une lecture Pennylane est déjà en cours pour cet établissement : rechargez la page dans quelques minutes.",
    );
  return {} as Awaited<ReturnType<typeof runPennylaneSyncLocked>>;
}

/**
 * Factures déjà gardées dont la pièce Pennylane dit « réglée » (PAID_PAYMENT_STATUSES) mais encore rangées à payer :
 * passées « payée », sans toucher au reste de la pièce. Renvoie le nombre de factures corrigées.
 */
export async function settleStoredPaid(
  organizationId: string,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<number> {
  const R = schema.pennylaneRecords;
  const fixed = await dbx
    .update(R)
    .set({ paymentStatus: "paid" })
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.establishmentId, establishmentId),
        inArray(R.kind, ["supplier_invoice", "customer_invoice"]),
        inArray(R.paymentStatus, ["unpaid", "partial"]),
        inArray(sql<string>`${R.raw}->>'payment_status'`, [...PAID_PAYMENT_STATUSES]),
      ),
    )
    .returning({ id: R.id });
  return fixed.length;
}

/** Jeton illisible (C19-088) : la lecture échoue comme un jeton refusé, dit pourquoi et espace les essais. */
function openToken(secretEnc: string): { token: string; error: string | null } {
  try {
    return { token: openPennylaneToken(secretEnc), error: null };
  } catch (e) {
    if (!(e instanceof PennylaneError)) throw e;
    return { token: "", error: e.message };
  }
}

/** Mois lus dans la balance du comptable, ajoutés à ceux déjà connus ; sans jeton valable, rien ne change. */
async function readBooks(cfg0: PennylaneConfig, token: string | null, now: Date, fetcher: Fetcher | undefined) {
  // Chiffre d'affaires du comptable mois par mois (36 mois la première fois, puis les 3 derniers). Jamais bloquant.
  let booksRevenue = cfg0.booksRevenue ?? {};
  let booksPayroll = cfg0.booksPayroll ?? {};
  let booksRevenueError: string | null = cfg0.booksRevenueError ?? null;
  let booksWideAt: string | null = cfg0.booksWideAt ?? null;
  if (token !== null) {
    const n = booksMonthsToRead(Object.keys(booksRevenue).length > 0, booksWideAt, parisDay(now));
    const months = lastMonths(parisDay(now), n);
    const books = await readBooksRevenue(token, months, fetcher).catch((e) => {
      console.error("[pennylane] chiffre d'affaires du comptable", e);
      return { months: {}, payroll: {}, error: "Erreur technique." };
    });
    booksRevenue = { ...booksRevenue, ...books.months };
    // Mois sans salaires dans la balance relue : la ligne du mois est retirée (aucune valeur gardée d'une ancienne lecture).
    booksPayroll = { ...booksPayroll, ...books.payroll };
    booksRevenueError = books.error;
    if (n > BOOKS_RECENT_MONTHS && !books.error) booksWideAt = parisDay(now);
  }
  return { booksRevenue, booksPayroll, booksRevenueError, booksWideAt };
}

async function runPennylaneSyncLocked(
  c: Connection,
  by: { userId: string | null; trigger: "manual" | "auto" },
  dbx: DB,
  fetcher: Fetcher | undefined,
  now: Date,
  fileFetcher: FileFetcher | undefined,
  only?: readonly PennylaneKind[],
) {
  if (!c.secretEnc || !c.establishmentId)
    throw new PennylaneError("Pennylane n'est pas connecté pour cet établissement.");
  const establishmentId = c.establishmentId;
  const opened = openToken(c.secretEnc);
  const token = opened.token;
  let fatal = opened.error;
  const result: Partial<Record<PennylaneKind, KindSync>> = {};
  const rechecked: Partial<Record<PennylaneKind, { refreshed: number; removed: string[] }>> = {};
  let lineSync: LineSync | null = null;
  const cfg0 = (c.publicConfig ?? {}) as PennylaneConfig;
  // F-18 : après une lecture complète réussie, seules les pièces des 400 derniers jours sont relues.
  const since = cfg0.fullSyncAt ? addDays(parisDay(now), -CATEGORY_SYNC_DAYS) : null;
  let coupee = false;
  for (const k of PENNYLANE_KINDS) {
    if (fatal || coupee) break;
    if (only && !only.includes(k.kind)) continue;
    try {
      const { items, truncated } = await pennylaneList(
        token,
        k.path,
        fetcher,
        since && DATE_FILTERED_KINDS.includes(k.kind) ? sinceFilter(since) : {},
      );
      const rows = items.map((o) => mapRecord(k.kind, o)).filter((r) => r !== null);
      const at = new Date();
      coupee = !(await siTenue(c, dbx, (tx) => upsertRecords(c.organizationId, establishmentId, rows, at, tx)));
      if (coupee) break;
      const re = await recheckUnlisted(
        c,
        establishmentId,
        token,
        k,
        {
          since: DATE_FILTERED_KINDS.includes(k.kind) ? since : null,
          at,
          control: rows[0]?.externalId ?? null,
        },
        dbx,
        fetcher,
      );
      if (re.refreshed || re.removed.length) rechecked[k.kind] = re;
      result[k.kind] = { count: rows.length, error: null, truncated };
    } catch (e) {
      const msg = e instanceof PennylaneError ? e.message : "Erreur technique.";
      if (!(e instanceof PennylaneError)) console.error("[pennylane] sync", k.kind, e);
      result[k.kind] = { count: 0, error: msg, truncated: false };
      if (e instanceof PennylaneError && e.status === 401) {
        fatal = msg;
        break;
      }
    }
  }
  // Le reste serait lu pour rien ; la nouvelle connexion, s'il y en a une, a sa propre lecture.
  if (coupee) return result;
  // Pièces anciennes que la lecture partielle (F-18, 400 derniers jours) ne relit plus : leur état « payée » est recalculé
  // depuis la pièce gardée, pour que « payée hors Pennylane » et « paiement trouvé » ne restent jamais à payer (19/12/2026).
  if (!fatal) await settleStoredPaid(c.organizationId, establishmentId, dbx);
  let categorySync: LineSync | null = null;
  let fileSync: LineSync | null = null;
  let supplierNames = cfg0.supplierNames ?? {};
  let supplierError: string | null = null;
  if (result.supplier_invoice && !result.supplier_invoice.error) {
    const sn = await syncSupplierNames(c.organizationId, establishmentId, token, supplierNames, dbx, fetcher);
    supplierNames = sn.names;
    supplierError = sn.error;
    lineSync = await syncInvoiceLines(c.organizationId, establishmentId, token, dbx, fetcher);
    categorySync = await syncInvoiceCategories(c.organizationId, establishmentId, token, dbx, fetcher);
    fileSync = await syncInvoiceFiles(c.organizationId, establishmentId, dbx, fileFetcher).catch((e) => {
      console.error("[pennylane] fichiers des factures", e);
      return { read: 0, pending: 0, error: "Erreur technique." };
    });
    // Prix des articles (et donc coût des fiches techniques) recalculés depuis les lignes lues.
    try {
      await refreshPennylanePricesUnchecked(c.organizationId, establishmentId, dbx, { userId: by.userId });
    } catch (e) {
      console.error("[pennylane] prix des articles", e);
    }
    // Même société reliée de nouveau : les choix faits dans ALTAIR reviennent, avant tout rattachement automatique (C07-280).
    await rendreTravail(c, result.supplier_invoice, by.userId, dbx).catch((e) =>
      console.error("[pennylane] choix d'avant la déconnexion", e),
    );
    // Factures de réparation : rattachées aux pannes dont le devis est validé (même réparateur, montant proche). Jamais bloquant.
    await autoLinkInvoices(c.organizationId, establishmentId, now, dbx).catch((e) =>
      console.error("[pennylane] factures de réparation", e),
    );
  }
  const { booksRevenue, booksPayroll, booksRevenueError, booksWideAt } = await readBooks(
    cfg0,
    fatal ? null : token,
    now,
    fetcher,
  );
  // Lecture partielle (FI-12) : les listes non relues gardent leur dernier résultat.
  const kept: Partial<Record<PennylaneKind, KindSync>> =
    only && !fatal ? { ...(cfg0.lastSync ?? {}), ...result } : result;
  const parts = PENNYLANE_KINDS.map((k) => kept[k.kind] ?? { count: 0, error: fatal ?? "Non lu.", truncated: false });
  const outcome = syncOutcome(parts);
  const okAny = outcome !== "error";
  const failures = okAny ? 0 : c.consecutiveFailures + 1;
  const finished = new Date();
  const gardee = await dbx.transaction(async (tx) => {
    // Configuration relue au moment d'écrire : un diagnostic ou une écriture a pu la compléter pendant la lecture.
    const fresh = await connexionTenue(tx, c);
    if (!fresh) return false;
    const facturesLues = !!result.supplier_invoice && !result.supplier_invoice.error;
    const avant = cfg0.supplierReadAt ? new Date(cfg0.supplierReadAt) : c.lastSyncAt;
    // Payées pendant la coupure, elles passeraient toutes pour des paiements du jour (C07-220).
    if (facturesLues && avant && lectureTropAncienne(avant, finished))
      await reclasserAvisPaiement(tx, c.organizationId, establishmentId);
    await tx
      .update(schema.integrationConnections)
      .set({
        publicConfig: {
          ...(fresh.publicConfig as PennylaneConfig),
          lastSync: kept,
          ...(facturesLues ? { supplierReadAt: finished.toISOString() } : {}),
          ...(lineSync ? { lastLineSync: lineSync } : {}),
          ...(categorySync ? { lastCategorySync: categorySync } : {}),
          ...(fileSync ? { lastFileSync: fileSync } : {}),
          supplierNames,
          booksRevenue,
          booksPayroll,
          booksRevenueError,
          booksWideAt,
          ...(outcome !== "error" &&
          // FIN-04 : une liste tronquée (plus de 5 000 pièces, les plus anciennes) ne bloque plus la lecture partielle :
          // sans cela, chaque lecture relisait les 50 pages pour toujours.
          !only &&
          PENNYLANE_KINDS.every((k) => result[k.kind] && !result[k.kind]!.error)
            ? { fullSyncAt: cfg0.fullSyncAt ?? parisDay(finished) }
            : {}),
        },
        consecutiveFailures: failures,
        nextSyncAt: nextSyncAfter(now, c.autoSync, c.syncIntervalHours, failures),
        ...(okAny
          ? { lastSyncAt: finished, status: "connected" as const, lastError: null }
          : { status: "error" as const, lastError: fatal ?? "Aucune liste n'a pu être lue." }),
      })
      .where(
        and(
          eq(schema.integrationConnections.id, c.id),
          eq(schema.integrationConnections.organizationId, c.organizationId),
        ),
      );
    await tx.insert(schema.integrationSyncRuns).values({
      organizationId: c.organizationId,
      establishmentId,
      provider: PENNYLANE_PROVIDER,
      trigger: by.trigger,
      outcome,
      startedAt: now,
      finishedAt: finished,
      userId: by.userId,
      counts: Object.fromEntries(PENNYLANE_KINDS.map((k, i) => [k.kind, parts[i]!.count])),
      errors: Object.fromEntries(
        PENNYLANE_KINDS.flatMap((k, i) => (parts[i]!.error ? [[k.kind, parts[i]!.error]] : [])),
      ),
    });
    await writeAudit(tx, {
      organizationId: c.organizationId,
      userId: by.userId,
      action: "pennylane.sync",
      entityType: "integration",
      entityId: c.id,
      after: {
        establishmentId,
        trigger: by.trigger,
        outcome,
        result,
        lineSync,
        categorySync,
        fileSync,
        suppliers: Object.keys(supplierNames).length,
        supplierError,
        since,
        rechecked,
      },
    });
    return true;
  });
  if (!gardee) return result;
  if (!fatal)
    await rattacherBiens(c.organizationId, establishmentId, cfg0.companyId ?? null, by.userId, dbx).catch((e) =>
      console.error("[pennylane] biens du registre", e),
    );
  // Coefficient de charges patronales depuis la balance du comptable (20/12/2026) : jamais bloquant, jamais sur un coefficient
  // saisi à la main.
  if (!fatal && !booksRevenueError)
    await syncChargeRateFromBooks(c.organizationId, establishmentId, booksPayroll, by, parisDay(now), dbx, {
      depuis: await autreSocieteJusqua(c.organizationId, establishmentId, dbx),
    }).catch((e) => console.error("[pennylane] coefficient de charges du comptable", e));
  return result;
}
