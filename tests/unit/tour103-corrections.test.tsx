import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("server-only", () => ({}));
import { CartDone } from "@/app/(app)/achats/catalogue/panier-valide";
import { resteApresEnvoi } from "@/lib/purchasing/cart-sync";

const l = (itemId: string, amount = "1", supplierId = "s") => ({ itemId, supplierId, amount });

/** Audit 360° base et code (C12-172) : l'envoi peut prendre 45 secondes, et le catalogue reste ouvert pendant ce temps. */
describe("produit ajouté pendant l'envoi du panier", () => {
  it("reste au panier, seul ce qui est parti le quitte", () => {
    expect(resteApresEnvoi([l("thon"), l("farine")], [l("thon")])).toEqual([l("farine")]);
    expect(resteApresEnvoi([l("thon")], [l("thon")])).toEqual([]);
    // Fournisseur sous le franco : ses lignes ne sont pas parties.
    expect(resteApresEnvoi([l("thon"), l("eau", "2", "cave")], [l("thon")])).toEqual([l("eau", "2", "cave")]);
  });
  it("une quantité augmentée laisse la différence, une quantité baissée ne revient pas", () => {
    expect(resteApresEnvoi([l("thon", "3")], [l("thon", "0.7")])).toEqual([l("thon", "2.3")]);
    expect(resteApresEnvoi([l("thon", "1")], [l("thon", "2")])).toEqual([]);
  });
  it("l'écran de confirmation le dit", () => {
    const page = (n: number) =>
      renderToStaticMarkup(
        <CartDone
          s={{ status: "success", message: "1 commande envoyée.", results: [] }}
          kept={[]}
          addedMeanwhile={n}
        />,
      ).replace(/\s+/g, " ");
    expect(page(2)).toContain(
      "Pas encore commandés : 2 produits ajoutés pendant l&#x27;envoi, toujours dans le panier.",
    );
    expect(page(1)).toContain("Pas encore commandé : 1 produit ajouté");
    expect(page(0)).not.toContain("data-cart-added");
  });
});
