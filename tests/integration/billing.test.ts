import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { accountBillingState, billingAccount, countRealAccounts, grantOffer } from "@/lib/services/billing/offer";
import {
  cancelSubscription,
  changeSubscription,
  finishCheckout,
  handleStripeEvent,
  resumeSubscription,
  startCheckout,
} from "@/lib/services/billing/subscription";
import { membersWithoutOffer, openOfferToMembers, runBilling } from "@/lib/services/billing/billing-run";
import { setModulePacks } from "@/lib/services/account/module-packs";
import { requestAccountClosure } from "@/lib/services/account/account-closure";
import { POST } from "@/app/api/stripe/webhook/route";
import { connectPlatformMailbox, makeTenant, markArchivesTaken, resetTestDatabase } from "./helpers";

/** Offre payante de bout en bout avec un Stripe simulé (aucun appel réseau) : il garde l'état comme le vrai. */
type Sub = {
  id: string;
  status: string;
  customer: string;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  trial_end: number | null;
  start_date: number;
  metadata: Record<string, string>;
  items: { data: { id: string; quantity: number; current_period_end: number; price: { id: string } }[] };
};
const DAY = 86_400;
let calls: { method: string; path: string; form: URLSearchParams }[] = [];
let subs: Record<string, Sub> = {};
let sessions: Record<string, { id: string; url: string; client_reference_id: string; subscription: string | null }> =
  {};
let seq = 0;

function fakeStripe(url: string, init: RequestInit): Response {
  const u = new URL(url);
  const path = u.pathname.replace("/v1", "");
  const form = new URLSearchParams(String(init.body ?? ""));
  const method = init.method!;
  calls.push({ method, path, form });
  const ok = (x: unknown) => Response.json(x);
  const notFound = () => Response.json({ error: { code: "resource_missing" } }, { status: 404 });
  if (method === "GET" && ["/prices", "/tax_rates", "/billing_portal/configurations"].includes(path))
    return ok({ data: [] });
  if (method === "GET" && path.startsWith("/coupons/")) return notFound();
  if (path === "/prices") return ok({ id: `price_${form.get("lookup_key")}` });
  if (path === "/tax_rates") return ok({ id: "txr_1" });
  if (path === "/coupons") return ok({ id: form.get("id") });
  if (path === "/customers") return ok({ id: `cus_${++seq}` });
  if (path === "/checkout/sessions") {
    const id = `cs_test_${++seq}abc`;
    sessions[id] = {
      id,
      url: `https://checkout.stripe.test/${id}`,
      client_reference_id: form.get("client_reference_id")!,
      subscription: null,
    };
    return ok(sessions[id]);
  }
  if (path.endsWith("/expire")) return Response.json({ error: { code: "x" } }, { status: 400 });
  if (path.startsWith("/checkout/sessions/")) return ok(sessions[path.split("/")[3]!]);
  const s = subs[path.split("/")[2]!];
  if (!s) return notFound();
  if (method === "DELETE") s.status = "canceled";
  if (method === "POST") {
    const item = s.items.data[0]!;
    if (form.get("items[0][quantity]")) item.quantity = Number(form.get("items[0][quantity]"));
    if (form.get("items[0][price]")) item.price.id = form.get("items[0][price]")!;
    for (const k of ["packs", "engagement"])
      if (form.get(`metadata[${k}]`)) s.metadata[k] = form.get(`metadata[${k}]`)!;
    if (form.get("cancel_at_period_end")) {
      s.cancel_at_period_end = form.get("cancel_at_period_end") === "true";
      s.cancel_at = s.cancel_at_period_end ? item.current_period_end : null;
    }
    if (form.has("cancel_at")) s.cancel_at = form.get("cancel_at") ? Number(form.get("cancel_at")) : null;
  }
  return ok(s);
}

/** Le membre termine la page de paiement : Stripe crée l'abonnement avec ce qu'ALTAIR a demandé. */
function pay(now: Date) {
  const c = calls.findLast((x) => x.method === "POST" && x.path === "/checkout/sessions")!.form;
  const session = Object.values(sessions).at(-1)!;
  const id = `sub_${++seq}abc`;
  const start = Math.floor(now.getTime() / 1000);
  const trial = c.get("subscription_data[trial_end]") ? Number(c.get("subscription_data[trial_end]")) : null;
  subs[id] = {
    id,
    status: trial ? "trialing" : "active",
    customer: c.get("customer")!,
    cancel_at: null,
    cancel_at_period_end: false,
    trial_end: trial,
    start_date: start,
    metadata: Object.fromEntries(
      ["organization_id", "packs", "engagement"].map((k) => [k, c.get(`subscription_data[metadata][${k}]`)!]),
    ),
    items: {
      data: [
        {
          id: `si_${seq}`,
          quantity: Number(c.get("line_items[0][quantity]")),
          current_period_end: trial ?? start + 30 * DAY,
          price: { id: c.get("line_items[0][price]")! },
        },
      ],
    },
  };
  session.subscription = id;
  return { session: session.id, sub: subs[id]! };
}

type Tenant = Awaited<ReturnType<typeof makeTenant>>;
async function tenant(name: string, establishments = 1): Promise<Tenant> {
  const t = await makeTenant(name);
  const [c] = await db
    .insert(schema.companies)
    .values({ organizationId: t.org.id, legalName: `SAS ${name}` })
    .returning();
  await db.insert(schema.establishments).values(
    Array.from({ length: establishments }, (_, i) => ({
      organizationId: t.org.id,
      companyId: c!.id,
      name: `${name} ${i + 1}`,
    })),
  );
  return t;
}
const grant = (id: string, now?: Date) => db.transaction((tx) => grantOffer(tx, id, now));
const packsOf = async (id: string) =>
  (await db.select().from(schema.organizations).where(eq(schema.organizations.id, id)))[0]!.modulePacks;
const mails = () => db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "abonnement"));

let P: Tenant;
beforeAll(async () => {
  await resetTestDatabase();
  P = await makeTenant("Plateforme");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, P.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, P.userId));
  await connectPlatformMailbox(P.org.id);
});
beforeEach(() => {
  calls = [];
  subs = {};
  sessions = {};
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_simule");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_simule");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => fakeStripe(url, init));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await pool.end();
});

describe("places de l'offre de lancement", () => {
  it("compte les vrais comptes, et la dernière place ne part qu'une fois", async () => {
    expect(await countRealAccounts()).toBe(0);
    const demo = await makeTenant("Demo");
    await db.update(schema.organizations).set({ isDemo: true }).where(eq(schema.organizations.id, demo.org.id));
    const pending = await makeTenant("Attente");
    await db.update(schema.users).set({ emailVerificationPending: true }).where(eq(schema.users.id, pending.userId));
    const nine = [];
    for (let i = 0; i < 9; i++) nine.push(await makeTenant(`Neuf${i}`));
    expect(await countRealAccounts()).toBe(9);
    for (const t of nine) expect(await grant(t.org.id)).toBe("lancement");
    // Deux confirmations au même instant pour une seule place.
    const last = await Promise.all(
      ["Dix", "Onze"].map(async (n) => {
        const t = await makeTenant(n);
        await db.update(schema.users).set({ emailVerificationPending: true }).where(eq(schema.users.id, t.userId));
        return t;
      }),
    );
    const offers = await Promise.all(
      last.map((t) =>
        db.transaction(async (tx) => {
          await tx.update(schema.users).set({ emailVerificationPending: false }).where(eq(schema.users.id, t.userId));
          return grantOffer(tx, t.org.id);
        }),
      ),
    );
    expect(offers.sort()).toEqual(["essai", "lancement"]);
    // Une offre donnée n'est jamais remplacée.
    expect(await grant(nine[0]!.org.id)).toBeNull();
    const all = await db.select().from(schema.billingAccounts);
    expect(all.filter((b) => b.offer === "lancement")).toHaveLength(10);
    await db.delete(schema.memberships).where(
      inArray(
        schema.memberships.organizationId,
        [...nine, ...last].map((t) => t.org.id),
      ),
    );
    await db.delete(schema.billingAccounts);
  });

  it("isolation : un restaurant ne lit que sa propre fiche", async () => {
    const [a, b] = [await tenant("IsoA"), await tenant("IsoB")];
    await grant(a.org.id);
    await grant(b.org.id);
    const seen = await withTenant(a.org.id, () => db.select().from(schema.billingAccounts));
    expect(seen.map((x) => x.organizationId)).toEqual([a.org.id]);
  });
});

describe("abonnement", () => {
  it("s'abonner pendant la période gratuite : premier paiement à sa fin, modules ouverts, accès gardé", async () => {
    const t = await tenant("Abonne");
    await grant(t.org.id);
    const free = (await billingAccount(t.org.id))!.freeUntil;
    const { url } = await startCheckout(t.ctx, { packs: ["haccp", "rh"], commitment: false }, "https://altair.test");
    expect(url).toContain("checkout.stripe.test");
    const f = calls.at(-1)!.form;
    expect(f.get("subscription_data[trial_end]")).toBe(String(Math.floor(free.getTime() / 1000)));
    expect(f.getAll("allowed_payment_method_types[0]").concat(f.getAll("allowed_payment_method_types[1]"))).toEqual([
      "card",
      "sepa_debit",
    ]);
    expect([f.get("line_items[0][quantity]"), f.get("line_items[0][price]")]).toEqual([
      "2",
      "price_altair_module_mensuel",
    ]);
    expect(f.get("subscription_data[default_tax_rates][0]")).toBe("txr_1");
    expect(f.has("discounts[0][coupon]")).toBe(false);
    const price = calls.find((c) => c.method === "POST" && c.path === "/prices")!.form;
    expect([price.get("unit_amount"), price.get("tax_behavior")]).toEqual(["6900", "exclusive"]);

    const p = pay(new Date());
    expect(await finishCheckout(t.ctx, p.session)).toBe(true);
    expect(await billingAccount(t.org.id)).toMatchObject({
      status: "trialing",
      packs: ["haccp", "rh"],
      establishments: 1,
      commitmentStartedAt: null,
    });
    expect(await packsOf(t.org.id)).toEqual(["haccp", "rh"]);
    const later = new Date(free.getTime() + 5 * DAY * 1000);
    expect(await accountBillingState(t.org, later)).toEqual({ kind: "abonne" });
    // Les modules ne se changent plus gratuitement depuis l'accueil, et un second abonnement est refusé.
    await expect(setModulePacks(t.ctx, ["finance"])).rejects.toThrow(/Abonnement/);
    await expect(startCheckout(t.ctx, { packs: ["rh"], commitment: false }, "x")).rejects.toThrow(/déjà un abonnement/);
    await changeSubscription(t.ctx, { packs: ["haccp", "rh", "achats", "marketing"], commitment: false });
    expect(await packsOf(t.org.id)).toHaveLength(5);
    expect(p.sub.items.data[0]).toMatchObject({ quantity: 1, price: { id: "price_altair_complet_mensuel" } });
  });

  it("refus : pas propriétaire, tarif groupe avec un seul établissement, paiement pas ouvert", async () => {
    const t = await tenant("Refus");
    await grant(t.org.id);
    const go = (ctx: Tenant["ctx"], commitment = false) =>
      startCheckout(ctx, { packs: ["rh"], commitment }, "https://x");
    await expect(go({ ...t.ctx, role: "admin" })).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(go(t.ctx, true)).rejects.toThrow(/2 établissements/);
    await expect(startCheckout(t.ctx, { packs: [], commitment: false }, "https://x")).rejects.toThrow(/au moins un/);
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    await expect(go(t.ctx)).rejects.toThrow(/pas encore ouvert/);
    expect(calls).toHaveLength(0);
  });

  it("groupe : remise, engagement au premier paiement, résiliation à la date anniversaire", async () => {
    const t = await tenant("Groupe", 2);
    await grant(t.org.id);
    await startCheckout(t.ctx, { packs: ["achats"], commitment: true }, "https://altair.test");
    const f = calls.at(-1)!.form;
    expect([f.get("discounts[0][coupon]"), f.get("line_items[0][quantity]")]).toEqual(["altair-groupe-15", "2"]);
    const p = pay(new Date());
    await finishCheckout(t.ctx, p.session);
    const a = (await billingAccount(t.org.id))!;
    expect(a.commitmentStartedAt!.getTime()).toBe(p.sub.trial_end! * 1000);
    await expect(changeSubscription(t.ctx, { packs: ["achats"], commitment: false })).rejects.toThrow(/engagement/);
    // Avant le premier paiement : résiliation libre, sans attendre un an.
    await cancelSubscription(t.ctx);
    expect(p.sub.cancel_at_period_end).toBe(true);
    await resumeSubscription(t.ctx);
    expect((await billingAccount(t.org.id))!.cancelAt).toBeNull();
    // Trois mois après le premier paiement : fin à l'anniversaire, et la fermeture du compte attend cette date.
    p.sub.status = "active";
    const later = new Date(a.commitmentStartedAt!.getTime() + 90 * DAY * 1000);
    const end = await cancelSubscription(t.ctx, db, later);
    expect(end!.toISOString().slice(0, 7)).toBe(
      `${a.commitmentStartedAt!.getUTCFullYear() + 1}-${a.commitmentStartedAt!.toISOString().slice(5, 7)}`,
    );
    await markArchivesTaken();
    await expect(requestAccountClosure(t.ctx, { confirmName: t.org.name }, db, later)).rejects.toThrow(
      /engagement se termine/,
    );
  });

  it("événements Stripe : signature exigée, refus de paiement, régularisation, doublon et événement étranger", async () => {
    const t = await tenant("Evenements");
    await grant(t.org.id);
    await startCheckout(t.ctx, { packs: ["rh"], commitment: false }, "https://altair.test");
    const p = pay(new Date());
    const send = (event: unknown, secret = "whsec_simule") => {
      const body = JSON.stringify(event);
      const at = Math.floor(Date.now() / 1000);
      const v1 = createHmac("sha256", secret).update(`${at}.${body}`).digest("hex");
      return POST(
        new Request("https://altair.test/api/stripe/webhook", {
          method: "POST",
          body,
          headers: { "stripe-signature": `t=${at},v1=${v1}` },
        }),
      );
    };
    const updated = { type: "customer.subscription.updated", data: { object: { id: p.sub.id } } };
    expect((await send(updated, "autre")).status).toBe(400);
    expect((await billingAccount(t.org.id))!.status).toBeNull();
    expect((await send(updated)).status).toBe(200);
    expect((await billingAccount(t.org.id))!.status).toBe("trialing");
    p.sub.status = "past_due";
    const failed = {
      type: "invoice.payment_failed",
      data: { object: { id: "in_1", parent: { subscription_details: { subscription: p.sub.id } } } },
    };
    await send(failed);
    const since = (await billingAccount(t.org.id))!.pastDueSince!;
    await send(failed);
    // Un second refus ne redonne pas quatorze jours.
    expect((await billingAccount(t.org.id))!.pastDueSince).toEqual(since);
    expect(await accountBillingState(t.org, new Date(since.getTime() + 15 * DAY * 1000))).toEqual({
      kind: "coupe",
      reason: "impaye",
    });
    p.sub.status = "active";
    await send({ type: "invoice.paid", data: failed.data });
    expect(await billingAccount(t.org.id)).toMatchObject({ status: "active", pastDueSince: null });
    // Abonnement d'un autre client Stripe qui se réclame de ce compte : rien n'est écrit.
    subs.sub_intrus = { ...p.sub, id: "sub_intrus", customer: "cus_autre", status: "canceled" };
    expect(await handleStripeEvent({ type: updated.type, data: { object: { id: "sub_intrus" } } })).toBe(false);
    expect((await billingAccount(t.org.id))!.stripeSubscriptionId).toBe(p.sub.id);
    expect((await send({ type: "charge.succeeded", data: { object: { id: "ch_1" } } })).status).toBe(200);
  });
});

describe("passe automatique et membres déjà inscrits", () => {
  it("membres d'avant l'offre : 6 mois et un e-mail, une seule fois ; personne n'est concerné avant", async () => {
    const t = await tenant("Ancien");
    expect(await accountBillingState(t.org, new Date("2030-01-01"))).toBeNull();
    expect((await membersWithoutOffer(P.userId)).map((m) => m.id)).toContain(t.org.id);
    await expect(openOfferToMembers(t.userId, { ip: null })).rejects.toThrow();
    const r = await openOfferToMembers(P.userId, { ip: null });
    expect(r.members).toBeGreaterThan(0);
    expect(r.mails).toBe(r.members);
    expect((await billingAccount(t.org.id))!.offer).toBe("lancement");
    expect(await openOfferToMembers(P.userId, { ip: null })).toMatchObject({ members: 0, mails: 0 });
  });

  it("rappels une seule fois, établissement ajouté facturé, rien tant que le paiement est fermé", async () => {
    await db.delete(schema.billingAccounts);
    await db.delete(schema.emailOutbox);
    const t = await tenant("Rappel");
    const s = await tenant("Quantite");
    const now = new Date("2027-01-01T10:00:00Z");
    await db
      .insert(schema.billingAccounts)
      .values([{ organizationId: t.org.id, offer: "essai", freeUntil: new Date("2027-01-07T10:00:00Z") }]);
    await grant(s.org.id);
    await startCheckout(s.ctx, { packs: ["rh"], commitment: false }, "https://altair.test");
    const p = pay(new Date());
    await finishCheckout(s.ctx, p.session);
    const [e] = await db.select().from(schema.establishments).where(eq(schema.establishments.organizationId, s.org.id));
    await db
      .insert(schema.establishments)
      .values({ organizationId: s.org.id, companyId: e!.companyId, name: "Deuxième" });

    vi.stubEnv("STRIPE_SECRET_KEY", "");
    expect(await runBilling(now)).toEqual({ mails: 0, quantities: 0, failed: 0 });
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_simule");
    expect(await runBilling(now)).toEqual({ mails: 1, quantities: 1, failed: 0 });
    expect(p.sub.items.data[0]!.quantity).toBe(2);
    expect(await runBilling(now)).toEqual({ mails: 0, quantities: 0, failed: 0 });
    const [m] = await mails();
    expect(m!.text).toContain("7 janvier 2027");
    expect(m!.text).toMatch(/69\s€ HT par module/);
    expect(await runBilling(new Date("2027-01-07T11:00:00Z"))).toMatchObject({ mails: 1 });
    expect((await mails()).some((x) => x.subject.includes("terminée"))).toBe(true);
  });
});
