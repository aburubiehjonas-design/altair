import { describe, expect, it } from "vitest";
import { regleRecherche } from "@/lib/team/cherche-equipe";
import { sansSurprise } from "@/lib/team/emargement-liste";

const ok = { offPlan: false, status: "ok" };
const ligne = (x: Partial<Parameters<typeof sansSurprise>[0]> = {}) => ({
  status: "a_traiter",
  real: {},
  clocked: { in: ok, out: ok },
  ...x,
});

describe("grande équipe au téléphone (tour 231)", () => {
  it("pointé comme prévu, déjà traité ou pas encore l'heure : rien à regarder", () => {
    expect(sansSurprise(ligne())).toBe(true);
    for (const status of ["valide", "absent_valide", "a_venir", "annule"])
      expect(sansSurprise(ligne({ status, real: null, clocked: { in: null, out: null } }))).toBe(true);
    expect(sansSurprise(ligne({ status: "en_cours", real: null, clocked: { in: ok, out: null } }))).toBe(true);
  });
  it("tout ce qui demande un contrôle reste ouvert", () => {
    expect(sansSurprise(ligne({ real: null }))).toBe(false);
    expect(sansSurprise(ligne({ real: { breakUnended: true } }))).toBe(false);
    expect(sansSurprise(ligne({ real: { farFromPlan: "3 h de plus" } }))).toBe(false);
    expect(sansSurprise(ligne({ clocked: { in: { ...ok, offPlan: true }, out: ok } }))).toBe(false);
    expect(sansSurprise(ligne({ clocked: { in: ok, out: { ...ok, status: "a_valider" } } }))).toBe(false);
    for (const status of ["en_retard", "sans_shift", "pointage_a_valider"])
      expect(sansSurprise(ligne({ status }))).toBe(false);
  });
  it("recherche : accents ignorés, tous les mots, rien masqué si rien n'est tapé", () => {
    expect(regleRecherche("  ")).toBe("");
    expect(regleRecherche("Inès N")).toContain('li:not([data-nom*="ines"][data-nom*="n"])');
  });
  it("recherche : ce qui est tapé ne sort jamais du sélecteur", () => {
    expect(regleRecherche('"]{}</style><script>')).not.toMatch(/<|script>|"\]\{\}/);
    expect(regleRecherche("\\ { }")).toBe("");
  });
});
