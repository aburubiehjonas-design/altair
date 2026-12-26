import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";

/** Tour 105 de l'appli Commande : une photo qui n'arrive pas laisse la place à autre chose que l'image cassée du téléphone. */
describe("image perdue", () => {
  it("fournisseur : son logo s'il en a un, sinon ses initiales", () => {
    const avec = renderToStaticMarkup(<SupplierAvatar id="s1" name="Boucherie Fictive" logo={3} />);
    expect(avec).toContain("/fournisseurs/s1/logo?v=3");
    expect(renderToStaticMarkup(<SupplierAvatar id="s1" name="Boucherie Fictive" />)).toContain("BF");
  });

  it.each([
    "src/app/(app)/stocks/produits/[id]/product-photo.tsx",
    "src/app/(app)/menus/recipe-photo.tsx",
    "src/components/purchasing/supplier-avatar.tsx",
  ])("%s : aucune image sans remplacement", (file) => {
    const code = readFileSync(file, "utf8");
    expect(code).toContain("<ImgOr");
    expect(code).not.toMatch(/<Img\s/);
  });
});
