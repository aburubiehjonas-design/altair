/**
 * Objets d'ALTAIR chez Stripe : tarifs, TVA, remise de groupe, client, et le format des réponses lues.
 * Chaque objet est retrouvé avant d'être créé ; rien n'est à préparer à la main dans Stripe.
 */
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import {
  ALL_MODULES_PRICE_CENTS,
  GROUP_DISCOUNT_PERCENT,
  MODULE_PRICE_CENTS,
  VAT_PERCENT,
  type Formula,
} from "@/lib/billing/pricing";
import { StripeError, stripeRequest } from "@/lib/billing/stripe-client";
import { EDITOR } from "@/lib/site/legal";
import type { BillingAccount } from "./offer";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const B = schema.billingAccounts;

export type List<T> = { data: T[] };
export type SubscriptionItem = {
  id: string;
  quantity?: number;
  current_period_start: number;
  current_period_end: number;
  price: { id: string; unit_amount: number | null; metadata?: Record<string, string> | null };
};
export type Subscription = {
  id: string;
  status: string;
  customer: string;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  trial_end: number | null;
  start_date: number;
  discounts?: unknown[] | null;
  default_tax_rates?: unknown[] | null;
  pause_collection?: { behavior: string } | null;
  metadata: Record<string, string> | null;
  items: List<SubscriptionItem>;
};
export type Session = {
  id: string;
  url: string | null;
  status: "open" | "complete" | "expired" | null;
  client_reference_id: string | null;
  subscription: string | null;
};
export type Invoice = {
  id: string;
  created: number;
  amount_remaining: number;
  hosted_invoice_url: string | null;
};

const PRICES: Record<Formula, { key: string; name: string; cents: number }> = {
  modules: { key: "altair_module_mensuel", name: "ALTAIR, un module", cents: MODULE_PRICE_CENTS },
  complet: { key: "altair_complet_mensuel", name: "ALTAIR, tous les modules", cents: ALL_MODULES_PRICE_CENTS },
};

/** Tarif retrouvé par sa clé, créé au premier besoin ; un prix changé dans le code crée un nouveau tarif sans toucher l'ancien. */
export async function ensurePrice(formula: Formula): Promise<string> {
  const p = PRICES[formula];
  const found = await stripeRequest<List<{ id: string; unit_amount: number }>>("GET", "/prices", {
    lookup_keys: [p.key],
    active: true,
  });
  const same = found.data.find((x) => x.unit_amount === p.cents);
  if (same) return same.id;
  const made = await stripeRequest<{ id: string }>(
    "POST",
    "/prices",
    {
      currency: "eur",
      unit_amount: p.cents,
      tax_behavior: "exclusive",
      recurring: { interval: "month" },
      lookup_key: p.key,
      transfer_lookup_key: true,
      product_data: { name: p.name },
      metadata: { altair: formula },
    },
    { idempotencyKey: `${p.key}:${p.cents}` },
  );
  return made.id;
}

export async function ensureTaxRate(): Promise<string> {
  const found = await stripeRequest<List<{ id: string; percentage: number; metadata: Record<string, string> | null }>>(
    "GET",
    "/tax_rates",
    { active: true, limit: 100 },
  );
  const same = found.data.find((x) => x.metadata?.altair === "tva" && x.percentage === VAT_PERCENT);
  if (same) return same.id;
  const made = await stripeRequest<{ id: string }>(
    "POST",
    "/tax_rates",
    { display_name: "TVA", percentage: VAT_PERCENT, inclusive: false, country: "FR", metadata: { altair: "tva" } },
    { idempotencyKey: `altair-tva:${VAT_PERCENT}` },
  );
  return made.id;
}

export async function ensureGroupCoupon(): Promise<string> {
  const id = `altair-groupe-${GROUP_DISCOUNT_PERCENT}`;
  try {
    await stripeRequest("GET", `/coupons/${id}`);
  } catch (e) {
    if (!(e instanceof StripeError) || e.status !== 404) throw e;
    await stripeRequest("POST", "/coupons", {
      id,
      name: `Tarif groupe, engagement 1 an (-${GROUP_DISCOUNT_PERCENT} %)`,
      percent_off: GROUP_DISCOUNT_PERCENT,
      duration: "forever",
    });
  }
  return id;
}

/**
 * Mentions obligatoires entre professionnels (code de commerce, art. L441-9, D441-5 et R123-237), en bas de chaque facture :
 * identité du vendeur, escompte, pénalités et indemnité de recouvrement.
 */
export const INVOICE_FOOTER = [
  `${EDITOR.name}, ${EDITOR.form} au capital de ${EDITOR.capital}, ${EDITOR.address}. ${EDITOR.registration}. TVA intracommunautaire ${EDITOR.vatNumber}.`,
  "Pas d'escompte pour paiement anticipé. En cas de retard : pénalités au taux de trois fois l'intérêt légal et indemnité forfaitaire de 40 € pour frais de recouvrement.",
].join("\n");

/** Client Stripe du compte, créé une seule fois. Un client effacé dans Stripe est recréé. Le compte est déjà verrouillé. */
export async function ensureCustomer(tx: Tx, account: BillingAccount, userId: string): Promise<string> {
  const known = account.stripeCustomerId;
  if (known) {
    const c = await stripeRequest<{ deleted?: boolean }>("GET", `/customers/${known}`).catch((e) => {
      if (e instanceof StripeError && e.status === 404) return { deleted: true };
      throw e;
    });
    if (!c.deleted) return known;
  }
  const [who] = await tx
    .select({ name: schema.organizations.name, email: schema.users.email })
    .from(schema.organizations)
    .innerJoin(schema.users, eq(schema.users.id, userId))
    .where(eq(schema.organizations.id, account.organizationId));
  const params = {
    name: who?.name,
    email: who?.email,
    preferred_locales: ["fr"],
    metadata: { organization_id: account.organizationId },
  };
  // Même demande rejouée après une coupure réseau : Stripe rend le même client au lieu d'en créer un second.
  const key = createHash("sha256")
    .update(JSON.stringify([params, known]))
    .digest("hex")
    .slice(0, 32);
  const c = await stripeRequest<{ id: string }>("POST", "/customers", params, {
    idempotencyKey: `altair-membre:${key}`,
  });
  await tx
    .update(B)
    .set({ stripeCustomerId: c.id, updatedAt: new Date() })
    .where(eq(B.organizationId, account.organizationId));
  return c.id;
}

/** Factures encore dues par ce client, de la plus ancienne à la plus récente. Annuler une facture dans Stripe efface la dette. */
export async function unpaidInvoices(customer: string): Promise<Invoice[]> {
  const lists = await Promise.all(
    ["open", "uncollectible"].map((status) =>
      stripeRequest<List<Invoice>>("GET", "/invoices", { customer, status, limit: 100 }),
    ),
  );
  return lists
    .flatMap((l) => l.data)
    .filter((i) => i.amount_remaining > 0)
    .sort((a, b) => a.created - b.created);
}

/** Abonnements non terminés de ce client chez Stripe. */
export async function openSubscriptions(customer: string): Promise<Subscription[]> {
  const list = await stripeRequest<List<Subscription>>("GET", "/subscriptions", { customer, limit: 100 });
  return list.data.filter((s) => !["canceled", "incomplete_expired"].includes(s.status));
}

/** Arrête un abonnement tout de suite ; déjà arrêté : c'est l'état voulu. Les factures déjà émises restent dues. */
export async function stopSubscription(id: string): Promise<void> {
  try {
    await stripeRequest("DELETE", `/subscriptions/${id}`);
  } catch (e) {
    if (!(e instanceof StripeError) || e.status !== 404) throw e;
  }
}
