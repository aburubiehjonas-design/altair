import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = (p: string) => readFileSync(`src/app/(app)/haccp/${p}`, "utf8");

/** Audit HACCP, tour 34 : pages encore sous 90 au visuel. */
describe("HACCP, tour 34", () => {
  it("C01-252 : au téléphone, les boutons d'une zone passent toujours sous son nom", () => {
    expect(page("nettoyage/plan/page.tsx")).toMatch(/kind === "zone" \? "max-sm:w-full"/);
  });
  it("C01-253 : au téléphone, la plage et le nombre de relevés tiennent sur une ligne, sans doublon", () => {
    const src = page("equipements/page.tsx");
    expect(src).toMatch(/sm:hidden">[\s\S]{0,120}pluriel\(e\.readingsPerDay, "relevé"\)/);
    expect(src).toMatch(/data-label="Relevés \/ jour" data-vide/);
  });
  it("C01-254 : une mesure sans fin ne montre pas deux lignes « — » au téléphone, et garde qui l'a faite", () => {
    const src = page("temperatures-produit/page.tsx");
    expect(src).toMatch(/data-label="Fin" data-vide=\{p\.endTemp \? undefined : ""\}/);
    expect(src).toMatch(/data-label="Durée" data-vide=\{p\.endAt \? undefined : ""\}/);
    expect(src).toMatch(/par \{by\}/);
  });
  it("C01-257 : le motif d'annulation ne s'ouvre plus sous la barre du haut", () => {
    expect(page("cancel-form.tsx")).toMatch(/scroll-mt-24/);
  });
});
