/**
 * Facture électronique des abonnements : chaque facture est déposée dans le Pennylane de l'éditeur, convertie en Factur-X, puis
 * transmise par Pennylane, plateforme agréée par l'État, à la plateforme du membre.
 *
 * Obligatoire pour une PME à l'émission le 01/09/2027 (impots.gouv.fr, lu le 22/12/2026) ; possible dès maintenant. Sans clé
 * Pennylane dans Admin › Abonnements › Réglages, rien ne part : le membre garde sa facture PDF.
 *
 * API relue le 22/12/2026 (pennylane.readme.io) : POST /company_customers, PUT /company_customers/{id},
 * POST /file_attachments, POST /customer_invoices/import (`convert_to_e_invoice`), POST /customer_invoices/{id}/send_to_pa,
 * GET /customer_invoices/{id} (`e_invoicing.status`). Droits de la clé : customers:all, customer_invoices:all,
 * file_attachments:all. Pennylane ne repère pas les doublons : chaque facture porte son numéro (`external_reference`),
 * recherché avant tout dépôt.
 */
import { offerShown } from "@/lib/billing/switch";
import { and, asc, eq, isNotNull, isNull, lte, ne, notInArray, or } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { DomainError } from "@/lib/errors";
import { Money } from "@/lib/finance/money";
import { LEGAL_NOTICES } from "@/lib/billing/documents";
import {
  PennylaneError,
  pennylaneGet,
  pennylaneList,
  pennylaneUpload,
  pennylaneWrite,
  type Fetcher,
} from "@/lib/pennylane/client";
import { writeAudit } from "@/lib/services/core/audit";
import { raiseAlert, withAccount } from "./accounts";
import type { Invoice } from "./invoices";
import { pdfOfInvoice } from "./invoice-pdf";
import { creditor, pennylaneToken } from "./settings";

const I = schema.billingInvoices;
const [HOUR, DAY] = [3_600_000, 86_400_000];
/** Statuts définitifs de la plateforme agréée : plus rien à relire. */
const FINAL = ["approved", "collected", "refused", "rejected"];
const FAILED = ["refused", "rejected"];
export const einvoiceFailed = (status: string | null) => !!status && FAILED.includes(status);
/** Essais avant de prévenir le fondateur ; les essais continuent ensuite, une fois par jour. */
const ALERT_AFTER = 5;

const euros = (cents: number) => Money.fromMinor(cents).toFixed();
const customerRef = (i: Invoice) => `altair-${i.buyer.siren}`;

const customerBody = ({ buyer: b, ...i }: Invoice) => ({
  name: b.name,
  reg_no: b.siren,
  ...(b.vatNumber ? { vat_number: b.vatNumber } : {}),
  emails: [b.email],
  billing_address: { address: b.address, postal_code: b.postalCode, city: b.city, country_alpha2: "FR" },
  payment_conditions: "upon_receipt",
  external_reference: customerRef({ ...i, buyer: b }),
});

/**
 * Corps du dépôt, avec les montants exacts de la facture. Une seule ligne : la remise de groupe serait une ligne négative,
 * refusée par la norme ; le libellé reprend le détail.
 */
export function importBody(i: Invoice, customerId: number, fileId: number) {
  const amounts = { currency_amount: euros(i.ttcCents), currency_tax: euros(i.vatCents) };
  return {
    file_attachment_id: fileId,
    customer_id: customerId,
    date: i.issuedOn,
    deadline: i.dueOn,
    invoice_number: i.number,
    external_reference: i.number,
    sale_type: "services",
    currency: "EUR",
    currency_amount_before_tax: euros(i.htCents),
    ...amounts,
    convert_to_e_invoice: true,
    legal_notices: LEGAL_NOTICES,
    invoice_lines: [
      {
        label: i.lines
          .map((l) => l.label)
          .join(" ; ")
          .slice(0, 250),
        quantity: 1,
        unit: "piece",
        substance: "services",
        raw_currency_unit_price: euros(i.htCents),
        vat_rate: "FR_200",
        ...amounts,
      },
    ],
  };
}

const idOf = (j: Record<string, unknown> | null | undefined): number | null => {
  const id = Number(j?.id);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};
const need = (id: number | null): number => {
  if (id === null) throw new PennylaneError("Pennylane n'a pas rendu d'identifiant.");
  return id;
};

type Net = { token: string; pennylane?: Fetcher };

/** Fiche du membre dans Pennylane, retrouvée par son SIREN et tenue à jour avant chaque facture. */
async function ensureCustomer(i: Invoice, net: Net): Promise<number> {
  const body = customerBody(i);
  const { items } = await pennylaneList(net.token, "/customers", net.pennylane);
  const id = idOf(items.find((c) => c.external_reference === body.external_reference));
  if (id === null)
    return need(idOf(await pennylaneWrite(net.token, "POST", "/company_customers", body, net.pennylane)));
  await pennylaneWrite(net.token, "PUT", `/company_customers/${id}`, body, net.pennylane);
  return id;
}

async function deposit(dbx: DB, i: Invoice, net: Net): Promise<number> {
  const filter = JSON.stringify([{ field: "external_reference", operator: "eq", value: i.number }]);
  const { items } = await pennylaneList(net.token, "/customer_invoices", net.pennylane, { filter });
  // Le filtre est revérifié ici : la facture d'un autre membre ne doit jamais être prise pour celle-ci.
  const already = idOf(items.find((x) => x.external_reference === i.number));
  if (already !== null) return already;
  const customer = await ensureCustomer(i, net);
  const M = schema.billingMandates;
  const [m] = i.mandateId ? await dbx.select().from(M).where(eq(M.id, i.mandateId)) : [];
  const pdf = await pdfOfInvoice(i, m ?? null, await creditor(dbx));
  const file = await pennylaneUpload(net.token, pdf, `${i.number}.pdf`, net.pennylane);
  const body = importBody(i, customer, file);
  return need(idOf(await pennylaneWrite(net.token, "POST", "/customer_invoices/import", body, net.pennylane)));
}

const platformStatus = z.object({ status: z.string(), reason: z.unknown().optional() }).nullish();
async function readStatus(id: number, net: Net) {
  const j = (await pennylaneGet(net.token, `/customer_invoices/${id}`, {}, net.pennylane)) as Record<string, unknown>;
  const s = platformStatus.safeParse(j?.e_invoicing);
  if (!s.success || !s.data) return null;
  return { status: s.data.status, reason: typeof s.data.reason === "string" ? s.data.reason : null };
}

type Step = Partial<typeof I.$inferInsert>;
/** Une étape de plus pour cette facture. Chaque étape est enregistrée avant la suivante : reprise sans jamais redéposer. */
async function step(dbx: DB, i: Invoice, net: Net, now: Date): Promise<Step & { reason?: string | null }> {
  if (i.pennylaneId === null)
    // La conversion se fait en arrière-plan chez Pennylane : l'envoi attend le passage suivant.
    return { pennylaneId: await deposit(dbx, i, net), einvoiceNextAt: new Date(now.getTime() + 5 * 60_000) };
  const seen = await readStatus(i.pennylaneId, net);
  if (!seen) {
    await pennylaneWrite(net.token, "POST", `/customer_invoices/${i.pennylaneId}/send_to_pa`, null, net.pennylane);
    return { einvoiceStatus: "submitted", einvoiceSentAt: now, einvoiceNextAt: new Date(now.getTime() + HOUR) };
  }
  return {
    einvoiceStatus: seen.status,
    reason: seen.reason,
    einvoiceSentAt: i.einvoiceSentAt ?? now,
    einvoiceNextAt: new Date(now.getTime() + DAY),
  };
}

const warn = (i: Invoice, text: string, dbx: DB) =>
  withAccount(i.accountRef, dbx, (tx, a) => raiseAlert(tx, a.organizationId, text));

/** Facture réservée le temps des appels à Pennylane : un autre passage au même moment la laisse, une panne la rend. */
const LEASE_MS = 15 * 60_000;
const claim = async (id: string, now: Date, dbx: DB): Promise<Invoice | null> => {
  const [i] = await dbx
    .update(I)
    .set({ einvoiceNextAt: new Date(now.getTime() + LEASE_MS) })
    .where(and(eq(I.id, id), lte(I.einvoiceNextAt, now), or(ne(I.status, "annulee"), isNotNull(I.pennylaneId))))
    .returning();
  return i ?? null;
};

async function advance(id: string, net: Net, now: Date, dbx: DB): Promise<"envoyee" | "echec" | null> {
  const i = await claim(id, now, dbx);
  if (!i) return null;
  // Hors de toute transaction : une réponse lente de Pennylane ne bloque ni la base, ni le compte du membre.
  let set: Step, reason: string | null;
  try {
    const { reason: why, ...next } = await step(dbx, i, net, now);
    reason = why ?? null;
    set = { einvoiceAttempts: 0, einvoiceError: null, ...next };
  } catch (e) {
    const attempts = i.einvoiceAttempts + 1;
    const wait = Math.min(DAY, 5 * 60_000 * 4 ** Math.min(attempts, 6));
    if (!(e instanceof DomainError)) console.error("[facture électronique]", id, e);
    reason = null;
    set = {
      einvoiceAttempts: attempts,
      einvoiceError: e instanceof DomainError ? e.message : "Erreur inattendue.",
      einvoiceNextAt: new Date(now.getTime() + wait),
    };
  }
  const [saved] = await dbx.transaction(async (tx) => {
    const after = await tx.update(I).set(set).where(eq(I.id, id)).returning({ status: I.status });
    if (set.einvoiceStatus && set.einvoiceStatus !== i.einvoiceStatus)
      await writeAudit(tx, {
        organizationId: i.organizationId,
        userId: null,
        action: "billing.einvoice",
        entityType: "billing_invoice",
        entityId: i.id,
        before: { status: i.einvoiceStatus },
        after: { number: i.number, status: set.einvoiceStatus },
      });
    return after;
  });
  // Annulée pendant le dépôt : l'avoir n'a pas pu être signalé au moment de l'annulation.
  if (saved?.status === "annulee" && i.status !== "annulee" && i.pennylaneId === null && set.pennylaneId)
    await warn(
      i,
      `Facture ${i.number} annulée pendant son dépôt dans Pennylane : faites aussi l'avoir dans Pennylane.`,
      dbx,
    );
  if (set.einvoiceError && set.einvoiceAttempts === ALERT_AFTER)
    await warn(i, `Facture ${i.number} pas encore transmise en facture électronique : ${set.einvoiceError}`, dbx);
  if (set.einvoiceStatus && einvoiceFailed(set.einvoiceStatus) && set.einvoiceStatus !== i.einvoiceStatus)
    await warn(
      i,
      `Facture électronique ${i.number} refusée${reason ? ` (${reason})` : ""} : à corriger dans Pennylane.`,
      dbx,
    );
  return set.einvoiceError ? "echec" : set.einvoiceSentAt && !i.einvoiceSentAt ? "envoyee" : null;
}

/** Planificateur : transmet les factures, puis suit leur statut jusqu'à la réponse définitive. */
export async function runEinvoices(
  now = new Date(),
  dbx: DB = defaultDb,
  io: { pennylane?: Fetcher } = {},
): Promise<{ sent: number; failed: number }> {
  const r = { sent: 0, failed: 0 };
  if (!offerShown()) return r;
  return withoutTenant(async () => {
    const token = await pennylaneToken(dbx);
    if (!token) return r;
    const due = await dbx
      .select({ id: I.id })
      .from(I)
      .where(
        and(
          eq(I.kind, "facture"),
          lte(I.einvoiceNextAt, now),
          or(isNull(I.einvoiceStatus), notInArray(I.einvoiceStatus, FINAL)),
          // Annulée avant tout dépôt : rien à transmettre.
          or(ne(I.status, "annulee"), isNotNull(I.pennylaneId)),
        ),
      )
      .orderBy(asc(I.number))
      .limit(20);
    for (const { id } of due) {
      const done = await advance(id, { token, ...io }, now, dbx);
      if (done === "envoyee") r.sent++;
      if (done === "echec") r.failed++;
    }
    return r;
  });
}
