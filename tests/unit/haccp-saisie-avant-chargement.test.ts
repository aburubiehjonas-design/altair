import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";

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
  // Sans `action`, un envoi parti avant la fin du chargement rechargeait la page : saisie et restaurant choisi perdus.
  it("un formulaire géré seulement par onSubmit garde son bouton inactif tant que la page n'est pas prête", () => {
    expect(lirePage("src/app/(app)/haccp/round-form.tsx")).toContain("disabled={pending || !ready}");
    expect(src("etiquettes/conservation/shelf-row.tsx")).toContain("disabled={p || !pret}");
  });
});
