/** Tour 38 : livraison enregistrée sans son contrôle HACCP (C01-082, sans test jusqu'ici ; C01-269). */
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HaccpReceptionAlert } from "@/components/purchasing/haccp-reception-alert";

const read = (p: string) => readFileSync(p, "utf8");

describe("contrôle HACCP d'une livraison non enregistré", () => {
  it("C01-269 : le message mène au formulaire, sous le nom du menu", () => {
    const html = renderToStaticMarkup(<HaccpReceptionAlert />);
    expect(html).toContain('href="/haccp/receptions/nouvelle"');
    expect(html).toContain("HACCP › Livraisons");
  });

  it("C01-082 : la commande et la demande d'avoir ouverte à sa place le disent toutes les deux", () => {
    expect(read("src/app/(app)/achats/commandes/actions.ts")).toContain(
      "redirect(credit ? `/achats/avoirs/${credit.id}?ok=auto${more}` : `/achats/commandes/${id}?ok=recue${more}`)",
    );
    expect(read("src/app/(app)/achats/avoirs/[id]/page.tsx")).toContain(
      'haccp === "erreur" && <HaccpReceptionAlert />',
    );
    expect(read("src/app/(app)/achats/commandes/[id]/order-notices.tsx")).toContain(
      'haccpResult === "erreur" && <HaccpReceptionAlert />',
    );
  });
});

it("C01-270 : l'état d'un accès contrôleur est à côté du nom, une seule fois", () => {
  const page = read("src/app/(app)/haccp/controleur/page.tsx");
  expect(page.match(/\{STATE\[x\.state\]\}/g)).toHaveLength(1);
  expect(page.indexOf("{STATE[x.state]}")).toBeLessThan(page.indexOf("Relevés du {fr("));
});
