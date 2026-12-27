import { isPublicHost, pinnedGet } from "@/lib/purchasing/supplier-logo-fetch";
import { and, eq, isNull, gte, sql, desc, inArray, lt, or, asc } from "drizzle-orm";
import { type DB, schema } from "@/lib/db/pool";
import { jsonSur } from "@/lib/db/json-sur";
import {
  type Fetcher,
  pennylaneList,
  mapLines,
  PennylaneError,
  safeFileUrl,
  parseThirdPartyName,
  pennylaneGet,
  PENNYLANE_KINDS,
  mapRecord,
  type PennylaneRecord,
} from "@/lib/pennylane/client";
import { addDays } from "@/lib/reservations/rules";
import { parseCategoryLinks } from "@/lib/pennylane/categories";
import { INVOICE_FILE_MAX_BYTES, linesHaveQuantities, readInvoiceFile } from "@/lib/pennylane/invoice-file";
import { raisonLisible } from "@/lib/errors";
import { type LineSync, type Connection, siTenue } from "@/lib/services/finance/pennylane-commun";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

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
export async function syncInvoiceLines(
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
    // Les liens Pennylane peuvent rediriger vers un stockage : chaque saut est revérifié (3 au plus), et la connexion se fait
    // sur l'adresse vérifiée : un DNS qui changerait de réponse entre les deux ne mène pas au réseau du serveur (C13-194).
    let next: string | null = url;
    let r: Response | null = null;
    for (let hop = 0; hop < 4 && next; hop++) {
      if (!safeFileUrl(next) || !(await isPublicHost(new URL(next).hostname))) return null;
      r = await pinnedGet(next, {
        signal: AbortSignal.timeout(20_000),
        headers: { "User-Agent": "ALTAIR", Accept: "*/*", "Accept-Encoding": "identity" },
      });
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
  return enregistrerPdf(doc);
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
export async function syncInvoiceCategories(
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
    const json = jsonSur(map);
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
export async function recheckUnlisted(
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
export async function upsertRecords(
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
