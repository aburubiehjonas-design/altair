/**
 * Stripe simulé pour les tests de l'abonnement : il garde l'état, facture les ajouts au jour près, peut refuser un
 * paiement ou perdre une réponse. Chaque demande est contrôlée avec la description officielle de l'API de Stripe
 * (`tests/fixtures/stripe-api.json`) : un paramètre inconnu, mal nommé ou d'une valeur impossible fait échouer le test.
 */
import { readFileSync } from "node:fs";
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
  start_date: number;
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
  cents: number;
};
type Session = { id: string; url: string; status: string; client_reference_id: string; subscription: string | null };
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

// Numéros jamais réutilisés d'un test à l'autre, comme chez Stripe.
let seq = 0;

export class StripeSimulator {
  calls: Call[] = [];
  subs: Record<string, Sub> = {};
  sessions: Record<string, Session> = {};
  invoices: Invoice[] = [];
  customers = new Set<string>();
  disputes: Record<string, { id: string; status: string; created: number; charge: { customer: string } }> = {};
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
    if (root === "coupons") return id ? missing() : ok({ id: form.get("id") });
    if (root === "prices") return ok({ id: `price_${form.get("lookup_key")}` });
    if (root === "tax_rates") return ok({ id: "txr_1" });
    if (root === "billing_portal") return ok({ id: "bpc_1", url: "https://billing.stripe.test/p" });
    if (root === "customers") {
      if (method === "GET") return this.customers.has(id!) ? ok({ id }) : ok({ id, deleted: true });
      const c = `cus_${++seq}`;
      this.customers.add(c);
      return ok({ id: c });
    }
    if (root === "invoices")
      return ok({
        data: this.invoices
          .filter((i) => i.customer === form.get("customer") && i.status === form.get("status"))
          .map((i) => ({ ...i, hosted_invoice_url: `https://invoice.stripe.test/${i.id}` })),
      });
    if (root === "disputes") {
      if (!id) return ok({ data: Object.values(this.disputes) });
      return this.disputes[id] ? ok(this.disputes[id]) : missing();
    }
    if (root === "checkout") return this.checkout(method, path.split("/")[3], path.split("/")[4], form);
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
      const s: Session = {
        id: `cs_test_${++seq}abc`,
        url: `https://checkout.stripe.test/${seq}`,
        status: "open",
        client_reference_id: form.get("client_reference_id")!,
        subscription: null,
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

  private monthly = (s: Sub) => s.items.data[0]!.price.unit_amount * s.items.data[0]!.quantity;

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
    if (form.has("discounts[0][coupon]")) s.discounts = [form.get("discounts[0][coupon]")];
    if (form.has("default_tax_rates[0]")) s.default_tax_rates = [form.get("default_tax_rates[0]")];
    if (form.has("cancel_at_period_end")) s.cancel_at_period_end = form.get("cancel_at_period_end") === "true";
    if (form.has("cancel_at")) s.cancel_at = form.get("cancel_at") ? Number(form.get("cancel_at")) : null;
    if (form.has("pause_collection[behavior]")) s.pause_collection = { behavior: "void" };
    else if (form.get("pause_collection") === "") s.pause_collection = null;
    return null;
  }

  private bill(s: Sub, cents: number) {
    const paid = !this.declined;
    this.invoices.push({
      id: `in_${++seq}`,
      customer: s.customer,
      status: paid ? "paid" : "open",
      created: this.now,
      amount_remaining: paid ? 0 : cents,
      cents,
    });
    s.status = paid ? "active" : "past_due";
  }

  /** Le membre termine la page de paiement : Stripe crée l'abonnement avec ce qu'ALTAIR a demandé. */
  pay(): { session: string; sub: Sub } {
    const c = this.calls.findLast((x) => x.method === "POST" && x.path === "/checkout/sessions")!.form;
    const session = Object.values(this.sessions).at(-1)!;
    const id = `sub_${++seq}abc`;
    const trial = c.has("subscription_data[trial_end]") ? Number(c.get("subscription_data[trial_end]")) : null;
    const sub: Sub = {
      id,
      status: trial ? "trialing" : "active",
      customer: c.get("customer")!,
      cancel_at: null,
      cancel_at_period_end: false,
      trial_end: trial,
      start_date: this.now,
      discounts: c.has("discounts[0][coupon]") ? [c.get("discounts[0][coupon]")] : [],
      default_tax_rates: [c.get("subscription_data[default_tax_rates][0]")],
      pause_collection: null,
      metadata: Object.fromEntries(
        [...c].flatMap(([k, v]) => {
          const m = /^subscription_data\[metadata\]\[(\w+)\]$/.exec(k);
          return m ? [[m[1]!, v]] : [];
        }),
      ),
      items: {
        data: [
          {
            id: `si_${seq}`,
            quantity: Number(c.get("line_items[0][quantity]")),
            current_period_start: this.now,
            current_period_end: trial ?? this.now + 30 * DAY,
            price: price(c.get("line_items[0][price]")!),
          },
        ],
      },
    };
    this.subs[id] = sub;
    if (!trial) this.bill(sub, this.monthly(sub));
    session.subscription = id;
    session.status = "complete";
    return { session: session.id, sub };
  }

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
      if (i.customer === s.customer && i.status === "open" && (!only || i.id === only)) {
        i.status = "paid";
        i.amount_remaining = 0;
      }
    if (s.status === "past_due") s.status = "active";
  }

  billed = (s: Sub) => this.invoices.filter((i) => i.customer === s.customer).map((i) => i.cents);
  clock = (days = 0) => new Date((this.now + days * DAY) * 1000);
}
