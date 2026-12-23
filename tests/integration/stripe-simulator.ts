/**
 * Stripe simulé pour les tests de l'abonnement : il garde l'état, facture les ajouts au jour près, peut refuser un
 * paiement ou perdre une réponse. Chaque demande est contrôlée avec la description officielle de l'API de Stripe
 * (`tests/fixtures/stripe-api.json`) : un paramètre inconnu, mal nommé ou d'une valeur impossible fait échouer le test.
 */
import { readFileSync } from "node:fs";
import { isValidSiren } from "@/lib/structure/identifiers";
import { STRIPE_API_VERSION } from "@/lib/billing/stripe-client";

type Operation = { required: string[]; params: Record<string, string | string[]> };
const API = JSON.parse(readFileSync("tests/fixtures/stripe-api.json", "utf8")) as {
  version: string;
  operations: Record<string, Operation>;
};

export type Sub = {
  id: string;
  status: string;
  customer: string;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  trial_end: number | null;
  billing_cycle_anchor: number;
  description: string | null;
  invoice_settings: { footer: string | null; custom_fields: { name: string; value: string }[] };
  discounts: unknown[];
  default_tax_rates: unknown[];
  pause_collection: { behavior: string } | null;
  metadata: Record<string, string>;
  items: {
    data: {
      id: string;
      quantity: number;
      current_period_start: number;
      current_period_end: number;
      price: { id: string; unit_amount: number; metadata: Record<string, string> };
    }[];
  };
};
type Invoice = {
  id: string;
  customer: string;
  status: string;
  created: number;
  amount_remaining: number;
  total: number;
  number: string;
  invoice_pdf: string;
  parent: { subscription_details: { subscription: string } };
  /** Montant hors taxes. */
  cents: number;
};
type Method = { id: string; type: string; card?: { brand: string; last4: string }; sepa_debit?: { last4: string } };
type Session = {
  id: string;
  url: string;
  status: string;
  client_reference_id: string;
  metadata: Record<string, string>;
  setup_intent: { status: string; payment_method: Method } | null;
};
type Call = { method: string; path: string; form: URLSearchParams };

const DAY = 86_400;
const PRICE = {
  price_altair_module_mensuel: {
    id: "price_altair_module_mensuel",
    unit_amount: 6900,
    metadata: { altair: "modules" },
  },
  price_altair_complet_mensuel: {
    id: "price_altair_complet_mensuel",
    unit_amount: 24900,
    metadata: { altair: "complet" },
  },
};
const CARD: Method = { id: "pm_carte", type: "card", card: { brand: "visa", last4: "4242" } };
const SEPA: Method = { id: "pm_sepa", type: "sepa_debit", sepa_debit: { last4: "3000" } };
const fields = (form: URLSearchParams) =>
  [0, 1, 2, 3].flatMap((i) => {
    const at = (k: string) => form.get(`invoice_settings[custom_fields][${i}][${k}]`);
    return at("name") ? [{ name: at("name")!, value: at("value")! }] : [];
  });
const invoiceSettings = (form: URLSearchParams) => ({
  footer: form.get("invoice_settings[footer]"),
  custom_fields: fields(form),
});
const metadata = (form: URLSearchParams) =>
  Object.fromEntries(
    [...form].flatMap(([k, v]) => {
      const m = /^metadata\[(\w+)\]$/.exec(k);
      return m ? [[m[1]!, v]] : [];
    }),
  );
const price = (id: string) => ({ ...PRICE[id as keyof typeof PRICE] });

function check(method: string, path: string, form: URLSearchParams) {
  const generic = path.replace(/\/(?:cus|cs|sub|in|dp|altair-groupe)[_-][^/]+/, "/{id}");
  const op = API.operations[`${method} ${generic}`];
  if (!op) throw new Error(`Stripe ne connaît pas ${method} ${generic}`);
  for (const r of op.required)
    if (![...form.keys()].some((k) => k === r || k.startsWith(`${r}[`))) throw new Error(`${generic} : ${r} manque`);
  for (const [k, v] of form) {
    const name = k.replace(/\[\d+\]/g, "[]");
    const rule = op.params[name] ?? op.params[name.replace(/\[[^\][]+\]$/, "[*]")];
    const ok = Array.isArray(rule)
      ? rule.includes(v)
      : rule === "integer"
        ? /^-?\d+$/.test(v)
        : rule === "boolean"
          ? v === "true" || v === "false"
          : rule === "number"
            ? !Number.isNaN(Number(v))
            : rule === "string";
    if (!ok)
      throw new Error(`${method} ${generic} : « ${k}=${v} » refusé par Stripe (attendu ${JSON.stringify(rule)})`);
    if (rule === "string" && v.length > (name.startsWith("metadata") ? 500 : 5000)) throw new Error(`${k} trop long`);
  }
}

let lastSiren = 10_000_000;
/** SIREN inventé dont la clé de contrôle est juste, jamais donné deux fois. */
export function nextSiren(): string {
  const root = String(++lastSiren);
  return [...Array(10).keys()].map((k) => `${root}${k}`).find(isValidSiren)!;
}

// Numéros jamais réutilisés d'un test à l'autre, comme chez Stripe.
let seq = 0;

export class StripeSimulator {
  calls: Call[] = [];
  subs: Record<string, Sub> = {};
  sessions: Record<string, Session> = {};
  invoices: Invoice[] = [];
  /** Client → moyen de paiement par défaut. */
  customers = new Map<string, { method: Method | null; form: URLSearchParams }>();
  disputes: Record<
    string,
    {
      id: string;
      status: string;
      created: number;
      charge: { customer: string; payment_method_details?: { type: string } };
    }
  > = {};
  /** Types de paiement que ce compte Stripe n'a pas encore activés. */
  inactive: string[] = [];
  /** Compte et adresses d'événements, tels que le fondateur les a réglés dans Stripe. */
  account: Record<string, unknown> = {};
  endpoints: { url: string; status: string; enabled_events: string[] }[] = [];
  /** Prochains débits refusés par la banque. */
  declined = false;
  /** Le prochain changement est bien fait par Stripe, mais sa réponse se perd. */
  loseNextAnswer = false;
  /** Appels qui échouent (panne) : « POST /subscriptions » par exemple. */
  down: string | null = null;
  now = Math.floor(Date.now() / 1000);

  fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const u = new URL(url);
    const path = u.pathname.replace("/v1", "");
    const method = init.method!;
    const form = method === "GET" ? u.searchParams : new URLSearchParams(String(init.body ?? ""));
    const headers = init.headers as Record<string, string>;
    if (headers["Stripe-Version"] !== STRIPE_API_VERSION || API.version !== STRIPE_API_VERSION)
      throw new Error("version de l'API différente de celle relue");
    check(method, path, form);
    this.calls.push({ method, path, form });
    if (this.down && `${method} ${path}`.startsWith(this.down)) return this.error(500, "api_error");
    const r = this.answer(method, path, form);
    if (this.loseNextAnswer && method === "POST" && form.get("proration_behavior") === "always_invoice") {
      this.loseNextAnswer = false;
      throw new TypeError("connexion coupée");
    }
    return r;
  };

  private error = (status: number, code: string) => Response.json({ error: { code } }, { status });

  private answer(method: string, path: string, form: URLSearchParams): Response {
    const ok = (x: unknown) => Response.json(x);
    const missing = () => this.error(404, "resource_missing");
    const [, root, id, verb] = path.split("/");
    if (method === "GET" && ["/prices", "/tax_rates", "/billing_portal/configurations"].includes(path))
      return ok({ data: [] });
    if (path === "/account") return ok(this.account);
    if (root === "webhook_endpoints") return ok({ data: this.endpoints });
    if (root === "coupons") return id ? missing() : ok({ id: form.get("id") });
    if (root === "prices") return ok({ id: `price_${form.get("lookup_key")}` });
    if (root === "tax_rates") return ok({ id: "txr_1" });
    if (root === "billing_portal") return ok({ id: "bpc_1", url: "https://billing.stripe.test/p" });
    if (root === "customers") {
      if (id) {
        const c = this.customers.get(id);
        if (!c) return ok({ id, deleted: true });
        const m = form.get("invoice_settings[default_payment_method]");
        if (method === "POST" && m) c.method = [CARD, SEPA].find((x) => x.id === m)!;
        // Création, puis mises à jour : le nom et le SIREN viennent du dernier envoi qui les porte.
        if (method === "POST" && form.has("name")) c.form = form;
        const settings = { default_payment_method: c.method, custom_fields: fields(c.form) };
        return ok({ id, name: c.form.get("name"), invoice_settings: settings });
      }
      const c = `cus_${++seq}`;
      this.customers.set(c, { method: null, form });
      return ok({ id: c });
    }
    if (root === "invoices" && id) {
      const i = this.invoices.find((x) => x.id === id);
      return i ? ok(this.full(i)) : missing();
    }
    if (root === "invoices" && !form.has("customer"))
      return ok({ data: this.invoices.map((i) => this.full(i)), has_more: false });
    if (root === "invoices")
      return ok({
        data: this.invoices
          .filter(
            (i) => i.customer === form.get("customer") && (!form.has("status") || i.status === form.get("status")),
          )
          .map((i) => ({ ...i, hosted_invoice_url: `https://invoice.stripe.test/${i.id}` })),
      });
    if (root === "disputes") {
      if (!id) return ok({ data: Object.values(this.disputes) });
      return this.disputes[id] ? ok(this.disputes[id]) : missing();
    }
    if (root === "checkout") return this.checkout(method, path.split("/")[3], path.split("/")[4], form);
    if (root === "subscriptions" && !id && method === "POST") {
      const s = this.create(form);
      if (this.loseNextAnswer) {
        this.loseNextAnswer = false;
        throw new TypeError("connexion coupée");
      }
      return ok(s);
    }
    if (root === "subscriptions" && !id)
      return ok({
        data: Object.values(this.subs).filter((s) => s.customer === form.get("customer") && s.status !== "canceled"),
      });
    const s = this.subs[id!];
    if (!s || verb) return missing();
    if (method === "DELETE") {
      if (s.status === "canceled") return missing();
      s.status = "canceled";
    }
    if (method === "POST") {
      const refused = this.change(s, form);
      if (refused) return refused;
    }
    return ok(s);
  }

  private checkout(method: string, id: string | undefined, verb: string | undefined, form: URLSearchParams) {
    if (!id) {
      const types = [...form].filter(([k]) => k.startsWith("allowed_payment_method_types")).map(([, v]) => v);
      if (types.every((t) => this.inactive.includes(t))) return this.error(400, "invalid_request_error");
      const s: Session = {
        id: `cs_test_${++seq}abc`,
        url: `https://checkout.stripe.test/${seq}`,
        status: "open",
        client_reference_id: form.get("client_reference_id")!,
        metadata: metadata(form),
        setup_intent: null,
      };
      this.sessions[s.id] = s;
      return Response.json(s);
    }
    const s = this.sessions[id];
    if (!s) return this.error(404, "resource_missing");
    if (verb === "expire") {
      if (s.status !== "open") return this.error(400, "invalid_request_error");
      s.status = "expired";
    }
    return Response.json(s);
  }

  /** Montant du mois en centimes entiers, remise de groupe déduite. */
  private monthly = (s: Sub) => {
    const gross = s.items.data[0]!.price.unit_amount * s.items.data[0]!.quantity;
    return s.discounts.length ? gross - Math.round((gross * 15) / 100) : gross;
  };

  private create(form: URLSearchParams): Sub {
    const customer = form.get("customer")!;
    if (!this.customers.get(customer)?.method) throw new Error("abonnement sans moyen de paiement");
    const trial = form.has("trial_end") ? Number(form.get("trial_end")) : null;
    if (trial !== null && trial <= this.now) throw new Error("trial_end déjà passé");
    const day = form.get("billing_cycle_anchor_config[day_of_month]");
    const anchored = day
      ? Object.values(this.subs).find((s) => new Date(s.billing_cycle_anchor * 1000).getUTCDate() === Number(day))!
      : null;
    // Facturé le même jour que les autres : le mois en cours est plus court, compté sur la durée d'un mois entier.
    const peer = anchored?.items.data[0];
    const id = `sub_${++seq}abc`;
    const sub: Sub = {
      id,
      status: trial ? "trialing" : "active",
      customer,
      cancel_at: null,
      cancel_at_period_end: false,
      trial_end: trial,
      billing_cycle_anchor: trial ?? anchored?.billing_cycle_anchor ?? this.now,
      description: form.get("description"),
      invoice_settings: invoiceSettings(form),
      discounts: form.has("discounts[0][coupon]") ? [form.get("discounts[0][coupon]")] : [],
      default_tax_rates: [form.get("default_tax_rates[0]")],
      pause_collection: null,
      metadata: metadata(form),
      items: {
        data: [
          {
            id: `si_${seq}`,
            quantity: Number(form.get("items[0][quantity]")),
            current_period_start: this.now,
            current_period_end: trial ?? peer?.current_period_end ?? this.now + 30 * DAY,
            price: price(form.get("items[0][price]")!),
          },
        ],
      },
    };
    this.subs[id] = sub;
    if (!trial) {
      const left = peer ? (peer.current_period_end - this.now) / (30 * DAY) : 1;
      this.bill(sub, Math.round(this.monthly(sub) * Math.min(1, left)), true);
    }
    return sub;
  }

  private change(s: Sub, form: URLSearchParams): Response | null {
    const before = structuredClone(s);
    const item = s.items.data[0]!;
    if (form.has("items[0][quantity]")) item.quantity = Number(form.get("items[0][quantity]"));
    if (form.has("items[0][price]")) item.price = price(form.get("items[0][price]")!);
    if (form.get("proration_behavior") === "always_invoice" && s.status !== "trialing") {
      // Montant en centimes entiers, au jour près, comme le calcule Stripe.
      const left = Math.max(0, item.current_period_end - this.now);
      const cents = Math.round(
        ((this.monthly(s) - this.monthly(before)) * left) / (item.current_period_end - item.current_period_start),
      );
      if (cents > 0 && this.declined && form.get("payment_behavior") === "error_if_incomplete") {
        this.subs[s.id] = Object.assign(s, before);
        return this.error(402, "card_declined");
      }
      if (cents > 0) this.bill(s, cents);
    }
    for (const [k, v] of form) {
      const m = /^metadata\[(\w+)\]$/.exec(k);
      if (m) s.metadata[m[1]!] = v;
    }
    if (form.has("description"))
      Object.assign(s, { description: form.get("description"), invoice_settings: invoiceSettings(form) });
    if (form.has("discounts[0][coupon]")) s.discounts = [form.get("discounts[0][coupon]")];
    else if (form.get("discounts") === "") s.discounts = [];
    if (form.has("default_tax_rates[0]")) s.default_tax_rates = [form.get("default_tax_rates[0]")];
    if (form.has("cancel_at_period_end")) s.cancel_at_period_end = form.get("cancel_at_period_end") === "true";
    if (form.has("cancel_at")) s.cancel_at = form.get("cancel_at") ? Number(form.get("cancel_at")) : null;
    if (form.has("pause_collection[behavior]")) s.pause_collection = { behavior: "void" };
    else if (form.get("pause_collection") === "") s.pause_collection = null;
    return null;
  }

  /** Débit d'une facture. Prélèvement SEPA : la banque répond quelques jours plus tard (`bank`). */
  private bill(s: Sub, cents: number, first = false) {
    const sepa = this.customers.get(s.customer)?.method?.type === "sepa_debit";
    const status = sepa ? "open" : this.declined ? "open" : "paid";
    const id = `in_${++seq}`;
    this.invoices.push({
      id,
      number: `ALT-${seq}`,
      invoice_pdf: `https://pay.stripe.com/invoice/${id}/pdf`,
      customer: s.customer,
      parent: { subscription_details: { subscription: s.id } },
      status,
      created: this.now,
      amount_remaining: status === "paid" ? 0 : cents,
      total: Math.round(cents * 1.2),
      cents,
    });
    if (sepa) s.status = "active";
    else s.status = this.declined ? (first ? "incomplete" : "past_due") : "active";
  }

  /** Facture complète : identité du client et lignes, telles que Stripe les rend. */
  private full(i: Invoice) {
    const customer = this.customers.get(i.customer)!.form;
    const sub = this.subs[i.parent!.subscription_details!.subscription!]!;
    const address = (k: string) => customer.get(`address[${k}]`);
    return {
      currency: "eur",
      customer_name: customer.get("name") ?? "SAS Test",
      customer_email: customer.get("email"),
      customer_address: {
        line1: address("line1") ?? "1 rue du Test",
        line2: address("line2"),
        postal_code: address("postal_code") ?? "75001",
        city: address("city") ?? "Paris",
        country: "FR",
      },
      customer_tax_ids: [],
      custom_fields: sub.invoice_settings?.custom_fields ?? null,
      total_excluding_tax: i.cents,
      post_payment_credit_notes_amount: 0,
      status_transitions: { finalized_at: i.created },
      lines: { data: [{ description: "Tous les modules", quantity: 1, amount: i.cents }] },
      ...i,
      parent: { subscription_details: { subscription: sub.id, metadata: sub.metadata } },
    };
  }

  /** Réponse de la banque aux prélèvements en cours de cet abonnement. */
  bank(s: Sub, accepted: boolean) {
    for (const i of this.of(s).filter((x) => x.status === "open"))
      if (accepted) Object.assign(i, { status: "paid", amount_remaining: 0 });
      else s.status = "past_due";
  }

  /** Le membre termine la page de Stripe : sa carte ou son mandat SEPA est enregistré, rien n'est encore débité. */
  pay(type: "card" | "sepa_debit" = "card"): string {
    const s = Object.values(this.sessions).findLast((x) => x.status === "open")!;
    s.setup_intent = { status: "succeeded", payment_method: type === "card" ? CARD : SEPA };
    s.status = "complete";
    return s.id;
  }

  /** Abonnements en place d'un compte, du plus ancien au plus récent. */
  live = (organizationId: string) =>
    Object.values(this.subs).filter(
      (s) => s.metadata.organization_id === organizationId && !["canceled", "incomplete_expired"].includes(s.status),
    );

  /** Un mois passe : la facture du mois suivant part avec ce que l'abonnement porte à cet instant. */
  renew(s: Sub) {
    const item = s.items.data[0]!;
    this.now = item.current_period_end;
    if (s.cancel_at_period_end || (s.cancel_at !== null && s.cancel_at <= this.now)) {
      s.status = "canceled";
      return;
    }
    item.current_period_start = this.now;
    item.current_period_end = this.now + 30 * DAY;
    if (!s.pause_collection) this.bill(s, this.monthly(s));
  }

  /** Le membre règle ses factures en retard. */
  settle(s: Sub, only?: string) {
    for (const i of this.invoices)
      if (i.parent.subscription_details.subscription === s.id && i.status === "open" && (!only || i.id === only)) {
        i.status = "paid";
        i.amount_remaining = 0;
      }
    if (["past_due", "incomplete"].includes(s.status)) s.status = "active";
  }

  private of = (s: Sub) => this.invoices.filter((i) => i.parent.subscription_details.subscription === s.id);
  billed = (s: Sub) => this.of(s).map((i) => i.cents);
  clock = (days = 0) => new Date((this.now + days * DAY) * 1000);
}
