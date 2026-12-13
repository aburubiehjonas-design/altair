import { describe, expect, it } from "vitest";
import { POSTER_TEMPLATES } from "@/lib/affichage/rules";
import { captionProblems } from "@/lib/social/rules";
import { postProblems } from "@/lib/google-posts/rules";
import { EVENT_KINDS, eventTexts, fillPosterFields, isDue, mothersDay, nthWeekdayOf, prepareDay, upcomingMoments, whenLabel } from "@/lib/marketing-calendar/rules";

describe("calendrier marketing : règles", () => {
  it("chaque type d'événement a un modèle d'affiche existant et un code unique", () => {
    const codes = EVENT_KINDS.map((k) => k.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const k of EVENT_KINDS) expect(POSTER_TEMPLATES.some((t) => t.code === k.poster)).toBe(true);
  });

  it("dates des moments : fête des mères (Pentecôte), pères, beaujolais", () => {
    expect(mothersDay(2026)).toBe("2026-05-31");
    expect(mothersDay(2024)).toBe("2024-05-26");
    expect(mothersDay(2028)).toBe("2028-05-28");
    // 2027 : Pentecôte le 16 mai, dernier dimanche de mai le 30 : pas de décalage.
    expect(mothersDay(2027)).toBe("2027-05-30");
    expect(nthWeekdayOf(2026, 6, 7, 3)).toBe("2026-06-21");
    expect(nthWeekdayOf(2026, 11, 4, 3)).toBe("2026-11-19");
  });

  it("moments à venir : dans l'ordre, sur l'année suivante aussi", () => {
    const m = upcomingMoments("2026-12-13", 70);
    expect(m.map((x) => `${x.kind.code}|${x.date}`)).toEqual(["noel|2026-12-25", "nouvel_an|2026-12-31", "epiphanie|2027-01-06", "chandeleur|2027-02-02", "saint_valentin|2027-02-14"]);
  });

  it("jour de préparation et échéance", () => {
    expect(prepareDay("2027-02-14", 14)).toBe("2027-01-31");
    expect(isDue({ date: "2027-02-14", lead: 14 }, "2027-01-30")).toBe(false);
    expect(isDue({ date: "2027-02-14", lead: 14 }, "2027-01-31")).toBe(true);
    expect(isDue({ date: "2027-02-14", lead: 14 }, "2027-02-15")).toBe(false);
    expect(isDue({ date: "2027-02-14", endDate: "2027-02-16", lead: 14 }, "2027-02-15")).toBe(true);
  });

  it("textes Google et légende : rien d'inventé, publiables", () => {
    const t = eventTexts({ kind: "match", date: "2026-12-19", time: "21:00", detail: "PSG – OM", offer: "Pinte à 5 €" }, { name: "Le Bistrot Test", city: "Paris" });
    expect(whenLabel("2026-12-19", "21:00")).toBe("samedi 19 décembre à 21 h");
    expect(t.google).toBe("Venez vivre le match sur écran géant : rendez-vous chez Le Bistrot Test le samedi 19 décembre à 21 h. PSG – OM. Pinte à 5 €. Réservez votre table.");
    expect(t.caption).toContain("#match");
    expect(t.caption).toContain("#paris");
    expect(captionProblems(t.caption, ["instagram", "facebook"])).toEqual([]);
    expect(postProblems({ topicType: "EVENT", summary: t.google, eventTitle: t.googleTitle, eventStartDate: "2026-12-19", eventStartTime: "21:00", eventEndDate: "2026-12-19" })).toEqual([]);
    const bare = eventTexts({ kind: "saint_valentin", date: "2027-02-14", time: "19:30" }, { name: "Chez Nous" });
    expect(bare.google).not.toMatch(/€|undefined|null/);
    expect(whenLabel("2027-01-01")).toBe("vendredi 1er janvier");
  });

  it("affiche remplie : précision, offre, plus aucun « [à remplacer] »", () => {
    const f = fillPosterFields({ titre: "Saint-Valentin", sous_titre: "Dîner en amoureux", lignes: "[Entrée]\n[Plat]\n[Dessert]", offre: "[Prix] pour deux", pied: "", quand: "Samedi 14 février · 19 h 30" }, { kind: "saint_valentin", date: "2027-02-14", offer: "79 € pour deux" });
    expect(f).toEqual({ titre: "Saint-Valentin", sous_titre: "Dîner en amoureux", lignes: "", offre: "79 € pour deux", pied: "", quand: "Samedi 14 février · 19 h 30" });
    const g = fillPosterFields({ titre: "[Titre de l'événement]", sous_titre: "[Sous-titre]", lignes: "[Détail]", offre: "", pied: "", quand: "" }, { kind: "fete_meres", date: "2027-05-30" });
    expect(g.titre).toBe("Fête des mères");
    expect(g.sous_titre).toBe("Menu fête des mères");
  });
});
