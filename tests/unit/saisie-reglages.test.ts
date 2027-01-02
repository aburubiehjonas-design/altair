import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gardeReglage, rechercheUtile } from "@/lib/web/saisie-gardee";

/** C07-132 : un autre menu touché avant « Enregistrer » effaçait le réglage commencé, sans un mot. */
describe("Réglages : une saisie commencée attend le retour sur la page", () => {
  const ID = "f66ee762-97f3-42a3-8419-684d75309cf2";
  const FICHE = `establishmentId=${ID}`;

  it.each([
    `/administration/etablissements/${ID}`,
    "/achats/reglages",
    "/ventes/reglages",
    "/pointeuse/reglages",
    "/haccp/heures",
    "/planning/modeles",
    "/stocks/seuils",
    "/finance/benefice",
  ])("%s : gardée seulement si le formulaire nomme son restaurant", (path) => {
    expect(gardeReglage(path, FICHE)).toBe(true);
    expect(gardeReglage(path, "")).toBe(false);
  });

  it("les réglages du compte n'ont pas de restaurant", () => {
    expect(gardeReglage("/administration", "")).toBe(true);
    expect(gardeReglage("/profil", "")).toBe(true);
    expect(gardeReglage("/equipe/emails", "")).toBe(true); // C07-191
  });

  it("jamais les accès, l'abonnement, la fermeture ni une suppression", () => {
    for (const path of [
      "/administration/membres",
      `/administration/membres/${ID}`,
      "/administration/abonnement",
      "/administration/fermer",
      `/administration/etablissements/${ID}/supprimer`,
      `/administration/societes/${ID}/supprimer`,
      "/profil/appareils",
    ])
      expect(gardeReglage(path, FICHE), path).toBe(false);
  });

  it("le retour n'impose pas l'ancien restaurant dans l'adresse", () => {
    expect(rechercheUtile("/achats/reglages", `?e=${ID}`)).toBe("");
  });

  it("le cadre s'en sert quand la page est quittée", () => {
    expect(readFileSync("src/components/shell/garde-saisie.tsx", "utf8")).toContain("!gardeReglage(path, lu.ids)");
  });

  it("et quand le téléphone ferme la page pendant qu'on lit son SIRET ailleurs (C07-312)", () => {
    const cadre = readFileSync("src/components/shell/garde-saisie.tsx", "utf8");
    expect(cadre).toContain("gardeSiCachee(ici) || gardeReglage(ici, lireFormulaire(c.form).ids)");
  });
});
