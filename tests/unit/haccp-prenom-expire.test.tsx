import { globSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BehindGate } from "@/app/tablette/behind-gate";

// C01-092 et C01-093 : prénom de la tablette expiré (30 minutes) au moment d'enregistrer.
describe("tablette HACCP, prénom expiré", () => {
  it("chaque formulaire HACCP rend un message au lieu de quitter la page", () => {
    const oublis: string[] = [];
    let gardes = 0;
    for (const f of globSync("src/app/(app)/haccp/**/*actions.ts")) {
      // Un bloc par fonction, raccourcis `run` compris : le droit peut être une variable (C01-130, refroidissement).
      for (const bloc of readFileSync(f, "utf8").split(/^(?=(?:export )?async function )/m)) {
        const garde = bloc.match(/requirePage\(([^)]*)\)/);
        // « Gérer » seul n'existe pas sur la tablette ; l'envoi hors ligne passe toujours sans prénom.
        if (!garde || /^"haccp\.(manage|view)"$/.test(garde[1]!) || garde[1]!.includes("horsLigne")) continue;
        gardes++;
        const refus = bloc.indexOf("refusPrenom(");
        if (refus < 0 || refus > garde.index!) oublis.push(`${f} ${bloc.match(/function (\w+)/)?.[1]}`);
      }
    }
    expect(gardes).toBeGreaterThan(15);
    expect(oublis).toEqual([]);
    const principal = readFileSync("src/app/(app)/haccp/actions.ts", "utf8");
    // Les deux raccourcis `run` et `runUneFois`, qui portent la plupart des formulaires.
    expect(principal.match(/await refusPrenom\(perm\);/g)).toHaveLength(2);
  });
  it("le retour à la page garde ses paramètres, écrits par le proxy", () => {
    expect(readFileSync("src/proxy.ts", "utf8")).toContain("requestHeaders.set(SEARCH_HEADER, request.nextUrl.search)");
  });
  it("à la première ouverture, la page attend le prénom ; ensuite elle s'affiche", () => {
    const rendu = (closed: boolean) =>
      renderToStaticMarkup(
        <BehindGate closed={closed}>
          <p>relevés</p>
        </BehindGate>,
      );
    expect(rendu(true)).toBe('<div hidden=""></div>');
    expect(rendu(false)).toBe("<div><p>relevés</p></div>");
  });
  it("la mise en page garde la page derrière « Qui êtes-vous ? »", () => {
    expect(readFileSync("src/app/(app)/cadre-tablette.tsx", "utf8")).toContain(
      "<BehindGate closed={needPerson}>{children}</BehindGate>",
    );
  });
});
