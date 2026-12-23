/**
 * Objets d'ALTAIR chez Stripe : tarifs, TVA, remise de groupe, client, et le format des réponses lues.
 * Chaque objet est retrouvé avant d'être créé ; rien n'est à préparer à la main dans Stripe.
 */
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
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

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const P = schema.billingPayers;
export type Payer = typeof P.$inferSelect;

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
  billing_cycle_anchor: number;
  discounts?: unknown[] | null;
  default_tax_rates?: unknown[] | null;
  pause_collection?: { behavior: string } | null;
  description?: string | null;
  invoice_settings?: { footer?: string | null; custom_fields?: { name: string; value: string }[] | null } | null;
  metadata: Record<string, string> | null;
  items: List<SubscriptionItem>;
};
export type Session = {
  id: string;
  url: string | null;
  status: "open" | "complete" | "expired" | null;
  client_reference_id: string | null;
  metadata: Record<string, string> | null;
  setup_intent?: { status: string; payment_method: PaymentMethod | null } | null;
};
export type Invoice = {
  id: string;
  number: string | null;
  status: string | null;
  created: number;
  total: number;
  amount_remaining: number;
  hosted_invoice_url: string | null;
  invoice_pdf: string | null;
  parent?: {
    subscription_details?: { subscription: string | null; metadata?: Record<string, string> | null } | null;
  } | null;
};
export type PaymentMethod = {
  id: string;
  type: string;
  card?: { brand: string; last4: string } | null;
  sepa_debit?: { last4: string | null } | null;
};
type Customer = {
  id: string;
  deleted?: boolean;
  name?: string | null;
  invoice_settings?: {
    default_payment_method: PaymentMethod | string | null;
    custom_fields?: { name: string; value: string }[] | null;
  };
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
      name: `Tarif groupe (-${GROUP_DISCOUNT_PERCENT} %)`,
      percent_off: GROUP_DISCOUNT_PERCENT,
      duration: "forever",
    });
  }
  return id;
}

/** Les trois mentions de paiement, reprises telles quelles dans la facture électronique. */
export const LEGAL_NOTICES = {
  late_payment_penalties: "En cas de retard de paiement : pénalités au taux de trois fois l'intérêt légal.",
  fixed_recovery_cost: "Indemnité forfaitaire de 40 € pour frais de recouvrement en cas de retard de paiement.",
  discount_terms: "Pas d'escompte pour paiement anticipé.",
};

/**
 * Mentions obligatoires entre professionnels (code de commerce, art. L441-9, D441-5 et R123-237), en bas de chaque facture :
 * identité du vendeur, catégorie de l'opération (obligatoire au 01/09/2027), escompte, pénalités et indemnité.
 */
export const INVOICE_FOOTER = [
  `${EDITOR.name}, ${EDITOR.form} au capital de ${EDITOR.capital}, ${EDITOR.address}. ${EDITOR.registration}. TVA intracommunautaire ${EDITOR.vatNumber}.`,
  "Catégorie de l'opération : prestation de services.",
  ...Object.values(LEGAL_NOTICES),
].join("\n");

const BRANDS: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express" };
/** Moyen de paiement en clair : type et quatre derniers chiffres, seule chose qu'ALTAIR en garde. */
const describeMethod = (m: PaymentMethod): NonNullable<Payer["method"]> =>
  m.type === "sepa_debit"
    ? { type: "sepa_debit", label: `Prélèvement SEPA •••• ${m.sepa_debit?.last4 ?? ""}`.trim() }
    : m.card
      ? { type: "card", label: `${BRANDS[m.card.brand] ?? "Carte"} •••• ${m.card.last4}` }
      : { type: m.type, label: "Moyen de paiement enregistré" };

async function readCustomer(id: string): Promise<Customer | null> {
  try {
    const c = await stripeRequest<Customer>("GET", `/customers/${id}`, {
      expand: ["invoice_settings.default_payment_method"],
    });
    return c.deleted ? null : c;
  } catch (e) {
    if (e instanceof StripeError && e.status === 404) return null;
    throw e;
  }
}

/** Relit le moyen de paiement de la société chez Stripe : il se change dans l'espace de facturation. */
export async function refreshMethod(tx: Tx, payer: Payer): Promise<Payer> {
  const m = (await readCustomer(payer.stripeCustomerId))?.invoice_settings?.default_payment_method;
  const method = m && typeof m === "object" ? describeMethod(m) : null;
  if (method?.label === payer.method?.label && method?.type === payer.method?.type) return payer;
  await tx.update(P).set({ method }).where(eq(P.id, payer.id));
  return { ...payer, method };
}

/** Société renommée ou SIREN ajouté dans ALTAIR : le client Stripe suit, pour que la facture soit au bon nom. */
export async function refreshIdentity(tx: Tx, payer: Payer): Promise<void> {
  if (!payer.companyId) return;
  const C = schema.companies;
  const [company] = await tx.select({ name: C.legalName, siren: C.siren }).from(C).where(eq(C.id, payer.companyId));
  const c = company && (await readCustomer(payer.stripeCustomerId));
  if (!c) return;
  const siren = c.invoice_settings?.custom_fields?.find((f) => f.name === "SIREN")?.value ?? null;
  if (c.name === company.name && siren === (company.siren || null)) return;
  await stripeRequest("POST", `/customers/${c.id}`, {
    name: company.name,
    invoice_settings: { custom_fields: company.siren ? [{ name: "SIREN", value: company.siren }] : "" },
  });
  await tx.update(P).set({ name: company.name }).where(eq(P.id, payer.id));
}

/** Moyen de paiement choisi par le membre : il sert à tous les établissements de cette société, sans exception. */
export async function saveMethod(tx: Tx, payer: Payer, m: PaymentMethod): Promise<Payer> {
  await stripeRequest("POST", `/customers/${payer.stripeCustomerId}`, {
    invoice_settings: { default_payment_method: m.id },
  });
  const method = describeMethod(m);
  await tx.update(P).set({ method }).where(eq(P.id, payer.id));
  return { ...payer, method };
}

/**
 * Client Stripe d'une société, créé une seule fois : c'est à son nom, avec son SIREN et sa TVA, que partent les factures de
 * ses établissements. Un client effacé dans Stripe est recréé. La fiche du compte est déjà verrouillée.
 */
export async function ensurePayer(tx: Tx, organizationId: string, companyId: string, userId: string): Promise<Payer> {
  const mine = and(eq(P.organizationId, organizationId), eq(P.companyId, companyId));
  const [known] = await tx.select().from(P).where(mine);
  if (known && (await readCustomer(known.stripeCustomerId))) return known;
  const C = schema.companies;
  const [company] = await tx
    .select({ name: C.legalName, siren: C.siren, vat: C.vatNumber })
    .from(C)
    .where(and(eq(C.id, companyId), eq(C.organizationId, organizationId)));
  const [user] = await tx.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, userId));
  if (!company) throw new StripeError("Société introuvable.", 0);
  const vat = company.vat?.replace(/\s/g, "").toUpperCase() ?? "";
  const params = {
    name: company.name,
    email: user?.email,
    preferred_locales: ["fr"],
    metadata: { organization_id: organizationId, company_id: companyId },
    ...(company.siren ? { invoice_settings: { custom_fields: [{ name: "SIREN", value: company.siren }] } } : {}),
    ...(/^FR[0-9A-Z]{2}\d{9}$/.test(vat) ? { tax_id_data: [{ type: "eu_vat", value: vat }] } : {}),
  };
  // Même demande rejouée après une coupure réseau : Stripe rend le même client au lieu d'en créer un second.
  const key = createHash("sha256")
    .update(JSON.stringify([params, known?.stripeCustomerId]))
    .digest("hex")
    .slice(0, 32);
  const c = await stripeRequest<{ id: string }>("POST", "/customers", params, {
    idempotencyKey: `altair-membre:${key}`,
  });
  const values = { name: company.name, stripeCustomerId: c.id, method: null, checkoutSessionId: null };
  const [row] = await tx
    .insert(P)
    .values({ organizationId, companyId, ...values })
    .onConflictDoUpdate({ target: [P.organizationId, P.companyId], set: values })
    .returning();
  return row!;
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

/** Ce client a-t-il déjà payé au moins une facture ? */
export async function everPaid(customer: string): Promise<boolean> {
  const paid = await stripeRequest<List<Invoice>>("GET", "/invoices", { customer, status: "paid", limit: 100 });
  return paid.data.some((i) => i.total > 0);
}

/** Brouillon normal : Stripe l'envoie une heure après sa création. Au-delà de deux jours, il ne partira pas seul. */
const DRAFT_DAYS = 2;
export async function stuckDrafts(customer: string, now: Date): Promise<Invoice[]> {
  const drafts = await stripeRequest<List<Invoice>>("GET", "/invoices", { customer, status: "draft", limit: 100 });
  return drafts.data.filter((i) => i.total > 0 && now.getTime() / 1000 - i.created > DRAFT_DAYS * 86_400);
}

export const invoiceSubscription = (i: Invoice): string | null => i.parent?.subscription_details?.subscription ?? null;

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
