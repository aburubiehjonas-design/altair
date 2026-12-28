import { describe, expect, it } from "vitest";
import { contentFromName } from "@/lib/finance";
import { normalizedOfferPrice, offerUnitPrice, supplierPriceStats } from "@/lib/finance/supplier-offers";
import { teamAnswer, type TeamDish } from "@/lib/haccp/allergens";
import { hygieneTrainingState, renewalDate } from "@/lib/haccp/personnel";
import { createPrintToken, readPrintToken } from "@/lib/haccp/print-link";
import { readFileUnit } from "@/lib/purchasing/file-unit";
import { priceInStockUnit } from "@/lib/stock/invoice-line-pricing";
import { changedContact, readShownContact, shownContact, type ContactValues } from "@/lib/team/contact-shown";
import { contractEndedBefore } from "@/lib/team/hr";
import { matchPages } from "@/lib/team/payslip-split";
import { employeeMonthState, type TransportPass } from "@/lib/team/transport";

/** Suite du relevé d'erreurs plantées au hasard (tour 162) : cas limites calculés à la main. Données fictives. */
describe("achats", () => {
  it("prix ramené à l'unité : jamais divisé par un contenu nul", () => {
    const offre = (priceHt: string, contentQuantity: string, contentUnit = "kg") => ({
      priceHt,
      contentQuantity,
      contentUnit,
    });
    expect(normalizedOfferPrice(offre("10", "0"), "kg")).toEqual({ value: null, reason: "contenu nul" });
    expect(normalizedOfferPrice(offre("10", "4"), "kg").value?.toFixed()).toBe("2.5");
    expect(normalizedOfferPrice(offre("10", "4", "L"), "kg").reason).toBe("unité incompatible : L ↔ kg");
    expect([offerUnitPrice(offre("10", "0"), "kg"), offerUnitPrice(offre("0", "4"), "kg")]).toEqual([null, null]);
    expect(offerUnitPrice(offre("10", "3"), "kg")?.toFixed()).toBe("3.333333");
  });
  it("contenance lue dans le nom : jamais nulle", () => {
    expect([contentFromName("Vin 0 cl", "bouteille"), contentFromName("Vin 0,5 cl", "bouteille")?.quantity]).toEqual([
      null,
      "0.5",
    ]);
  });
  it("unité écrite dans un fichier : rien d'écrit, rien de compris", () => {
    expect([readFileUnit(""), readFileUnit("  "), readFileUnit(null), readFileUnit("(net)()")]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(readFileUnit("kg")?.unit).toBe("kg");
  });
  it("prix d'une ligne sans quantité : limites de la base", () => {
    const prix = (unitPriceHt: string) =>
      priceInStockUnit({ label: "x", quantity: null, unit: "kg", unitPriceHt }, { unit: "kg", packSize: null });
    expect(prix("2.5")).toEqual({ quantity: "1", unitPriceHt: "2.5" });
    expect(prix("9999999999999")).toMatchObject({ quantity: "1" });
    expect(prix("10000000000000")).toMatchObject({ quantity: null, why: "quantité ou prix hors limites" });
    expect([prix("0"), prix("-1")]).toMatchObject([{ unitPriceHt: "0" }, { why: "quantité et prix illisibles" }]);
  });
  it("écart moyen d'un fournisseur au meilleur prix, sans diviser par un prix nul", () => {
    const stats = (a: string, b: string) => {
      const s = supplierPriceStats([
        {
          prices: [
            { supplierId: "a", normalized: a },
            { supplierId: "b", normalized: b },
          ],
          lastPaidSupplierId: "b",
          saving: "3",
        },
      ]);
      return ["a", "b"].map((id) => [s.get(id)!.cheapest, s.get(id)!.avgGapPct?.toFixed(), s.get(id)!.savingProducts]);
    };
    expect(stats("0.5", "0.6")).toEqual([
      [1, "0", 0],
      [0, "20", 1],
    ]);
    expect(stats("0", "0.6")).toEqual([
      [1, undefined, 0],
      [0, undefined, 1],
    ]);
  });
});

describe("hygiène", () => {
  it("allergènes : réponse à dire au client, prudente si la fiche est incomplète", () => {
    const dit = (o: Partial<TeamDish>, ...evite: string[]) =>
      teamAnswer({ contains: [], traces: [], undeclared: [], ...o } as TeamDish, evite);
    const inconnu = ["Sauce"] as unknown as TeamDish["undeclared"];
    expect([
      dit({ contains: ["gluten"], traces: ["gluten"] }, "gluten"),
      dit({ traces: ["gluten"] }, "gluten"),
      dit({ traces: ["gluten"], undeclared: inconnu }, "gluten"),
      dit({ contains: ["gluten"] }, "lait"),
      dit({ undeclared: inconnu }, "lait"),
      dit({}),
    ]).toEqual([
      "Contient Gluten",
      "Traces de Gluten : prévenir le client",
      "Traces de Gluten, fiche incomplète : demander au chef",
      "Peut être servi",
      "Fiche incomplète : demander au chef",
      "Fiche complète",
    ]);
  });
  it("rappel de formation : sans date, à jour ; 60 jours avant, à renouveler", () => {
    const etat = (d: string | null) => hygieneTrainingState(d, "2026-12-01");
    expect([etat(null), etat("2026-11-30"), etat("2026-12-01"), etat("2027-01-30"), etat("2027-01-31")]).toEqual([
      "a_jour",
      "rappel_depasse",
      "a_renouveler",
      "a_renouveler",
      "a_jour",
    ]);
    expect([renewalDate("2026-12-01", 0), renewalDate("2026-12-01", 3)]).toEqual([null, "2029-12-01"]);
  });
  it("lien d'impression : lu jusqu'à sa dernière milliseconde, refusé s'il est modifié", () => {
    const env = { AUTH_SECRET: "secret-fictif-pour-les-essais-0123456789" };
    const debut = new Date("2026-12-28T10:00:00Z");
    const jeton = createPrintToken({ org: "o", ids: ["a", "b"] }, debut, env);
    const lu = readPrintToken(jeton, debut, env)!;
    expect(lu).toMatchObject({ org: "o", ids: ["a", "b"], copies: null });
    expect(readPrintToken(jeton, new Date(lu.exp), env)).toEqual(lu);
    expect(readPrintToken(jeton, new Date(lu.exp + 1), env)).toBeNull();
    expect(readPrintToken(`x${jeton}`, debut, env)).toBeNull();
  });
});

describe("équipe", () => {
  it("coordonnées ouvertes sur deux écrans : seuls les champs changés sont enregistrés, l'adresse d'un bloc", () => {
    const vu: ContactValues = {
      phone: "0100000000",
      addressLine: "1 rue Fictive",
      postalCode: "75000",
      city: "Paris",
      emergencyContact: null,
      emergencyPhone: null,
    };
    const change = (o: Partial<ContactValues>) => changedContact({ ...vu, ...o }, readShownContact(shownContact(vu)));
    expect(change({})).toEqual({});
    expect(change({ phone: " 0100000000 ", emergencyContact: "" })).toEqual({});
    expect(change({ phone: "0200000000" })).toEqual({ phone: "0200000000" });
    expect(change({ city: "Lyon" })).toEqual({ addressLine: "1 rue Fictive", postalCode: "75000", city: "Lyon" });
    expect(change({ emergencyPhone: "0300000000" })).toEqual({ emergencyPhone: "0300000000" });
    // Ancienne page encore ouverte : ce qu'elle montrait est inconnu, tout est enregistré.
    expect(changedContact(vu, null)).toEqual(vu);
    expect(["", "x", "[]", '["a"]', null, `"${"a".repeat(3000)}"`].map(readShownContact)).toEqual(Array(6).fill(null));
  });
  it("contrat fini avant le jour : aucun autre contrat ne doit courir", () => {
    const c = (startDate: string, endDate: string | null, endReason: string | null = null) => ({
      startDate,
      endDate,
      endReason,
    });
    const fini = [c("2025-01-01", "2025-06-30"), c("2026-01-01", "2026-06-30")];
    expect(contractEndedBefore(fini, "2026-07-01")).toBe("2026-06-30");
    expect(contractEndedBefore(fini, "2026-06-30")).toBeNull();
    expect(contractEndedBefore([...fini, c("2026-07-01", null)], "2026-07-01")).toBeNull();
    expect(contractEndedBefore([c("2026-01-01", "2026-06-30", "avenant")], "2026-07-01")).toBeNull();
  });
  it("bulletins : le même nom avec deux numéros différents est à vérifier, avec un seul il est sûr", () => {
    const equipe = [
      { id: "1", firstName: "Lucie", lastName: "Exemple", birthName: "", nir: null },
      { id: "2", firstName: "Paul", lastName: "Fictif", birthName: "", nir: null },
    ];
    const page = (nom: string, numero: string) => `BULLETIN DE PAIE ${nom} n° ${numero} salaire de base du mois`;
    const raisons = (...textes: string[]) => matchPages(textes, equipe).map((p) => [p.employeeId, p.reason]);
    expect(raisons("BULLETIN DE PAIE Lucie Exemple salaire", "BULLETIN DE PAIE Paul Fictif salaire")).toEqual([
      ["1", "nom"],
      ["2", "nom"],
    ]);
    const deux = raisons(page("Lucie Exemple", "2 95 03 69 123 456"), page("Lucie Exemple", "1 90 05 75 654 321"));
    expect(deux.every(([, r]) => r === "verifier")).toBe(true);
  });
  it("abonnement annuel : un autre titre qui finit le même jour ne compte pas comme le suivant", () => {
    const titre = (id: string, coverStart: string, coverEnd: string) =>
      ({
        id,
        kind: "navigo_annuel",
        amount: "960",
        coverStart,
        coverEnd,
        review: "valide",
      }) as unknown as TransportPass;
    const etat = (...passes: TransportPass[]) =>
      employeeMonthState({ passes, month: "2026-12", today: "2026-12-10", active: true }).status;
    const fin = titre("a", "2026-01-01", "2026-12-31");
    expect(etat(fin, titre("b", "2026-02-01", "2026-12-31"))).toBe("expire_bientot");
    expect(etat(fin, titre("b", "2026-12-01", "2027-11-30"))).toBe("valide");
  });
});
