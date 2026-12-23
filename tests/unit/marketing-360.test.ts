import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ideaCaption, mentionsSubject } from "@/lib/social/insights";
import { monthGrid, monthName, monthOf, shiftMonth } from "@/lib/social/month";
import { MEMBERS_PER_PAGE, pickMembers } from "@/lib/loyalty/members";

describe("idées de publication", () => {
  it("reconnaît un sujet dans une légende, sans accents, majuscules ni article", () => {
    expect(mentionsSubject("Notre BŒUF bourguignon mijoté", "Bœuf Bourguignon")).toBe(true);
    expect(mentionsSubject("Joyeuse Chandeleur à tous", "la Chandeleur")).toBe(true);
    expect(mentionsSubject("C'est l'Épiphanie !", "l'Épiphanie")).toBe(true);
    expect(mentionsSubject("Une tartelette maison", "Tarte")).toBe(false);
    expect(mentionsSubject("", "Tarte")).toBe(false);
    expect(mentionsSubject("N'importe quoi", "!")).toBe(false);
  });

  it("propose un texte qui ne dit que ce qu'ALTAIR sait", () => {
    expect(ideaCaption({ kind: "plat", dish: "Tartare" }, "Chez Test")).toContain("Tartare, l'un des plats");
    expect(ideaCaption({ kind: "nouveau", dish: "Tartare" }, "Chez Test")).toContain("Nouveau à la carte de Chez Test");
    expect(ideaCaption({ kind: "moment", hint: "Place aux crêpes." }, "Chez Test")).toMatch(
      /^Place aux crêpes\.\nRéservez/,
    );
    const long = ideaCaption({ kind: "avis", text: `${"très bon ".repeat(80)}fin` }, "Chez Test");
    expect(long).toContain("…");
    expect(long.length).toBeLessThan(520);
  });
});

describe("mois des publications", () => {
  it("mois demandé, décalage et semaines entières", () => {
    expect(monthOf("2026-02", "2026-12-23")).toBe("2026-02");
    expect(monthOf("2026-13", "2026-12-23")).toBe("2026-12");
    expect(monthOf(["2026-02"], "2026-12-23")).toBe("2026-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    const g = monthGrid("2026-12");
    expect(g).toHaveLength(35);
    expect(g[0]).toBe("2026-11-30");
    expect(g.at(-1)).toBe("2027-01-03");
    expect(monthGrid("2027-02")).toHaveLength(28); // du lundi 1er au dimanche 28
    expect(monthName("2026-12")).toBe("décembre 2026");
  });
});

describe("membres du programme de fidélité", () => {
  const all = Array.from({ length: 45 }, (_, i) => ({
    firstName: i === 3 ? "Zoé" : "Client",
    lastName: i === 3 ? "Lefèvre" : `N${i}`,
    state: { available: i < 5 ? 1 : 0 },
  }));
  it("cherche sans accents, filtre les récompenses et découpe en pages", () => {
    expect(pickMembers(all, { search: "lefevre zoe", onlyRewards: false, page: undefined }).total).toBe(1);
    expect(pickMembers(all, { search: "", onlyRewards: true, page: "1" }).items).toHaveLength(5);
    const last = pickMembers(all, { search: "", onlyRewards: false, page: "99" });
    expect(last).toMatchObject({ total: 45, page: 3, pages: 3 });
    expect(last.items).toHaveLength(45 - 2 * MEMBERS_PER_PAGE);
    expect(pickMembers(all, { search: "inconnu", onlyRewards: false, page: "x" })).toMatchObject({ total: 0, page: 1 });
  });
});

describe("fiche d'un autre établissement", () => {
  // Contre-audit 360° (C04-022) : un gérant qui ouvrait ce lien voyait l'écran d'erreur (500) au lieu de « introuvable ».
  it.each([
    "reseaux-sociaux/[id]",
    "groupes/[id]",
    "xiaohongshu/publier/[id]",
    "xiaohongshu/preparer",
    "reputation/[id]",
  ])("%s : le refus d'accès est traité, pas laissé en erreur", (page) => {
    const src = readFileSync(`src/app/(app)/${page}/page.tsx`, "utf8");
    expect(src).toMatch(/e instanceof PermissionDeniedError/);
  });
});
