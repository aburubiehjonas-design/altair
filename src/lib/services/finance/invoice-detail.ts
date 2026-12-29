/**
 * Une facture fournisseur Pennylane vue en grand dans ALTAIR (v0.540, demande de Jonas du 17/12/2026 : « voir directement
 * les factures, zoomer, changer, comme sur Pennylane ») : fiche, fichier de la facture, commande reliée, paiements
 * bancaires candidats au rapprochement. Lecture seule ici ; les gestes passent par `pennylane-write.ts`.
 */
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { openPennylaneToken } from "@/lib/pennylane/token";
import { Money, addDays } from "@/lib/finance";
import { PennylaneError, cancelledInPennylane, pennylaneGet, safeFileUrl, type Fetcher } from "@/lib/pennylane/client";
import { requireEstablishment } from "@/lib/services/core/scope";
import { connection } from "@/lib/services/finance/pennylane-commun";
import { defaultFileFetcher, type FileFetcher } from "@/lib/services/finance/pennylane-synchro";
import { isCreditNote } from "@/lib/pennylane/categories";
import { invoiceBoard, type InvoiceRow } from "@/lib/services/finance/invoice-board";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { orderPdf } from "@/lib/services/purchasing/orders-envoi";
import { parisDate } from "@/lib/team/clock";
import type { OrderForPennylane } from "@/lib/services/finance/pennylane-write-commandes";

/** Fenêtre des paiements proposés : 10 jours avant la facture, 90 jours après. */
export const MATCH_WINDOW = { before: 10, after: 90 } as const;

async function record(ctx: AccessContext, recordId: string, dbx: DB) {
  assertPermission(ctx, "finance.view");
  if (!/^[0-9a-f-]{36}$/i.test(recordId)) return null;
  const R = schema.pennylaneRecords;
  const [r] = await dbx
    .select()
    .from(R)
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, recordId), eq(R.kind, "supplier_invoice")));
  if (!r) return null;
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

export interface MatchCandidate {
  id: string;
  date: string | null;
  label: string | null;
  amount: string;
  /** Même montant au centime que la facture. */
  exact: boolean;
}

export async function invoiceDetail(ctx: AccessContext, recordId: string, dbx: DB = defaultDb) {
  const r = await record(ctx, recordId, dbx);
  if (!r) return null;
  const raw = r.raw as Record<string, unknown>;
  // Commande reliée : même calcul que la liste des factures, sur une période autour de la facture.
  let row: InvoiceRow | null = null;
  if (r.date && hasPermission(ctx, "purchases.view")) {
    const board = await invoiceBoard(
      ctx,
      [r.establishmentId],
      { from: addDays(r.date, -1), to: addDays(r.date, 1) },
      dbx,
    );
    row = board.rows.find((x) => x.id === r.id) ?? null;
  }
  // Paiements bancaires lus dans Pennylane : sorties du même établissement, autour de la date, montant proche.
  const R = schema.pennylaneRecords;
  const matched = new Set(
    Array.isArray(raw.altair_matched_transactions) ? (raw.altair_matched_transactions as unknown[]).map(String) : [],
  );
  let candidates: MatchCandidate[] = [];
  if (r.amount && r.date && !cancelledInPennylane(raw)) {
    const abs = (m: Money) => (m.isNegative() ? m.negate() : m);
    const due = abs(Money.of(r.amount));
    const credit = isCreditNote(raw, r.amount);
    const from = addDays(r.date, -MATCH_WINDOW.before),
      to = addDays(r.date, MATCH_WINDOW.after);
    const txs = await dbx
      .select({ id: R.id, externalId: R.externalId, date: R.date, label: R.label, amount: R.amount })
      .from(R)
      .where(
        and(
          eq(R.organizationId, ctx.organizationId),
          eq(R.establishmentId, r.establishmentId),
          eq(R.kind, "transaction"),
          gte(R.date, from),
          lte(R.date, to),
          // Paiement déjà entièrement couvert par une autre facture : ne plus le proposer (C19-045).
          sql`coalesce(${R.raw}->>'outstanding_balance', '') !~ '^-?0+([.]0+)?$'`,
        ),
      );
    candidates = txs
      // Une facture se paie par une sortie, un avoir par une entrée : l'achat du même montant était proposé (C19-204).
      .filter((t) => t.amount && Money.of(t.amount).isNegative() !== credit)
      .filter((t) => !matched.has(t.externalId))
      .map((t) => {
        const a = abs(Money.of(t.amount!));
        return { t, a, gap: abs(a.sub(due)) };
      })
      // Montant à 2 % près (escompte, arrondi), le plus proche d'abord.
      .filter((x) => x.gap.compare(due.mul("0.02")) <= 0)
      .sort((x, y) => x.gap.compare(y.gap) || (x.t.date! < y.t.date! ? -1 : 1))
      .slice(0, 5)
      .map((x) => ({ id: x.t.id, date: x.t.date, label: x.t.label, amount: x.a.toFixed(), exact: x.gap.isZero() }));
  }
  const matchedRows = matched.size
    ? await dbx
        .select({ externalId: R.externalId, date: R.date, label: R.label, amount: R.amount })
        .from(R)
        .where(
          and(
            eq(R.organizationId, ctx.organizationId),
            eq(R.establishmentId, r.establishmentId),
            eq(R.kind, "transaction"),
            inArray(R.externalId, [...matched]),
          ),
        )
    : [];
  return {
    record: r,
    /** Annulée ou retirée dans Pennylane : plus aucun geste, sauf défaire un ancien rapprochement (C19-202). */
    cancelled: cancelledInPennylane(raw),
    row,
    deadline: r.dueDate,
    rawPaymentStatus: typeof raw.payment_status === "string" ? raw.payment_status : null,
    reconciled: raw.reconciled === true || matched.size > 0,
    candidates,
    matched: matchedRows,
    purchaseRequestId: typeof raw.altair_purchase_request_id === "string" ? raw.altair_purchase_request_id : null,
    hasFile: typeof raw.public_file_url === "string" || typeof raw.filename === "string",
    accountingStatus: typeof raw.accounting_status === "string" ? raw.accounting_status : null,
    categories: Array.isArray(r.categories)
      ? (r.categories as { id?: unknown; label?: unknown }[])
          .map((c) => ({ id: c.id == null ? null : String(c.id), label: typeof c.label === "string" ? c.label : "" }))
          .filter((c) => c.label)
      : [],
  };
}
/** Établissement de la facture (contrôlé), pour lire les listes Pennylane de cet établissement. */
export async function getInvoiceEstablishment(ctx: AccessContext, recordId: string, dbx: DB = defaultDb) {
  return (await record(ctx, recordId, dbx))?.establishmentId ?? null;
}

/**
 * Fichier de la facture (PDF ou image) : le lien Pennylane ne vit que 30 minutes, donc la facture est relue juste avant
 * (GET /supplier_invoices/{id}) et le fichier est servi par ALTAIR (jamais d'adresse Pennylane dans la page).
 */
export async function invoiceFile(
  ctx: AccessContext,
  recordId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
  fileFetcher: FileFetcher = defaultFileFetcher(),
): Promise<{ bytes: Uint8Array; type: string; fileName: string } | null> {
  const r = await record(ctx, recordId, dbx);
  if (!r || !/^\d+$/.test(r.externalId)) return null;
  const c = await connection(ctx, r.establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled") throw new PennylaneError("Pennylane n'est pas connecté.");
  const fresh = (await pennylaneGet(
    openPennylaneToken(c.secretEnc),
    `/supplier_invoices/${r.externalId}`,
    {},
    fetcher,
  )) as Record<string, unknown>;
  const url = typeof fresh?.public_file_url === "string" ? fresh.public_file_url : null;
  if (!url || !safeFileUrl(url)) return null;
  const bytes = await fileFetcher(url);
  if (!bytes || bytes.length < 8) return null;
  const type = sniff(bytes);
  if (!type) return null;
  const base = (typeof fresh.filename === "string" && fresh.filename) || `facture-${r.number ?? r.externalId}`;
  return { bytes, type, fileName: base.replace(/[^\w.\- ]+/g, "_").slice(0, 120) };
}

/** Type réel du fichier, d'après ses premiers octets : PDF, PNG ou JPEG seulement. */
export function sniff(b: Uint8Array): string | null {
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return "application/pdf";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null;
}

/** Commande ALTAIR prête à devenir une demande d'achat Pennylane (bon PDF, adresse de livraison, lignes). */
export async function orderForPennylane(
  ctx: AccessContext,
  orderId: string,
  orgName: string,
  dbx: DB = defaultDb,
): Promise<OrderForPennylane> {
  const data = await getOrder(ctx, orderId, dbx);
  const pdf = await orderPdf(ctx, orderId, orgName, dbx);
  if (!data || !pdf) throw new PennylaneError("Commande introuvable.", 404, "introuvable");
  const E = schema.establishments;
  const [est] = await dbx
    .select({ addressLine: E.addressLine, postalCode: E.postalCode, city: E.city })
    .from(E)
    .where(and(eq(E.organizationId, ctx.organizationId), eq(E.id, data.order.establishmentId)));
  if (!est?.addressLine || !est.postalCode || !est.city)
    throw new PennylaneError(
      "Adresse de l'établissement incomplète : complétez-la dans Réglages › Mes restaurants.",
      422,
    );
  const o = data.order;
  return {
    orderId,
    number: o.number ?? orderId.slice(0, 8),
    orderedOn: parisDate(o.orderedAt ?? o.createdAt),
    expectedOn: o.expectedDate ?? null,
    pdf,
    address: { address: est.addressLine, postalCode: est.postalCode, city: est.city },
    lines: data.lines.map((l) => ({
      name: l.name,
      quantity: l.line.quantity,
      unit: l.unit,
      unitPriceHt: l.line.unitPriceHt,
      lineHt: l.line.lineHt,
      vatRate: l.vatRate,
    })),
  };
}
