import { skippedStages } from "@/lib/maintenance/rules";
import { describe, expect, it } from "vitest";
import { parseFacturX, parseFrenchAmount, parseInvoiceText } from "@/lib/maintenance/invoice-text";
import {
  amountGap,
  autoMatch,
  buildCostReport,
  issueStage,
  scoreCandidates,
  shareOfRevenue,
  type CostLine,
} from "@/lib/maintenance/rules";

describe("montants à la française", () => {
  it("lit les écritures courantes sans flottant", () => {
    expect(parseFrenchAmount("1 234,56")).toBe("1234.56");
    expect(parseFrenchAmount("1 234,5")).toBe("1234.50");
    expect(parseFrenchAmount("1.234,56")).toBe("1234.56");
    expect(parseFrenchAmount("1,234.56")).toBe("1234.56");
    expect(parseFrenchAmount("450")).toBe("450.00");
    expect(parseFrenchAmount("450,00 €")).toBe("450.00");
    expect(parseFrenchAmount("abc")).toBeNull();
  });
});

describe("lecture d'une facture de réparation", () => {
  it("texte d'un PDF : totaux, numéro, date, SIRET, cohérence", () => {
    const r = parseInvoiceText(
      "FROID SERVICE 75\nSIRET 123 456 789 00012\nFacture N° FS-2026-118\nDate : 03/12/2026\nRemplacement compresseur 1 x 450,00\nTotal HT 450,00 €\nTVA 20 % 90,00 €\nTotal TTC 540,00 €\n",
    );
    expect(r).toMatchObject({
      method: "texte",
      number: "FS-2026-118",
      date: "2026-12-03",
      siret: "12345678900012",
      totalHt: "450.00",
      totalVat: "90.00",
      totalTtc: "540.00",
      consistent: true,
      ttcComputed: false,
      seller: "FROID SERVICE 75",
    });
  });
  it("texte sur une seule ligne et « Net à payer »", () => {
    const r = parseInvoiceText(
      "Devis n° D-42 du 01/12/2026 Montant HT : 1 200,00 Montant TVA : 240,00 Net à payer : 1 440,00",
    );
    expect(r).toMatchObject({
      number: "D-42",
      date: "2026-12-01",
      totalHt: "1200.00",
      totalVat: "240.00",
      totalTtc: "1440.00",
      consistent: true,
    });
  });
  it("TTC calculé seulement si HT et TVA sont lus ; rien d'inventé sinon", () => {
    expect(parseInvoiceText("Total HT 100,00\nTotal TVA 20,00")).toMatchObject({
      totalTtc: "120.00",
      ttcComputed: true,
    });
    expect(parseInvoiceText("Bonjour, intervention prévue mardi")).toMatchObject({
      totalHt: null,
      totalTtc: null,
      number: null,
      consistent: null,
    });
  });
  it("C06-123 : un acompte ou une facture déjà réglée ne change pas le prix de la réparation", () => {
    const base = "Total HT 100,00\nTVA 20 % 20,00\n";
    for (const end of [
      "Total TTC 120,00\nAcompte versé 50,00\nReste à payer 70,00",
      "Total TTC 120,00\nDéjà réglé 120,00\nNet à payer 0,00 €",
      "Acompte versé 50,00\nNet à payer 70,00",
      "Acompte versé 50,00\nReste à payer 70,00",
      "Net à payer TTC : 120,00 EUR",
    ])
      expect(parseInvoiceText(base + end), end).toMatchObject({ totalTtc: "120.00", consistent: true });
    // Sans HT ni TVA lisibles, un reste à payer n'est pas pris pour le total.
    expect(parseInvoiceText("Acompte 50,00\nNet à payer 70,00").totalTtc).toBeNull();
    expect(parseInvoiceText("Reste à payer 70,00").totalTtc).toBeNull();
    expect(parseInvoiceText("Net à payer 70,00").totalTtc).toBe("70.00");
    expect(parseInvoiceText("Total HT 100,00\nNet à payer 70,00").totalTtc).toBeNull();
  });
  it("C06-124 : TVA avec sa base, ou plusieurs taux", () => {
    expect(parseInvoiceText("Total HT 100,00\nTVA 20,00 % 100,00 20,00")).toMatchObject({
      totalVat: "20.00",
      totalTtc: "120.00",
    });
    expect(parseInvoiceText("Total HT 150,00\nTVA (10 %) 5,00\nTVA (20 %) 20,00")).toMatchObject({
      totalVat: "25.00",
      totalTtc: "175.00",
    });
    // Le même taux répété en récapitulatif ne compte qu'une fois.
    expect(parseInvoiceText("Total HT 100,00\nTVA 20 % 20,00\nTVA 20 % 20,00\nTotal TTC 120,00").consistent).toBe(true);
  });
  it("C06-125 : libellés puis montants, chacun retrouve le sien", () => {
    const labels = "Total HT\nTotal TVA\nTotal TTC\n";
    expect(parseInvoiceText(`Froid\n${labels}100,00 €\n20,00 €\n120,00 €\nMerci`)).toMatchObject({
      totalHt: "100.00",
      totalVat: "20.00",
      totalTtc: "120.00",
      consistent: true,
    });
    // Un montant de trop : rien n'est deviné.
    expect(parseInvoiceText(`${labels}100,00\n20,00\n120,00\n50,00`)).toMatchObject({ totalHt: null, totalTtc: null });
    expect(parseInvoiceText("Total TTC\n120,00").totalTtc).toBe("120.00");
    expect(parseInvoiceText("Total TTC en € 120,00").totalTtc).toBe("120.00");
  });
  it("C06-126 : un avoir est reconnu, une facture qui cite un avoir reste une facture", () => {
    expect(parseInvoiceText("AVOIR n° A-3 sur la facture n° F-2\nTotal TTC 120,00").creditNote).toBe(true);
    expect(parseInvoiceText("Remboursement\nTotal TTC : -120,00").creditNote).toBe(true);
    expect(parseInvoiceText("Facture n° F-4\nAvoir n° A-3 déduit\nTotal TTC 120,00").creditNote).toBe(false);
    expect(parseInvoiceText("Facture n° F-4\nMerci d'avoir choisi Froid\nTotal TTC 120,00").creditNote).toBe(false);
    const xml = (code: string) =>
      `<CrossIndustryInvoice><ExchangedDocument><ID>A</ID><TypeCode>${code}</TypeCode></ExchangedDocument><GrandTotalAmount>12.00</GrandTotalAmount></CrossIndustryInvoice>`;
    expect(parseFacturX(xml("381"))!.creditNote).toBe(true);
    expect(parseFacturX(xml("261"))!.creditNote).toBe(true);
    expect(parseFacturX(xml("380"))!.creditNote).toBe(false);
  });
  it("C06-467 : la date de la pièce, jamais son échéance ; les mois en lettres sont lus", () => {
    const date = (t: string) => parseInvoiceText(`Froid SARL\n${t}\nTotal TTC 12,00`).date;
    expect(date("Échéance 31/01/2027\nÉmise le 28/12/2026")).toBe("2026-12-28");
    expect(date("Payable avant le 31/01/2027\nParis, 28/12/2026")).toBe("2026-12-28");
    expect(date("Le 3 décembre 2026")).toBe("2026-12-03");
    expect(date("Date de facturation : 1er août 2026")).toBe("2026-08-01");
    expect(date("Date : 2026-12-03")).toBe("2026-12-03");
    expect(date("Intervention du 12/12/2026\nFacture du 15/12/2026")).toBe("2026-12-15");
    expect(date("Intervention du 12/12/2026")).toBe("2026-12-12");
    expect(date("Date d'échéance : 31/01/2027")).toBeNull();
  });
  it("C06-468 : sans TVA (auto-entrepreneur, autoliquidation), un seul prix", () => {
    const one = { totalHt: "250.00", totalVat: "0.00", totalTtc: "250.00", consistent: true };
    const note = "TVA non applicable, art. 293 B du CGI";
    expect(parseInvoiceText(`Jean\nTotal : 250,00 €\n${note}`)).toMatchObject(one);
    expect(parseInvoiceText(`Jean\nTotal 250,00 €\nAcompte 100,00\nNet à payer 150,00\n${note}`)).toMatchObject(one);
    expect(parseInvoiceText("Total HT 250,00\nAutoliquidation de la TVA\nTotal à payer 250,00")).toMatchObject(one);
    // Une TVA écrite l'emporte sur une mention des conditions générales.
    expect(parseInvoiceText(`Total HT 100,00\nTVA 20 % 20,00\nTotal TTC 120,00\n${note}`)).toMatchObject({
      totalHt: "100.00",
      totalVat: "20.00",
      totalTtc: "120.00",
    });
  });
  it("C06-469 : numéro sans « n° », prix net après remise, et un nom qui n'est pas « Facture n° 5 »", () => {
    const number = (t: string) => parseInvoiceText(t).number;
    expect(number("FACTURE F-2026-113 du 03/12/2026")).toBe("F-2026-113");
    expect(number("N° de facture : 2026-044")).toBe("2026-044");
    expect(number("Facture n° 5")).toBe("5");
    for (const t of [
      "Facture du 03/12/2026",
      "Facture 03/12/2026",
      "Facture n° Date",
      "Facture 2026",
      "Devis 120,00 €",
    ])
      expect(number(t), t).toBeNull();
    expect(
      parseInvoiceText(
        "Total HT 500,00\nRemise -50,00\nTotal HT après remise 450,00\nTVA 20 % 90,00\nTotal TTC 540,00",
      ),
    ).toMatchObject({ totalHt: "450.00", consistent: true });
    expect(parseInvoiceText("Total net HT 300,00\nTotal TTC 360,00").totalHt).toBe("300.00");
    for (const t of ["Montant dû : 120,00 €", "Montant à régler 120,00", "Net TTC 120,00"])
      expect(parseInvoiceText(`Total HT 100,00\nTVA 20 % 20,00\n${t}`), t).toMatchObject({
        totalTtc: "120.00",
        ttcComputed: false,
      });
    // Le solde d'un acompte reste écarté, quel que soit le mot.
    expect(parseInvoiceText("Total HT 100,00\nAcompte 50,00\nMontant dû 70,00").totalTtc).toBeNull();
    expect(parseInvoiceText("Facture n° F12\nFroid Fictif\nTotal TTC 12,00").seller).toBe("Froid Fictif");
  });
  it("C06-470 : un devis n'est pas une facture ; dans le doute, rien n'est dit", () => {
    const paper = (t: string) => parseInvoiceText(t).paper;
    expect(paper("Froid Fictif\nDevis n° D-42\nTotal TTC 12,00")).toBe("devis");
    expect(paper("Froid Fictif\nFacture n° F-42\nTotal TTC 12,00")).toBe("facture");
    expect(paper("Froid Fictif\nFacture n° F-42\nSuivant devis n° D-42")).toBeNull();
    expect(paper("Froid Fictif\nDevis n° D-42\nPaiement à réception de facture")).toBeNull();
    expect(paper("Note de travaux\nSuivant devis n° D-42\nTotal TTC 12,00")).toBeNull();
  });
  it("facture électronique Factur-X", () => {
    const xml = `<rsm:CrossIndustryInvoice xmlns:rsm="x" xmlns:ram="y" xmlns:udt="z"><rsm:ExchangedDocument><ram:ID>F-900</ram:ID><ram:IssueDateTime><udt:DateTimeString format="102">20261205</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument>
      <ram:SellerTradeParty><ram:Name>Cuisines Pro &amp; Co</ram:Name><ram:SpecifiedLegalOrganization><ram:ID schemeID="0002">98765432100011</ram:ID></ram:SpecifiedLegalOrganization></ram:SellerTradeParty>
      <ram:TaxBasisTotalAmount>300.00</ram:TaxBasisTotalAmount><ram:TaxTotalAmount currencyID="EUR">60.00</ram:TaxTotalAmount><ram:GrandTotalAmount>360.00</ram:GrandTotalAmount></rsm:CrossIndustryInvoice>`;
    expect(parseFacturX(xml)).toMatchObject({
      method: "facturx",
      number: "F-900",
      date: "2026-12-05",
      seller: "Cuisines Pro & Co",
      siret: "98765432100011",
      totalHt: "300.00",
      totalVat: "60.00",
      totalTtc: "360.00",
      consistent: true,
    });
    expect(parseFacturX("<Invoice/>")).toBeNull();
  });
});

describe("étapes d'une panne", () => {
  it("signalée → devis → validé → réparée (facture attendue) → clôturée", () => {
    expect(issueStage({ status: "ouvert", quotes: [], invoices: 0 }).stage).toBe("signalee");
    expect(issueStage({ status: "en_cours", quotes: [{ status: "a_valider" }], invoices: 0 }).stage).toBe("devis");
    expect(
      issueStage({ status: "en_cours", quotes: [{ status: "refuse" }, { status: "valide" }], invoices: 0 }).stage,
    ).toBe("valide");
    expect(issueStage({ status: "resolu", quotes: [{ status: "valide" }], invoices: 0 })).toEqual({
      stage: "reparee",
      closed: false,
      waitingInvoice: true,
    });
    expect(issueStage({ status: "resolu", quotes: [{ status: "valide" }], invoices: 1 })).toEqual({
      stage: "cloturee",
      closed: true,
      waitingInvoice: false,
    });
    expect(issueStage({ status: "resolu", quotes: [], invoices: 0 })).toEqual({
      stage: "reparee",
      closed: true,
      waitingInvoice: false,
    });
  });
});

describe("rapprochement Pennylane", () => {
  const c = (
    id: string,
    thirdParty: string,
    amountTtc: string | null,
    date: string,
    amountHt: string | null = null,
  ) => ({ id, thirdParty, label: null, number: id, date, amountTtc, amountHt });
  it("écart de montant sur la base comparable", () => {
    expect(amountGap({ amountHt: "450.00", amountTtc: null }, { amountHt: "450.00", amountTtc: "540.00" })).toBe(0);
    expect(amountGap({ amountHt: "450.00", amountTtc: null }, { amountHt: null, amountTtc: "540.00" })).toBe(0);
    expect(amountGap({ amountHt: null, amountTtc: "540.00" }, { amountHt: null, amountTtc: "594.00" })).toBeCloseTo(10);
    expect(amountGap({ amountHt: "450.00", amountTtc: null }, { amountHt: null, amountTtc: null })).toBeNull();
  });
  it("seul le bon réparateur, à partir de 15 jours avant le devis, montant proche d'abord", () => {
    const t = { repairer: "Froid Service 75", amountHt: "450.00", amountTtc: "540.00", from: "2026-12-02" };
    const s = scoreCandidates(t, [
      c("a", "FROID SERVICE 75", "540.00", "2026-12-10"),
      c("b", "Boucherie Démo", "540.00", "2026-12-10"),
      c("c", "Froid Service 75", "1200.00", "2026-12-12"),
      c("d", "Froid Service 75", "540.00", "2026-10-01"),
    ]);
    expect(s.map((x) => x.candidate.id)).toEqual(["a", "c"]);
    expect(s[0]!.amountOk).toBe(true);
    expect(s[1]!.amountOk).toBe(false);
    expect(autoMatch(s)?.candidate.id).toBe("a");
  });
  it("deux factures possibles : aucune n'est rattachée sans quelqu'un", () => {
    const t = { repairer: "Froid Service 75", amountHt: null, amountTtc: "540.00", from: "2026-12-02" };
    expect(
      autoMatch(
        scoreCandidates(t, [
          c("a", "Froid Service 75", "540.00", "2026-12-10"),
          c("b", "Froid Service 75", "545.00", "2026-12-20"),
        ]),
      ),
    ).toBeNull();
  });
});

describe("tableau des coûts", () => {
  const l = (
    date: string,
    eq: string,
    kind: CostLine["kind"],
    ht: string | null,
    repairer: string | null,
    ttc: string | null = null,
  ): CostLine => ({
    date,
    equipmentId: eq,
    equipmentName: eq.toUpperCase(),
    repairer,
    kind,
    amountHt: ht,
    amountTtc: ttc,
    source: "facture",
  });
  it("par mois, type, équipement et réparateur ; TTC seul compté à part", () => {
    const r = buildCostReport(2026, [
      l("2026-01-10", "frigo", "reparation", "450.00", "Froid Service"),
      l("2026-01-20", "four", "entretien", "120.10", "Four Pro"),
      l("2026-03-05", "frigo", "reparation", "80.00", "froid service"),
      l("2026-03-06", "hotte", "controle", null, null, "240.00"),
      l("2025-12-31", "frigo", "reparation", "999.00", "Froid Service"),
    ]);
    expect(r.total).toEqual({ totalHt: "650.10", count: 4, ttcOnly: "240.00", ttcOnlyCount: 1 });
    expect(r.months[0]!.totalHt).toBe("570.10");
    expect(r.months[2]!.totalHt).toBe("80.00");
    expect(r.byKind.find((k) => k.kind === "reparation")!.bucket.totalHt).toBe("530.00");
    expect(r.byEquipment[0]).toMatchObject({ id: "frigo", bucket: { totalHt: "530.00", count: 2 } });
    expect(r.byEquipment[0]!.months[2]).toBe("80.00");
    expect(r.byRepairer.map((x) => [x.name, x.bucket.totalHt])).toEqual([
      ["Froid Service", "530.00"],
      ["Four Pro", "120.10"],
      ["Réparateur non renseigné", "0.00"],
    ]);
  });
  it("part du chiffre d'affaires", () => {
    expect(shareOfRevenue("650.10", "100000.00")).toBe("0.7");
    expect(shareOfRevenue("650.10", null)).toBeNull();
    expect(shareOfRevenue("650.10", "0")).toBeNull();
    // Une petite dépense réelle ne s'affiche pas « 0,0 % » (C06-085).
    expect(shareOfRevenue("48", "100000")).toBe("0.05");
  });
});

describe("étapes passées sans avoir eu lieu", () => {
  it("un devis jamais reçu ou jamais validé ne se montre pas comme fait", () => {
    expect([...skippedStages({ quotes: [] })]).toEqual(["devis", "valide"]);
    expect([...skippedStages({ quotes: [{ status: "a_valider" }] })]).toEqual(["valide"]);
    expect(skippedStages({ quotes: [{ status: "refuse" }, { status: "valide" }] }).size).toBe(0);
  });
});

describe("nom du réparateur dans le libellé d'une facture (C06-268)", () => {
  const facture = (label: string) => ({
    id: "f1",
    thirdParty: null,
    label,
    number: null,
    date: "2026-12-10",
    amountHt: "100.00",
    amountTtc: null,
  });
  const cherche = (repairer: string, label: string) =>
    scoreCandidates({ repairer, amountHt: "100.00", amountTtc: null, from: "2026-12-01" }, [facture(label)]).length;

  it("un nom court n'est pas trouvé au milieu d'un autre mot", () => {
    expect(cherche("Ali", "Facture alimentation générale")).toBe(0);
    expect(cherche("Ali", "Facture ALI dépannage")).toBe(1);
  });
  it("un nom sans lettre latine ne correspond pas à toutes les factures", () => {
    expect(cherche("水管工", "Facture Grossiste Fictif")).toBe(0);
    expect(cherche("水管工", "Facture 水管工")).toBe(1);
  });
});
