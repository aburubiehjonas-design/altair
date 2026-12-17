import { describe, expect, it } from "vitest";
import { keywordMatches } from "@/lib/automations/advanced";

describe("Mot-clé d'une règle d'automatisation (AUTO-ADV-001)", () => {
  it("une règle enregistrée avec « check-list » se déclenche toujours sur les « listes de contrôle » (v0.186)", () => {
    const late = { title: "Brasserie : liste(s) de contrôle en retard", detail: "Ouverture" };
    const nc = { title: "Brasserie : 2 liste(s) de contrôle avec « Non » ou huile(s) non conforme(s)" };
    for (const keyword of [
      "check-list",
      "Checklist",
      "check-lists",
      "CHECK LIST",
      "liste de contrôle",
      "Liste de controle",
    ]) {
      expect(keywordMatches({ keyword }, late), keyword).toBe(true);
      expect(keywordMatches({ keyword }, nc), keyword).toBe(true);
    }
    expect(keywordMatches({ keyword: "check-list" }, { title: "Brasserie : relevé de température manquant" })).toBe(
      false,
    );
    expect(keywordMatches({ keyword: "huile" }, nc)).toBe(true);
  });
  it("mot-clé et texte normalisés à l'identique : « (s) », pluriels, mots réservés", () => {
    const panne = { title: "Brasserie : 2 panne(s) bloquante(s)" };
    for (const keyword of ["panne(s) bloquante(s)", "pannes bloquantes", "panne bloquante"])
      expect(keywordMatches({ keyword }, panne), keyword).toBe(true);
    expect(
      keywordMatches({ keyword: "check-list(s) en retard" }, { title: "Brasserie : liste(s) de contrôle en retard" }),
    ).toBe(true);
    expect(keywordMatches({ keyword: "check" }, { title: "Brasserie : liste(s) de contrôle en retard" })).toBe(false); // mot partiel (KNOWN_ISSUES)
    expect(
      keywordMatches({ keyword: "listes de contrôle" }, { title: "Brasserie : liste(s) de contrôle en retard" }),
    ).toBe(true);
    for (const keyword of ["constructor", "toString", "__proto__", "hasOwnProperty"])
      expect(() => keywordMatches({ keyword }, panne), keyword).not.toThrow();
  });
});
