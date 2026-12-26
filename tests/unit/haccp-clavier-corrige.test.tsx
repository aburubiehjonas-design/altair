import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Input } from "@/components/ui/primitives";

const lire = (f: string) => readFileSync(`src/app/(app)/haccp/${f}`, "utf8");

/** Tour 68 : l'iPhone remplaçait un n° de lot ou un nom par un mot du dictionnaire, sans rien demander. */
describe("appli HACCP : le clavier ne corrige ni les lots, ni les noms, ni les recherches", () => {
  it.each(["lotNumber", "supplierLot", "certibiocideNumber", "firstName", "birthName", "technicianName"])(
    "%s : correction automatique coupée",
    (name) => expect(renderToStaticMarkup(<Input name={name} />)).toMatch(/autocorrect="off"/i),
  );
  it("un nom garde sa majuscule, un commentaire garde la correction", () => {
    expect(renderToStaticMarkup(<Input name="firstName" />)).toMatch(/autocapitalize="words"/i);
    expect(renderToStaticMarkup(<Input name="comment" />)).not.toMatch(/autocorrect/i);
  });
  it.each([
    ["alerte/forms.tsx", 'name="lot"', "CODE_INPUT"],
    ["receptions/reception-form-livraison.tsx", 'id="rc-bl"', "CODE_INPUT"],
    ["receptions/reception-form-livraison.tsx", 'aria-label="Nom du nouveau fournisseur"', "NAME_INPUT"],
    ["tracabilite/lot/page.tsx", 'name="q"', "SEARCH_INPUT"],
    ["tracabilite/page.tsx", 'name="q"', "SEARCH_INPUT"],
    ["etiquettes/page.tsx", 'name="q"', "SEARCH_INPUT"],
    ["decongelation/page.tsx", 'name="q"', "SEARCH_INPUT"],
    ["historique/page.tsx", 'name="q"', "SEARCH_INPUT"],
  ])("%s, champ %s", (f, champ, regle) => {
    const s = lire(f);
    expect(s.slice(s.indexOf(champ), s.indexOf(champ) + 120)).toContain(`{...${regle}}`);
  });
});
