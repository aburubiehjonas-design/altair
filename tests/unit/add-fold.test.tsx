import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AddFold } from "@/components/ui/add-fold";

describe("formulaire rangé derrière son bouton (C06-157)", () => {
  it("reste fermé par défaut, et s'ouvre d'emblée quand rien n'est encore saisi", () => {
    const shut = renderToStaticMarkup(<AddFold label="Ajouter un équipement">champs</AddFold>);
    expect(shut).toMatch(/^<details(?![^>]* open)/);
    expect(shut).toContain("Ajouter un équipement</summary>");
    expect(shut).toContain("champs");
    expect(
      renderToStaticMarkup(
        <AddFold label="x" open>
          champs
        </AddFold>,
      ),
    ).toMatch(/^<details[^>]* open/);
  });
});
