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
  endSubscriptionForErasure,
  finishCheckout,
  openUnpaidInvoice,
  resumeSubscription,
  startCheckout,
} from "@/lib/services/billing/subscription";
import { handleStripeEvent } from "@/lib/services/billing/subscription-sync";
import { membersWithoutOffer, openOfferToMembers, runBilling } from "@/lib/services/billing/billing-run";
import { billingOverview, clearBillingAlert, setFreeUntil, settleDisputes } from "@/lib/services/billing/billing-admin";
import { PACK_CODES, type PackCode } from "@/lib/modules/packs";
import { setModulePacks } from "@/lib/services/account/module-packs";
import { requestAccountClosure } from "@/lib/services/account/account-closure";
import { POST } from "@/app/api/stripe/webhook/route";
import { StripeSimulator, type Sub } from "./stripe-simulator";
import { connectPlatformMailbox, makeTenant, markArchivesTaken, resetTestDatabase } from "./helpers";

/** Offre payante de bout en bout avec un Stripe simulé (aucun appel réseau), contrôlé avec l'API officielle de Stripe. */
const DAY = 86_400;
let stripe = new StripeSimulator();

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
      postalCode: "75001",
    })),
  );
  return t;
}
const grant = (id: string, now?: Date) => db.transaction((tx) => grantOffer(tx, id, now));
const packsOf = async (id: string) =>
  (await db.select().from(schema.organizations).where(eq(schema.organizations.id, id)))[0]!.modulePacks;
const mails = () => db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "abonnement"));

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
const updated = (s: Sub) => ({ type: "customer.subscription.updated", data: { object: { id: s.id } } });
const addEstablishment = async (t: Tenant, name: string) => {
  const [c] = await db.select().from(schema.companies).where(eq(schema.companies.organizationId, t.org.id));
  const [e] = await db
    .insert(schema.establishments)
    .values({ organizationId: t.org.id, companyId: c!.id, name })
    .returning();
  return e!.id;
};
/** Compte dont la période gratuite est finie, abonné et payé aujourd'hui. */
async function subscriber(name: string, packs: PackCode[], establishments = 1, commitment = false) {
  const t = await tenant(name, establishments);
  await db
    .insert(schema.billingAccounts)
    .values({ organizationId: t.org.id, offer: "essai", freeUntil: new Date(Date.now() - 1000) });
  await startCheckout(t.ctx, { packs, commitment }, "https://altair.test");
  const p = stripe.pay();
  await finishCheckout(t.ctx, p.session);
  return { ...t, sub: p.sub };
}
const change = (t: Tenant, packs: PackCode[], commitment = false) => changeSubscription(t.ctx, { packs, commitment });
const line = (s: Sub) => [s.items.data[0]!.price.id, s.items.data[0]!.quantity];
const state = async (t: Tenant, now?: Date) => accountBillingState(t.org, now);

let P: Tenant;
beforeAll(async () => {
  await resetTestDatabase();
  P = await makeTenant("Plateforme");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, P.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, P.userId));
  await connectPlatformMailbox(P.org.id);
});
beforeEach(() => {
  stripe = new StripeSimulator();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_simule");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_simule");
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => stripe.fetch(url, init));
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
  it("s'abonner pendant la période gratuite : premier paiement à sa fin, tous les modules ouverts jusque-là", async () => {
    const t = await tenant("Abonne");
    await grant(t.org.id);
    const free = (await billingAccount(t.org.id))!.freeUntil;
    const { url } = await startCheckout(t.ctx, { packs: ["haccp", "rh"], commitment: false }, "https://altair.test");
    expect(url).toContain("checkout.stripe.test");
    const f = stripe.calls.at(-1)!.form;
    expect(f.get("subscription_data[trial_end]")).toBe(String(Math.floor(free.getTime() / 1000)));
    expect([f.get("allowed_payment_method_types[0]"), f.get("allowed_payment_method_types[1]")]).toEqual([
      "card",
      "sepa_debit",
    ]);
    expect([f.get("line_items[0][quantity]"), f.get("line_items[0][price]")]).toEqual([
      "2",
      "price_altair_module_mensuel",
    ]);
    expect(f.get("subscription_data[default_tax_rates][0]")).toBe("txr_1");
    expect(f.has("discounts[0][coupon]")).toBe(false);
    // Facture valable en France : vendeur identifié, TVA, retard de paiement.
    expect(f.get("subscription_data[invoice_settings][footer]")).toMatch(/AJM.*980 376 040.*FR56980376040[^]*40 €/);
    const price = stripe.calls.find((c) => c.method === "POST" && c.path === "/prices")!.form;
    expect([price.get("unit_amount"), price.get("tax_behavior")]).toEqual(["6900", "exclusive"]);

    const p = stripe.pay();
    expect(await finishCheckout(t.ctx, p.session)).toBe(true);
    expect(await billingAccount(t.org.id)).toMatchObject({
      status: "trialing",
      packs: ["haccp", "rh"],
      establishments: 1,
      paidPacks: null,
      commitmentStartedAt: null,
      checkoutSessionId: null,
    });
    await setModulePacks(t.ctx, [...PACK_CODES]);
    expect(await packsOf(t.org.id)).toHaveLength(5);
    expect(await state(t, new Date(free.getTime() + 5 * DAY * 1000))).toEqual({ kind: "abonne" });
    await expect(startCheckout(t.ctx, { packs: ["rh"], commitment: false }, "x")).rejects.toThrow(/déjà un abonnement/);
    // Changer pendant la période gratuite ne coûte rien ; à la première facture, seuls les modules payés restent.
    await change(t, ["haccp"]);
    expect(stripe.invoices).toHaveLength(0);
    stripe.renew(p.sub);
    await send(updated(p.sub));
    expect(stripe.billed(p.sub)).toEqual([6900]);
    expect(await packsOf(t.org.id)).toEqual(["haccp"]);
    // Et ils ne se changent plus gratuitement depuis l'accueil.
    await expect(setModulePacks(t.ctx, ["finance"])).rejects.toThrow(/Abonnement/);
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
    expect(stripe.calls).toHaveLength(0);
  });

  it("groupe : remise, engagement au premier paiement, résiliation à la date anniversaire", async () => {
    const t = await tenant("Groupe", 2);
    await grant(t.org.id);
    await startCheckout(t.ctx, { packs: ["achats"], commitment: true }, "https://altair.test");
    const f = stripe.calls.at(-1)!.form;
    expect([f.get("discounts[0][coupon]"), f.get("line_items[0][quantity]")]).toEqual(["altair-groupe-15", "2"]);
    const p = stripe.pay();
    await finishCheckout(t.ctx, p.session);
    const a = (await billingAccount(t.org.id))!;
    expect(a.commitmentStartedAt!.getTime()).toBe(p.sub.trial_end! * 1000);
    await expect(change(t, ["achats"])).rejects.toThrow(/engagement/);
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
});

describe("audit 1 : payer moins que ce qu'on utilise", () => {
  it("échanger un module contre un autre ne donne pas les deux pour le prix d'un", async () => {
    const t = await subscriber("Echange", ["haccp"]);
    stripe.now += 10 * DAY;
    await change(t, ["rh"]);
    // RH payé tout de suite pour les 20 jours restants (69 € × 20 / 30), HACCP gardé jusqu'à la fin du mois payé.
    expect(stripe.billed(t.sub)).toEqual([6900, 4600]);
    expect(await packsOf(t.org.id)).toEqual(["haccp", "rh"]);
    expect(await billingAccount(t.org.id)).toMatchObject({ packs: ["rh"], paidPacks: ["haccp", "rh"] });
    // Revenir en arrière, puis encore : déjà payé, rien de plus et rien de moins.
    await change(t, ["haccp"]);
    await change(t, ["rh"]);
    expect(stripe.billed(t.sub)).toHaveLength(2);
    // Le mois suivant : un seul module facturé, un seul ouvert.
    stripe.renew(t.sub);
    await send(updated(t.sub));
    expect(stripe.billed(t.sub).at(-1)).toBe(6900);
    expect(await packsOf(t.org.id)).toEqual(["rh"]);
  });

  it("retirer un module : pas d'avoir, ouvert jusqu'à la fin du mois, moins cher ensuite", async () => {
    const t = await subscriber("Retrait", ["haccp", "rh", "achats"]);
    await change(t, ["haccp"]);
    expect(stripe.billed(t.sub)).toEqual([20700]);
    expect(await packsOf(t.org.id)).toHaveLength(3);
    expect(line(t.sub)).toEqual(["price_altair_module_mensuel", 1]);
    stripe.renew(t.sub);
    expect(stripe.billed(t.sub).at(-1)).toBe(6900);
  });

  it("passage à la formule complète : seule la différence est facturée", async () => {
    const t = await subscriber("Complet", ["haccp", "rh", "achats"]);
    await change(t, ["haccp", "rh", "achats", "marketing"]);
    expect(stripe.billed(t.sub)).toEqual([20700, 4200]);
    expect(line(t.sub)).toEqual(["price_altair_complet_mensuel", 1]);
    expect(await packsOf(t.org.id)).toHaveLength(5);
  });

  it("paiement refusé pendant un changement : rien ne s'ouvre, rien ne change", async () => {
    const t = await subscriber("RefusBanque", ["haccp", "rh"]);
    await change(t, ["haccp"]);
    const before = structuredClone(t.sub);
    stripe.declined = true;
    await expect(change(t, ["haccp", "achats"])).rejects.toThrow(/banque a refusé/);
    expect(line(t.sub)).toEqual(line(before));
    expect(t.sub.status).toBe("active");
    expect(await packsOf(t.org.id)).toEqual(["haccp", "rh"]);
    expect(stripe.billed(t.sub)).toHaveLength(1);
  });

  it("faux second établissement pour la remise : deux établissements facturés au moins pendant l'engagement", async () => {
    const t = await subscriber("FauxGroupe", ["rh"], 1);
    const extra = await addEstablishment(t, "Fictif");
    await change(t, ["rh"], true);
    // L'engagement part du prochain mois facturé, à la date de facturation.
    const a = (await billingAccount(t.org.id))!;
    expect(a.commitmentStartedAt!.getTime()).toBe(t.sub.items.data[0]!.current_period_end * 1000);
    await db.delete(schema.establishments).where(eq(schema.establishments.id, extra));
    await runBilling(stripe.clock(1));
    expect(line(t.sub)[1]).toBe(2);
    expect((await billingAccount(t.org.id))!.establishments).toBe(2);
  });

  it("établissement ajouté : facturé tout de suite ; retiré : au prochain mois, sans avoir", async () => {
    const t = await subscriber("Etabs", ["rh"]);
    const extra = await addEstablishment(t, "Deuxième");
    stripe.now += 15 * DAY;
    expect(await runBilling(stripe.clock())).toMatchObject({ quantities: 1, failed: 0 });
    expect(stripe.billed(t.sub)).toEqual([6900, 3450]);
    const [m] = (await mails()).filter((x) => x.subject.includes("établissements"));
    expect(m!.text).toMatch(/2 établissements : 138\s€ HT, soit 165,60\s€ TTC/);
    await db.delete(schema.establishments).where(eq(schema.establishments.id, extra));
    await runBilling(stripe.clock());
    // Recréé puis supprimé dans le même mois : déjà payé.
    await addEstablishment(t, "Troisième");
    await runBilling(stripe.clock());
    expect(stripe.billed(t.sub)).toHaveLength(2);
  });

  it("une seule période gratuite par entreprise, même avec une autre adresse ou après suppression", async () => {
    const first = await tenant("Unique");
    await db
      .update(schema.companies)
      .set({ siren: "123456782" })
      .where(eq(schema.companies.organizationId, first.org.id));
    const start = new Date("2026-06-01T10:00:00Z");
    await grant(first.org.id, start);
    const until = (await billingAccount(first.org.id))!.freeUntil;
    // Compte effacé : l'empreinte reste.
    await db.delete(schema.billingAccounts).where(eq(schema.billingAccounts.organizationId, first.org.id));
    const again = await tenant("Autrenom");
    await db
      .update(schema.companies)
      .set({ siren: "123456782" })
      .where(eq(schema.companies.organizationId, again.org.id));
    expect(await grant(again.org.id, start)).toBe("essai");
    expect((await billingAccount(again.org.id))!.freeUntil).toEqual(until);
    expect(await state(again, new Date(until.getTime() + 1000))).toEqual({ kind: "coupe", reason: "deja-utilisee" });

    // SIREN ajouté après coup : la date est ramenée à la première, avec sept jours et un e-mail.
    const late = await tenant("Tardif");
    await grant(late.org.id);
    const now = new Date();
    await runBilling(now);
    expect((await billingAccount(late.org.id))!.freeUntil.getTime()).toBeGreaterThan(now.getTime() + 40 * DAY * 1000);
    await db
      .update(schema.companies)
      .set({ siren: "123456782" })
      .where(eq(schema.companies.organizationId, late.org.id));
    const next = new Date(now.getTime() + DAY * 1000);
    await runBilling(next);
    expect((await billingAccount(late.org.id))!.freeUntil.getTime()).toBeLessThanOrEqual(
      Math.max(until.getTime(), next.getTime() + 7 * DAY * 1000),
    );
    // Erreur (restaurant racheté) : le fondateur redonne la période gratuite, et la règle ne revient pas.
    const day = new Date(Date.now() + 90 * DAY * 1000).toISOString().slice(0, 10);
    await setFreeUntil(P.userId, late.org.id, day, { ip: null });
    await runBilling(new Date(next.getTime() + DAY * 1000));
    expect((await billingAccount(late.org.id))!.freeUntil.toISOString().slice(0, 10)).toBe(day);
    await expect(setFreeUntil(late.userId, late.org.id, day, { ip: null })).rejects.toThrow();
    expect(() => setFreeUntil(P.userId, late.org.id, "2099-01-01", { ip: null })).toThrow(/un an/);
  });

  it("arrêter de payer puis se réabonner : la facture se règle d'abord", async () => {
    const t = await subscriber("Dette", ["rh"]);
    stripe.declined = true;
    stripe.renew(t.sub);
    await send(updated(t.sub));
    stripe.subs[t.sub.id]!.status = "canceled";
    await send({ ...updated(t.sub), type: "customer.subscription.deleted" });
    expect(await state(t)).toEqual({ kind: "coupe", reason: "impaye" });
    stripe.declined = false;
    await expect(startCheckout(t.ctx, { packs: ["rh"], commitment: false }, "https://x")).rejects.toThrow(
      /facture reste à régler/,
    );
    expect((await openUnpaidInvoice(t.ctx))!.url).toContain("invoice.stripe.test");
    stripe.settle(t.sub);
    expect(await openUnpaidInvoice(t.ctx)).toBeNull();
    expect(await state(t)).toEqual({ kind: "coupe", reason: "resilie" });
    await startCheckout(t.ctx, { packs: ["rh"], commitment: false }, "https://x");
  });

  it("prélèvement contesté après coup : 14 jours, puis coupé et plus rien de facturé, jusqu'au règlement", async () => {
    const t = await subscriber("Conteste", ["rh"]);
    stripe.disputes.dp_1abc = {
      id: "dp_1abc",
      status: "lost",
      created: stripe.now,
      charge: { customer: t.sub.customer },
    };
    expect((await send({ type: "charge.dispute.created", data: { object: { id: "dp_1abc" } } })).status).toBe(200);
    expect(await state(t)).toMatchObject({ kind: "impaye", dispute: true });
    await expect(change(t, ["rh", "haccp"])).rejects.toThrow(/contesté/);
    await runBilling(stripe.clock(15));
    expect(t.sub.status).toBe("canceled");
    expect(await state(t, stripe.clock(15))).toEqual({ kind: "coupe", reason: "litige" });
    expect((await mails()).some((m) => m.subject.includes("à vérifier : Conteste"))).toBe(true);
    await expect(startCheckout(t.ctx, { packs: ["rh"], commitment: false }, "https://x")).rejects.toThrow(/contesté/);
    expect((await billingOverview(P.userId)).toCheck.map((x) => x.id)).toContain(t.org.id);
    await settleDisputes(P.userId, t.org.id, { ip: null });
    await startCheckout(t.ctx, { packs: ["rh"], commitment: false }, "https://x");
  });
});

describe("audits 2 et 4 : un seul prélèvement, jamais oublié", () => {
  it("deux onglets de paiement : un seul abonnement, jamais deux", async () => {
    const t = await tenant("Onglets");
    await grant(t.org.id);
    const open = () => startCheckout(t.ctx, { packs: ["rh"], commitment: false }, "https://altair.test");
    await Promise.all([open(), open()]);
    expect(stripe.customers.size).toBe(1);
    expect(Object.values(stripe.sessions).map((s) => s.status)).toEqual(["expired", "open"]);
    // Payé dans un onglet, puis nouvel essai dans l'autre avant l'événement : l'abonnement est repris.
    const p = stripe.pay();
    await expect(open()).rejects.toThrow(/déjà enregistré/);
    expect((await billingAccount(t.org.id))!.stripeSubscriptionId).toBe(p.sub.id);
  });

  it("deux abonnements malgré tout : le second est arrêté et le fondateur prévenu", async () => {
    const t = await subscriber("Double", ["rh"]);
    const twin = { ...structuredClone(t.sub), id: "sub_jumeau" };
    stripe.subs.sub_jumeau = twin;
    await send(updated(twin));
    expect([t.sub.status, twin.status]).toEqual(["active", "canceled"]);
    expect(await billingAccount(t.org.id)).toMatchObject({ stripeSubscriptionId: t.sub.id });
    expect((await billingAccount(t.org.id))!.alert).toContain("sub_jumeau");
    await clearBillingAlert(P.userId, t.org.id, { ip: null });
    expect((await billingAccount(t.org.id))!.alert).toBeNull();
  });

  it("événement perdu : la vérification du jour retrouve le paiement", async () => {
    const t = await tenant("Perdu");
    await grant(t.org.id);
    await startCheckout(t.ctx, { packs: ["rh"], commitment: false }, "https://altair.test");
    const p = stripe.pay();
    await db.update(schema.billingAccounts).set({ checkedAt: null });
    await runBilling();
    expect(await billingAccount(t.org.id)).toMatchObject({ stripeSubscriptionId: p.sub.id, status: "trialing" });
  });

  it("réponse perdue au milieu d'un changement : payé une fois, et la bonne formule le mois suivant", async () => {
    const t = await subscriber("Coupure", ["haccp"]);
    stripe.loseNextAnswer = true;
    await change(t, ["rh"]);
    expect(stripe.billed(t.sub)).toEqual([6900, 6900]);
    expect(await packsOf(t.org.id)).toEqual(["haccp", "rh"]);
    expect(line(t.sub)).toEqual(["price_altair_module_mensuel", 1]);
    // Panne entre deux étapes : la ligne ne correspond plus à la formule, la vérification du jour la corrige sans facturer.
    t.sub.items.data[0]!.quantity = 2;
    t.sub.default_tax_rates = [];
    await runBilling(stripe.clock(1));
    expect(line(t.sub)[1]).toBe(1);
    expect(t.sub.default_tax_rates).toEqual(["txr_1"]);
    expect(stripe.billed(t.sub)).toHaveLength(2);
  });

  it("Stripe en panne : rien n'est écrit, l'événement sera renvoyé ; événements étrangers ignorés", async () => {
    const t = await subscriber("Panne", ["rh"]);
    stripe.down = "GET /subscriptions";
    expect((await send(updated(t.sub))).status).toBe(500);
    await expect(cancelSubscription(t.ctx)).rejects.toThrow();
    stripe.down = null;
    expect((await billingAccount(t.org.id))!.status).toBe("active");
    expect((await send(updated(t.sub), "autre")).status).toBe(400);
    // Abonnement inconnu, sans marque ALTAIR, ou d'un autre client qui se réclame de ce compte : 200 et rien d'écrit.
    stripe.subs.sub_intrus = { ...t.sub, id: "sub_intrus", customer: "cus_autre", status: "canceled" };
    stripe.subs.sub_nu = { ...t.sub, id: "sub_nu", metadata: {} };
    for (const id of ["sub_intrus", "sub_nu", "sub_inconnu"])
      expect((await send({ type: "customer.subscription.updated", data: { object: { id } } })).status).toBe(200);
    expect((await billingAccount(t.org.id))!.stripeSubscriptionId).toBe(t.sub.id);
    expect(await handleStripeEvent({ type: "charge.succeeded", data: { object: { id: "ch_1" } } })).toBe(false);
  });

  it("événements en même temps que le membre agit : l'état final est celui de Stripe", async () => {
    const t = await subscriber("Course", ["rh"]);
    await Promise.all([change(t, ["rh", "haccp"]), send(updated(t.sub)), send(updated(t.sub)), send(updated(t.sub))]);
    expect(await billingAccount(t.org.id)).toMatchObject({ packs: ["haccp", "rh"], paidPacks: ["haccp", "rh"] });
    expect(stripe.billed(t.sub)).toEqual([6900, 6900]);
  });
});

describe("audits 3 et 5 : impayés, coupure, suspension, fermeture", () => {
  it("prélèvement refusé : 14 jours, deux e-mails, coupure, aucun mois facturé dans le vide, réouverture au règlement", async () => {
    const t = await subscriber("Impaye", ["rh"]);
    await db.delete(schema.emailOutbox);
    stripe.declined = true;
    stripe.renew(t.sub);
    const failed = {
      type: "invoice.payment_failed",
      data: { object: { id: "in_1", parent: { subscription_details: { subscription: t.sub.id } } } },
    };
    await send(failed);
    const since = (await billingAccount(t.org.id))!.pastDueSince!;
    await send(failed);
    // Un second refus ne redonne pas quatorze jours, et la formule ne bouge plus.
    expect((await billingAccount(t.org.id))!.pastDueSince).toEqual(since);
    await expect(change(t, ["rh", "haccp"])).rejects.toThrow(/facture reste à régler/);
    const at = (days: number) => new Date(since.getTime() + days * DAY * 1000);
    for (const d of [0, 1, 12, 13]) await runBilling(at(d));
    expect((await mails()).filter((m) => m.subject.includes("n'est pas passé"))).toHaveLength(2);
    expect((await state(t, at(13)))!.kind).toBe("impaye");
    await runBilling(at(15));
    expect(await state(t, at(15))).toEqual({ kind: "coupe", reason: "impaye" });
    expect((await mails()).filter((m) => m.subject.includes("accès est arrêté"))).toHaveLength(1);
    // Accès arrêté : ses e-mails et publications automatiques aussi.
    const stopped = async () =>
      (await db.select().from(schema.organizations).where(eq(schema.organizations.id, t.org.id)))[0]!.serviceStoppedAt;
    expect(await stopped()).not.toBeNull();
    // L'abonnement s'arrête avant la facture du mois suivant ; la dette reste due.
    const end = new Date(t.sub.items.data[0]!.current_period_end * 1000);
    await runBilling(new Date(end.getTime() - DAY * 1000));
    expect(t.sub.status).toBe("canceled");
    expect(stripe.invoices.filter((i) => i.customer === t.sub.customer && i.status === "open")).toHaveLength(1);
    expect((await state(t))!.kind).toBe("coupe");
    stripe.settle(t.sub);
    await send({ ...failed, type: "invoice.paid" });
    expect((await billingAccount(t.org.id))!.pastDueSince).toBeNull();
  });

  it("régularisé dans les temps : l'accès continue ; payer la dernière facture n'efface pas l'ancienne", async () => {
    const t = await subscriber("Regul", ["rh"]);
    stripe.declined = true;
    stripe.renew(t.sub);
    stripe.invoices.push({
      id: "in_vieille",
      customer: t.sub.customer,
      status: "open",
      created: Math.floor(Date.now() / 1000) - 20 * DAY,
      amount_remaining: 6900,
      cents: 6900,
    });
    await send(updated(t.sub));
    stripe.settle(t.sub, stripe.invoices.find((i) => i.status === "open" && i.id !== "in_vieille")!.id);
    await send(updated(t.sub));
    expect((await state(t))!.kind).toBe("impaye");
    stripe.settle(t.sub);
    await send(updated(t.sub));
    expect(await state(t)).toEqual({ kind: "abonne" });
  });

  it("compte suspendu par ALTAIR : rien de facturé ; repris à la réactivation", async () => {
    const t = await subscriber("Suspendu", ["rh"]);
    const suspend = (d: Date | null) =>
      db.update(schema.organizations).set({ suspendedAt: d }).where(eq(schema.organizations.id, t.org.id));
    await suspend(new Date());
    await runBilling();
    expect(t.sub.pause_collection).toEqual({ behavior: "void" });
    stripe.renew(t.sub);
    expect(stripe.billed(t.sub)).toHaveLength(1);
    await suspend(null);
    await runBilling();
    expect(t.sub.pause_collection).toBeNull();
  });

  it("résiliation : ouvert jusqu'à la fin du mois payé, puis arrêté sans autre facture", async () => {
    const t = await subscriber("Resilie", ["rh"]);
    const end = await cancelSubscription(t.ctx);
    expect(end!.getTime()).toBe(t.sub.items.data[0]!.current_period_end * 1000);
    await expect(change(t, ["haccp"])).rejects.toThrow(/résiliation est prévue/);
    stripe.renew(t.sub);
    await send(updated(t.sub));
    expect(await state(t)).toEqual({ kind: "coupe", reason: "resilie" });
    expect(stripe.billed(t.sub)).toHaveLength(1);
  });

  it("compte effacé : abonnement arrêté et page de paiement encore ouverte fermée", async () => {
    const t = await subscriber("Efface", ["rh"]);
    await endSubscriptionForErasure(t.org.id);
    expect(t.sub.status).toBe("canceled");
    const w = await tenant("Efface2");
    await grant(w.org.id);
    await startCheckout(w.ctx, { packs: ["rh"], commitment: false }, "https://x");
    await endSubscriptionForErasure(w.org.id);
    expect(Object.values(stripe.sessions).at(-1)!.status).toBe("expired");
  });

  it("paiement ouvert après la fin d'une période gratuite : sept jours et un e-mail avant la coupure", async () => {
    const t = await tenant("Surprise");
    const now = new Date();
    await db.insert(schema.billingAccounts).values({
      organizationId: t.org.id,
      offer: "essai",
      freeUntil: new Date(now.getTime() - 20 * DAY * 1000),
    });
    expect((await state(t, now))!.kind).toBe("gratuit");
    await runBilling(now);
    const until = (await billingAccount(t.org.id))!.freeUntil;
    expect(Math.round((until.getTime() - now.getTime()) / (DAY * 1000))).toBe(7);
    await runBilling(new Date(until.getTime() + 1000));
    expect(await state(t, new Date(until.getTime() + 1000))).toEqual({ kind: "coupe", reason: "fin-gratuite" });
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
    await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.isDemo, false));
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
    const p = stripe.pay();
    await finishCheckout(s.ctx, p.session);
    await addEstablishment(s, "Deuxième");

    vi.stubEnv("STRIPE_SECRET_KEY", "");
    expect(await runBilling(now)).toEqual({ mails: 0, quantities: 0, failed: 0 });
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_simule");
    expect(await runBilling(now)).toEqual({ mails: 2, quantities: 1, failed: 0 });
    expect(p.sub.items.data[0]!.quantity).toBe(2);
    expect(await runBilling(now)).toEqual({ mails: 0, quantities: 0, failed: 0 });
    const m = (await mails()).find((x) => x.text.includes("7 janvier 2027"));
    expect(m!.text).toMatch(/69\s€ HT par module/);
    expect(await runBilling(new Date("2027-01-07T11:00:00Z"))).toMatchObject({ mails: 1 });
    expect((await mails()).some((x) => x.subject.includes("terminée"))).toBe(true);
  });
});
