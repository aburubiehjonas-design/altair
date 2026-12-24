import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Input } from "@/components/ui/primitives";

// Appli Commande, tour 27 : un n° de lot « l2412a » devenait un mot « corrigé » par le téléphone.
describe("clavier du téléphone", () => {
  it("n° de lot, référence, n° de bon : ni correction ni majuscule de phrase", () => {
    for (const name of ["lotNumber", "supplierRef", "deliveryNoteNumber", "vatNumber"]) {
      const html = renderToStaticMarkup(<Input name={name} />);
      expect(html, name).toContain('autoCapitalize="characters"');
      expect(html, name).toContain('autoCorrect="off"');
    }
  });
  it("un champ ordinaire garde l'aide du téléphone, et la page peut choisir autre chose", () => {
    expect(renderToStaticMarkup(<Input name="comment" />)).not.toContain("autoCorrect");
    expect(renderToStaticMarkup(<Input name="lotNumber" autoCapitalize="none" />)).toContain('autoCapitalize="none"');
  });
});
