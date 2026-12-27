/** Audit 360°, chantier 05, tour 76 : un texte long commencé dans Administratif attend le retour sur la page (C05-141). */
import { describe, expect, it } from "vitest";
import { gardeSiCachee, gardeSiQuittee } from "@/lib/web/saisie-gardee";

describe("Administratif : saisie gardée", () => {
  it.each(["postes/nouvelle", "postes/abc/modifier", "securite", "documents", "annuaire", "ventes"])(
    "/administratif/%s : un onglet touché par erreur n'efface rien",
    (p) => {
      expect(gardeSiQuittee(`/administratif/${p}`)).toBe(true);
      expect(gardeSiCachee(`/administratif/${p}`)).toBe(true);
    },
  );
  it.each(["", "/pannes", "/controles/hygiene", "/objectif"])(
    "/administratif%s : formulaire sans restaurant nommé, ou accord à redonner, rien n'est gardé",
    (p) => {
      expect(gardeSiQuittee(`/administratif${p}`)).toBe(false);
    },
  );
});
