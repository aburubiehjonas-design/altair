import { describe, expect, it } from "vitest";
import { datePassee } from "@/lib/social/date-passee";

describe("date déjà passée dans une légende (tour 93)", () => {
  it("repère l'annonce restée dans le texte", () => {
    expect(datePassee("Concert samedi 20 décembre à 20 h !", "2026-12-27")).toBe("20 décembre");
    expect(datePassee("Rendez-vous le 1er déc. au bar", "2026-12-05")).toBe("1er déc");
    expect(datePassee("Soirée du 30 Décembre", "2027-01-02")).toBe("30 décembre");
    expect(datePassee("Fermé le 24 décembre 2026", "2026-12-26")).toBe("24 décembre");
  });
  it("se tait quand la date est à venir, le jour même, ancienne ou absente", () => {
    for (const t of [
      "Concert le 27 décembre",
      "Réveillon du 31 décembre",
      "Réouverture le 2 janvier",
      "Marché du 20 décembre au 30 décembre",
      "Ouverts depuis le 3 décembre",
      "Né le 14 juillet 1998",
      "Le 14 juillet nous manque",
      "Menu à 20 € mardi",
      "Table de 12 maintenant",
      "31 février",
    ])
      expect(datePassee(t, "2026-12-27"), t).toBeNull();
  });
});
