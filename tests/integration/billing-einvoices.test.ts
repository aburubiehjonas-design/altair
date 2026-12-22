import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { Money } from "@/lib/finance/money";
import type { Fetcher } from "@/lib/pennylane/client";
import { runEinvoices } from "@/lib/services/billing/einvoices";
import { finishCheckout, recentInvoices, startCheckout } from "@/lib/services/billing/subscription";
import { StripeSimulator } from "./stripe-simulator";
import { connectPlatformMailbox, makeTenant, resetTestDatabase } from "./helpers";

/** Factures électroniques des abonnements : Stripe et Pennylane simulés, aucun appel réseau. */
const MIN = 60_000;
const DAY = 86_400_000;
type Json = Record<string, unknown>;

/** Pennylane simulé, avec les règles lues dans sa documentation le 22/12/2026. */
class PennylaneSimulator {
  customers: Json[] = [];
  invoices: (Json & { id: number; e_invoicing: { status: string; reason: string | null } | null })[] = [];
  files = 0;
  calls: string[] = [];
  /** Appel dont le travail est fait mais dont la réponse se perd. */
  lose: string | null = null;
  down = false;
  /** Conversion en Factur-X terminée. */
  converted = true;

  fetch: Fetcher = async (url, init) => {
    const u = new URL(url);
    const path = u.pathname.replace("/api/external/v2", "");
    const call = `${init.method ?? "GET"} ${path.replace(/\d+/, "{id}")}`;
    this.calls.push(call);
    expect(init.headers.Authorization).toBe("Bearer jeton-de-test");
    if (this.down) return this.reply(500);
    const r = this.answer(call, path, u, init.body);
    if (this.lose === call) {
      this.lose = null;
      throw new TypeError("connexion coupée");
    }
    return r;
  };
  private reply(status: number, body?: unknown) {
    return { status, headers: { get: () => null }, text: async () => (body === undefined ? "" : JSON.stringify(body)) };
  }
  private answer(call: string, path: string, u: URL, raw?: string | FormData) {
    const id = Number(/\d+/.exec(path)?.[0]);
    const body = typeof raw === "string" ? (JSON.parse(raw) as Json) : {};
    if (call === "GET /customers") return this.reply(200, { items: this.customers, has_more: false });
    if (call === "POST /company_customers") {
      if (this.customers.some((c) => c.external_reference === body.external_reference)) return this.reply(409);
      const c = { ...body, id: 500 + this.customers.length };
      this.customers.push(c);
      return this.reply(201, c);
    }
    if (call === "PUT /company_customers/{id}") {
      Object.assign(
        this.customers.find((c) => c.id === id)!,
        body,
      );
      return this.reply(200, {});
    }
    if (call === "POST /file_attachments") return this.reply(201, { id: ++this.files });
    if (call === "GET /customer_invoices") {
      const [f] = JSON.parse(u.searchParams.get("filter")!) as { value: string }[];
      return this.reply(200, {
        items: this.invoices.filter((i) => i.external_reference === f!.value),
        has_more: false,
      });
    }
    if (call === "POST /customer_invoices/import") {
      const i = { ...body, id: 900 + this.invoices.length, e_invoicing: null };
      this.invoices.push(i);
      return this.reply(201, i);
    }
    const invoice = this.invoices.find((i) => i.id === id)!;
    if (call === "GET /customer_invoices/{id}") return this.reply(200, invoice);
    if (call === "POST /customer_invoices/{id}/send_to_pa") {
      if (!this.converted || invoice.e_invoicing) return this.reply(422);
      invoice.e_invoicing = { status: "submitted", reason: null };
      return this.reply(204);
    }
    throw new Error(`Pennylane ne connaît pas ${call}`);
  }
}

let stripe: StripeSimulator;
let pennylane: PennylaneSimulator;
let siren = 200_000_000;
// L'heure avance d'un test à l'autre : les factures de Stripe ne sont relues qu'une fois par heure.
let clock = Date.now();
const pdf = (async () => new Response("%PDF-1.7 facture")) as unknown as typeof fetch;
const run = (wait = 0) => {
  clock += wait;
  return runEinvoices(new Date(clock), db, { pennylane: pennylane.fetch, pdf });
};
const rows = () => db.select().from(schema.billingEinvoices);
const alerts = async (org: string) => {
  const A = schema.billingAccounts;
  return (await db.select({ alert: A.alert }).from(A).where(eq(A.organizationId, org)))[0]!.alert;
};

async function member(name: string, companySiren: string | null = String(++siren)) {
  const t = await makeTenant(name);
  const [c] = await db
    .insert(schema.companies)
    .values({ organizationId: t.org.id, legalName: `SAS ${name}`, siren: companySiren })
    .returning();
  await db
    .insert(schema.establishments)
    .values({ organizationId: t.org.id, companyId: c!.id, name: `Bistrot ${name}`, postalCode: "75001" });
  await db
    .insert(schema.billingAccounts)
    .values({ organizationId: t.org.id, offer: "essai", freeUntil: new Date(Date.now() - 1000) });
  return { ...t, siren: companySiren };
}
async function subscriber(name: string, method: "card" | "sepa_debit" = "card") {
  const t = await member(name);
  await startCheckout(t.ctx, { packs: ["haccp"], method }, "https://altair.test");
  await finishCheckout(t.ctx, stripe.pay(method));
  return t;
}

beforeAll(async () => {
  await resetTestDatabase();
  await connectPlatformMailbox((await makeTenant("Plateforme")).org.id);
});
beforeEach(async () => {
  for (const x of [schema.billingEinvoices, schema.billingSubscriptions, schema.billingPayers, schema.billingAccounts])
    await db.delete(x);
  stripe = new StripeSimulator();
  pennylane = new PennylaneSimulator();
  clock += 2 * 3_600_000;
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_simule");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_simule");
  vi.stubEnv("PENNYLANE_BILLING_TOKEN", "jeton-de-test");
  vi.stubGlobal("fetch", stripe.fetch);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await pool.end();
});

describe("facture électronique des abonnements", () => {
  it("facture payée : déposée, convertie, envoyée une seule fois, puis suivie jusqu'à l'acceptation", async () => {
    const t = await subscriber("Payee");
    await run();
    const [i] = pennylane.invoices;
    const source = stripe.invoices[0]!;
    expect(i).toMatchObject({
      external_reference: source.id,
      invoice_number: source.number,
      convert_to_e_invoice: true,
      currency_amount_before_tax: "69.00",
      currency_tax: "13.80",
      currency_amount: "82.80",
      invoice_lines: [{ quantity: 1, raw_currency_unit_price: "69.00", vat_rate: "FR_200", substance: "services" }],
    });
    expect(pennylane.customers).toMatchObject([{ reg_no: t.siren, external_reference: `altair-${source.customer}` }]);
    expect((await recentInvoices(t.ctx))[0]!.electronic).toBe(false);

    expect(await run(6 * MIN)).toEqual({ sent: 1, failed: 0 });
    expect((await recentInvoices(t.ctx))[0]!.electronic).toBe(true);
    i!.e_invoicing!.status = "approved";
    await run(2 * DAY);
    expect((await rows())[0]).toMatchObject({ platformStatus: "approved", error: null });
    const before = pennylane.calls.length;
    await run(2 * DAY);
    expect(pennylane.calls.length).toBe(before);
    expect(pennylane.calls.filter((c) => c.endsWith("send_to_pa"))).toHaveLength(1);
  });

  it("sans jeton Pennylane : rien ne part", async () => {
    vi.stubEnv("PENNYLANE_BILLING_TOKEN", "");
    await subscriber("SansJeton");
    expect(await run()).toEqual({ sent: 0, failed: 0 });
    expect([pennylane.calls, await rows()]).toEqual([[], []]);
  });

  it.each(["POST /company_customers", "POST /customer_invoices/import", "POST /customer_invoices/{id}/send_to_pa"])(
    "réponse perdue sur « %s » : reprise sans aucun doublon",
    async (call) => {
      await subscriber(`Perdue${call.length}`);
      pennylane.lose = call;
      for (let n = 0; n < 5; n++) await run(DAY);
      expect([pennylane.customers.length, pennylane.invoices.length]).toEqual([1, 1]);
      expect(pennylane.calls.filter((c) => c.endsWith("send_to_pa"))).toHaveLength(1);
      expect((await rows())[0]).toMatchObject({ platformStatus: "submitted", error: null, attempts: 0 });
    },
  );

  it("deux passages en même temps : une seule facture déposée", async () => {
    await subscriber("Double");
    await Promise.all([run(), run()]);
    expect(pennylane.invoices).toHaveLength(1);
  });

  it("conversion pas encore terminée : nouvel essai plus tard ; panne qui dure : le fondateur est prévenu une fois", async () => {
    const t = await subscriber("Lente");
    pennylane.converted = false;
    await run();
    expect(await run(6 * MIN)).toEqual({ sent: 0, failed: 1 });
    expect(await alerts(t.org.id)).toBeNull();
    pennylane.converted = true;
    expect(await run(DAY)).toEqual({ sent: 1, failed: 0 });

    const u = await subscriber("Panne");
    pennylane.down = true;
    for (let n = 0; n < 5; n++) await run(DAY);
    expect(await alerts(u.org.id)).toContain("pas encore transmise");
  });

  it("facture refusée par la plateforme : alerte, et plus affichée comme électronique", async () => {
    const t = await subscriber("Refusee");
    await run();
    await run(6 * MIN);
    pennylane.invoices[0]!.e_invoicing = { status: "rejected", reason: "SIREN inconnu" };
    await run(DAY);
    expect(await alerts(t.org.id)).toContain("SIREN inconnu");
    expect((await recentInvoices(t.ctx))[0]!.electronic).toBe(false);
  });

  it("remboursée après l'envoi : avoir demandé ; annulée avant tout dépôt : rien ne part", async () => {
    const t = await subscriber("Annulee");
    await run();
    await run(6 * MIN);
    Object.assign(stripe.invoices[0]!, { post_payment_credit_notes_amount: 8280 });
    await run(DAY);
    expect(await alerts(t.org.id)).toContain("avoir");

    await subscriber("Jamais", "sepa_debit");
    stripe.invoices.at(-1)!.status = "void";
    await run(3 * DAY);
    expect(pennylane.invoices).toHaveLength(1);
  });

  it("prélèvement en attente : envoyée deux jours après son émission, sans attendre la banque", async () => {
    clock = Date.now();
    await subscriber("Attente", "sepa_debit");
    await run();
    expect(await rows()).toHaveLength(0);
    await run(2 * DAY + MIN);
    expect(pennylane.invoices).toHaveLength(1);
  });

  it("changement en cours de mois : lignes négatives réunies en une seule, au total exact", async () => {
    await subscriber("Prorata");
    Object.assign(stripe.invoices[0]!, {
      cents: 6187,
      total_excluding_tax: 6187,
      total: 7424,
      lines: {
        data: [
          { description: "Reste", quantity: 1, amount: -2300 },
          { description: "Ajout", quantity: 1, amount: 8487 },
        ],
      },
    });
    await run();
    const [i] = pennylane.invoices;
    expect(i!.invoice_lines).toMatchObject([{ quantity: 1, raw_currency_unit_price: "61.87", currency_tax: "12.37" }]);
    expect(Money.of("61.87").add(Money.of("12.37")).toFixed()).toBe(i!.currency_amount);
  });

  it("TVA inattendue ou adresse incomplète : rien n'est déposé, la raison est gardée", async () => {
    await subscriber("Tva");
    Object.assign(stripe.invoices[0]!, { total: 6900 });
    await run();
    expect([pennylane.files, pennylane.invoices]).toEqual([0, []]);
    expect((await rows())[0]!.error).toContain("TVA");
  });

  it("société sans SIREN : le paiement demande d'abord de l'ajouter", async () => {
    const t = await member("SansSiren", null);
    await expect(startCheckout(t.ctx, { packs: ["haccp"] }, "https://altair.test")).rejects.toThrow(/SIREN/);
    expect(Object.keys(stripe.sessions)).toHaveLength(0);
  });
});
