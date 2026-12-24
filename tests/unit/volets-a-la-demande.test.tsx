import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InvoiceTable, type InvoiceRow } from "@/app/(app)/fournisseurs/[id]/invoice-table";
import { LazyDetails } from "@/components/ui/lazy-details";

/** Chantier 10, tour 14 : un volet jamais ouvert ne coûte rien à l'ouverture de la page. */
describe("volet préparé à l'ouverture", () => {
  it("montre son titre, pas encore son contenu", () => {
    const html = renderToStaticMarkup(
      <LazyDetails summary="Annuler" data-x>
        {() => <form>caché</form>}
      </LazyDetails>,
    );
    expect(html).toContain("<summary>Annuler</summary>");
    expect(html).not.toContain("caché");
  });
});

describe("factures d'un fournisseur", () => {
  const rows = (n: number): InvoiceRow[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `f${i}`,
      number: `FA-${i}.`,
      credit: i === 1,
      place: "Paris",
      date: "24/12/2026",
      ht: "1,00 €",
      ttc: "1,20 €",
    }));
  const html = (n: number, linked = false) =>
    renderToStaticMarkup(<InvoiceTable rows={rows(n)} first={20} linked={linked} />);
  it("montre les 20 plus récentes et dit combien suivent", () => {
    expect(html(65).match(/FA-\d+\./g)).toHaveLength(20);
    expect(html(65)).toContain("Afficher les 45 pièces plus anciennes");
    expect(html(21)).toContain("Afficher la pièce plus ancienne");
    expect(html(65)).toContain("Avoir");
  });
  it("montre tout sans volet quand la liste est courte", () => {
    expect(html(20).match(/FA-\d+\./g)).toHaveLength(20);
    expect(html(20)).not.toContain("<details");
  });
  it("ne donne le lien vers la facture qu'à la centrale d'achats", () => {
    expect(html(1)).not.toContain("/achats/factures/f0");
    expect(html(1, true)).toContain("/achats/factures/f0");
  });
});
