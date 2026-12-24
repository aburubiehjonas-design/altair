import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REFUS_PRENOM } from "@/lib/actions/refusal";

const lire = (p: string) => readFileSync(p, "utf8");

/** Appli HACCP, tour 12. Le parcours est vérifié au navigateur ; ici, ce qui empêche une saisie de disparaître sans un mot. */
describe("tablette HACCP : prénom expiré ou changé pendant une saisie", () => {
  it("un envoi refusé faute de prénom le dit, et force la page à redemander le prénom", () => {
    const session = lire("src/lib/auth/session.ts");
    expect(session).toMatch(
      /await noteRefusal\(REFUS_PRENOM\);\s*\/\/[^\n]*\n\s*redirect\(\(await requestPath\(\)\) \+ \(\(await headers\(\)\)\.get\(SEARCH_HEADER\) \?\? ""\)\);/,
    );
    expect(REFUS_PRENOM).toContain("Rien n'est encore enregistré");
    expect(REFUS_PRENOM.length).toBeLessThan(300);
  });
  it("changer de prénom ne recrée pas la page : la redirection ne sert qu'avant le chargement du JavaScript", () => {
    const action = lire("src/app/tablette/actions.ts");
    const corps = action.slice(action.indexOf("function chooseHaccpPersonAction"));
    const garde = corps.indexOf('get("next-action")) return;');
    expect(garde).toBeGreaterThan(0);
    expect(garde).toBeLessThan(corps.indexOf("redirect("));
  });
  it("la mise en page de la tablette dit à KeepInput qui est choisi et pourquoi l'envoi a été refusé", () => {
    const page = lire("src/app/(app)/layout.tsx");
    expect(page).toContain("prenom={people.length > 0 ? (s.tablet.operator?.employeeId ?? null) : undefined}");
    expect(page).toContain("prenomRefuse={!!refusal?.endsWith(REFUS_PRENOM)}");
  });
  it("un choix fait par bouton est refait avant les champs, et rien n'est rempli dans une autre fiche", () => {
    const s = lire("src/lib/web/saisie-gardee.ts");
    expect(s).toContain("appuis: appuisDe(form)");
    expect(s).toContain("if (form.isConnected && idsDe(form) === saisie.ids) remplir(form, saisie.champs);");
  });
});
