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
  recentInvoices,
  resumeSubscription,
  startCheckout,
} from "@/lib/services/billing/subscription";
import { linesOf, payersOf, handleStripeEvent } from "@/lib/services/billing/subscription-sync";
import { membersWithoutOffer, openOfferToMembers, runBilling } from "@/lib/services/billing/billing-run";
import {
  allowDespiteDebt,
  billingOverview,
  clearBillingAlert,
  setFreeUntil,
  settleDisputes,
} from "@/lib/services/billing/billing-admin";
import { WEBHOOK_EVENTS, stripeReadiness } from "@/lib/services/billing/readiness";
import { purgeOldTrials } from "@/lib/services/billing/trials";
import { PACK_CODES, type PackCode } from "@/lib/modules/packs";
import { setModulePacks } from "@/lib/services/account/module-packs";
import { requestAccountClosure, runAccountClosures } from "@/lib/services/account/account-closure";
import { POST } from "@/app/api/stripe/webhook/route";
import { StripeSimulator, nextSiren, type Sub } from "./stripe-simulator";
import { connectPlatformMailbox, makeTenant, markArchivesTaken, resetTestDatabase } from "./helpers";

/** Offre payante de bout en bout avec un Stripe simulé (aucun appel réseau), contrôlé avec l'API officielle de Stripe. */
const DAY = 86_400;
let stripe = new StripeSimulator();

type Tenant = Awaited<ReturnType<typeof makeTenant>>;
/** `companies` : une société par établissement au lieu d'une seule pour tous. */
async function tenant(name: string, establishments = 1, companies = false): Promise<Tenant> {
  const t = await makeTenant(name);
  let company = "";
  for (let i = 0; i < establishments; i++) {
    if (!i || companies)
      company = (
        await db
          .insert(schema.companies)
          .values({ organizationId: t.org.id, legalName: `SAS ${name}${i ? ` ${i + 1}` : ""}`, siren: nextSiren() })
          .returning()
      )[0]!.id;
    await db.insert(schema.establishments).values({
      organizationId: t.org.id,
      companyId: company,
      name: `${name} ${i + 1}`,
      postalCode: "75001",
      createdAt: new Date(Date.now() - 1000 * (establishments - i)),
    });
  }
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
/** Compte dont la période gratuite est finie (d'une minute : l'horloge du test part à la seconde), abonné et payé aujourd'hui. */
async function subscriber(name: string, packs: PackCode[], establishments = 1, method: "card" | "sepa_debit" = "card") {
  const t = await tenant(name, establishments);
  await expired(t);
  await startCheckout(t.ctx, { packs, method }, "https://altair.test");
  await finishCheckout(t.ctx, stripe.pay(method));
  const subs = stripe.live(t.org.id);
  return { ...t, sub: subs[0]!, subs };
}
const expired = (t: Tenant) =>
  db
    .insert(schema.billingAccounts)
    .values({ organizationId: t.org.id, offer: "essai", freeUntil: new Date(Date.now() - 60_000) });
const change = (t: Tenant, packs: PackCode[]) => changeSubscription(t.ctx, { packs });
/** Abonnements en place d'un compte, tels qu'ALTAIR les a enregistrés. */
const lines = async (t: Tenant) => (await linesOf(db, t.org.id)).filter((l) => l.status !== "canceled");
const reminded = (t: Tenant, at: Date) =>
  db
    .update(schema.billingAccounts)
    .set({ checkedAt: null, updatedAt: at })
    .where(eq(schema.billingAccounts.organizationId, t.org.id));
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
beforeEach(async () => {
  // La passe automatique parcourt tous les comptes : ceux des tests précédents la ralentissent, et leur Stripe n'existe plus.
  await db.delete(schema.billingSubscriptions);
  await db.delete(schema.billingPayers);
  await db.delete(schema.billingAccounts);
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
    await db
      .update(schema.companies)
      .set({ siren: "980376040", vatNumber: "FR 56 980376040" })
      .where(eq(schema.companies.organizationId, t.org.id));
    await grant(t.org.id);
    const free = (await billingAccount(t.org.id))!.freeUntil;
    const { url } = await startCheckout(t.ctx, { packs: ["haccp", "rh"], method: "sepa_debit" }, "https://altair.test");
    expect(url).toContain("checkout.stripe.test");
    const f = stripe.calls.at(-1)!.form;
    expect([f.get("mode"), f.get("allowed_payment_method_types[0]")]).toEqual(["setup", "sepa_debit"]);
    expect(f.has("allowed_payment_method_types[1]")).toBe(false);
    // Le montant et la date sont écrits sur la page de Stripe, qui ne les affiche pas d'elle-même.
    expect(f.get("custom_text[submit][message]")).toMatch(
      /^SAS Abonne : 138\s€ HT, soit 165,60\s€ TTC par mois pour Abonne 1\. Premier paiement le /,
    );
    // Facture au nom de la société, avec son SIREN et sa TVA.
    const c = [...stripe.customers.values()][0]!.form;
    expect([c.get("name"), c.get("invoice_settings[custom_fields][0][value]"), c.get("tax_id_data[0][value]")]).toEqual(
      ["SAS Abonne", "980376040", "FR56980376040"],
    );
    // Rien n'est créé ni débité tant que la page de Stripe n'est pas terminée.
    expect(stripe.live(t.org.id)).toHaveLength(0);

    expect(await finishCheckout(t.ctx, stripe.pay("sepa_debit"))).toBe(true);
    const [sub] = stripe.live(t.org.id);
    expect(sub).toMatchObject({ status: "trialing", trial_end: Math.floor(free.getTime() / 1000), discounts: [] });
    expect(line(sub!)).toEqual(["price_altair_module_mensuel", 2]);
    expect(sub!.default_tax_rates).toEqual(["txr_1"]);
    // Facture valable en France : vendeur identifié, retard de paiement, et l'établissement concerné.
    expect(sub!.invoice_settings.footer).toMatch(/AJM.*980 376 040.*FR56980376040[^]*40 €/);
    expect(sub!.invoice_settings.custom_fields).toEqual([
      { name: "Établissement", value: "Abonne 1" },
      { name: "SIREN", value: "980376040" },
    ]);
    const price = stripe.calls.find((x) => x.method === "POST" && x.path === "/prices")!.form;
    expect([price.get("unit_amount"), price.get("tax_behavior")]).toEqual(["6900", "exclusive"]);
    expect(await billingAccount(t.org.id)).toMatchObject({
      status: "trialing",
      packs: ["haccp", "rh"],
      establishments: 1,
      paidPacks: null,
    });
    expect((await payersOf(db, t.org.id))[0]).toMatchObject({
      checkoutSessionId: null,
      method: { type: "sepa_debit", label: "Prélèvement SEPA •••• 3000" },
    });
    await setModulePacks(t.ctx, [...PACK_CODES]);
    expect(await packsOf(t.org.id)).toHaveLength(5);
    expect(await state(t, new Date(free.getTime() + 5 * DAY * 1000))).toEqual({ kind: "abonne" });
    await expect(startCheckout(t.ctx, { packs: ["rh"] }, "x")).rejects.toThrow(/déjà un abonnement/);
    // Changer pendant la période gratuite ne coûte rien ; à la première facture, seuls les modules payés restent.
    await change(t, ["haccp"]);
    expect(stripe.invoices).toHaveLength(0);
    stripe.renew(sub!);
    await send(updated(sub!));
    expect(stripe.billed(sub!)).toEqual([6900]);
    expect(await packsOf(t.org.id)).toEqual(["haccp"]);
    // Et ils ne se changent plus gratuitement depuis l'accueil.
    await expect(setModulePacks(t.ctx, ["finance"])).rejects.toThrow(/Abonnement/);
  });

  it("refus : pas propriétaire, aucun module, aucun établissement, paiement pas ouvert", async () => {
    const t = await tenant("Refus");
    await grant(t.org.id);
    const go = (ctx: Tenant["ctx"]) => startCheckout(ctx, { packs: ["rh"] }, "https://x");
    await expect(go({ ...t.ctx, role: "admin" })).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(startCheckout(t.ctx, { packs: [] }, "https://x")).rejects.toThrow(/au moins un/);
    const empty = await tenant("Vide", 0);
    await grant(empty.org.id);
    await expect(go(empty.ctx)).rejects.toThrow(/Créez d'abord/);
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    await expect(go(t.ctx)).rejects.toThrow(/pas encore ouvert/);
    expect(stripe.calls).toHaveLength(0);
  });

  it("prélèvement pas encore activé chez Stripe : la page s'ouvre quand même, avec les deux moyens", async () => {
    const t = await tenant("SansSepa");
    await grant(t.org.id);
    stripe.inactive = ["sepa_debit"];
    expect((await startCheckout(t.ctx, { packs: ["rh"], method: "sepa_debit" }, "https://x")).url).toBeTruthy();
    expect(stripe.calls.at(-1)!.form.get("allowed_payment_method_types[1]")).toBe("sepa_debit");
  });
});

describe("un abonnement et une facture par établissement, remise automatique", () => {
  const discounts = (t: Tenant) => stripe.live(t.org.id).map((s) => s.discounts.length);

  it("deux établissements : deux factures remisées de 15 %, sans engagement ni case à cocher", async () => {
    const t = await subscriber("Duo", ["achats"], 2);
    expect(stripe.live(t.org.id)).toHaveLength(2);
    expect(t.subs.map((s) => stripe.billed(s))).toEqual([[5865], [5865]]);
    expect(stripe.customers.size).toBe(1);
    expect(await billingAccount(t.org.id)).toMatchObject({ establishments: 2, status: "active" });
    const rows = await recentInvoices(t.ctx);
    expect(rows.map((r) => [r.place, r.ttc.toFixed(), r.state]).sort()).toEqual([
      ["Duo 1", "70.38", "payee"],
      ["Duo 2", "70.38", "payee"],
    ]);
    // Résiliation au mois : les deux s'arrêtent ensemble, et la fermeture du compte n'attend pas un an.
    await cancelSubscription(t.ctx);
    expect(t.subs.map((s) => s.cancel_at_period_end)).toEqual([true, true]);
    await markArchivesTaken();
    await requestAccountClosure(t.ctx, { confirmName: t.org.name });
  });

  it("deuxième établissement ajouté : débité au jour près, même date que le premier, remise sur les deux", async () => {
    const t = await subscriber("Etabs", ["rh"]);
    const extra = await addEstablishment(t, "Deuxième");
    stripe.now += 15 * DAY;
    expect(await runBilling(stripe.clock())).toMatchObject({ quantities: 1, failed: 0 });
    const [first, second] = stripe.live(t.org.id);
    // Moitié du mois à 58,65 € ; la première facture, déjà payée, ne change pas : la remise vaut dès la suivante.
    expect([stripe.billed(first!), stripe.billed(second!)]).toEqual([[6900], [2933]]);
    expect(second!.items.data[0]!.current_period_end).toBe(first!.items.data[0]!.current_period_end);
    expect(discounts(t)).toEqual([1, 1]);
    const [m] = (await mails()).filter((x) => x.subject.includes("établissements"));
    expect(m!.text).toMatch(/2 établissements, avec la remise de 15 % : 117,30\s€ HT, soit 140,76\s€ TTC/);
    // Une seconde passe ne facture rien de plus.
    await runBilling(stripe.clock());
    expect(stripe.invoices.filter((i) => i.customer === first!.customer)).toHaveLength(2);
    // Supprimé : arrêt à la fin du mois payé, et le prix normal revient tout seul sur celui qui reste.
    await db.delete(schema.establishments).where(eq(schema.establishments.id, extra));
    await runBilling(stripe.clock());
    expect(second!.cancel_at_period_end).toBe(true);
    expect(first!.cancel_at_period_end).toBe(false);
    expect(first!.discounts).toEqual([]);
    expect(await state(t)).toEqual({ kind: "abonne" });
    stripe.renew(second!);
    stripe.now -= 1;
    stripe.renew(first!);
    expect(stripe.billed(first!)).toEqual([6900, 6900]);
    expect(stripe.billed(second!)).toHaveLength(1);
  });

  it("établissement supprimé puis recréé le même mois : son abonnement est repris, rien n'est payé deux fois", async () => {
    const t = await subscriber("Recree", ["rh"]);
    await db.delete(schema.establishments).where(eq(schema.establishments.organizationId, t.org.id));
    const again = await addEstablishment(t, "Nouveau nom");
    await runBilling(stripe.clock(1));
    expect(stripe.live(t.org.id)).toHaveLength(1);
    expect(stripe.billed(t.sub)).toEqual([6900]);
    expect(t.sub).toMatchObject({ cancel_at_period_end: false, metadata: { establishment_id: again } });
  });

  it("une société par restaurant : chacune paie avec son compte, et la remise vient quand la seconde est abonnée", async () => {
    const t = await tenant("Societes", 2, true);
    await expired(t);
    await startCheckout(t.ctx, { packs: ["rh"], method: "card" }, "https://x");
    await finishCheckout(t.ctx, stripe.pay("card"));
    expect(stripe.live(t.org.id).map((s) => stripe.billed(s))).toEqual([[6900]]);
    // Un seul établissement payé : plein tarif, et c'est ce que la page de paiement avait annoncé.
    expect(stripe.calls.find((c) => c.path === "/checkout/sessions")!.form.get("custom_text[submit][message]")).toMatch(
      /: 69\s€ HT, soit 82,80\s€ TTC par mois pour Societes 1\. Premier paiement aujourd'hui/,
    );
    // L'accès s'ouvre, avec quatorze jours pour abonner le second ; ensuite tout s'arrête.
    expect(await state(t)).toMatchObject({ kind: "impaye", why: "etablissement" });
    expect(await state(t, stripe.clock(15))).toEqual({ kind: "coupe", reason: "etablissement" });
    await runBilling(stripe.clock());
    expect((await mails()).some((m) => m.subject.includes("n'a pas encore d'abonnement"))).toBe(true);
    // Les modules sont ceux du compte, même si une autre liste est envoyée.
    await startCheckout(t.ctx, { packs: ["finance"], method: "sepa_debit" }, "https://x");
    expect(stripe.calls.at(-1)!.form.get("custom_text[submit][message]")).toMatch(/^SAS Societes 2 : 58,65/);
    await finishCheckout(t.ctx, stripe.pay("sepa_debit"));
    const [a, b] = stripe.live(t.org.id);
    expect(a!.customer).not.toBe(b!.customer);
    expect(line(b!)).toEqual(line(a!));
    expect(discounts(t)).toEqual([1, 1]);
    expect(await state(t)).toEqual({ kind: "abonne" });
    expect((await payersOf(db, t.org.id)).map((p) => p.method?.type)).toEqual(["card", "sepa_debit"]);
  });

  it("changer de modules : tous les établissements suivent, chacun sur sa facture", async () => {
    const t = await subscriber("DuoChange", ["rh"], 2);
    stripe.now += 15 * DAY;
    await change(t, ["rh", "haccp"]);
    expect(t.subs.map((s) => stripe.billed(s))).toEqual([
      [5865, 2933],
      [5865, 2933],
    ]);
    expect(await billingAccount(t.org.id)).toMatchObject({ packs: ["haccp", "rh"], paidPacks: ["haccp", "rh"] });
  });

  it("panne après le premier établissement : la passe suivante termine le changement", async () => {
    const t = await subscriber("DuoPanne", ["rh"], 2);
    stripe.down = `POST /subscriptions/${t.subs[1]!.id}`;
    await change(t, ["rh", "haccp"]);
    expect(t.subs.map((s) => line(s)[1])).toEqual([2, 1]);
    stripe.down = null;
    await runBilling(stripe.clock());
    expect(t.subs.map((s) => line(s)[1])).toEqual([2, 2]);
    await runBilling(stripe.clock());
    expect(t.subs.map((s) => stripe.billed(s).length)).toEqual([2, 2]);
  });

  it("résilier puis ajouter un établissement : pas d'abonnement surprise, et pas d'accès gratuit sans fin", async () => {
    const t = await subscriber("DuoResilie", ["rh"]);
    await cancelSubscription(t.ctx);
    await addEstablishment(t, "Après");
    await runBilling(stripe.clock());
    expect(stripe.live(t.org.id)).toHaveLength(1);
    expect(await state(t, stripe.clock(15))).toEqual({ kind: "coupe", reason: "etablissement" });
    // Il change d'avis : tout reprend, et le second établissement est abonné à la passe suivante.
    await resumeSubscription(t.ctx);
    await runBilling(stripe.clock());
    expect(stripe.live(t.org.id).map((s) => s.cancel_at_period_end)).toEqual([false, false]);
    expect(await state(t)).toEqual({ kind: "abonne" });
  });

  it("dette d'un établissement supprimé : elle reste due par le compte", async () => {
    const t = await subscriber("DetteSupprimee", ["rh"], 2);
    stripe.declined = true;
    stripe.renew(t.subs[1]!);
    await send(updated(t.subs[1]!));
    const { establishmentId } = (await lines(t)).find((l) => l.stripeSubscriptionId === t.subs[1]!.id)!;
    await db.delete(schema.establishments).where(eq(schema.establishments.id, establishmentId));
    t.subs[1]!.status = "canceled";
    await send(updated(t.subs[1]!));
    await reminded(t, new Date());
    await runBilling();
    expect(await state(t)).toMatchObject({ kind: "impaye", why: "refus" });
    stripe.settle(t.subs[1]!);
    await send(updated(t.subs[1]!));
    expect(await state(t)).toEqual({ kind: "abonne" });
  });

  it("société renommée, SIREN et SIRET ajoutés après coup : les factures suivantes portent les bons noms", async () => {
    const t = await subscriber("Renomme", ["rh"]);
    await db
      .update(schema.companies)
      .set({ legalName: "SARL Nouveau nom", siren: "980376040" })
      .where(eq(schema.companies.organizationId, t.org.id));
    await db
      .update(schema.establishments)
      .set({ name: "Nouvelle enseigne", siret: "98037604000019" })
      .where(eq(schema.establishments.organizationId, t.org.id));
    await runBilling(stripe.clock(1));
    const f = stripe.customers.get(t.sub.customer)!.form;
    expect([f.get("name"), f.get("invoice_settings[custom_fields][0][value]")]).toEqual([
      "SARL Nouveau nom",
      "980376040",
    ]);
    expect(t.sub.invoice_settings.custom_fields.map((x) => x.value)).toEqual([
      "Nouvelle enseigne",
      "980376040",
      "98037604000019",
    ]);
    // Une fois à jour, plus rien n'est renvoyé à Stripe.
    const sent = stripe.calls.filter((c) => c.method === "POST").length;
    await runBilling(stripe.clock(2));
    expect(stripe.calls.filter((c) => c.method === "POST")).toHaveLength(sent);
  });

  it("résilier et reprendre chaque mois ne redonne pas quatorze jours à l'établissement jamais abonné", async () => {
    const t = await tenant("Cycle", 2, true);
    await expired(t);
    const pay = async () => {
      await startCheckout(t.ctx, { packs: ["rh"], method: "card" }, "https://x");
      await finishCheckout(t.ctx, stripe.pay("card"));
    };
    await pay();
    const since = (await billingAccount(t.org.id))!.missingSince;
    expect(since).not.toBeNull();
    const [first] = stripe.live(t.org.id);
    await cancelSubscription(t.ctx);
    stripe.renew(first!);
    await send(updated(first!));
    expect(await state(t)).toMatchObject({ kind: "coupe" });
    expect((await billingAccount(t.org.id))!.missingSince).toEqual(since);
    // Reprendre demande aussi le paiement du second : la page annonce les deux établissements, remise comprise.
    await startCheckout(t.ctx, { packs: ["rh"], method: "card" }, "https://x");
    expect(stripe.calls.at(-1)!.form.get("custom_text[submit][message]")).toMatch(/117,30\s€ HT.*Cycle 1, Cycle 2/);
    await finishCheckout(t.ctx, stripe.pay("card"));
    expect(stripe.live(t.org.id)).toHaveLength(2);
    expect(await state(t)).toEqual({ kind: "abonne" });
  });
});

describe("prélèvement SEPA", () => {
  it("en cours à la banque : accès ouvert, « en cours » sur la facture ; accepté : payée", async () => {
    const t = await subscriber("SepaOk", ["rh"], 1, "sepa_debit");
    expect(await state(t)).toEqual({ kind: "abonne" });
    expect((await recentInvoices(t.ctx))[0]).toMatchObject({ state: "en-cours" });
    // Un prélèvement en route n'est pas une dette : un autre établissement peut s'ajouter.
    await runBilling(stripe.clock(5));
    expect(await state(t, stripe.clock(5))).toEqual({ kind: "abonne" });
    stripe.bank(t.sub, true);
    await send(updated(t.sub));
    expect((await recentInvoices(t.ctx))[0]).toMatchObject({ state: "payee" });
  });

  it("rejeté par la banque après un mois payé : quatorze jours, facture à régler, puis coupé", async () => {
    const t = await subscriber("SepaRejet", ["rh"], 1, "sepa_debit");
    stripe.bank(t.sub, true);
    stripe.renew(t.sub);
    stripe.bank(t.sub, false);
    await send(updated(t.sub));
    expect(await state(t)).toMatchObject({ kind: "impaye", why: "refus" });
    expect((await state(t, new Date(Date.now() + 13 * DAY * 1000)))!.kind).toBe("impaye");
    expect((await recentInvoices(t.ctx))[0]).toMatchObject({ state: "a-regler" });
    expect((await openUnpaidInvoice(t.ctx))!.url).toContain("invoice.stripe.test");
    expect(await state(t, stripe.clock(15))).toEqual({ kind: "coupe", reason: "impaye" });
  });

  it("tout premier prélèvement rejeté : trois jours seulement, un IBAN vide n'offre pas quatorze jours", async () => {
    const t = await subscriber("IbanVide", ["rh"], 1, "sepa_debit");
    stripe.bank(t.sub, false);
    await send(updated(t.sub));
    const s = await state(t);
    expect(s).toMatchObject({ kind: "impaye", why: "refus" });
    const left = (s as { until: Date }).until.getTime() - Date.now();
    expect(Math.round(left / (DAY * 1000))).toBe(3);
    expect(await state(t, new Date(Date.now() + 3.1 * DAY * 1000))).toEqual({ kind: "coupe", reason: "impaye" });
  });

  it("réponse de la banque jamais reçue : une facture ouverte depuis plus de quinze jours devient une dette", async () => {
    const t = await subscriber("SepaPerdu", ["rh"], 1, "sepa_debit");
    await reminded(t, new Date());
    await runBilling(stripe.clock(16));
    expect(await state(t, stripe.clock(16))).toMatchObject({ kind: "impaye", why: "refus" });
  });

  it("IBAN changé dans l'espace de facturation : affiché tout de suite, pour tous les établissements", async () => {
    const t = await subscriber("SepaChange", ["rh"], 2);
    stripe.customers.get(t.sub.customer)!.method = { id: "pm_sepa", type: "sepa_debit", sepa_debit: { last4: "3000" } };
    await send({ type: "customer.updated", data: { object: { id: t.sub.customer } } });
    expect((await payersOf(db, t.org.id))[0]!.method!.label).toBe("Prélèvement SEPA •••• 3000");
    // Aucun abonnement ne garde l'ancienne carte pour lui.
    expect(stripe.calls.some((c) => c.path.startsWith("/subscriptions") && c.form.has("default_payment_method"))).toBe(
      false,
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

  it("faux second établissement pour la remise : la remise ne vient que s'il est payé, et part avec lui", async () => {
    const t = await tenant("FauxGroupe", 2, true);
    await expired(t);
    await startCheckout(t.ctx, { packs: ["rh"] }, "https://x");
    await finishCheckout(t.ctx, stripe.pay());
    // Deux établissements dans ALTAIR, un seul payé : plein tarif.
    await runBilling(stripe.clock());
    const [sub] = stripe.live(t.org.id);
    expect([stripe.billed(sub!), sub!.discounts]).toEqual([[6900], []]);
  });

  it("premier débit refusé : rien ne s'ouvre, une seule demande à la banque, puis la facture se règle", async () => {
    const t = await tenant("PremierRefus");
    await expired(t);
    stripe.declined = true;
    await startCheckout(t.ctx, { packs: ["rh"] }, "https://x");
    expect(await finishCheckout(t.ctx, stripe.pay())).toBe(false);
    const [sub] = stripe.live(t.org.id);
    expect(sub!.status).toBe("incomplete");
    expect((await state(t))!.kind).not.toBe("abonne");
    await runBilling(stripe.clock());
    await expect(startCheckout(t.ctx, { packs: ["rh"] }, "https://x")).rejects.toThrow(/facture reste à régler/);
    expect(stripe.invoices.filter((i) => i.customer === sub!.customer)).toHaveLength(1);
    expect((await openUnpaidInvoice(t.ctx))!.url).toBeTruthy();
    stripe.settle(sub!);
    await send(updated(sub!));
    expect(await state(t)).toEqual({ kind: "abonne" });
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
    await expect(startCheckout(t.ctx, { packs: ["rh"] }, "https://x")).rejects.toThrow(/facture reste à régler/);
    expect((await openUnpaidInvoice(t.ctx))!.url).toContain("invoice.stripe.test");
    stripe.settle(t.sub);
    expect(await openUnpaidInvoice(t.ctx)).toBeNull();
    expect(await state(t)).toEqual({ kind: "coupe", reason: "resilie" });
    await startCheckout(t.ctx, { packs: ["rh"] }, "https://x");
  });

  it("prélèvement contesté après coup : 14 jours, puis coupé et plus rien de facturé, jusqu'au règlement", async () => {
    const t = await subscriber("Conteste", ["rh"]);
    stripe.disputes.dp_1abc = {
      id: "dp_1abc",
      status: "lost",
      created: stripe.now,
      charge: { customer: t.sub.customer, payment_method_details: { type: "sepa_debit" } },
    };
    expect((await send({ type: "charge.dispute.created", data: { object: { id: "dp_1abc" } } })).status).toBe(200);
    expect(await state(t)).toMatchObject({ kind: "impaye", why: "litige" });
    expect((await billingAccount(t.org.id))!.alert).toContain("décision est définitive");
    await expect(change(t, ["rh", "haccp"])).rejects.toThrow(/contesté/);
    await runBilling(stripe.clock(15));
    expect(t.sub.status).toBe("canceled");
    expect(await state(t, stripe.clock(15))).toEqual({ kind: "coupe", reason: "litige" });
    expect((await mails()).some((m) => m.subject.includes("à vérifier : Conteste"))).toBe(true);
    await expect(startCheckout(t.ctx, { packs: ["rh"] }, "https://x")).rejects.toThrow(/contesté/);
    expect((await billingOverview(P.userId)).toCheck.map((x) => x.id)).toContain(t.org.id);
    await settleDisputes(P.userId, t.org.id, { ip: null });
    await startCheckout(t.ctx, { packs: ["rh"] }, "https://x");
  });
});

describe("audit du 23/12 : repartir de zéro pour ne pas payer", () => {
  /** Fermeture de compte demandée il y a plus de trente jours : la vraie suppression, données comprises. */
  const erase = async (t: Tenant) => {
    await db
      .update(schema.organizations)
      .set({ closureRequestedAt: new Date(Date.now() - 40 * DAY * 1000), closureRequestedBy: t.userId })
      .where(eq(schema.organizations.id, t.org.id));
    expect(await runAccountClosures()).toEqual({ closed: 1, failed: 0 });
    expect(await billingAccount(t.org.id)).toBeNull();
  };
  const sirenOf = async (t: Tenant) =>
    (await db.select().from(schema.companies).where(eq(schema.companies.organizationId, t.org.id)))[0]!.siren!;
  const rename = (t: Tenant, siren: string) =>
    db.update(schema.companies).set({ siren }).where(eq(schema.companies.organizationId, t.org.id));

  it("compte fermé sans payer, puis nouveau compte de la même société : l'ancienne facture se règle d'abord", async () => {
    const t = await subscriber("Fuite", ["rh"], 1, "sepa_debit");
    const siren = await sirenOf(t);
    await erase(t);
    const again = await tenant("Repart");
    await rename(again, siren);
    await expired(again);
    const subscribe = () => startCheckout(again.ctx, { packs: ["rh"] }, "https://x");
    // Sous l'isolation de son restaurant, comme sur le site.
    await expect(withTenant(again.org.id, subscribe)).rejects.toThrow(/ancien compte/);
    expect((await billingAccount(again.org.id))!.alert).toContain(t.sub.customer);
    // Un autre restaurant n'est pas concerné.
    const other = await tenant("Voisin");
    await expired(other);
    await startCheckout(other.ctx, { packs: ["rh"] }, "https://x");
    // Facture réglée : le nouveau compte s'abonne sans rien demander à personne.
    stripe.settle(t.sub);
    expect((await subscribe()).url).toContain("checkout.stripe.test");
  });

  it("dette réglée dans l'ancien compte : elle ne bloque plus ; paiement contesté : le fondateur décide", async () => {
    const t = await subscriber("Precedent", ["rh"]);
    const again = await tenant("Second");
    await rename(again, await sirenOf(t));
    await expired(again);
    const subscribe = () => startCheckout(again.ctx, { packs: ["rh"] }, "https://x");
    const dispute = { created: stripe.now, charge: { customer: t.sub.customer } };
    stripe.disputes.dp_2abc = { id: "dp_2abc", status: "needs_response", ...dispute };
    await send({ type: "charge.dispute.created", data: { object: { id: "dp_2abc" } } });
    await expect(subscribe()).rejects.toThrow(/ancien compte/);
    await settleDisputes(P.userId, t.org.id, { ip: null });
    await subscribe();
    stripe.disputes.dp_3abc = { id: "dp_3abc", status: "needs_response", ...dispute };
    await send({ type: "charge.dispute.created", data: { object: { id: "dp_3abc" } } });
    await expect(subscribe()).rejects.toThrow(/ancien compte/);
    await expect(allowDespiteDebt(again.userId, again.org.id, { ip: null })).rejects.toThrow();
    await allowDespiteDebt(P.userId, again.org.id, { ip: null });
    await subscribe();
  });

  it("SIREN ajouté juste avant de payer : il compte pour la période gratuite d'un compte suivant", async () => {
    const t = await tenant("SansSiren");
    const siren = await sirenOf(t);
    await db.update(schema.companies).set({ siren: null }).where(eq(schema.companies.organizationId, t.org.id));
    await grant(t.org.id, new Date("2026-06-01T10:00:00Z"));
    await db
      .update(schema.billingAccounts)
      .set({ freeUntil: new Date(Date.now() - 60_000) })
      .where(eq(schema.billingAccounts.organizationId, t.org.id));
    await rename(t, siren);
    await startCheckout(t.ctx, { packs: ["rh"] }, "https://x");
    await erase(t);
    const again = await tenant("Suivant");
    await rename(again, siren);
    await grant(again.org.id);
    expect((await state(again))!.kind).toBe("coupe");
  });

  it("empreintes : gardées tant que le compte existe ou qu'une dette est récente, puis effacées après trois ans", async () => {
    const T = schema.billingTrials;
    const t = await tenant("Vivant");
    const gone = "00000000-0000-4000-8000-000000000000";
    const freeUntil = new Date("2020-01-01T00:00:00Z");
    await db.insert(T).values([
      { keyHash: "vivant", accountRef: t.org.id, freeUntil },
      { keyHash: "efface", accountRef: gone, freeUntil },
      { keyHash: "endette", accountRef: gone, freeUntil, debts: { cus_x: "facture" }, debtAt: new Date() },
    ]);
    await purgeOldTrials(db, new Date());
    const left = await db.select().from(T).where(eq(T.freeUntil, freeUntil));
    expect(left.map((r) => r.keyHash).sort()).toEqual(["endette", "vivant"]);
  });

  it("SIREN inventé : refusé par la clé de contrôle", async () => {
    const t = await tenant("Invente");
    await rename(t, "123456789");
    await expired(t);
    await expect(startCheckout(t.ctx, { packs: ["rh"] }, "https://x")).rejects.toThrow(/n'est pas valide/);
  });

  it("établissement supprimé puis recréé sans cesse : le délai continue au lieu de recommencer", async () => {
    const t = await tenant("Yoyo", 2, true);
    await expired(t);
    await startCheckout(t.ctx, { packs: ["rh"], method: "card" }, "https://x");
    await finishCheckout(t.ctx, stripe.pay("card"));
    const [, second] = await db
      .select()
      .from(schema.companies)
      .where(eq(schema.companies.organizationId, t.org.id))
      .orderBy(schema.companies.createdAt);
    const places = eq(schema.establishments.companyId, second!.id);
    const at = (d: number) => new Date(Date.now() + d * DAY * 1000);
    await db.delete(schema.establishments).where(places);
    await reminded(t, new Date());
    await runBilling(at(13));
    expect((await billingAccount(t.org.id))!.missingSince).toBeNull();
    const add = { organizationId: t.org.id, companyId: second!.id, name: "Recréé" };
    await db.insert(schema.establishments).values(add);
    await reminded(t, new Date());
    await runBilling(at(13.1));
    expect(await state(t, at(16))).toMatchObject({ kind: "impaye", why: "etablissement" });
    expect(await state(t, at(16.2))).toEqual({ kind: "coupe", reason: "etablissement" });
  });

  it("facture restée en brouillon, ou compte illisible depuis deux jours : le fondateur est prévenu", async () => {
    const t = await subscriber("Brouillon", ["rh"]);
    const alert = async () => (await billingAccount(t.org.id))!.alert ?? "";
    stripe.renew(t.sub);
    const draft = stripe.invoices.at(-1)!;
    Object.assign(draft, { status: "draft", amount_remaining: draft.total });
    await reminded(t, new Date());
    await runBilling(stripe.clock(1));
    expect(await alert()).toBe("");
    await reminded(t, new Date());
    await runBilling(stripe.clock(3));
    expect(await alert()).toContain(draft.id);
    stripe.down = "GET /customers";
    await runBilling(stripe.clock(4));
    expect(await alert()).not.toContain("depuis deux jours");
    expect((await runBilling(stripe.clock(6))).failed).toBe(1);
    expect(await alert()).toContain("depuis deux jours");
    expect((await mails()).filter((m) => m.subject.includes("à vérifier : Brouillon"))).toHaveLength(2);
  });
});

describe("prêt à encaisser ? contrôle du compte Stripe", () => {
  const url = "https://altair.paris/api/stripe/webhook";
  const read = async () =>
    Object.fromEntries((await stripeReadiness(P.userId)).map((c) => [c.code.replace("stripe-", ""), c]));
  const account = (name: string, sepa = "active") => ({
    id: "acct_1",
    charges_enabled: true,
    payouts_enabled: true,
    capabilities: { card_payments: "active", sepa_debit_payments: sepa },
    settings: { dashboard: { display_name: name } },
  });
  beforeEach(() => vi.stubEnv("APP_URL", "https://altair.paris"));

  it("tout est réglé : rien à signaler ; réservé au fondateur ; rien sans clés", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_simule");
    stripe.account = account("AJM SAS");
    stripe.endpoints = [{ url, status: "enabled", enabled_events: [...WEBHOOK_EVENTS] }];
    expect(Object.values(await read()).map((c) => c.status)).toEqual(Array(6).fill("ok"));
    const other = await tenant("Curieux");
    await expect(stripeReadiness(other.userId)).rejects.toThrow();
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    expect(await stripeReadiness(P.userId)).toEqual([]);
  });

  it("compte d'une autre activité, prélèvement éteint, événement oublié : dit au fondateur", async () => {
    // « Ajmal » contient AJM sans être AJM.
    for (const name of ["Autre activité", "Ajmal"]) {
      stripe.account = account(name, "pending");
      expect((await read()).compte).toMatchObject({ status: "panne", detail: expect.stringContaining(name) });
    }
    stripe.endpoints = [{ url, status: "enabled", enabled_events: WEBHOOK_EVENTS.filter((e) => e !== "invoice.paid") }];
    let r = await read();
    expect(r.mode!.status).toBe("attention");
    expect(r.sepa!.status).toBe("attention");
    expect(r.evenements).toMatchObject({ status: "attention", detail: expect.stringContaining("invoice.paid") });
    stripe.endpoints[0]!.status = "disabled";
    stripe.down = "GET /account";
    r = await read();
    expect(r.evenements!.status).toBe("panne");
    expect(r.compte!.status).toBe("inconnu");
  });
});

describe("audits 2 et 4 : un seul prélèvement, jamais oublié", () => {
  it("deux onglets de paiement : un seul abonnement, jamais deux", async () => {
    const t = await tenant("Onglets");
    await grant(t.org.id);
    const open = () => startCheckout(t.ctx, { packs: ["rh"] }, "https://altair.test");
    await Promise.all([open(), open()]);
    expect(stripe.customers.size).toBe(1);
    expect(Object.values(stripe.sessions).map((s) => s.status)).toEqual(["expired", "open"]);
    // Terminé dans un onglet, puis nouvel essai dans l'autre avant l'événement : l'abonnement est repris.
    stripe.pay();
    await expect(open()).rejects.toThrow(/déjà enregistré/);
    expect(stripe.live(t.org.id)).toHaveLength(1);
    expect(await lines(t)).toHaveLength(1);
  });

  it("réponse perdue à la création : l'abonnement est retrouvé, jamais créé deux fois", async () => {
    const t = await tenant("Creation");
    await expired(t);
    await startCheckout(t.ctx, { packs: ["rh"] }, "https://altair.test");
    stripe.loseNextAnswer = true;
    expect(await finishCheckout(t.ctx, stripe.pay())).toBe(true);
    expect(stripe.live(t.org.id).map((s) => stripe.billed(s))).toEqual([[6900]]);
  });

  it("deux abonnements malgré tout : le second est arrêté et le fondateur prévenu", async () => {
    const t = await subscriber("Double", ["rh"]);
    const twin = { ...structuredClone(t.sub), id: "sub_jumeau" };
    stripe.subs.sub_jumeau = twin;
    await send(updated(twin));
    expect([t.sub.status, twin.status]).toEqual(["active", "canceled"]);
    expect((await lines(t)).map((l) => l.stripeSubscriptionId)).toEqual([t.sub.id]);
    expect((await billingAccount(t.org.id))!.alert).toContain("sub_jumeau");
    await clearBillingAlert(P.userId, t.org.id, { ip: null });
    expect((await billingAccount(t.org.id))!.alert).toBeNull();
  });

  it("événement perdu : la vérification du jour retrouve le paiement", async () => {
    const t = await tenant("Perdu");
    await grant(t.org.id);
    await startCheckout(t.ctx, { packs: ["rh"] }, "https://altair.test");
    stripe.pay();
    await db.update(schema.billingAccounts).set({ checkedAt: null });
    await runBilling();
    expect(await billingAccount(t.org.id)).toMatchObject({ status: "trialing", establishments: 1 });
  });

  it("onglet fermé juste après la page de Stripe : l'événement abonne le compte sans son retour", async () => {
    const t = await tenant("Ferme");
    await grant(t.org.id);
    await startCheckout(t.ctx, { packs: ["rh"] }, "https://altair.test");
    const id = stripe.pay();
    const done = { type: "checkout.session.completed", data: { object: { id } } };
    expect((await send(done)).status).toBe(200);
    expect((await send(done)).status).toBe(200);
    expect(stripe.live(t.org.id)).toHaveLength(1);
    expect((await billingAccount(t.org.id))!.status).toBe("trialing");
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
    expect((await linesOf(db, t.org.id)).map((l) => l.stripeSubscriptionId)).toEqual([t.sub.id]);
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
    const [owner] = await db.select().from(schema.users).where(eq(schema.users.id, t.ctx.userId));
    const mine = async () => (await mails()).filter((m) => m.toEmail === owner!.email);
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
    expect((await mine()).filter((m) => m.subject.includes("n'est pas passé"))).toHaveLength(2);
    expect((await state(t, at(13)))!.kind).toBe("impaye");
    await runBilling(at(15));
    expect(await state(t, at(15))).toEqual({ kind: "coupe", reason: "impaye" });
    expect((await mine()).filter((m) => m.subject.includes("accès est arrêté"))).toHaveLength(1);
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
      total: 8280,
      number: "ALT-0",
      invoice_pdf: "",
      parent: { subscription_details: { subscription: t.sub.id } },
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
    await startCheckout(w.ctx, { packs: ["rh"] }, "https://x");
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
    await startCheckout(s.ctx, { packs: ["rh"] }, "https://altair.test");
    await finishCheckout(s.ctx, stripe.pay());
    await addEstablishment(s, "Deuxième");

    vi.stubEnv("STRIPE_SECRET_KEY", "");
    expect(await runBilling(now)).toEqual({ mails: 0, quantities: 0, failed: 0 });
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_simule");
    expect(await runBilling(now)).toEqual({ mails: 2, quantities: 1, failed: 0 });
    expect(stripe.live(s.org.id).map((x) => x.status)).toEqual(["trialing", "trialing"]);
    expect(stripe.invoices).toHaveLength(0);
    expect(await runBilling(now)).toEqual({ mails: 0, quantities: 0, failed: 0 });
    const m = (await mails()).find((x) => x.text.includes("7 janvier 2027"));
    expect(m!.text).toMatch(/69\s€ HT par module/);
    expect(await runBilling(new Date("2027-01-07T11:00:00Z"))).toMatchObject({ mails: 1 });
    expect((await mails()).some((x) => x.subject.includes("terminée"))).toBe(true);
  });
});
