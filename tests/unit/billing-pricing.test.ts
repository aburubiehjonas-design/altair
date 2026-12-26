import { describe, expect, it } from "vitest";
import {
  PRICE_CENTS,
  centsLabel,
  monthQuote,
  periodParts,
  periodQuote,
  placesLeft,
  priceLabel,
  quoteCents,
} from "@/lib/billing/pricing";
import {
  bankDay,
  addBankDays,
  collectDay,
  commitmentEnd,
  dayFr,
  firstBilling,
  freeEnd,
  invoiceHorizon,
  isBankDay,
  parisMidnight,
  reminderDay,
  stopLimit,
} from "@/lib/billing/calendar";
import {
  MARK,
  addMonths,
  billingState,
  dueFreeReminder,
  freeKey,
  missingStart,
  type BillingFacts,
} from "@/lib/billing/state";
import { checkIban, normalizeCreditorId, sepaXml } from "@/lib/billing/sepa";
import { contractSections, contractText, parseContract, type ContractInput } from "@/lib/billing/contract";
import { batchDay, debitDay } from "@/lib/services/billing/collections";
import { stopDay, warnedInTime } from "@/lib/services/billing/subscription";
import { canonicalEmail, trialKeys } from "@/lib/services/billing/trials";
import { importBody } from "@/lib/services/billing/einvoices";
import type { Invoice } from "@/lib/services/billing/invoices";

const d = (s: string) => new Date(`${s}T10:00:00Z`);

describe("abonnement : prix", () => {
  it("249 € HT, 298,80 € TTC ; −15 % dès deux restaurants", () => {
    expect(PRICE_CENTS).toBe(24900);
    expect(quoteCents(monthQuote())).toEqual({ ht: 24900, vat: 4980, ttc: 29880 });
    expect(quoteCents(monthQuote(true))).toEqual({ ht: 21165, vat: 4233, ttc: 25398 });
    expect(priceLabel(monthQuote().ht)).toMatch(/^249\s€$/);
    expect(centsLabel(29880)).toMatch(/^298,80\s€$/);
  });
  it("mois commencé : au jour près ; hors taxes + TVA = total, tous les jours de l'année", () => {
    expect(quoteCents(periodQuote("2027-04-16", "2027-04-30", false)).ht).toBe(12450);
    expect(periodParts("2027-04-16", "2027-05-31").map((p) => [p.from, p.to, p.whole])).toEqual([
      ["2027-04-16", "2027-04-30", false],
      ["2027-05-01", "2027-05-31", true],
    ]);
    expect(() => periodParts("2027-04-16", "2027-04-15")).toThrow();
    for (let t = Date.UTC(2028, 0, 1); t < Date.UTC(2029, 0, 1); t += 86_400_000) {
      const day = new Date(t).toISOString().slice(0, 10);
      const f = firstBilling(day, "2027-01-01");
      for (const group of [false, true]) {
        const q = quoteCents(periodQuote(f.from, f.to, group));
        expect(q.ht + q.vat).toBe(q.ttc);
        // Jamais plus que deux mois, jamais rien.
        expect(q.ht).toBeGreaterThan(0);
        expect(q.ht).toBeLessThanOrEqual(group ? 42330 : 49800);
      }
    }
  });
  it("places restantes : dix moins les comptes, jamais négatif", () => {
    expect([0, 3, 10, 14].map(placesLeft)).toEqual([10, 7, 0, 0]);
  });
});

describe("abonnement : dates", () => {
  it("mois calendaires : la fin de mois ne déborde pas ; la période gratuite finit avec un mois, à minuit à Paris", () => {
    expect(addMonths(d("2026-08-31"), 6)).toEqual(d("2027-02-28"));
    expect(freeEnd(d("2027-02-10"))).toEqual(new Date("2027-02-28T23:00:00Z"));
    expect(freeEnd(d("2027-06-10"))).toEqual(new Date("2027-06-30T22:00:00Z"));
    expect(freeEnd(parisMidnight("2027-07-01"))).toEqual(parisMidnight("2027-07-01"));
  });
  it("jours de banque : ni week-end, ni Pâques, ni 1er mai, ni Noël", () => {
    // Vendredi saint 26/03/2027, lundi de Pâques 29/03/2027.
    expect(["2027-03-26", "2027-03-29", "2027-05-01", "2027-12-25", "2027-01-01"].some(isBankDay)).toBe(false);
    expect(isBankDay("2027-07-14")).toBe(true);
    expect(bankDay("2027-03-26")).toBe("2027-03-30");
    expect(addBankDays("2027-03-25", 2)).toBe("2027-03-31");
  });
  it("débit le 15 ou le jour ouvré suivant, cinq jours au moins après la facture", () => {
    expect(collectDay("2027-03-10", "2027-04-01")).toBe("2027-03-15");
    expect(collectDay("2027-08-10", "2027-09-01")).toBe("2027-08-16");
    expect(collectDay("2027-03-14", "2027-04-01")).toBe("2027-03-19");
    // Facture partie en retard par e-mail : le débit attend ses cinq jours.
    expect(debitDay({ dueOn: "2027-03-15", mailedAt: d("2027-03-13") })).toBe("2027-03-18");
    expect(debitDay({ dueOn: "2027-03-15", mailedAt: d("2027-03-10") })).toBe("2027-03-15");
    // Deux jours ouvrés pour la banque, et jamais un samedi.
    expect(batchDay(["2027-03-15"], "2027-03-11")).toBe("2027-03-15");
    expect(batchDay(["2027-03-15"], "2027-03-15")).toBe("2027-03-17");
    expect(batchDay(["2027-03-20"], "2027-03-11")).toBe("2027-03-22");
  });
  it("premier mois : prélevé s'il est signé avant le 10, sinon par virement ; mois commencé au jour près", () => {
    expect(firstBilling("2027-02-05", "2027-05-01")).toMatchObject({
      from: "2027-05-01",
      to: "2027-05-31",
      by: "prelevement",
      collectOn: "2027-04-15",
    });
    expect(firstBilling("2027-04-10", "2027-05-01").by).toBe("prelevement");
    expect(firstBilling("2027-04-11", "2027-05-01").by).toBe("virement");
    expect(firstBilling("2027-05-01", "2027-05-01")).toMatchObject({
      from: "2027-05-01",
      to: "2027-05-31",
      by: "virement",
    });
    expect(firstBilling("2027-05-09", "2027-05-01").to).toBe("2027-05-31");
    expect(firstBilling("2027-05-10", "2027-05-01").to).toBe("2027-06-30");
    expect([invoiceHorizon("2027-05-09"), invoiceHorizon("2027-05-10")]).toEqual(["2027-05-31", "2027-06-30"]);
  });
  it("engagement d'un an, arrêt jusqu'à un mois avant, rappel deux mois avant", () => {
    expect(commitmentEnd("2027-03-01")).toBe("2028-02-29");
    expect(commitmentEnd("2027-03-15")).toBe("2028-03-31");
    expect(stopLimit("2028-02-29")).toBe("2028-01-31");
    expect(reminderDay("2028-02-29")).toBe("2027-12-01");
    const s = { id: "s", engagedUntil: "2028-02-29", invoicedUntil: "2028-02-29" } as Parameters<typeof stopDay>[0];
    const told = { "reprise:s:2028-02-29": d("2027-12-01").toISOString() };
    expect(stopDay(s, told, "2028-01-31")).toBe("2028-02-29");
    expect(stopDay(s, told, "2028-02-01")).toBe("2029-02-28");
    // Rappel jamais parti, ou parti trop tard : pas de nouvelle année imposée.
    expect(stopDay(s, {}, "2028-02-01")).toBe("2028-02-29");
    expect(warnedInTime(s, { "reprise:s:2028-02-29": d("2028-02-01").toISOString() })).toBe(false);
    expect(dayFr("2027-03-01")).toBe("1er mars 2027");
  });
});

describe("abonnement : accès", () => {
  const f = (x: Partial<BillingFacts> = {}): BillingFacts => ({
    offer: "essai",
    freeUntil: d("2027-02-01"),
    live: 0,
    ended: 0,
    blocksFrom: null,
    missingSince: null,
    reminders: { [freeKey(d("2027-02-01"), 7)]: "x" },
    ...x,
  });
  it("gratuit jusqu'à la date, puis fermé sans abonnement", () => {
    expect(billingState(f(), d("2027-01-25"), true)).toMatchObject({ kind: "gratuit", daysLeft: 7 });
    expect(billingState(f(), d("2027-02-01"), true)).toEqual({ kind: "coupe", reason: "fin-gratuite" });
    expect(billingState(f({ ended: 1 }), d("2027-02-01"), true)).toEqual({ kind: "coupe", reason: "resilie" });
  });
  it("jamais fermé tant que les abonnements ne sont pas ouverts, ni sans avoir été prévenu, ni sans offre", () => {
    expect(billingState(f(), d("2028-01-01"), false)?.kind).toBe("gratuit");
    expect(billingState(f({ live: 1, blocksFrom: d("2027-01-01") }), d("2028-01-01"), false)?.kind).toBe("abonne");
    expect(billingState(f({ reminders: {} }), d("2027-03-01"), true)).toMatchObject({ kind: "gratuit", daysLeft: 0 });
    expect(billingState(null, d("2028-01-01"), true)).toBeNull();
  });
  it("facture à régler : ouvert jusqu'au premier jour du mois impayé, puis fermé, même pendant la période gratuite", () => {
    const late = f({ live: 1, blocksFrom: d("2027-03-01") });
    expect(billingState(late, d("2027-02-28"), true)).toMatchObject({ kind: "impaye", why: "facture" });
    expect(billingState(late, d("2027-03-01"), true)).toEqual({ kind: "coupe", reason: "impaye" });
    expect(billingState(f({ blocksFrom: d("2027-01-01") }), d("2027-01-10"), true)?.kind).toBe("coupe");
  });
  it("restaurant sans abonnement : quatorze jours ; le recréer ne redonne pas le délai", () => {
    const x = f({ live: 1, missingSince: d("2027-03-01") });
    expect(billingState(x, d("2027-03-14"), true)).toMatchObject({ kind: "impaye", why: "etablissement" });
    expect(billingState(x, d("2027-03-15"), true)).toEqual({ kind: "coupe", reason: "etablissement" });
    // Abonné en avance pour un seul restaurant : la période gratuite promise au compte n'est jamais raccourcie.
    const early = f({ live: 1, missingSince: d("2026-12-26") });
    expect(billingState(early, d("2027-01-31"), true)).toMatchObject({ kind: "impaye", until: d("2027-02-01") });
    expect(billingState(early, d("2027-02-01"), true)).toEqual({ kind: "coupe", reason: "etablissement" });
    const again = missingStart({ [MARK.missing]: d("2027-03-01").toISOString() }, d("2027-03-20"));
    expect(again).toEqual({ since: d("2027-03-09"), first: false });
    expect(missingStart({}, d("2027-03-20")).first).toBe(true);
  });
  it("rappels avant la fin de la période gratuite, chacun une fois, le plus proche seulement", () => {
    const end = d("2027-02-01");
    expect(dueFreeReminder(end, d("2026-12-10"), {})).toBeNull();
    expect(dueFreeReminder(end, d("2026-12-20"), {})).toBe("fin-45:2027-02-01");
    expect(dueFreeReminder(end, d("2027-01-31"), {})).toBe("fin-1:2027-02-01");
    expect(dueFreeReminder(end, d("2027-02-02"), {})).toBe("fin-0:2027-02-01");
    expect(dueFreeReminder(end, d("2027-02-02"), { "fin-0:2027-02-01": "x" })).toBeNull();
  });
});

const IBAN = "FR7630006000011234567890189";
describe("prélèvement SEPA", () => {
  it("IBAN : espaces acceptés ; faux, trop court ou hors zone refusé avec une phrase claire", () => {
    expect(checkIban("fr76 3000 6000 0112 3456 7890 189")).toEqual({ iban: IBAN });
    expect(checkIban("BE68 5390 0754 7034")).toEqual({ iban: "BE68539007547034" });
    for (const [raw, why] of [
      ["", /Écrivez/],
      ["FR7630006000011234567890188", /pas bon/],
      ["FR763000600001123456789018", /27.*26/],
      ["GB82 WEST 1234 5698 7654 32", /pays/],
    ] as const)
      expect((checkIban(raw) as { error: string }).error).toMatch(why);
  });
  it("identifiant créancier : clé vérifiée", () => {
    expect(normalizeCreditorId("fr96 zzz 123456")).toBeNull();
    expect(normalizeCreditorId("FR72 ZZZ 123456")).toBe("FR72ZZZ123456");
    expect(normalizeCreditorId("FR7630006000011234567890189")).toBeNull();
  });
  it("fichier : total exact, texte sans accent ni signe interdit, deux versions", () => {
    const file = {
      reference: "ALTAIR-20270310-1",
      createdAt: d("2027-03-10"),
      collectOn: "2027-03-15",
      creditor: { name: "AJM", iban: IBAN, id: "FR72ZZZ123456" },
      version: "08" as const,
      debits: [
        {
          number: "ALT-2027-0001",
          amountCents: 29880,
          rum: "ALT1",
          signedOn: "2027-02-01",
          debtor: "Café <L'Été> & Fils",
          iban: IBAN,
        },
        { number: "ALT-2027-0002", amountCents: 5, rum: "ALT2", signedOn: "2027-02-01", debtor: "寿司", iban: IBAN },
      ],
    };
    const xml = sepaXml(file);
    expect(xml.match(/<CtrlSum>298\.85<\/CtrlSum>/g)).toHaveLength(2);
    expect(xml.match(/<NbOfTxs>2</g)).toHaveLength(2);
    expect(xml).toContain('<InstdAmt Ccy="EUR">0.05</InstdAmt>');
    expect(xml).toContain("<Nm>Cafe L'Ete + Fils</Nm>");
    expect(xml).toContain("<Nm>SOCIETE</Nm>");
    expect(xml).toContain("pain.008.001.08");
    expect(xml).toMatch(/^[\x20-\x7e\n]*$/);
    expect(sepaXml({ ...file, version: "02" })).toContain("pain.008.001.02");
    expect(() => sepaXml({ ...file, debits: [] })).toThrow();
    expect(() => sepaXml({ ...file, debits: [{ ...file.debits[0]!, amountCents: 0 }] })).toThrow();
  });
});

describe("document signé", () => {
  const input: ContractInput = {
    debtor: { name: "SAS Test", siren: "980376040", address: "1 rue du Test", postalCode: "75001", city: "Paris" },
    iban: IBAN,
    rum: "ALT1",
    creditorId: "FR72ZZZ123456",
    places: [
      { name: "Chez Test", from: "2027-05-01", to: "2027-05-31", firstTtcCents: 29880, engagedUntil: "2028-04-30" },
    ],
    priceCents: PRICE_CENTS,
    group: false,
  };
  it("mentions du mandat et conditions essentielles, relues à l'identique depuis le texte enregistré", () => {
    const text = contractText(input);
    for (const words of [
      "Mandat de prélèvement SEPA",
      "Référence unique du mandat : ALT1",
      "FR72ZZZ123456",
      "vous autorisez AJM à envoyer des instructions à votre banque",
      "huit semaines",
      "reprend pour 12 mois",
      "indemnité forfaitaire de 40 €",
      "jusqu'au 30 avril 2028",
      "jusqu'au 31 mars 2028",
    ])
      expect(text).toContain(words);
    expect(parseContract(text).map((s) => s.title)).toEqual(contractSections(input).map((s) => s.title));
    // Changement de compte : le mandat seul, sans nouvel engagement.
    expect(contractText({ ...input, places: [] })).not.toContain("Conditions de l'abonnement");
  });
});

describe("une période gratuite par entreprise", () => {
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

describe("facture électronique", () => {
  it("une seule ligne, montants exacts de la facture remisée", () => {
    const body = importBody(
      {
        number: "ALT-2027-0001",
        issuedOn: "2027-03-10",
        dueOn: "2027-03-15",
        lines: [
          { label: "Abonnement", cents: 24900 },
          { label: "Remise", cents: -3735 },
        ],
        htCents: 21165,
        vatCents: 4233,
        ttcCents: 25398,
      } as Invoice,
      1,
      2,
    );
    expect(body.invoice_lines).toHaveLength(1);
    expect(body).toMatchObject({
      currency_amount_before_tax: "211.65",
      currency_tax: "42.33",
      currency_amount: "253.98",
    });
    expect(body.invoice_lines[0]).toMatchObject({ raw_currency_unit_price: "211.65", currency_amount: "253.98" });
  });
});
