import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StaffSearch, nomCherche, parNom, suiteNom } from "@/app/(app)/pointeuse/staff-search";

const equipe = ["Zoé Müller", "Élodie Martin", "Marc Dupont"].map((name) => ({ employee: { name } }));
const champ = (q: string, total: number, found: number) =>
  renderToStaticMarkup(
    createElement(StaffSearch, { action: "/pointeuse/semaine", keep: { e: "e1", d: "2026-12-21" }, q, total, found }),
  );

describe("chercher un salarié dans les listes de la pointeuse", () => {
  it("trouve sans accent ni majuscule, et garde tout le monde sans recherche", () => {
    expect(parNom(equipe, "elodie")).toEqual([equipe[1]]);
    expect(parNom(equipe, "")).toHaveLength(3);
    expect(parNom(equipe, "xyz")).toEqual([]);
  });

  it("lit l'adresse sans se laisser surprendre", () => {
    expect(nomCherche("  Marc ")).toBe("Marc");
    expect(nomCherche(["a", "b"])).toBe("");
    expect(nomCherche(undefined)).toBe("");
    expect(nomCherche("a".repeat(500))).toHaveLength(60);
  });

  it("n'encombre pas une petite équipe, mais reste là tant qu'une recherche est en cours", () => {
    expect(champ("", 12, 12)).toBe("");
    expect(champ("", 13, 13)).toContain('type="search"');
    expect(champ("marc", 3, 1)).toContain("1 sur 3");
  });

  it("garde l'établissement et la semaine, et dit quand personne ne correspond", () => {
    const html = champ("xyz", 40, 0);
    expect(html).toContain('name="d" value="2026-12-21"');
    expect(html).toContain("Aucune ligne pour");
    expect(html).toContain('href="/pointeuse/semaine?e=e1&amp;d=2026-12-21"');
  });

  it("ouvre la journée sur la personne quand l'équipe est longue", () => {
    expect(suiteNom("Zoé Müller", 40)).toBe("&q=Zo%C3%A9%20M%C3%BCller");
    expect(suiteNom("Zoé Müller", 5)).toBe("");
  });
});
