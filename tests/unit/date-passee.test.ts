import { describe, expect, it } from "vitest";
import { alerteDatePassee, datePassee } from "@/lib/social/date-passee";

describe("date déjà passée dans une légende (tour 93)", () => {
  it("repère l'annonce restée dans le texte", () => {
    expect(datePassee("Concert samedi 20 décembre à 20 h !", "2026-12-27")).toBe("20 décembre");
    expect(datePassee("Rendez-vous le 1er déc. au bar", "2026-12-05")).toBe("1er déc");
    expect(datePassee("Soirée du 30 Décembre", "2027-01-02")).toBe("30 décembre");
    expect(datePassee("Fermé le 24 décembre 2026", "2026-12-26")).toBe("24 décembre");
  });
  it("lit les dates chinoises et les dit en français", () => {
    expect(datePassee("12月20日晚上音乐会", "2026-12-27")).toBe("20 décembre");
    expect(datePassee("2月1号见", "2026-02-03")).toBe("1er février");
    for (const t of ["12月31日跨年", "12月24日至28日休息", "12月3日起营业", "12月25日到店，12月30日", "13月40日"])
      expect(datePassee(t, "2026-12-27"), t).toBeNull();
  });
  it("un créneau dépassé est jugé au jour d'aujourd'hui", () => {
    expect(alerteDatePassee("Concert le 20 décembre", "2026-12-19", "2026-12-27")).toBe(
      "Le texte parle du 20 décembre, déjà passé le jour de la parution.",
    );
    expect(alerteDatePassee("Concert le 20 décembre", "2026-12-19", "2026-12-19")).toBeNull();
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
