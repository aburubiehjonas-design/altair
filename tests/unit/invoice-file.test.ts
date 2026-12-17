import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { parseFacturXLines, readInvoiceFile } from "@/lib/pennylane/invoice-file";

// Facture électronique fictive (CII Factur-X), deux produits, une ligne de port et un port en pied de facture.
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100">
 <rsm:SupplyChainTradeTransaction>
  <ram:IncludedSupplyChainTradeLineItem>
   <ram:SpecifiedTradeProduct><ram:SellerAssignedID>SAU-1</ram:SellerAssignedID><ram:Name>Saumon frais</ram:Name></ram:SpecifiedTradeProduct>
   <ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>21.00</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>
   <ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="KGM">10</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>
   <ram:SpecifiedLineTradeSettlement><ram:ApplicableTradeTax><ram:RateApplicablePercent>5.5</ram:RateApplicablePercent></ram:ApplicableTradeTax><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>210.00</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement>
  </ram:IncludedSupplyChainTradeLineItem>
  <ram:IncludedSupplyChainTradeLineItem>
   <ram:SpecifiedTradeProduct><ram:Name>Citron jaune</ram:Name></ram:SpecifiedTradeProduct>
   <ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>30.00</ram:ChargeAmount><ram:BasisQuantity unitCode="H87">10</ram:BasisQuantity></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>
   <ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="H87">20</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>
   <ram:SpecifiedLineTradeSettlement><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>60.00</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement>
  </ram:IncludedSupplyChainTradeLineItem>
  <ram:IncludedSupplyChainTradeLineItem>
   <ram:SpecifiedTradeProduct><ram:Name>Frais de port</ram:Name></ram:SpecifiedTradeProduct>
   <ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="C62">1</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>
   <ram:SpecifiedLineTradeSettlement><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>8.00</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement>
  </ram:IncludedSupplyChainTradeLineItem>
  <ram:ApplicableHeaderTradeSettlement>
   <ram:SpecifiedTradeAllowanceCharge><ram:ChargeIndicator><udt:Indicator xmlns:udt="x">true</udt:Indicator></ram:ChargeIndicator><ram:ActualAmount>4.00</ram:ActualAmount><ram:Reason>Participation transport</ram:Reason></ram:SpecifiedTradeAllowanceCharge>
  </ram:ApplicableHeaderTradeSettlement>
 </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;

describe("Finance lot 1 : lignes lues dans le fichier de la facture", () => {
  it("Factur-X : quantités, unités, prix ramené à l'unité, port retiré des produits et additionné", () => {
    const r = parseFacturXLines(XML)!;
    expect(r.lines.map((l) => [l.label, l.quantity, l.unit, l.unitPriceHt, l.lineHt])).toEqual([
      ["Saumon frais", "10", "kg", "21", "210"],
      ["Citron jaune", "20", "pièce", "3", "60"],
    ]);
    expect(r.lines[0]!.reference).toBe("SAU-1");
    expect(r.deliveryFeeHt).toBe("12");
    expect(parseFacturXLines("<Invoice/>")).toBeNull();
  });

  it("PDF texte : lignes q × p = montant et frais de port ; PDF sans texte : illisible, rien deviné", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    [
      "Designation Qte PU HT Montant HT",
      "Eau minerale 1L 24 bt 0,85 20,40",
      "Jus d'orange 1L 12 bt 2,10 25,20",
      "Frais de port 12,00",
      "Total HT 57,60",
    ].forEach((t, i) => page.drawText(t, { x: 40, y: 800 - i * 20, size: 11, font }));
    const r = await readInvoiceFile(await doc.save());
    expect(r.source).toBe("pdf_texte");
    expect(r.lines.map((l) => [l.quantity, l.unitPriceHt, l.lineHt])).toEqual([
      ["24", "0.85", "20.4"],
      ["12", "2.1", "25.2"],
    ]);
    expect(r.deliveryFeeHt).toBe("12");
    const blank = await PDFDocument.create();
    blank.addPage([595, 842]);
    expect((await readInvoiceFile(await blank.save())).source).toBe("illisible");
    expect((await readInvoiceFile(new TextEncoder().encode("pas un pdf"))).source).toBe("illisible");
  });
});
