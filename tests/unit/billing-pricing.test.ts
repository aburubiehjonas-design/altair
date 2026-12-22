import { afterEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import {
  ALL_MODULES_PRICE_CENTS,
  MODULE_PRICE_CENTS,
  dueNow,
  formulaFor,
  groupPriceCents,
  packsIncluded,
  placesLeft,
  priceCents,
  quote,
  ttcCents,
} from "@/lib/billing/pricing";
import { addMonths, billingState, dueFreeReminder, freeKey, type BillingFacts } from "@/lib/billing/state";
import { encodeForm, paymentReady, verifyWebhook } from "@/lib/billing/stripe-client";

import { canonicalEmail, trialKeys } from "@/lib/services/billing/trials";

const d = (s: string) => new Date(`${s}T10:00:00Z`);

describe("offre payante : prix", () => {
  it("69 € HT le module, 249 € HT tous les modules, TVA 20 % en plus", () => {
    const one = quote(["haccp"], 1);
    expect([one.ht.toFixed(), one.vat.toFixed(), one.ttc.toFixed()]).toEqual(["69.00", "13.80", "82.80"]);
    const all = quote(["haccp", "rh", "achats", "marketing", "finance"], 1);
    expect([all.ht.toFixed(), all.ttc.toFixed()]).toEqual(["249.00", "298.80"]);
  });
  it("la formule complète s'applique dès quatre modules, jamais avant", () => {
    expect(formulaFor(["haccp", "rh", "achats"])).toBe("modules");
    expect(quote(["haccp", "rh", "achats"], 1).ht.toFixed()).toBe("207.00");
    expect(quote(["haccp", "rh", "achats", "marketing"], 1).ht.toFixed()).toBe("249.00");
    expect(packsIncluded(["haccp", "rh", "achats", "marketing"])).toContain("finance");
    expect(packsIncluded(["haccp"])).toEqual(["haccp"]);
  });
  it("groupe : −15 % automatiques dès deux établissements, sur chaque facture", () => {
    const q = quote(["haccp", "rh"], 3);
    expect([q.quantity, q.gross.toFixed(), q.discount.toFixed(), q.ht.toFixed()]).toEqual([
      6,
      "414.00",
      "62.10",
      "351.90",
    ]);
    expect(quote(["haccp"], 1).group).toBe(false);
    expect(quote(["haccp"], 2).ht.toFixed()).toBe("117.30");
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
  });
  const f = (x: Partial<BillingFacts> = {}): BillingFacts => ({
    offer: "essai",
    freeUntil: d("2027-02-01"),
    status: null,
    pastDueSince: null,
    missingSince: null,
    disputes: {},
    reminders: { [freeKey(d("2027-02-01"), 7)]: "x" },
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
  it("établissement sans abonnement : 14 jours, puis coupé ; sans effet pendant la période gratuite", () => {
    const x = f({ status: "active", missingSince: d("2027-03-01") });
    expect(billingState(x, d("2027-03-14"), true)).toMatchObject({ kind: "impaye", why: "etablissement" });
    expect(billingState(x, d("2027-03-15"), true)).toEqual({ kind: "coupe", reason: "etablissement" });
    expect(billingState(f({ missingSince: d("2027-01-01") }), d("2027-01-25"), true)?.kind).toBe("gratuit");
  });
  it("jamais coupé sans avoir été prévenu ; la dette et le litige passent avant la période gratuite", () => {
    expect(billingState(f({ reminders: {} }), d("2027-03-01"), true)).toMatchObject({ kind: "gratuit", daysLeft: 0 });
    const owed = f({ status: "canceled", pastDueSince: d("2027-01-01") });
    expect(billingState(owed, d("2027-01-10"), true)).toEqual({ kind: "coupe", reason: "impaye" });
    const disputes = { dp_1: { since: d("2027-01-01").toISOString() } };
    expect(billingState(f({ disputes }), d("2027-01-10"), true)).toMatchObject({ kind: "impaye", why: "litige" });
    expect(billingState(f({ disputes }), d("2027-01-16"), true)).toEqual({ kind: "coupe", reason: "litige" });
    const settled = { dp_1: { ...disputes.dp_1, settled: true } };
    expect(billingState(f({ disputes: settled }), d("2027-01-16"), true)?.kind).toBe("gratuit");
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

describe("offre payante : montant annoncé avant un changement", () => {
  const paid = { packs: ["haccp" as const], leftSeconds: 20 * 86_400, monthSeconds: 30 * 86_400 };
  it("la différence, au jour près ; rien pour un retrait ou un module déjà payé", () => {
    expect(dueNow(paid, ["rh"], 1).toFixed()).toBe("46.00");
    expect(dueNow(paid, ["haccp"], 1).isZero()).toBe(true);
    expect(dueNow({ ...paid, packs: ["haccp", "rh"] }, ["rh"], 1).isZero()).toBe(true);
    expect(dueNow({ ...paid, leftSeconds: -5 }, ["rh"], 1).isZero()).toBe(true);
    expect(dueNow(paid, ["haccp", "rh"], 2).toFixed()).toBe("78.20");
  });
});

describe("offre payante : une période gratuite par entreprise", () => {
  it("même boîte Gmail, points et « + » compris ; restaurant sans accent ni majuscule", () => {
    expect(canonicalEmail("Jean.Dupont+test@googlemail.com")).toBe("jeandupont@gmail.com");
    expect(canonicalEmail("j.d+x@exemple.fr")).toBe("j.d@exemple.fr");
    const k = (name: string, postalCode: string | null) =>
      trialKeys({ sirens: [], emails: [], places: [{ name, postalCode }] });
    expect(k("Café de l'Été", "75001")).toEqual(k("CAFE DE L ETE", "75001"));
    expect(k("Café", "75001")).not.toEqual(k("Café", "69001"));
    expect(k("Café", null)).toEqual([]);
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
