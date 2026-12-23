/**
 * Facture électronique des abonnements : chaque facture émise par Stripe est déposée dans le Pennylane d'AJM, convertie en
 * Factur-X, puis transmise par Pennylane, plateforme agréée par l'État, à la plateforme du membre.
 *
 * Obligatoire pour une PME à l'émission le 01/09/2027 (impots.gouv.fr, lu le 22/12/2026) ; possible dès maintenant. Sans
 * `PENNYLANE_BILLING_TOKEN` sur le serveur, rien ne part : le membre garde sa facture PDF.
 *
 * API relue le 22/12/2026 (pennylane.readme.io) : POST /company_customers, PUT /company_customers/{id},
 * POST /file_attachments, POST /customer_invoices/import (`convert_to_e_invoice`), POST /customer_invoices/{id}/send_to_pa,
 * GET /customer_invoices/{id} (`e_invoicing.status`). Droits du jeton : customers:all, customer_invoices:all,
 * file_attachments:all. Pennylane ne repère pas les doublons : chaque facture porte sa référence Stripe
 * (`external_reference`), recherchée avant tout dépôt.
 */
import { and, asc, desc, eq, isNotNull, isNull, lte, notInArray, or } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { DomainError } from "@/lib/errors";
import { Money } from "@/lib/finance/money";
import { toDecimal } from "@/lib/finance";
import { VAT_PERCENT } from "@/lib/billing/pricing";
import { isValidSiren } from "@/lib/structure/identifiers";
import { paymentReady, stripeRequest } from "@/lib/billing/stripe-client";
import {
  PennylaneError,
  pennylaneGet,
  pennylaneList,
  pennylaneUpload,
  pennylaneWrite,
  type Fetcher,
} from "@/lib/pennylane/client";
import { writeAudit } from "@/lib/services/core/audit";
import { LEGAL_NOTICES, type Invoice, type List } from "./stripe-objects";
import { raiseAlert, withAccount, type Tx } from "./subscription-sync";

const E = schema.billingEinvoices;
type Row = typeof E.$inferSelect;
const [HOUR, DAY] = [3_600_000, 86_400_000];

export const einvoiceToken = (env: Record<string, string | undefined> = process.env): string | null =>
  env.PENNYLANE_BILLING_TOKEN?.trim() || null;

/** Facture à transmettre, lue chez Stripe. */
type FullInvoice = Invoice & {
  currency: string;
  customer: string;
  customer_name: string | null;
  customer_email: string | null;
  customer_address: {
    line1: string | null;
    line2: string | null;
    postal_code: string | null;
    city: string | null;
    country: string | null;
  } | null;
  customer_tax_ids: { type: string; value: string | null }[] | null;
  custom_fields: { name: string; value: string }[] | null;
  total_excluding_tax: number | null;
  post_payment_credit_notes_amount: number;
  status_transitions: { finalized_at: number | null };
  lines: List<{ description: string | null; quantity: number | null; amount: number }>;
};

/** Une facture n'est transmise qu'une fois sûre : payée, ou émise depuis deux jours (un premier débit refusé l'annule avant). */
const SURE_AFTER = 2 * DAY;
/** Factures relues chez Stripe à chaque passage : au-delà, plus aucune ne peut manquer. */
const LOOK_BACK = 40 * DAY;
const READ_EVERY = HOUR;
/** Statuts définitifs de la plateforme agréée : plus rien à relire. */
const FINAL = ["approved", "collected", "refused", "rejected"];
const FAILED = ["refused", "rejected"];
/** Essais avant de prévenir le fondateur ; les essais continuent ensuite, une fois par jour. */
const ALERT_AFTER = 5;

class NotSendable extends DomainError {}

const iso = (seconds: number) => new Date(seconds * 1000).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const euros = (cents: number) => Money.fromMinor(cents).toFixed();

/** SIREN du membre : écrit sur la facture, sinon tiré de son numéro de TVA. */
function sirenOf(i: FullInvoice): string | null {
  const field = i.custom_fields?.find((f) => f.name === "SIREN")?.value;
  const vat = i.customer_tax_ids?.find((t) => t.type === "eu_vat" && t.value?.startsWith("FR"))?.value?.slice(4);
  return [field, vat].map((v) => v?.replace(/\s/g, "")).find((v) => isValidSiren(v)) ?? null;
}

function customerBody(i: FullInvoice) {
  const siren = sirenOf(i);
  const a = i.customer_address;
  const vat = i.customer_tax_ids?.find((t) => t.type === "eu_vat")?.value;
  if (!siren) throw new NotSendable("Le SIREN du membre manque sur la facture.");
  if (!i.customer_name || !a?.line1 || !a.postal_code || !a.city)
    throw new NotSendable("L'adresse de facturation du membre est incomplète dans Stripe.");
  return {
    name: i.customer_name,
    reg_no: siren,
    ...(vat ? { vat_number: vat } : {}),
    emails: i.customer_email ? [i.customer_email] : [],
    billing_address: {
      address: [a.line1, a.line2].filter(Boolean).join(", "),
      postal_code: a.postal_code,
      city: a.city,
      country_alpha2: a.country ?? "FR",
    },
    payment_conditions: "upon_receipt",
    external_reference: `altair-${i.customer}`,
  };
}

/** Corps du dépôt. Montants repris de Stripe, jamais recalculés : la facture électronique doit égaler le PDF. */
export function importBody(i: FullInvoice, customerId: number, fileId: number) {
  const ht = i.total_excluding_tax;
  if (i.currency !== "eur" || ht === null || !i.number) throw new NotSendable("Facture Stripe illisible.");
  const tax = i.total - ht;
  // Écart d'arrondi d'un centime toléré ; au-delà, la TVA de Stripe n'est pas la nôtre et rien ne doit partir.
  const expected = Money.fromMinor(ht).mul(toDecimal(VAT_PERCENT)).div(toDecimal(100)).round();
  const gap = expected.sub(Money.fromMinor(tax)).toMinor();
  if (gap > 1n || gap < -1n) throw new NotSendable(`La TVA de la facture n'est pas de ${VAT_PERCENT} %.`);
  // Remise et changement en cours de mois donnent chez Stripe des lignes négatives, refusées par la norme : une seule ligne
  // au montant exact, dont le libellé reprend le détail.
  const [only] = i.lines.data;
  const quantity = i.lines.data.length === 1 && only?.quantity && ht % only.quantity === 0 ? only.quantity : 1;
  const place = i.custom_fields?.find((f) => f.name === "Établissement")?.value;
  const detail = i.lines.data
    .map((l) => l.description)
    .filter(Boolean)
    .join(" ; ");
  const [day, amounts] = [
    iso(i.status_transitions.finalized_at ?? i.created),
    { currency_amount: euros(i.total), currency_tax: euros(tax) },
  ];
  return {
    file_attachment_id: fileId,
    customer_id: customerId,
    date: day,
    deadline: day,
    invoice_number: i.number,
    external_reference: i.id,
    sale_type: "services",
    currency: "EUR",
    currency_amount_before_tax: euros(ht),
    ...amounts,
    convert_to_e_invoice: true,
    legal_notices: LEGAL_NOTICES,
    invoice_lines: [
      {
        label: `Abonnement ALTAIR${place ? `, ${place}` : ""}${detail ? ` : ${detail}` : ""}`.slice(0, 250),
        quantity,
        unit: "piece",
        substance: "services",
        raw_currency_unit_price: euros(ht / quantity),
        vat_rate: "FR_200",
        ...amounts,
      },
    ],
  };
}

async function readPdf(url: string | null, fetcher: typeof fetch): Promise<Uint8Array> {
  if (!url || !/^https:\/\/([a-z]+\.)?stripe\.com\//.test(url)) throw new NotSendable("Le PDF de la facture manque.");
  const r = await fetcher(url, { signal: AbortSignal.timeout(20_000), cache: "no-store" });
  const bytes = r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  if (!bytes || bytes.length > 10_000_000 || new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-")
    throw new DomainError("Le PDF de la facture n'a pas pu être lu chez Stripe.");
  return bytes;
}

const idOf = (j: Record<string, unknown> | null | undefined): number | null => {
  const id = Number(j?.id);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};
const need = (id: number | null): number => {
  if (id === null) throw new PennylaneError("Pennylane n'a pas rendu d'identifiant.");
  return id;
};

type Net = { token: string; pennylane?: Fetcher; pdf: typeof fetch };

/** Fiche du membre dans Pennylane, tenue à jour avant chaque facture (nom, SIREN, adresse). */
async function ensureCustomer(tx: Tx, i: FullInvoice, net: Net): Promise<number> {
  const body = customerBody(i);
  const [known] = await tx
    .select({ id: E.pennylaneCustomerId })
    .from(E)
    .where(and(eq(E.stripeCustomerId, i.customer), isNotNull(E.pennylaneCustomerId)))
    .orderBy(desc(E.issuedAt))
    .limit(1);
  let id = known?.id ?? null;
  if (id === null) {
    // Fiche créée pendant un passage interrompu : retrouvée par sa référence.
    const { items } = await pennylaneList(net.token, "/customers", net.pennylane);
    id = idOf(items.find((c) => c.external_reference === body.external_reference));
  }
  if (id === null)
    return need(idOf(await pennylaneWrite(net.token, "POST", "/company_customers", body, net.pennylane)));
  await pennylaneWrite(net.token, "PUT", `/company_customers/${id}`, body, net.pennylane);
  return id;
}

async function deposit(
  tx: Tx,
  row: Row,
  net: Net,
): Promise<{ pennylaneId: number; pennylaneCustomerId: number | null }> {
  const filter = JSON.stringify([{ field: "external_reference", operator: "eq", value: row.stripeInvoiceId }]);
  const { items } = await pennylaneList(net.token, "/customer_invoices", net.pennylane, { filter });
  // Le filtre est revérifié ici : une facture d'un autre membre ne doit jamais être prise pour celle-ci.
  const already = idOf(items.find((x) => x.external_reference === row.stripeInvoiceId));
  if (already !== null) return { pennylaneId: already, pennylaneCustomerId: row.pennylaneCustomerId };
  const i = await stripeRequest<FullInvoice>("GET", `/invoices/${row.stripeInvoiceId}`);
  if (i.status === "void") throw new NotSendable("Facture annulée dans Stripe avant son envoi.");
  const customer = await ensureCustomer(tx, i, net);
  // Vérifiée avant d'envoyer le fichier : une facture inexacte ne laisse rien dans Pennylane.
  importBody(i, customer, 1);
  const file = await pennylaneUpload(
    net.token,
    await readPdf(i.invoice_pdf, net.pdf),
    `${i.number}.pdf`,
    net.pennylane,
  );
  const made = await pennylaneWrite(
    net.token,
    "POST",
    "/customer_invoices/import",
    importBody(i, customer, file),
    net.pennylane,
  );
  return { pennylaneId: need(idOf(made)), pennylaneCustomerId: customer };
}

const platformStatus = z.object({ status: z.string(), reason: z.unknown().optional() }).nullish();
async function readStatus(id: number, net: Net) {
  const j = (await pennylaneGet(net.token, `/customer_invoices/${id}`, {}, net.pennylane)) as Record<string, unknown>;
  const s = platformStatus.safeParse(j?.e_invoicing);
  if (!s.success || !s.data) return null;
  const reason = typeof s.data.reason === "string" ? s.data.reason : null;
  return { platformStatus: s.data.status, reason };
}

/** Une étape de plus pour cette facture. Chaque étape est enregistrée avant la suivante : reprise sans jamais redéposer. */
async function step(tx: Tx, row: Row, net: Net, now: Date): Promise<Partial<typeof E.$inferInsert>> {
  if (row.pennylaneId === null)
    // La conversion se fait en arrière-plan chez Pennylane : l'envoi attend le passage suivant.
    return { ...(await deposit(tx, row, net)), nextTryAt: new Date(now.getTime() + 5 * 60_000) };
  const seen = await readStatus(row.pennylaneId, net);
  if (!seen) {
    await pennylaneWrite(net.token, "POST", `/customer_invoices/${row.pennylaneId}/send_to_pa`, null, net.pennylane);
    return { platformStatus: "submitted", sentAt: now, nextTryAt: new Date(now.getTime() + HOUR) };
  }
  return { ...seen, sentAt: row.sentAt ?? now, nextTryAt: new Date(now.getTime() + DAY) };
}

const warn = (row: Row, text: string, dbx: DB) =>
  row.organizationId ? withAccount(row.organizationId, dbx, (tx, a) => raiseAlert(tx, a.organizationId, text)) : null;

async function advance(id: string, net: Net, now: Date, dbx: DB): Promise<"envoyee" | "echec" | null> {
  const r = await dbx.transaction(async (tx) => {
    const [row] = await tx.select().from(E).where(eq(E.stripeInvoiceId, id)).for("update", { skipLocked: true });
    if (!row) return null;
    let set: Partial<typeof E.$inferInsert>;
    try {
      set = { attempts: 0, error: null, ...(await step(tx, row, net, now)) };
    } catch (e) {
      const attempts = row.attempts + 1;
      const wait = Math.min(DAY, 5 * 60_000 * 4 ** Math.min(attempts, 6));
      const error = e instanceof DomainError ? e.message : "Erreur inattendue.";
      if (!(e instanceof DomainError)) console.error("[facture électronique]", id, e);
      set = { attempts, error, nextTryAt: new Date(now.getTime() + wait) };
    }
    await tx
      .update(E)
      .set({ ...set, updatedAt: now })
      .where(eq(E.stripeInvoiceId, id));
    if (set.platformStatus && set.platformStatus !== row.platformStatus)
      await writeAudit(tx, {
        organizationId: row.organizationId,
        userId: null,
        action: "billing.einvoice",
        entityType: "billing_einvoice",
        entityId: row.number,
        before: { status: row.platformStatus },
        after: { status: set.platformStatus },
      });
    return { row, set };
  });
  if (!r) return null;
  const { row, set } = r;
  if (set.error && set.attempts === ALERT_AFTER)
    await warn(row, `Facture ${row.number} pas encore transmise en facture électronique : ${set.error}`, dbx);
  if (set.platformStatus && FAILED.includes(set.platformStatus) && set.platformStatus !== row.platformStatus)
    await warn(
      row,
      `Facture électronique ${row.number} refusée${set.reason ? ` (${set.reason})` : ""} : à corriger dans Pennylane.`,
      dbx,
    );
  return set.error ? "echec" : set.sentAt && !row.sentAt ? "envoyee" : null;
}

/** Nouvelles factures de Stripe à transmettre ; et factures annulées ou remboursées après leur envoi. */
async function collect(now: Date, dbx: DB) {
  let after: string | undefined;
  for (let page = 0; page < 50; page++) {
    const list = await stripeRequest<List<FullInvoice> & { has_more: boolean }>("GET", "/invoices", {
      created: { gte: Math.floor((now.getTime() - LOOK_BACK) / 1000) },
      limit: 100,
      starting_after: after,
    });
    for (const i of list.data) {
      const org = i.parent?.subscription_details?.metadata?.organization_id;
      if (!org || !z.string().uuid().safeParse(org).success || !i.number || i.total <= 0) continue;
      const [known] = await dbx.select().from(E).where(eq(E.stripeInvoiceId, i.id));
      if (known) {
        // Remboursée avant son dépôt : elle part quand même, et l'avoir est demandé une fois qu'elle est déposée.
        const undone = i.status === "void" || (i.post_payment_credit_notes_amount > 0 && known.pennylaneId !== null);
        if (!undone || known.undoneAt) continue;
        await dbx.update(E).set({ undoneAt: now }).where(eq(E.stripeInvoiceId, i.id));
        if (known.pennylaneId !== null)
          await warn(
            known,
            `Facture ${known.number} annulée ou remboursée dans Stripe après son dépôt : faites l'avoir dans Pennylane.`,
            dbx,
          );
        continue;
      }
      const issued = (i.status_transitions.finalized_at ?? i.created) * 1000;
      const sure =
        i.status === "paid" ||
        i.status === "uncollectible" ||
        (i.status === "open" && now.getTime() - issued > SURE_AFTER);
      if (!sure) continue;
      const O = schema.organizations;
      const [owner] = await dbx.select({ id: O.id }).from(O).where(eq(O.id, org));
      await dbx
        .insert(E)
        .values({
          stripeInvoiceId: i.id,
          organizationId: owner?.id ?? null,
          stripeCustomerId: i.customer,
          number: i.number,
          issuedAt: new Date(issued),
          nextTryAt: now,
        })
        .onConflictDoNothing();
    }
    after = list.data.at(-1)?.id;
    if (!list.has_more || !after) return;
  }
}

let readAt = 0;
/** Planificateur : transmet les factures, puis suit leur statut jusqu'à la réponse définitive. */
export async function runEinvoices(
  now = new Date(),
  dbx: DB = defaultDb,
  io: { pennylane?: Fetcher; pdf?: typeof fetch } = {},
): Promise<{ sent: number; failed: number }> {
  const token = einvoiceToken();
  const r = { sent: 0, failed: 0 };
  if (!token || !paymentReady()) return r;
  const net: Net = { token, pdf: io.pdf ?? fetch, ...(io.pennylane ? { pennylane: io.pennylane } : {}) };
  return withoutTenant(async () => {
    if (Math.abs(now.getTime() - readAt) >= READ_EVERY) {
      await collect(now, dbx);
      readAt = now.getTime();
    }
    const due = await dbx
      .select({ id: E.stripeInvoiceId })
      .from(E)
      .where(
        and(
          lte(E.nextTryAt, now),
          or(isNull(E.platformStatus), notInArray(E.platformStatus, FINAL)),
          // Annulée avant tout dépôt : rien à transmettre.
          or(isNull(E.undoneAt), isNotNull(E.pennylaneId)),
        ),
      )
      .orderBy(asc(E.issuedAt))
      .limit(20);
    for (const { id } of due) {
      const done = await advance(id, net, now, dbx);
      if (done === "envoyee") r.sent++;
      if (done === "echec") r.failed++;
    }
    return r;
  });
}

/** Factures électroniques d'un compte, pour sa page Abonnement et l'Admin. */
export const einvoicesOf = (dbx: DB, organizationId: string) =>
  dbx
    .select({ id: E.stripeInvoiceId, sentAt: E.sentAt, status: E.platformStatus })
    .from(E)
    .where(eq(E.organizationId, organizationId));
export const einvoiceFailed = (status: string | null) => !!status && FAILED.includes(status);
