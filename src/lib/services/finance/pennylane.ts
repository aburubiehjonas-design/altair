/**
 * Pennylane en lecture seule (lot 7, étape 2).
 * Un jeton d'entreprise Pennylane « Lecture seule » par établissement (une société Pennylane = un établissement),
 * saisi dans ALTAIR et chiffré (secret-box). ALTAIR lit les factures fournisseurs, les factures clients et les transactions,
 * en garde une copie, et les compare à ses propres factures d'achat. Rien n'est jamais écrit dans Pennylane :
 * Pennylane reste la comptabilité officielle.
 */
import { isPublicHost } from "@/lib/purchasing/supplier-logo-fetch";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { siLibre } from "@/lib/db/verrou";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { encryptionAvailable, seal } from "@/lib/auth/secret-box";
import { openPennylaneToken } from "@/lib/pennylane/token";
import { Money, type BooksPayrollMonth, type Figure } from "@/lib/finance";
import { syncChargeRateFromBooks } from "@/lib/services/team/payroll-cost";
import {
  DATE_FILTERED_KINDS,
  PAID_PAYMENT_STATUSES,
  PENNYLANE_KINDS,
  awaitsProcessing,
  PennylaneError,
  sinceFilter,
  mapLines,
  mapRecord,
  parseMe,
  parseThirdPartyName,
  pennylaneGet,
  pennylaneList,
  safeFileUrl,
  type Fetcher,
  type PennylaneKind,
  type PennylaneRecord,
} from "@/lib/pennylane/client";
import { addDays } from "@/lib/reservations/rules";
import { parseCategoryLinks } from "@/lib/pennylane/categories";
import { parseDiagnostic } from "@/lib/pennylane/diagnostic";
import { INVOICE_FILE_MAX_BYTES, linesHaveQuantities, readInvoiceFile } from "@/lib/pennylane/invoice-file";
import { nextSyncAfter, pannePassagere, syncOutcome } from "@/lib/integrations/health";
import { refreshPennylanePricesUnchecked } from "@/lib/services/finance/pennylane-prices";
import { autoLinkInvoices } from "@/lib/services/compliance/maintenance-repairs";
import { writeAudit } from "@/lib/services/core/audit";
import { connexionInchangee, connexionTenue } from "@/lib/services/core/sync-journal";
import { requireEstablishment } from "@/lib/services/core/scope";
import { BOOKS_RECENT_MONTHS, booksMonthsToRead, lastMonths, readBooksRevenue } from "@/lib/pennylane/trial-balance";
import { raisonLisible } from "@/lib/errors";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";

export { PennylaneError };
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

/** Factures fournisseurs dont les catégories sont lues (jours) : 13 mois, pour la comparaison avec l'an dernier. */
export const CATEGORY_SYNC_DAYS = 400;
/** Factures dont les catégories sont lues à chaque synchronisation (le reste à la suivante). */
export const CATEGORY_SYNC_MAX = 150;

/** Factures fournisseurs récentes (jours) dont les lignes sont lues pour le contrôle des prix commandés. */
export const LINE_SYNC_DAYS = 120;
/** Factures dont les lignes sont lues à chaque synchronisation (limite Pennylane : 25 requêtes / 5 s). */
export const LINE_SYNC_MAX = 100;

/** Factures introuvables (404) de suite avant d'arrêter une lecture : au-delà, c'est l'adresse qui a changé, pas une facture. */
const MAX_NOT_FOUND = 5;

/**
 * Lignes des factures fournisseurs récentes qui ne les incluaient pas : GET /supplier_invoices/{id}/invoice_lines
 * (chemin documenté, non confirmé par un appel réel). Un refus (403) arrête la lecture sans effacer le reste.
 */
async function syncInvoiceLines(
  organizationId: string,
  establishmentId: string,
  token: string,
  dbx: DB,
  fetcher?: Fetcher,
): Promise<LineSync> {
  const R = schema.pennylaneRecords;
  const since = addDays(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date()),
    -LINE_SYNC_DAYS,
  );
  const todo = await dbx
    .select({ id: R.id, externalId: R.externalId })
    .from(R)
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.establishmentId, establishmentId),
        eq(R.kind, "supplier_invoice"),
        isNull(R.lines),
        gte(R.date, since),
        sql`${R.raw}->>'archived_at' IS NULL`,
      ),
    )
    .orderBy(desc(R.date));
  let read = 0;
  let notFound = 0;
  for (const r of todo.slice(0, LINE_SYNC_MAX)) {
    try {
      const { items } = await pennylaneList(
        token,
        `/supplier_invoices/${encodeURIComponent(r.externalId)}/invoice_lines`,
        fetcher,
      );
      await dbx
        .update(R)
        .set({ lines: mapLines(items) })
        .where(eq(R.id, r.id));
      read++;
      notFound = 0;
      if (!fetcher && process.env.ALTAIR_PENNYLANE_TRANSPORT !== "mock") await new Promise((ok) => setTimeout(ok, 220));
    } catch (e) {
      // C19-048 : une facture introuvable (supprimée dans Pennylane) ne bloque plus la lecture de toutes les autres.
      if (e instanceof PennylaneError && e.status === 404 && ++notFound < MAX_NOT_FOUND) continue;
      return {
        read,
        pending: todo.length - read,
        error: e instanceof PennylaneError ? e.message : "Erreur technique.",
      };
    }
  }
  return { read, pending: todo.length - read, error: null };
}

/** Factures dont le fichier est lu à chaque synchronisation (le reste à la suivante). */
export const FILE_SYNC_MAX = 40;

/** Téléchargement d'un fichier de facture : octets, ou null si refusé ou trop lourd. */
export type FileFetcher = (url: string) => Promise<Uint8Array | null>;

export function defaultFileFetcher(): FileFetcher {
  if (process.env.ALTAIR_PENNYLANE_TRANSPORT === "mock") return mockInvoiceFile;
  return async (url) => {
    // Les liens Pennylane peuvent rediriger vers un stockage : chaque saut est revérifié (3 au plus).
    let next: string | null = url;
    let r: Response | null = null;
    for (let hop = 0; hop < 4 && next; hop++) {
      if (!safeFileUrl(next) || !(await isPublicHost(new URL(next).hostname))) return null;
      r = await fetch(next, { signal: AbortSignal.timeout(20_000), cache: "no-store", redirect: "manual" });
      const loc: string | null = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
      next = loc ? new URL(loc, next).toString() : null;
      if (next && hop === 3) return null;
    }
    if (!r || !r.ok) return null;
    const len = Number(r.headers.get("content-length") ?? "0");
    if (len > INVOICE_FILE_MAX_BYTES) return null;
    // Audit ChatGPT SEC-13 (v0.563) : lecture par morceaux, arrêtée dès que la limite est dépassée (pas de fichier
    // entier en mémoire quand l'en-tête de taille ment ou manque).
    if (!r.body) return new Uint8Array(0);
    const reader = r.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > INVOICE_FILE_MAX_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    return new Uint8Array(Buffer.concat(chunks));
  };
}

/** Transport fictif : une facture PDF de démonstration pour la pièce 9003 (boissons), avec des frais de port. */
async function mockInvoiceFile(url: string): Promise<Uint8Array | null> {
  if (!/facture-9003\.pdf$/.test(url)) return null;
  const { PDFDocument, StandardFonts } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  [
    "Boissons Démo",
    "Facture PL-F-003",
    "Désignation Qté PU HT Montant HT",
    "Eau minérale 1L 24 bt 0,85 20,40",
    "Jus d'orange 1L 12 bt 2,10 25,20",
    "Sirop de grenadine 6 bt 4,50 27,00",
    "Frais de port 12,00",
    "Total HT 84,60",
  ].forEach((t, i) =>
    page.drawText(t.normalize("NFD").replace(/[\u0300-\u036f]/g, ""), { x: 40, y: 800 - i * 20, size: 11, font }),
  );
  return doc.save();
}

/**
 * Finance lot 1 : quand Pennylane ne donne ni quantité ni prix unitaire, ALTAIR lit le fichier de la facture
 * (`public_file_url`, valable 30 minutes : lu juste après la liste). Factur-X d'abord, sinon texte du PDF. Une facture
 * lue n'est plus relue ; une facture sans fichier, ou dont le lien a expiré, est réessayée à la synchronisation suivante.
 */
export async function syncInvoiceFiles(
  organizationId: string,
  establishmentId: string,
  dbx: DB,
  fileFetcher: FileFetcher = defaultFileFetcher(),
): Promise<LineSync> {
  const R = schema.pennylaneRecords;
  const since = addDays(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date()),
    -LINE_SYNC_DAYS,
  );
  const rows = await dbx
    .select({ id: R.id, lines: R.lines, raw: R.raw, fileSource: R.fileSource })
    .from(R)
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.establishmentId, establishmentId),
        eq(R.kind, "supplier_invoice"),
        gte(R.date, since),
        sql`${R.raw}->>'archived_at' IS NULL`,
        sql`(${R.fileReadAt} IS NULL OR ${R.fileSource} IN ('absent', 'erreur'))`,
      ),
    )
    // C19-049 : les échecs les plus anciens passent avant les plus récents, chacun a son tour.
    .orderBy(sql`${R.fileReadAt} ASC NULLS FIRST`, desc(R.date));
  const todo: { id: string; url: string }[] = [];
  const absent: string[] = [];
  for (const r of rows) {
    if (r.lines === null || linesHaveQuantities(r.lines)) continue;
    const raw = r.raw as Record<string, unknown>;
    const url = [raw.public_file_url, raw.source_file_url].find((u): u is string => typeof u === "string") ?? null;
    if (url) todo.push({ id: r.id, url });
    else if (r.fileSource !== "absent") absent.push(r.id);
  }
  // Une facture sans fichier ne prend pas la place d'une facture à lire.
  if (absent.length)
    await dbx.update(R).set({ fileSource: "absent", fileReadAt: new Date() }).where(inArray(R.id, absent));
  let read = 0;
  for (const { id, url } of todo.slice(0, FILE_SYNC_MAX)) {
    let bytes: Uint8Array | null = null;
    try {
      bytes = await fileFetcher(url);
    } catch {
      bytes = null;
    }
    if (!bytes) {
      await dbx.update(R).set({ fileSource: "erreur", fileReadAt: new Date() }).where(eq(R.id, id));
      continue;
    }
    const f = await readInvoiceFile(bytes);
    await dbx
      .update(R)
      .set({
        fileLines: f.lines.length ? f.lines : null,
        fileSource: f.source,
        fileReadAt: new Date(),
        deliveryFeeHt: f.deliveryFeeHt,
      })
      .where(eq(R.id, id));
    read++;
  }
  return { read, pending: Math.max(0, todo.length - FILE_SYNC_MAX), error: null };
}

/**
 * Catégories des factures fournisseurs (v0.139, FIN-PENNY-001) : GET /supplier_invoices/{id}/categories (documenté le
 * 01/12/2026, non confirmé par un appel réel). Les factures des 13 derniers mois sans catégories lues, les plus récentes
 * d'abord ; relues à chaque synchronisation si elles ont été modifiées (catégorisation faite après coup dans Pennylane).
 */
async function syncInvoiceCategories(
  organizationId: string,
  establishmentId: string,
  token: string,
  dbx: DB,
  fetcher?: Fetcher,
): Promise<LineSync> {
  const R = schema.pennylaneRecords;
  const since = addDays(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date()),
    -CATEGORY_SYNC_DAYS,
  );
  // Sans catégorie lue, ou lue « vide » / « Non catégorisé » : Pennylane a pu être complété depuis.
  const todo = await dbx
    .select({ id: R.id, externalId: R.externalId })
    .from(R)
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.establishmentId, establishmentId),
        eq(R.kind, "supplier_invoice"),
        gte(R.date, since),
        sql`${R.raw}->>'archived_at' IS NULL`,
        sql`(${R.categories} IS NULL OR jsonb_array_length(${R.categories}) = 0 OR ${R.categories}::text ILIKE '%non cat%')`,
      ),
    )
    // C19-049 : jamais lues d'abord (les plus récentes en tête), puis celles à relire dans un ordre qui change à chaque
    // passage : sinon 150 factures jamais classées dans Pennylane empêchaient pour toujours de lire les suivantes.
    .orderBy(
      sql`${R.categories} IS NOT NULL`,
      sql`CASE WHEN ${R.categories} IS NULL THEN ${R.date} END DESC NULLS LAST`,
      sql`random()`,
    );
  let read = 0;
  let notFound = 0;
  for (const r of todo.slice(0, CATEGORY_SYNC_MAX)) {
    try {
      const { items } = await pennylaneList(
        token,
        `/supplier_invoices/${encodeURIComponent(r.externalId)}/categories`,
        fetcher,
      );
      await dbx
        .update(R)
        .set({ categories: parseCategoryLinks(items) })
        .where(eq(R.id, r.id));
      read++;
      notFound = 0;
      if (!fetcher && process.env.ALTAIR_PENNYLANE_TRANSPORT !== "mock") await new Promise((ok) => setTimeout(ok, 220));
    } catch (e) {
      // C19-048 : une facture introuvable (supprimée dans Pennylane) ne bloque plus la lecture de toutes les autres.
      if (e instanceof PennylaneError && e.status === 404 && ++notFound < MAX_NOT_FOUND) continue;
      return {
        read,
        pending: todo.length - read,
        error: e instanceof PennylaneError ? e.message : "Erreur technique.",
      };
    }
  }
  return { read, pending: todo.length - read, error: null };
}

/** Jeton enregistré depuis plus de 335 jours : rappel (Pennylane conseille 12 mois). Audit Finance F-24. */
export const TOKEN_WARN_DAYS = 335;

/** Fournisseurs dont le nom est lu à chaque synchronisation au plus (le reste à la suivante). */
export const SUPPLIER_SYNC_MAX = 120;

/**
 * Noms des fournisseurs (audit Finance F-02) : la facture Pennylane ne donne que `supplier.id` ; le nom vient de
 * GET /suppliers/{id} (scope suppliers:readonly, documenté le 15/12/2026). Chaque fournisseur n'est lu qu'une fois
 * (gardé dans la configuration), puis le nom est posé sur toutes ses factures. Un refus n'efface rien.
 */
export async function syncSupplierNames(
  organizationId: string,
  establishmentId: string,
  token: string,
  known: Record<string, string>,
  dbx: DB,
  fetcher?: Fetcher,
): Promise<{ names: Record<string, string>; error: string | null }> {
  const R = schema.pennylaneRecords;
  const rows = await dbx
    .select({ ref: sql<string | null>`${R.raw}->'supplier'->>'id'` })
    .from(R)
    .where(
      and(eq(R.organizationId, organizationId), eq(R.establishmentId, establishmentId), eq(R.kind, "supplier_invoice")),
    );
  const ids = [...new Set(rows.map((r) => r.ref).filter((x): x is string => !!x && /^\d+$/.test(x)))];
  const names = { ...known };
  let error: string | null = null;
  for (const id of ids.filter((x) => !names[x]).slice(0, SUPPLIER_SYNC_MAX)) {
    try {
      const name = parseThirdPartyName(await pennylaneGet(token, `/suppliers/${id}`, {}, fetcher));
      if (name) names[id] = name;
      if (!fetcher && process.env.ALTAIR_PENNYLANE_TRANSPORT !== "mock") await new Promise((ok) => setTimeout(ok, 220));
    } catch (e) {
      error = raisonLisible(e, "Erreur technique.");
      if (e instanceof PennylaneError && (e.status === 401 || e.status === 403)) break;
    }
  }
  // FIN-21 : une seule mise à jour pour tous les fournisseurs (et non une par fournisseur).
  const map = Object.fromEntries(Object.entries(names).filter(([id]) => ids.includes(id)));
  if (Object.keys(map).length) {
    const json = JSON.stringify(map);
    const name = sql`(${json}::jsonb ->> (${R.raw}->'supplier'->>'id'))`;
    await dbx
      .update(R)
      .set({ thirdParty: sql`${name}` })
      .where(
        and(
          eq(R.organizationId, organizationId),
          eq(R.establishmentId, establishmentId),
          eq(R.kind, "supplier_invoice"),
          sql`${name} IS NOT NULL`,
          sql`${R.thirdParty} IS DISTINCT FROM ${name}`,
        ),
      );
  }
  return { names, error };
}

/** Pièces relues une par une à chaque lecture au plus (les autres à la suivante). */
export const RECHECK_MAX = 25;

/**
 * Pièces gardées que la liste n'a pas rendues (C19-050) : une facture encore à payer trop ancienne pour la lecture partielle
 * (payée depuis dans Pennylane), ou une pièce supprimée dans Pennylane. Chacune est redemandée par son identifiant, à tour
 * de rôle : trouvée, elle est mise à jour ; introuvable (404), elle sort des comptes. Une facture supprimée est gardée comme
 * une facture archivée ; une opération ou un compte supprimé est retiré de la copie. Jamais conclu sans preuve : si une pièce
 * que la liste vient de rendre est introuvable elle aussi, c'est l'adresse qui a changé et rien n'est touché.
 */
async function recheckUnlisted(
  c: Connection,
  establishmentId: string,
  token: string,
  k: (typeof PENNYLANE_KINDS)[number],
  read: { since: string | null; at: Date; control: string | null },
  dbx: DB,
  fetcher?: Fetcher,
): Promise<{ refreshed: number; removed: string[] }> {
  const R = schema.pennylaneRecords;
  const invoice = k.kind === "supplier_invoice" || k.kind === "customer_invoice";
  const out = { refreshed: 0, removed: [] as string[] };
  if (!read.control) return out;
  const inWindow = read.since ? gte(R.date, read.since) : sql`true`;
  const rows = await dbx
    .select({ id: R.id, externalId: R.externalId })
    .from(R)
    .where(
      and(
        eq(R.organizationId, c.organizationId),
        eq(R.establishmentId, establishmentId),
        eq(R.kind, k.kind),
        lt(R.syncedAt, read.at),
        sql`${R.raw}->>'archived_at' IS NULL`,
        invoice ? or(inWindow, inArray(R.paymentStatus, ["unpaid", "partial"])) : inWindow,
      ),
    )
    .orderBy(asc(R.syncedAt), desc(R.date))
    .limit(RECHECK_MAX);
  let controlled = false;
  for (const r of rows) {
    try {
      const o = await pennylaneGet(token, `${k.path}/${encodeURIComponent(r.externalId)}`, {}, fetcher);
      const m = o && typeof o === "object" ? mapRecord(k.kind, o as Record<string, unknown>) : null;
      if (m?.externalId === r.externalId) {
        if (!(await siTenue(c, dbx, (tx) => upsertRecords(c.organizationId, establishmentId, [m], new Date(), tx))))
          return out;
        out.refreshed++;
      }
    } catch (e) {
      if (!(e instanceof PennylaneError) || e.status !== 404) return out;
      if (!controlled) {
        const ok = await pennylaneGet(token, `${k.path}/${encodeURIComponent(read.control)}`, {}, fetcher).then(
          () => true,
          () => false,
        );
        if (!ok) return out;
        controlled = true;
      }
      const sortie = await siTenue(c, dbx, async (tx) => {
        if (!invoice) return tx.delete(R).where(eq(R.id, r.id));
        return tx
          .update(R)
          .set({
            paymentStatus: "unknown",
            raw: sql`${R.raw} || jsonb_build_object('archived_at', ${new Date().toISOString()}::text, 'deleted_in_pennylane', true)`,
            syncedAt: new Date(),
          })
          .where(eq(R.id, r.id));
      });
      if (!sortie) return out;
      out.removed.push(r.externalId);
    }
    if (!fetcher && process.env.ALTAIR_PENNYLANE_TRANSPORT !== "mock") await new Promise((ok) => setTimeout(ok, 220));
  }
  return out;
}

/** Enregistre des pièces lues (insertion ou mise à jour par identifiant Pennylane), une seule fois chacune. */
async function upsertRecords(
  organizationId: string,
  establishmentId: string,
  records: readonly PennylaneRecord[],
  at: Date,
  dbx: DB,
) {
  // Une pièce peut revenir sur deux pages si la liste change pendant la lecture : la dernière version est gardée.
  const rows = [...new Map(records.map((x) => [x.externalId, x])).values()];
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200).map((r) => ({ ...r, organizationId, establishmentId, syncedAt: at }));
    await dbx
      .insert(schema.pennylaneRecords)
      .values(chunk)
      .onConflictDoUpdate({
        target: [
          schema.pennylaneRecords.establishmentId,
          schema.pennylaneRecords.kind,
          schema.pennylaneRecords.externalId,
        ],
        set: {
          number: sql`excluded.number`,
          label: sql`excluded.label`,
          thirdParty: sql`coalesce(excluded.third_party, ${schema.pennylaneRecords.thirdParty})`,
          date: sql`excluded.date`,
          dueDate: sql`excluded.due_date`,
          amount: sql`excluded.amount`,
          remaining: sql`excluded.remaining`,
          paymentStatus: sql`excluded.payment_status`,
          currency: sql`excluded.currency`,
          tax: sql`excluded.tax`,
          bankAccountRef: sql`excluded.bank_account_ref`,
          // Les marques posées par ALTAIR (`altair_*` : rapprochements, demande d'achat reliée…) survivent à la relecture.
          raw: sql`excluded.raw || coalesce((select jsonb_object_agg(k, v) from jsonb_each(${schema.pennylaneRecords.raw}) as x(k, v) where k like 'altair\\_%'), '{}'::jsonb)`,
          lines: sql`coalesce(excluded.lines, ${schema.pennylaneRecords.lines})`,
          categories: sql`coalesce(excluded.categories, ${schema.pennylaneRecords.categories})`,
          syncedAt: at,
        },
      });
  }
  return rows.length;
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

/** Réglages affichables (jamais le jeton, seulement ses 4 derniers caractères). */
export async function getPennylaneSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.view");
  const c = await connection(ctx, establishmentId, dbx);
  const cfg = (c?.publicConfig ?? {}) as Partial<PennylaneConfig>;
  return {
    status: c?.status ?? "not_configured",
    hasToken: !!c?.secretEnc,
    companyName: cfg.companyName ?? null,
    tokenHint: cfg.tokenHint ?? null,
    readOnlyToken: cfg.readOnlyToken === true,
    tokenSavedAt: cfg.tokenSavedAt ?? null,
    lastSyncAt: c?.lastSyncAt ?? null,
    lastError: c?.lastError ?? null,
    lastSync: cfg.lastSync ?? {},
    diagnostic: parseDiagnostic(cfg.lastDiagnostic),
  };
}

/**
 * Enregistre le jeton (chiffré), puis vérifie l'accès avec GET /me et lance une première lecture.
 * Remplacement d'un jeton (C19-051) : le nouveau est essayé d'abord. Refusé, l'ancien reste en place ; d'une autre société
 * Pennylane, il est refusé, sinon les factures des deux sociétés se mélangeraient.
 */
export const savePennylaneToken = recommenceSiDoublon(savePennylaneTokenUneFois);
async function savePennylaneTokenUneFois(
  ctx: AccessContext,
  establishmentId: string,
  rawToken: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
  opts: { wait?: boolean } = {},
) {
  assertPermission(ctx, "connect.manage");
  const token = rawToken.trim();
  if (!/^[\w.~+/=-]{20,500}$/.test(token))
    throw new PennylaneError("Clé Pennylane invalide : copiez-la en entier, sans espace.");
  if (!encryptionAvailable())
    throw new PennylaneError(
      "Rien n'a été enregistré : la protection des mots de passe est arrêtée. Prévenez ALTAIR depuis l'aide.",
    );
  const existing = await connection(ctx, establishmentId, dbx);
  const old = existing?.secretEnc && existing.status !== "disabled" ? (existing.publicConfig as PennylaneConfig) : null;
  if (old?.companyId) {
    let me: ReturnType<typeof parseMe>;
    try {
      me = parseMe(await pennylaneGet(token, "/me", {}, fetcher));
    } catch (e) {
      if (!(e instanceof PennylaneError)) throw e;
      return { ok: false, error: e.message, companyName: null, synced: null, background: false, kept: true };
    }
    if (me.companyId && me.companyId !== old.companyId)
      throw new PennylaneError(
        `Cette clé est celle de « ${me.companyName ?? "une autre société"} », alors que cet établissement est relié à « ${old.companyName ?? "une autre société"} ». Rien n'a été changé. Pour changer de société, déconnectez d'abord Pennylane, puis collez ce jeton.`,
      );
  }
  const values = {
    status: "pending_verification" as const,
    secretEnc: seal(token),
    lastError: null,
    consecutiveFailures: 0,
    // Vraies données 18/12/2026 : relu tout seul chaque jour dès le jeton enregistré (aucune case à cocher).
    autoSync: true,
    publicConfig: {
      companyId: null,
      companyName: null,
      // Même société : ce qui a déjà été lu reste affiché pendant la relecture complète.
      ...(old?.companyId ? { ...old, fullSyncAt: undefined } : {}),
      tokenHint: token.slice(-4),
      tokenSavedAt: parisDay(new Date()),
      readOnlyToken: false,
    } satisfies PennylaneConfig,
  };
  await dbx.transaction(async (tx) => {
    if (existing)
      await tx
        .update(schema.integrationConnections)
        .set(values)
        .where(eq(schema.integrationConnections.id, existing.id));
    else
      await tx
        .insert(schema.integrationConnections)
        .values({ organizationId: ctx.organizationId, establishmentId, provider: PENNYLANE_PROVIDER, ...values });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.configure",
      entityType: "integration",
      entityId: null,
      after: { establishmentId, tokenHint: token.slice(-4) },
    });
  });
  const test = await testPennylane(ctx, establishmentId, dbx, fetcher);
  if (!test.ok) return { ...test, synced: null, background: false, kept: false };
  // Une lecture commencée avec l'ancien jeton refuse celle-ci (C12-036) : le planificateur la reprend alors aussitôt.
  await dbx
    .update(schema.integrationConnections)
    .set({ nextSyncAt: new Date() })
    .where(
      and(
        eq(schema.integrationConnections.organizationId, ctx.organizationId),
        eq(schema.integrationConnections.provider, PENNYLANE_PROVIDER),
        eq(schema.integrationConnections.establishmentId, establishmentId),
        eq(schema.integrationConnections.secretEnc, values.secretEnc),
      ),
    );
  // Audit Finance F-08 : la première lecture (toutes les pièces, lignes, catégories, PDF) peut dépasser la minute ;
  // elle continue seule après la réponse, pour ne jamais couper la page. Les tests l'attendent (fetcher fourni).
  if (fetcher || opts.wait || process.env.ALTAIR_PENNYLANE_TRANSPORT === "mock")
    return { ...test, synced: await syncPennylane(ctx, establishmentId, dbx, fetcher), background: false, kept: false };
  void syncPennylane(ctx, establishmentId, dbx).catch((e) => console.error("[pennylane] première lecture", e));
  return { ...test, synced: null, background: true, kept: false };
}

/** Jour de Paris (AAAA-MM-JJ). */
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);

/** Vérifie le jeton (GET /me) : statut « Connecté » ou « En erreur », nom de la société Pennylane retenu. */
export async function testPennylane(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<{ ok: boolean; error: string | null; companyName: string | null }> {
  assertPermission(ctx, "connect.manage");
  const c = await connection(ctx, establishmentId, dbx);
  if (!c?.secretEnc) throw new PennylaneError("Aucune clé Pennylane enregistrée.");
  try {
    const me = parseMe(await pennylaneGet(openPennylaneToken(c.secretEnc), "/me", {}, fetcher));
    // Audit Finance FI-09 (v0.599) : une société Pennylane ne se relie qu'à un établissement, sinon ses factures, ses
    // opérations et ce qui reste à payer seraient comptés deux fois dans la vue « Tous les établissements ».
    if (me.companyId) {
      const IC = schema.integrationConnections;
      const [twin] = await dbx
        .select({ name: schema.establishments.name })
        .from(IC)
        .innerJoin(schema.establishments, eq(schema.establishments.id, IC.establishmentId))
        .where(
          and(
            eq(IC.organizationId, ctx.organizationId),
            eq(IC.provider, PENNYLANE_PROVIDER),
            ne(IC.id, c.id),
            isNotNull(IC.secretEnc),
            ne(IC.status, "disabled"),
            sql`${IC.publicConfig}->>'companyId' = ${me.companyId}`,
          ),
        )
        .limit(1);
      if (twin)
        throw new PennylaneError(
          `Cette société Pennylane est déjà reliée à « ${twin.name} ». Une société Pennylane se relie à un seul établissement : sinon ses factures seraient comptées deux fois.`,
        );
    }
    await dbx.transaction(async (tx) => {
      await tx
        .update(schema.integrationConnections)
        .set({
          status: "connected",
          lastError: null,
          // Seuls ces deux champs sont écrits : une lecture en cours a pu compléter le reste entre-temps (C19-052).
          publicConfig: mergeConfig({ companyId: me.companyId, companyName: me.companyName }),
        })
        .where(connexionInchangee(c));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "pennylane.test",
        entityType: "integration",
        after: { ok: true, company: me.companyName },
      });
    });
    return { ok: true, error: null, companyName: me.companyName };
  } catch (e) {
    const error = e instanceof PennylaneError ? e.message : "Erreur technique pendant le test.";
    if (!(e instanceof PennylaneError)) console.error("[pennylane] test", e);
    // Pennylane en panne une minute : la comptabilité reliée le reste (C07-052).
    await dbx.transaction(async (tx) => {
      if (!(c.status === "connected" && e instanceof PennylaneError && pannePassagere(e.status)))
        await tx
          .update(schema.integrationConnections)
          .set({ status: "error", lastError: error })
          .where(connexionInchangee(c));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "pennylane.test",
        entityType: "integration",
        after: { ok: false, error },
      });
    });
    return { ok: false, error, companyName: null };
  }
}

type Connection = typeof schema.integrationConnections.$inferSelect;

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

/**
 * Écrit seulement si la connexion est encore celle du début de la lecture (C12-017, C12-036) : tenue jusqu'à la fin de
 * l'écriture, une déconnexion attend puis efface tout. Rend false si elle a été coupée, ou reliée avec un autre jeton : sans
 * cela, les factures d'une société déconnectée revenaient dans les comptes de la suivante.
 */
async function siTenue(c: Connection, dbx: DB, ecrire: (tx: DB) => Promise<unknown>): Promise<boolean> {
  return dbx.transaction(async (tx) => {
    if (!(await connexionTenue(tx, c))) return false;
    await ecrire(tx);
    return true;
  });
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
  let fatal: string | null = null;
  let token = "";
  try {
    token = openPennylaneToken(c.secretEnc);
  } catch (e) {
    // Jeton illisible (C19-088) : la lecture échoue comme un jeton refusé, dit pourquoi et espace les essais.
    if (!(e instanceof PennylaneError)) throw e;
    fatal = e.message;
  }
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
    // Factures de réparation : rattachées aux pannes dont le devis est validé (même réparateur, montant proche). Jamais bloquant.
    await autoLinkInvoices(c.organizationId, establishmentId, now, dbx).catch((e) =>
      console.error("[pennylane] factures de réparation", e),
    );
  }
  // Chiffre d'affaires du comptable mois par mois (36 mois la première fois, puis les 3 derniers). Jamais bloquant.
  let booksRevenue = cfg0.booksRevenue ?? {};
  let booksPayroll = cfg0.booksPayroll ?? {};
  let booksRevenueError: string | null = cfg0.booksRevenueError ?? null;
  let booksWideAt: string | null = cfg0.booksWideAt ?? null;
  if (!fatal) {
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
    await tx
      .update(schema.integrationConnections)
      .set({
        publicConfig: {
          ...(fresh.publicConfig as PennylaneConfig),
          lastSync: kept,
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
  // Coefficient de charges patronales depuis la balance du comptable (20/12/2026) : jamais bloquant, jamais sur un coefficient
  // saisi à la main.
  if (!fatal && !booksRevenueError)
    await syncChargeRateFromBooks(c.organizationId, establishmentId, booksPayroll, by, parisDay(now), dbx).catch((e) =>
      console.error("[pennylane] coefficient de charges du comptable", e),
    );
  return result;
}

/**
 * Déconnexion : efface le jeton ET tout ce qui a été lu dans Pennylane, dans une seule transaction.
 * Sont effacées les pièces de cet établissement, ainsi que celles des autres établissements de l'organisation qui n'ont
 * plus de jeton (restes d'une ancienne connexion), parmi ceux auxquels la personne a accès. Les réglages affichés (société, 4 derniers caractères du jeton,
 * résultat de la dernière lecture) sont effacés aussi. Rien n'est jamais supprimé dans Pennylane.
 * La table pennylane_records est la seule à contenir des données issues de Pennylane (aucune table de rapprochement :
 * la comparaison avec les factures d'ALTAIR est recalculée à chaque affichage), à une exception : les factures de réparation
 * rattachées depuis Pennylane (maintenance_invoices, source « pennylane ») sont effacées avec elles (clé étrangère en cascade).
 */
export async function disconnectPennylane(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<{ recordsDeleted: number; historyDeleted: number }> {
  assertPermission(ctx, "connect.manage");
  const c = await connection(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    if (c)
      await tx
        .update(schema.integrationConnections)
        .set({
          status: "disabled",
          secretEnc: null,
          lastError: null,
          lastSyncAt: null,
          autoSync: false,
          nextSyncAt: null,
          consecutiveFailures: 0,
          publicConfig: { companyId: null, companyName: null, tokenHint: null } satisfies PennylaneConfig,
        })
        .where(
          and(
            eq(schema.integrationConnections.id, c.id),
            eq(schema.integrationConnections.organizationId, ctx.organizationId),
          ),
        );
    const mine = await tx
      .delete(schema.pennylaneRecords)
      .where(
        and(
          eq(schema.pennylaneRecords.organizationId, ctx.organizationId),
          eq(schema.pennylaneRecords.establishmentId, establishmentId),
        ),
      )
      .returning({ id: schema.pennylaneRecords.id });
    // Restes des autres établissements : seulement ceux que la personne a le droit de voir (jamais hors de son périmètre).
    const scope =
      ctx.establishmentIds === null
        ? undefined
        : ctx.establishmentIds.length
          ? inArray(schema.pennylaneRecords.establishmentId, ctx.establishmentIds)
          : sql`false`;
    const orphans = await tx
      .delete(schema.pennylaneRecords)
      .where(
        and(
          eq(schema.pennylaneRecords.organizationId, ctx.organizationId),
          scope,
          sql`NOT EXISTS (
      SELECT 1 FROM ${schema.integrationConnections} ic WHERE ic.organization_id = ${ctx.organizationId} AND ic.provider = ${PENNYLANE_PROVIDER}
        AND ic.establishment_id = ${schema.pennylaneRecords.establishmentId} AND ic.secret_enc IS NOT NULL)`,
        ),
      )
      .returning({ id: schema.pennylaneRecords.id });
    const recordsDeleted = mine.length + orphans.length;
    // Historique des lectures (compteurs et messages d'erreur) de cet établissement : effacé aussi.
    const runs = await tx
      .delete(schema.integrationSyncRuns)
      .where(
        and(
          eq(schema.integrationSyncRuns.organizationId, ctx.organizationId),
          eq(schema.integrationSyncRuns.provider, PENNYLANE_PROVIDER),
          eq(schema.integrationSyncRuns.establishmentId, establishmentId),
        ),
      )
      .returning({ id: schema.integrationSyncRuns.id });
    // Plus aucun Pennylane relié dans l'organisation : les correspondances de catégories (libellés Pennylane) partent aussi.
    const [still] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.integrationConnections)
      .where(
        and(
          eq(schema.integrationConnections.organizationId, ctx.organizationId),
          eq(schema.integrationConnections.provider, PENNYLANE_PROVIDER),
          sql`${schema.integrationConnections.secretEnc} IS NOT NULL`,
        ),
      );
    const mappingsDeleted = still?.n
      ? 0
      : (
          await tx
            .delete(schema.pennylaneCategoryMappings)
            .where(eq(schema.pennylaneCategoryMappings.organizationId, ctx.organizationId))
            .returning({ id: schema.pennylaneCategoryMappings.id })
        ).length;
    // Étalements par catégorie : la liste effacée (catégorie, mois) est gardée dans le journal d'audit.
    const spreadsDeleted = still?.n
      ? []
      : await tx
          .delete(schema.pennylaneCategorySpreads)
          .where(eq(schema.pennylaneCategorySpreads.organizationId, ctx.organizationId))
          .returning({
            categoryKey: schema.pennylaneCategorySpreads.categoryKey,
            months: schema.pennylaneCategorySpreads.months,
          });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.disconnect",
      entityType: "integration",
      entityId: c?.id ?? null,
      after: {
        establishmentId,
        tokenErased: !!c?.secretEnc,
        recordsDeleted,
        fromThisEstablishment: mine.length,
        leftovers: orphans.length,
        historyDeleted: runs.length,
        mappingsDeleted,
        spreadsDeleted,
      },
    });
    return { recordsDeleted, historyDeleted: runs.length };
  });
}

/* ───────── Comparaison avec ALTAIR ───────── */

const norm = (s: string | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

export type Comparison = "ok" | "missing_in_altair" | "paid_in_pennylane" | "amount_differs";

/** Factures fournisseurs : Pennylane ↔ ALTAIR (numéro identique, sinon même montant TTC à 5 jours près). */
export async function pennylaneOverview(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const settings = await getPennylaneSettings(ctx, establishmentId, dbx);
  const isDemo = !!(
    await dbx
      .select({ d: schema.organizations.isDemo })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.organizationId))
  )[0]?.d;
  const since = addDays(today, -365);
  const records = await dbx
    .select()
    .from(schema.pennylaneRecords)
    .where(
      and(
        eq(schema.pennylaneRecords.organizationId, ctx.organizationId),
        eq(schema.pennylaneRecords.establishmentId, establishmentId),
      ),
    )
    .orderBy(desc(schema.pennylaneRecords.date));
  const altair = await dbx
    .select({
      id: schema.purchaseInvoices.id,
      number: schema.purchaseInvoices.invoiceNumber,
      kind: schema.purchaseInvoices.kind,
      date: schema.purchaseInvoices.invoiceDate,
      ttc: schema.purchaseInvoices.totalTtc,
      paidAt: schema.purchaseInvoices.paidAt,
      supplier: schema.suppliers.name,
    })
    .from(schema.purchaseInvoices)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .where(
      and(
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        eq(schema.purchaseInvoices.establishmentId, establishmentId),
        isNull(schema.purchaseInvoices.cancelledAt),
        gte(schema.purchaseInvoices.invoiceDate, since),
      ),
    );
  const used = new Set<string>();
  // C19-054 : deux fournisseurs peuvent avoir le même numéro de facture, et un avoir est positif dans ALTAIR mais négatif
  // dans Pennylane : ni l'un ni l'autre n'est un écart de montant.
  const byNumber = new Map<string, typeof altair>();
  for (const a of altair) byNumber.set(norm(a.number), [...(byNumber.get(norm(a.number)) ?? []), a]);
  const signedTtc = (a: (typeof altair)[number]) =>
    a.kind === "credit_note" ? Money.of(a.ttc).negate().round() : Money.of(a.ttc).round();
  const sameSupplier = (a: string, b: string | null) => {
    const [x, y] = [norm(a), norm(b)];
    return !x || !y || x.includes(y) || y.includes(x);
  };
  const suppliers = records.filter((r) => r.kind === "supplier_invoice");
  const supplierRows = suppliers.map((r) => {
    const sameNumber = (norm(r.number) ? (byNumber.get(norm(r.number)) ?? []) : []).filter((x) => !used.has(x.id));
    let a =
      sameNumber.find((x) => !!r.amount && signedTtc(x).equals(Money.of(r.amount).round())) ??
      sameNumber.find((x) => sameSupplier(x.supplier, r.thirdParty));
    if (!a && r.amount && r.date) {
      a = altair.find(
        (x) =>
          !used.has(x.id) &&
          x.kind === "invoice" &&
          Money.of(x.ttc).round().equals(Money.of(r.amount!).round()) &&
          Math.abs(Date.parse(x.date) - Date.parse(r.date!)) <= 5 * 86_400_000,
      );
    }
    if (a) used.add(a.id);
    let cmp: Comparison = "ok";
    if (!a) cmp = "missing_in_altair";
    else if (r.amount && !signedTtc(a).equals(Money.of(r.amount).round())) cmp = "amount_differs";
    else if (r.paymentStatus === "paid" && !a.paidAt && a.kind === "invoice") cmp = "paid_in_pennylane";
    return { ...r, altair: a ?? null, cmp };
  });
  const syncedFrom =
    suppliers
      .map((r) => r.date)
      .filter((d): d is string => !!d)
      .sort()[0] ?? null;
  const notInPennylane =
    settings.lastSync.supplier_invoice && !settings.lastSync.supplier_invoice.error && syncedFrom
      ? altair.filter((a) => !used.has(a.id) && a.date >= syncedFrom).sort((x, y) => y.date.localeCompare(x.date))
      : [];
  const customers = records.filter((r) => r.kind === "customer_invoice");
  const transactions = records.filter((r) => r.kind === "transaction");
  const lastSync = settings.lastSyncAt?.toISOString() ?? null;
  const total = (rows: typeof records, ok: (r: (typeof records)[number]) => boolean) =>
    rows
      .filter(ok)
      .reduce((s, r) => s.add(Money.of(r.remaining ?? r.amount ?? "0")), Money.zero())
      .toFixed();
  const fig = (key: string, label: string, kind: PennylaneKind, rows: typeof records, formula: string): Figure => {
    const ks = settings.lastSync[kind];
    const has = !!ks && !ks.error;
    return {
      key,
      label,
      value: has
        ? total(
            rows,
            (r) =>
              (r.paymentStatus === "unpaid" || r.paymentStatus === "partial") &&
              !(r.kind === "supplier_invoice" && awaitsProcessing(r.raw)),
          )
        : null,
      unit: "EUR",
      status: has ? "real_unvalidated" : "missing",
      reliability: has ? "medium" : "none",
      formula,
      sources: ["Pennylane (lecture seule)"],
      period: {
        from:
          rows
            .map((r) => r.date)
            .filter((d): d is string => !!d)
            .sort()[0] ?? today,
        to: today,
      },
      lastSyncAt: lastSync,
      computedAt: new Date().toISOString(),
      validation: "not_validated",
      evidence: [],
      warnings: has
        ? ks.truncated
          ? ["Liste incomplète : plus de 5 000 pièces, seules les premières ont été lues."]
          : []
        : [ks?.error ?? "Pennylane non synchronisé."],
      isDemo,
    };
  };
  return {
    settings,
    establishment: est.name,
    figures: {
      supplierDue: fig(
        "pennylane.supplier_due",
        "Reste à payer fournisseurs (Pennylane)",
        "supplier_invoice",
        suppliers,
        "Somme du reste à payer TTC des factures fournisseurs non payées selon Pennylane",
      ),
      customerDue: fig(
        "pennylane.customer_due",
        "Reste à encaisser clients (Pennylane)",
        "customer_invoice",
        customers,
        "Somme du reste à encaisser TTC des factures clients non payées selon Pennylane",
      ),
    },
    supplierRows,
    notInPennylane,
    customers: customers.slice(0, 50),
    transactions: transactions.slice(0, 50),
    counts: { suppliers: suppliers.length, customers: customers.length, transactions: transactions.length },
    gaps: {
      missing: supplierRows.filter((r) => r.cmp === "missing_in_altair").length,
      paid: supplierRows.filter((r) => r.cmp === "paid_in_pennylane").length,
      amount: supplierRows.filter((r) => r.cmp === "amount_differs").length,
    },
  };
}
