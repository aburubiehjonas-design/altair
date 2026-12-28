import { and, eq } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { openPennylaneToken } from "@/lib/pennylane/token";
import { type Fetcher, PennylaneError, cancelledInPennylane } from "@/lib/pennylane/client";
import { Money } from "@/lib/finance";
import { connection } from "@/lib/services/finance/pennylane-commun";
import { clearPennylaneLists } from "@/lib/services/finance/pennylane-lists";
import { isUuid, requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { isCalendarDay } from "@/lib/format/date-heure";
import {
  establishmentTarget,
  creationKey,
  createPartyOnce,
  write,
  guardedCreate,
  ATTEMPT_DONE,
} from "@/lib/services/finance/pennylane-write-commun";
import { pennylaneVatCode } from "@/lib/services/finance/pennylane-write-commandes";
import { typedNumber } from "@/lib/format/nombre-saisi";

/* ───────── Lot 4 Pennylane dans ALTAIR : ventes (factures client, lu le 17/12/2026 sur pennylane.readme.io) ───────── */

export interface NewCustomer {
  type: "company" | "individual";
  name: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  address: { address: string; postalCode: string; city: string };
}

/** Créer un client dans Pennylane (POST /customers, scope customers:all) ; rend son identifiant Pennylane. */
export async function createCustomerInPennylane(
  ctx: AccessContext,
  establishmentId: string,
  c: NewCustomer,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<string> {
  const a = c.address;
  if (!a.address.trim() || !/^\d{5}$/.test(a.postalCode.trim()) || !a.city.trim())
    throw new PennylaneError("Adresse du client incomplète.", 422);
  const body: Record<string, unknown> = {
    customer_type: c.type,
    billing_address: {
      address: a.address.trim().slice(0, 200),
      postal_code: a.postalCode.trim(),
      city: a.city.trim().slice(0, 100),
      country_alpha2: "FR",
    },
  };
  if (c.type === "company") {
    const name = c.name.trim().slice(0, 200);
    if (!name) throw new PennylaneError("Nom du client obligatoire.", 422);
    body.name = name;
  } else {
    const first = c.firstName?.trim().slice(0, 100) ?? "",
      last = c.lastName?.trim().slice(0, 100) ?? "";
    if (!first || !last) throw new PennylaneError("Prénom et nom du client obligatoires.", 422);
    body.first_name = first;
    body.last_name = last;
  }
  if (c.email?.trim()) body.emails = [c.email.trim()];
  const { token, connId } = await establishmentTarget(ctx, establishmentId, dbx);
  const key = creationKey("customer", establishmentId, body);
  return createPartyOnce(ctx, establishmentId, "pennylane.customer.create", key, dbx, async () => {
    const j = await write(connId, token, "POST", "/customers", body, dbx, fetcher);
    const id = String(j?.id ?? "");
    if (!/^\d+$/.test(id)) throw new PennylaneError("Pennylane n'a pas rendu le client.");
    clearPennylaneLists();
    await writeAudit(dbx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.customer.create",
      entityType: "establishment",
      entityId: establishmentId,
      establishmentId,
      before: null,
      after: { customer: body.name ?? `${body.first_name} ${body.last_name}`, pennylaneId: id, key },
    });
    return id;
  });
}

export interface SaleLine {
  label: string;
  quantity: string;
  unitPriceHt: string;
  vatRate: string;
}
export interface NewCustomerInvoice {
  customerId: string;
  customerName: string;
  date: string;
  deadline: string;
  label: string | null;
  lines: SaleLine[];
  /** true : brouillon (modifiable dans Pennylane) ; false : facture finalisée, numérotée. */
  draft: boolean;
}

/** Totaux HT, TVA, TTC d'une facture client, au centime, ligne par ligne (Money, jamais de flottant). */
export function saleTotals(lines: SaleLine[]) {
  let ht = Money.zero(),
    tax = Money.zero();
  for (const l of lines) {
    const lineHt = Money.of(l.unitPriceHt).mul(l.quantity).round();
    ht = ht.add(lineHt);
    tax = tax.add(lineHt.mul(l.vatRate).round());
  }
  return { ht, tax, ttc: ht.add(tax) };
}

const QTY = /^\d{1,6}([.,]\d{1,3})?$/;
const PRICE = /^\d{1,7}([.,]\d{1,2})?$/;

/** Saisie d'une facture client : dates et lignes contrôlées avant le premier envoi, création du client comprise (C19-040). */
export function checkCustomerInvoice(inv: Pick<NewCustomerInvoice, "date" | "deadline" | "lines">): SaleLine[] {
  if (!isCalendarDay(inv.date) || !isCalendarDay(inv.deadline) || inv.deadline < inv.date)
    throw new PennylaneError("Date incomplète : choisissez le jour, le mois et l'année.", 422);
  const lines = inv.lines
    .map((l) => ({
      label: l.label.trim().slice(0, 200),
      quantity: typedNumber(l.quantity, ""),
      unitPriceHt: typedNumber(l.unitPriceHt),
      vatRate: l.vatRate,
    }))
    .filter((l) => l.label || l.quantity || l.unitPriceHt);
  if (!lines.length || lines.length > 50) throw new PennylaneError("Ajoutez au moins une ligne.", 422);
  for (const l of lines) {
    if (!l.label || !l.quantity || !l.unitPriceHt || !pennylaneVatCode(l.vatRate))
      throw new PennylaneError("Ligne incomplète.", 422);
    if (!QTY.test(l.quantity)) throw new PennylaneError("Quantité illisible (ex. 2,5).", 422);
    if (!PRICE.test(l.unitPriceHt)) throw new PennylaneError("Prix illisible (ex. 1 250,50).", 422);
    if (Money.of(l.quantity).isZero()) throw new PennylaneError("Ligne incomplète.", 422);
  }
  return lines;
}

/** Facturer un client depuis ALTAIR (POST /customer_invoices) : brouillon ou facture finalisée, lignes libres. */
export async function createCustomerInvoiceInPennylane(
  ctx: AccessContext,
  establishmentId: string,
  inv: NewCustomerInvoice,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<string> {
  if (!/^\d+$/.test(inv.customerId)) throw new PennylaneError("Client inconnu.", 422);
  const lines = checkCustomerInvoice(inv);
  const t = saleTotals(lines);
  const body: Record<string, unknown> = {
    date: inv.date,
    deadline: inv.deadline,
    customer_id: Number(inv.customerId),
    draft: inv.draft,
    invoice_lines: lines.map((l) => ({
      label: l.label,
      quantity: Number(l.quantity),
      raw_currency_unit_price: l.unitPriceHt,
      unit: "piece",
      vat_rate: pennylaneVatCode(l.vatRate),
    })),
  };
  if (inv.label?.trim()) body.label = inv.label.trim().slice(0, 2000);
  const { token, connId } = await establishmentTarget(ctx, establishmentId, dbx);
  const key = creationKey("customer_invoice", establishmentId, body);
  const { j, id } = await guardedCreate(ctx, establishmentId, "customer_invoice", key, dbx, async () => {
    const j = (await write(connId, token, "POST", "/customer_invoices", body, dbx, fetcher)) as Record<
      string,
      unknown
    > | null;
    const id = String(j?.id ?? "");
    if (!/^\d+$/.test(id)) throw new PennylaneError("Pennylane n'a pas rendu la facture.");
    return { j, id };
  });
  // FI-16 (v0.600) : Pennylane peut arrondir la TVA sur le total : ses montants rendus font foi dès la création.
  const amt = (v: unknown, fallback: Money) =>
    typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? Money.of(v) : fallback;
  const ttc = amt(j?.currency_amount, t.ttc);
  const tax = amt(j?.currency_tax, t.tax);
  const R = schema.pennylaneRecords;
  const row = await dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(R)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        kind: "customer_invoice",
        externalId: id,
        number: typeof j?.invoice_number === "string" ? j.invoice_number : null,
        label: inv.label?.trim() || null,
        thirdParty: inv.customerName.slice(0, 150),
        date: inv.date,
        dueDate: inv.deadline,
        amount: ttc.toFixed(),
        remaining: inv.draft ? null : ttc.toFixed(),
        paymentStatus: inv.draft ? "unknown" : "unpaid",
        currency: "EUR",
        tax: tax.toFixed(),
        raw: { ...(j ?? {}), draft: inv.draft, customer: { id: Number(inv.customerId) }, altair_created: true },
      })
      .onConflictDoNothing()
      .returning({ id: R.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.customer_invoice.create",
      entityType: "pennylane_record",
      entityId: row?.id ?? null,
      establishmentId,
      before: null,
      after: { customer: inv.customerName, ttc: ttc.toFixed(), draft: inv.draft, pennylaneId: id },
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: ATTEMPT_DONE,
      entityType: "pennylane_record",
      entityId: row?.id ?? null,
      establishmentId,
      before: null,
      after: { key, kind: "customer_invoice", pennylaneId: id },
    });
    return row;
  });
  return row?.id ?? id;
}

/** Facture client de l'organisation, établissement contrôlé, jeton déchiffré. */
async function saleTarget(ctx: AccessContext, recordId: string, dbx: DB) {
  assertPermission(ctx, "pennylane.write");
  if (!isUuid(recordId)) throw new PennylaneError("Facture client introuvable.", null, "introuvable");
  const R = schema.pennylaneRecords;
  const [r] = await dbx
    .select()
    .from(R)
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, recordId), eq(R.kind, "customer_invoice")));
  if (!r) throw new PennylaneError("Facture client introuvable.", null, "introuvable");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (!/^\d+$/.test(r.externalId)) throw new PennylaneError("Cette facture n'a pas d'identifiant Pennylane.");
  const c = await connection(ctx, r.establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled")
    throw new PennylaneError("Pennylane n'est pas connecté pour cet établissement.");
  return { r, token: openPennylaneToken(c.secretEnc), connId: c.id };
}

export type SaleAction = "finalize" | "send" | "paid";

/**
 * Geste sur une facture client : finaliser (PUT …/finalize), envoyer par e-mail au client (POST …/send_by_email,
 * adresses du client dans Pennylane ; refusé si déjà envoyée), marquer payée (PUT …/mark_as_paid).
 */
export async function customerInvoiceAction(
  ctx: AccessContext,
  recordId: string,
  action: SaleAction,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  const { r, token, connId } = await saleTarget(ctx, recordId, dbx);
  const raw = r.raw as Record<string, unknown>;
  const R = schema.pennylaneRecords;
  // Annulée ou supprimée dans Pennylane : ni envoyée au client, ni marquée payée (C19-188).
  if (cancelledInPennylane(raw)) throw new PennylaneError("Facture annulée dans Pennylane.", 422);
  const base = `/customer_invoices/${r.externalId}`;
  let patch: Partial<typeof R.$inferInsert> = {};
  if (action === "finalize") {
    if (raw.draft !== true && raw.status !== "draft") throw new PennylaneError("Facture déjà finalisée.", 422);
    const j = (await write(connId, token, "PUT", `${base}/finalize`, null, dbx, fetcher)) as Record<
      string,
      unknown
    > | null;
    patch = {
      number: typeof j?.invoice_number === "string" ? j.invoice_number : r.number,
      paymentStatus: "unpaid",
      remaining: r.amount,
      raw: { ...raw, ...(j ?? {}), draft: false, status: "upcoming" },
    };
  } else if (action === "send") {
    if (raw.draft === true || raw.status === "draft") throw new PennylaneError("Finalisez la facture avant.", 422);
    if (raw.email_status === "sent" || raw.email_status === "opened")
      throw new PennylaneError("Facture déjà envoyée.", 422);
    await write(connId, token, "POST", `${base}/send_by_email`, {}, dbx, fetcher);
    patch = { raw: { ...raw, email_status: "sent" } };
  } else {
    if (raw.draft === true || raw.status === "draft") throw new PennylaneError("Finalisez la facture avant.", 422);
    await write(connId, token, "PUT", `${base}/mark_as_paid`, null, dbx, fetcher);
    patch = { paymentStatus: "paid", remaining: "0.0000", raw: { ...raw, paid: true, status: "paid" } };
  }
  await dbx.transaction(async (tx) => {
    await tx
      .update(R)
      .set(patch)
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: `pennylane.customer_invoice.${action}`,
      entityType: "pennylane_record",
      entityId: r.id,
      establishmentId: r.establishmentId,
      before: { status: raw.status ?? null, paymentStatus: r.paymentStatus },
      after: { number: patch.number ?? r.number, customer: r.thirdParty },
    });
  });
}
