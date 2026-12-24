import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = (f: string) => readFileSync(`src/app/(app)/haccp/${f}`, "utf8");

/** Téléphone lent (tour 40) : ce qui est tapé pendant que la page finit de charger ne disparaît pas. */
describe("appli HACCP, tour 40 : saisie avant la fin du chargement", () => {
  it("tournée : recréée seulement pour remettre une saisie gardée", () => {
    const s = src("round-form.tsx");
    expect(s).toContain('key={`${kept ? "reprise" : "neuve"}-${round}`}');
    expect(s).not.toContain("key={`${ready}");
  });
  it.each(["receptions/reception-form.tsx", "checklists/fill-form.tsx"])("%s : champs actifs une fois prêts", (f) => {
    expect(src(f)).toContain('<fieldset disabled={!ready} className="contents">');
  });
});
