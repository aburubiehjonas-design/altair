import { globSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BehindGate } from "@/app/tablette/behind-gate";

// C01-092 et C01-093 : prénom de la tablette expiré (30 minutes) au moment d'enregistrer.
describe("tablette HACCP, prénom expiré", () => {
  it("chaque formulaire HACCP rend un message au lieu de quitter la page", () => {
    const oublis: string[] = [];
    for (const f of globSync("src/app/(app)/haccp/**/*actions.ts")) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/export async function (\w+)\(_p[\s\S]*?\n}\n/g)) {
        const garde = m[0].indexOf('requirePage("haccp.record")');
        const refus = m[0].indexOf('refusPrenom("haccp.record")');
        if (garde >= 0 && (refus < 0 || refus > garde)) oublis.push(`${f} ${m[1]}`);
      }
    }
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
    expect(readFileSync("src/app/(app)/layout.tsx", "utf8")).toContain(
      "<BehindGate closed={needPerson}>{children}</BehindGate>",
    );
  });
});
