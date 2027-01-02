import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { describe, expect, it } from "vitest";
import { renderExportPdf } from "@/lib/purchasing/mercuriale-export";
import { renderOrderPdf } from "@/lib/purchasing/order-pdf";

const lire = async (b: Uint8Array) => {
  const { text } = await extractText(await getDocumentProxy(b), { mergePages: true });
  return text.replace(/\s+/g, " ");
};
const FOURNISSEUR = "Société Coopérative des Producteurs Maraîchers et Fruitiers du Val-de-Loire réunis";
const ADRESSE = "Bâtiment des Producteurs, 128 bis avenue de la Porte de la Villette, quai 14";
const COLIS = "carton de 6 bouteilles verre consigné de 6 kg";
const PRODUIT = "Filet de bœuf Simmental maturé 21 jours origine Bavière, calibre 1,8/2,2 kg";

// Appli Commande, tour 129 : ces textes finissaient par « ... », le fournisseur n'en lisait que le début.
describe("documents envoyés ou imprimés : rien n'est coupé", () => {
  it("bon de commande : fournisseur, adresse et colisage entiers", async () => {
    const texte = await lire(
      await renderOrderPdf({
        number: "BC-2026-0001",
        orderedOn: "2026-12-26",
        deliveryOn: "2026-12-29",
        supplier: { name: FOURNISSEUR, lines: [ADRESSE] },
        delivery: { name: "Brasserie", lines: [] },
        billing: { name: "Brasserie SAS", lines: [] },
        lines: [
          {
            name: PRODUIT,
            ref: null,
            quantity: "2",
            packaging: COLIS,
            billedQuantity: "12",
            billedUnit: "kg",
            unitPriceHt: "10",
            lineHt: "120",
          },
        ],
        linesHt: "120",
        deliveryFeeHt: "15",
        totalHt: "135",
        comment: null,
        issuer: "Brasserie",
      }),
    );
    // Les colonnes se suivent dans le texte lu : chaque mot est cherché, et aucune coupure ne reste.
    for (const mot of `${FOURNISSEUR} ${ADRESSE} ${COLIS} ${PRODUIT}`.split(" ")) expect(texte).toContain(mot);
    expect(texte).not.toContain("...");
  });

  it("mercuriale : désignation entière, fournisseur entier à son premier passage", async () => {
    const texte = await lire(
      await renderExportPdf({
        title: "Mercuriale",
        subtitle: "26/12/2026",
        fileBase: "mercuriale",
        head: ["Fournisseur", "Désignation", "Prix HT"],
        widths: [1.3, 2, 8],
        money: ["Prix HT"],
        rows: [
          [FOURNISSEUR, PRODUIT, "12,5"],
          [FOURNISSEUR, PRODUIT, "13,5"],
        ],
      }),
    );
    for (const mot of `${FOURNISSEUR} ${PRODUIT}`.split(" ")) expect(texte).toContain(mot);
    expect(texte.split("Bavière").length - 1).toBe(2);
    expect(texte.split("réunis").length - 1).toBe(1);
  });
});
