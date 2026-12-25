import { describe, expect, it } from "vitest";
import {
  MIN_POSTS_WITH_STATS,
  bestPostingTimes,
  repeatKey,
  repetitionWarnings,
  type PlannedPost,
} from "@/lib/social/insights";

describe("meilleurs horaires de publication", () => {
  it("sans données : 11 h 00 chaque jour", () => {
    const r = bestPostingTimes({ posts: [], tickets: [] });
    expect(r).toHaveLength(7);
    expect(r.every((b) => b.time === "11:00" && b.method === "defaut")).toBe(true);
  });

  it("ventes : 2 h avant le pic du jour, bornées entre 8 h et 21 h", () => {
    const r = bestPostingTimes({
      posts: [],
      tickets: [
        { weekday: 5, hour: 20, tickets: 40 },
        { weekday: 5, hour: 12, tickets: 30 },
        { weekday: 1, hour: 9, tickets: 10 }, // pic à 9 h → 7 h ramené à 8 h
        { weekday: 2, hour: 13, tickets: 5 },
        { weekday: 2, hour: 12, tickets: 5 }, // égalité : l'heure la plus tôt
      ],
    });
    expect(r[5]).toMatchObject({ time: "18:00", method: "ventes" });
    expect(r[1]).toMatchObject({ time: "08:00", method: "ventes" });
    expect(r[2]).toMatchObject({ time: "10:00" });
    expect(r[0]!.method).toBe("defaut");
  });

  it(
    "statistiques : meilleur taux d'interactions par jour, sinon toutes journées, dès " +
      MIN_POSTS_WITH_STATS +
      " publications",
    () => {
      const posts = [
        ...Array.from({ length: 4 }, () => ({ weekday: 3, hour: 12, reach: 1000, interactions: 20 })),
        ...Array.from({ length: 3 }, () => ({ weekday: 3, hour: 18, reach: 1000, interactions: 80 })),
        { weekday: 6, hour: 10, reach: 500, interactions: 50 }, // une seule à 10 h : pas une preuve
        { weekday: 6, hour: 11, reach: null, interactions: 5 }, // ignorée : pas de portée
      ];
      const r = bestPostingTimes({ posts, tickets: [{ weekday: 3, hour: 20, tickets: 100 }] });
      expect(r[3]).toMatchObject({ time: "18:00", method: "statistiques" });
      expect(r[3]!.reason).toMatch(/8 % .* le mercredi, d'après 3 publications à cette heure \(8 mesurées en tout\)/);
      // Le samedi n'a qu'une publication par heure : l'horaire vient de toutes les journées.
      expect(r[6]).toMatchObject({ time: "18:00", method: "statistiques" });
      expect(r[0]).toMatchObject({ time: "18:00", method: "statistiques" });
      expect(r[0]!.reason).toMatch(/tous jours confondus/);
      // Une publication de moins : on revient aux ventes.
      expect(
        bestPostingTimes({ posts: posts.slice(1), tickets: [{ weekday: 3, hour: 20, tickets: 100 }] })[3],
      ).toMatchObject({ time: "18:00", method: "ventes" });
    },
  );
});

describe("anti-répétition", () => {
  const post = (id: string, day: string, key: string | null, status = "planifie"): PlannedPost => ({
    id,
    day,
    key,
    status,
  });
  it("normalise les titres", () => {
    expect(repeatKey("  Bœuf Bourguignon ! ")).toBe(repeatKey("boeuf  bourguignon"));
    expect(repeatKey("Crème brûlée")).toBe("creme brulee");
  });
  it("trop de publications le même jour, même sujet trop proche ; annulées ignorées", () => {
    const all = [
      post("a", "2026-12-10", "tartare"),
      post("b", "2026-12-10", "jazz"),
      post("c", "2026-12-04", "tartare"),
      post("d", "2026-12-10", "x", "annule"),
      post("e", "2026-12-12", "tartare", "annule"),
    ];
    const w = repetitionWarnings(all[0]!, all, { maxPerDay: 1, repeatDays: 14 });
    expect(w).toHaveLength(2);
    expect(w[0]).toMatch(/2 publications ce jour-là \(au plus 1/);
    expect(w[1]).toMatch(/à 6 jours d'écart \(au moins 14/);
    expect(repetitionWarnings(all[0]!, all, { maxPerDay: 2, repeatDays: 5 })).toEqual([]);
    expect(repetitionWarnings(all[0]!, all, { maxPerDay: 2, repeatDays: 0 })).toEqual([]);
    expect(repetitionWarnings(post("z", "2026-12-20", null), all, { maxPerDay: 2, repeatDays: 30 })).toEqual([]);
  });
});
