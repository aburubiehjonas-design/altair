import { describe, expect, it } from "vitest";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { checkFinancialText } from "@/lib/pdf-engine/finance-check";
import { checkEInvoice } from "@/lib/pdf-engine/finance-einvoice";

/** Facture électronique fictive : deux articles, une remise, 5,5 % et 20 %. */
const einvoice = (change: Record<string, string> = {}) => {
  const v = { l1: "30.00", ht: "78.00", tva: "7.10", ttc: "85.10", du: "35.10", ...change };
  const line = (id: number, name: string, q: string, price: string, total: string, more = "") =>
    `<ram:IncludedSupplyChainTradeLineItem><ram:AssociatedDocumentLineDocument><ram:LineID>${id}</ram:LineID>${more}</ram:AssociatedDocumentLineDocument><ram:SpecifiedTradeProduct><ram:Name>${name}</ram:Name></ram:SpecifiedTradeProduct><ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>${price}</ram:ChargeAmount>${id === 2 ? '<ram:BasisQuantity unitCode="C62">100</ram:BasisQuantity>' : ""}</ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement><ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="KGM">${q}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery><ram:SpecifiedLineTradeSettlement><ram:SpecifiedTradeAllowanceCharge><ram:ChargeIndicator><udt:Indicator>${id === 2}</udt:Indicator></ram:ChargeIndicator><ram:ActualAmount>2.00</ram:ActualAmount></ram:SpecifiedTradeAllowanceCharge><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${total}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement></ram:IncludedSupplyChainTradeLineItem>`;
  const tax = (base: string, rate: string, sum: string) =>
    `<ram:ApplicableTradeTax><ram:CalculatedAmount>${sum}</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode><ram:BasisAmount>${base}</ram:BasisAmount><ram:RateApplicablePercent>${rate}</ram:RateApplicablePercent></ram:ApplicableTradeTax>`;
  return `<?xml version="1.0" encoding="UTF-8"?><rsm:CrossIndustryInvoice xmlns:rsm="a" xmlns:ram="b" xmlns:udt="c"><rsm:ExchangedDocument><ram:ID>F-1</ram:ID><ram:TypeCode>380</ram:TypeCode><ram:IssueDateTime><udt:DateTimeString format="102">20261201</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument><rsm:SupplyChainTradeTransaction>${line(1, "Beurre &amp; crème", "4.000", "8.0000", v.l1)}${line(2, "Serviettes", "1000", "5.00", "52.00")}${line(3, "Sous-total", "1", "999.00", "999.00", "<ram:LineStatusReasonCode>GROUP</ram:LineStatusReasonCode>")}<ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>${tax("58.62", "5.5", "3.22")}${tax("19.38", "20", "3.88")}<ram:SpecifiedTradePaymentTerms><ram:DueDateDateTime><udt:DateTimeString format="102">20261231</udt:DateTimeString></ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms><ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:LineTotalAmount>82.00</ram:LineTotalAmount><ram:AllowanceTotalAmount>4.00</ram:AllowanceTotalAmount><ram:TaxBasisTotalAmount>${v.ht}</ram:TaxBasisTotalAmount><ram:TaxTotalAmount currencyID="USD">9.99</ram:TaxTotalAmount><ram:TaxTotalAmount currencyID="EUR">${v.tva}</ram:TaxTotalAmount><ram:GrandTotalAmount>${v.ttc}</ram:GrandTotalAmount><ram:TotalPrepaidAmount>50.00</ram:TotalPrepaidAmount><ram:DuePayableAmount>${v.du}</ram:DuePayableAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation></ram:ApplicableHeaderTradeSettlement></rsm:SupplyChainTradeTransaction></rsm:CrossIndustryInvoice>`;
};
const PAGE = "TOTAL TTC 85,10 €\nNET À PAYER 35,10 €";
const check = (xml: string, page = PAGE) => parMorceaux(checkEInvoice(xml, page));
const wrong = async (xml: string, page = PAGE) =>
  (await check(xml, page))!.findings.filter((f) => f.status !== "ok").map((f) => f.message);

describe("Vérifier une facture : facture électronique jointe au PDF", () => {
  it("juste : lot de 100, remise de ligne, titre de groupe, acompte et deux monnaies de TVA", async () => {
    const r = (await check(einvoice()))!;
    expect(r.findings.filter((f) => f.status !== "ok")).toEqual([]);
    expect(r).toMatchObject({ verdict: "ok", totals: { ht: "78.00", tva: "7.10", ttc: "85.10" }, currencies: ["EUR"] });
    expect(r.lines).toHaveLength(2);
  });

  it("une ligne, un total ou un reste à payer faux est dit", async () => {
    expect(await wrong(einvoice({ l1: "35.00" }))).toEqual([
      "Ligne 1 (Beurre & crème) : 4 × 8 donne 30,00, la facture électronique écrit 35,00",
      "Somme des lignes : 87,00 par le calcul, 82,00 dans la facture électronique",
    ]);
    expect(await wrong(einvoice({ ttc: "95.10", du: "45.10" }), "95,10 et 45,10")).toEqual([
      "HT + TVA = TTC : 85,10 par le calcul, 95,10 dans la facture électronique",
    ]);
    expect((await check(einvoice({ tva: "8.10" })))!.verdict).toBe("incoherent");
  });

  it("un montant qui n'est pas celui de la page est à vérifier", async () => {
    const r = (await check(einvoice(), "TOTAL TTC 58,10 €"))!;
    expect(r.verdict).toBe("a_verifier");
    expect(r.findings.filter((f) => f.status !== "ok")).toHaveLength(2);
  });

  it("autre fichier, facture vide ou abîmée : rien n'est inventé", async () => {
    expect(await check("<Order/>")).toBeNull();
    expect(await check("<rsm:CrossIndustryInvoice>")).toBeNull();
    expect(await check(einvoice({ ttc: "abc" }))).toBeNull();
    const alone = `<rsm:CrossIndustryInvoice><ram:ApplicableHeaderTradeSettlement><ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:GrandTotalAmount>85.10</ram:GrandTotalAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation></ram:ApplicableHeaderTradeSettlement></rsm:CrossIndustryInvoice>`;
    expect((await check(alone))!.verdict).toBe("a_verifier");
  });
});

describe("Vérifier une facture : numéros d'identification", () => {
  it("un SIRET ou un GLN n'est ni une quantité ni un prix", () => {
    const r = checkFinancialText(
      "Facture 77\nID : 123 - GLN : 587451236587 Ligne 3\nVin 10 10,00 100,00\nTotal HT 100,00\nTVA 20 % 20,00\nTotal TTC 120,00",
    );
    expect(r.findings.filter((f) => f.status !== "ok")).toEqual([]);
    expect(r.verdict).toBe("ok");
    // Code-barres en tête d'article : son montant compte toujours dans la somme.
    const bar = checkFinancialText(
      "Facture 78\n3017620422003 Pâte à tartiner 2 15,00\nTotal HT 15,00\nTVA 5,5 % 0,83\nTotal TTC 15,83",
    );
    expect(bar.findings.map((f) => f.message).join(" ")).toContain("Somme des lignes = total HT");
    expect(bar.findings.filter((f) => f.status !== "ok")).toEqual([]);
  });
});
