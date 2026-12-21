import { afterEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import {
  ALL_MODULES_PRICE_CENTS,
  MODULE_PRICE_CENTS,
  formulaFor,
  groupPriceCents,
  packsIncluded,
  placesLeft,
  priceCents,
  quote,
  ttcCents,
} from "@/lib/billing/pricing";
import {
  addMonths,
  billingState,
  dueFreeReminder,
  nextAnniversary,
  openWhenCut,
  type BillingFacts,
} from "@/lib/billing/state";
import { encodeForm, paymentReady, verifyWebhook } from "@/lib/billing/stripe-client";

const d = (s: string) => new Date(`${s}T10:00:00Z`);

describe("offre payante : prix", () => {
  it("69 € HT le module, 249 € HT tous les modules, TVA 20 % en plus", () => {
    const one = quote(["haccp"], 1, false);
    expect([one.ht.toFixed(), one.vat.toFixed(), one.ttc.toFixed()]).toEqual(["69.00", "13.80", "82.80"]);
    const all = quote(["haccp", "rh", "achats", "marketing", "finance"], 1, false);
    expect([all.ht.toFixed(), all.ttc.toFixed()]).toEqual(["249.00", "298.80"]);
  });
  it("la formule complète s'applique dès quatre modules, jamais avant", () => {
    expect(formulaFor(["haccp", "rh", "achats"])).toBe("modules");
    expect(quote(["haccp", "rh", "achats"], 1, false).ht.toFixed()).toBe("207.00");
    expect(quote(["haccp", "rh", "achats", "marketing"], 1, false).ht.toFixed()).toBe("249.00");
    expect(packsIncluded(["haccp", "rh", "achats", "marketing"])).toContain("finance");
    expect(packsIncluded(["haccp"])).toEqual(["haccp"]);
  });
  it("groupe : −15 % avec engagement, par établissement", () => {
    const q = quote(["haccp", "rh"], 3, true);
    expect([q.quantity, q.gross.toFixed(), q.discount.toFixed(), q.ht.toFixed()]).toEqual([
      6,
      "414.00",
      "62.10",
      "351.90",
    ]);
    expect(priceCents(groupPriceCents(MODULE_PRICE_CENTS))).toMatch(/^58,65\s€$/);
    expect(priceCents(groupPriceCents(ALL_MODULES_PRICE_CENTS))).toMatch(/^211,65\s€$/);
    expect(priceCents(ttcCents(ALL_MODULES_PRICE_CENTS))).toMatch(/^298,80\s€$/);
  });
  it("places restantes : dix moins les comptes, jamais négatif", () => {
    expect([0, 3, 10, 14].map(placesLeft)).toEqual([10, 7, 0, 0]);
  });
});

describe("offre payante : dates et accès", () => {
  it("mois calendaires : la fin de mois ne déborde pas", () => {
    expect(addMonths(d("2026-08-31"), 6)).toEqual(d("2027-02-28"));
    expect(addMonths(d("2026-12-31"), 2)).toEqual(d("2027-02-28"));
    expect(nextAnniversary(d("2027-02-10"), d("2027-06-01"))).toEqual(d("2028-02-10"));
    expect(nextAnniversary(d("2027-02-10"), d("2028-02-10"))).toEqual(d("2029-02-10"));
  });
  const f = (x: Partial<BillingFacts> = {}): BillingFacts => ({
    offer: "essai",
    freeUntil: d("2027-02-01"),
    status: null,
    pastDueSince: null,
    ...x,
  });
  it("gratuit jusqu'à la date, puis coupé sans abonnement", () => {
    expect(billingState(f(), d("2027-01-25"), true)).toMatchObject({ kind: "gratuit", daysLeft: 7 });
    expect(billingState(f(), d("2027-02-01"), true)).toEqual({ kind: "coupe", reason: "fin-gratuite" });
  });
  it("jamais coupé tant que le paiement n'est pas ouvert, ni sans fiche d'offre", () => {
    expect(billingState(f(), d("2028-01-01"), false)?.kind).toBe("gratuit");
    expect(billingState(f({ status: "past_due", pastDueSince: d("2027-02-01") }), d("2028-01-01"), false)?.kind).toBe(
      "impaye",
    );
    expect(billingState(null, d("2028-01-01"), true)).toBeNull();
  });
  it("abonné : ouvert ; paiement refusé : 14 jours, puis coupé ; résilié : coupé", () => {
    expect(billingState(f({ status: "active" }), d("2028-01-01"), true)).toEqual({ kind: "abonne" });
    const late = f({ status: "past_due", pastDueSince: d("2027-03-01") });
    expect(billingState(late, d("2027-03-14"), true)?.kind).toBe("impaye");
    expect(billingState(late, d("2027-03-15"), true)).toEqual({ kind: "coupe", reason: "impaye" });
    expect(billingState(f({ status: "canceled" }), d("2027-03-01"), true)).toEqual({
      kind: "coupe",
      reason: "resilie",
    });
    // Résilié pendant la période gratuite : elle reste due jusqu'au bout.
    expect(billingState(f({ status: "canceled" }), d("2027-01-15"), true)?.kind).toBe("gratuit");
  });
  it("compte coupé : abonnement et récupération des données seulement", () => {
    for (const p of [
      "/administration/abonnement",
      "/administration/donnees/export",
      "/administration/fermer",
      "/profil",
    ])
      expect(openWhenCut(p), p).toBe(true);
    for (const p of ["/", "", "/haccp", "/administration", "/administration/membres", "/administration/abonnements"])
      expect(openWhenCut(p), p).toBe(false);
  });
  it("rappels à 30, 7 et 1 jours puis à la fin, chacun une fois", () => {
    const end = d("2027-02-01");
    expect(dueFreeReminder(end, d("2026-12-20"), {})).toBeNull();
    expect(dueFreeReminder(end, d("2027-01-02"), {})).toBe("fin-30:2027-02-01");
    expect(dueFreeReminder(end, d("2027-01-10"), { "fin-30:2027-02-01": "x" })).toBeNull();
    expect(dueFreeReminder(end, d("2027-01-26"), { "fin-30:2027-02-01": "x" })).toBe("fin-7:2027-02-01");
    // Serveur arrêté : un seul rappel, le plus proche.
    expect(dueFreeReminder(end, d("2027-01-31"), {})).toBe("fin-1:2027-02-01");
    expect(dueFreeReminder(end, d("2027-02-01"), {})).toBe("fin-0:2027-02-01");
  });
});

describe("offre payante : Stripe", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("paramètres imbriqués au format de Stripe", () => {
    expect(
      decodeURIComponent(encodeForm({ a: [{ price: "p", quantity: 2 }], b: { c: true, d: null }, e: "" }).toString()),
    ).toBe("a[0][price]=p&a[0][quantity]=2&b[c]=true&e=");
  });
  it("paiement ouvert seulement avec les deux clés", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    expect(paymentReady()).toBe(false);
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_x");
    expect(paymentReady()).toBe(true);
  });
  it("signature : la bonne passe, une modifiée, ancienne ou absente est refusée", () => {
    const now = d("2027-01-01");
    const t = Math.floor(now.getTime() / 1000);
    const sig = (at: number, body: string) => createHmac("sha256", "whsec").update(`${at}.${body}`).digest("hex");
    const body = '{"id":"evt_1"}';
    expect(verifyWebhook(body, `t=${t},v1=${"0".repeat(64)},v1=${sig(t, body)},v0=x`, "whsec", now)).toBe(true);
    expect(verifyWebhook(`${body} `, `t=${t},v1=${sig(t, body)}`, "whsec", now)).toBe(false);
    expect(verifyWebhook(body, `t=${t},v1=${sig(t, body)}`, "autre", now)).toBe(false);
    expect(verifyWebhook(body, `t=${t - 301},v1=${sig(t - 301, body)}`, "whsec", now)).toBe(false);
    expect(verifyWebhook(body, `t=${t},v1=abc`, "whsec", now)).toBe(false);
    expect(verifyWebhook(body, null, "whsec", now)).toBe(false);
  });
});
