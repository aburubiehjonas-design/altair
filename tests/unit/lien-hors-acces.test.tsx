import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { lienHorsAcces } from "@/lib/web/establishment-choice";

const adresse = vi.hoisted(() => ({ q: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(adresse.q) }));
const { LienHorsAcces } = await import("@/components/shell/lien-hors-acces");

const A = "1266e642-e617-4b4b-8d76-5d93ac45a69e";
const B = "f66ee762-97f3-42a3-8419-684d75309cf2";
const C = "aaaaaaaa-97f3-42a3-8419-684d75309cf2";
const cafe = { id: A, name: "Café Test" };
const bistrot = { id: B, name: "Bistrot Test" };

/** C07-201 : le lien d'un collègue vers son restaurant ouvrait celui du lecteur sans le dire. */
describe("lien vers un restaurant hors des accès du compte", () => {
  it("un seul restaurant : la page nomme celui qui est affiché", () => {
    const avis = lienHorsAcces(`e=${B}`, [cafe], false);
    expect(avis).toEqual({
      e: B,
      texte: "Ce lien vise un restaurant absent de vos accès. Vous voyez ici Café Test.",
    });
  });
  it("plusieurs restaurants : elle demande de vérifier, sans nommer celui du lien", () => {
    const texte = lienHorsAcces(`x=1&e=${C}`, [cafe, bistrot], true)?.texte;
    expect(texte).toContain("une autre de vos sociétés");
    expect(texte).toContain("Vérifiez le restaurant affiché");
  });
  it("rien à dire : restaurant accessible, « Tous », adresse abîmée ou aucun restaurant", () => {
    for (const q of ["", `e=${A}`, `e=${A.toUpperCase()}`, "e=all", "e=abc", "ici=" + B])
      expect(lienHorsAcces(q, [cafe], false), q).toBeNull();
    expect(lienHorsAcces(`e=${B}`, [], false)).toBeNull();
  });
  it("l'avis part dès que l'adresse ne porte plus ce restaurant", () => {
    adresse.q = `e=${B}`;
    expect(renderToStaticMarkup(<LienHorsAcces e={B}>Avis</LienHorsAcces>)).toContain("Avis");
    adresse.q = `e=${A}`;
    expect(renderToStaticMarkup(<LienHorsAcces e={B}>Avis</LienHorsAcces>)).toBe("");
  });
});
