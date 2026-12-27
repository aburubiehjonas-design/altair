import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { avecLieu, busiestPlace } from "@/lib/home/lieu";
import { dayTiles } from "@/components/home/service-briefing";

const place = (id: string, problems: number, activity: number) => ({
  id,
  name: `Restaurant ${id}`,
  problems,
  activity,
});

describe("le restaurant affiché par l'accueil suit ses liens (C08-185)", () => {
  it("ajoute le restaurant avant l'ancre et après les filtres", () => {
    expect(avecLieu("/", "a")).toBe("/?e=a");
    expect(avecLieu("/planning", "a")).toBe("/planning?e=a");
    expect(avecLieu("/?affichage=1#affichage", "a")).toBe("/?affichage=1&e=a#affichage");
    expect(avecLieu("/equipe/1#sante", "a")).toBe("/equipe/1?e=a#sante");
  });

  it("ne change ni un lien qui nomme son restaurant, ni un lien sans restaurant à garder", () => {
    expect(avecLieu("/planning?e=b&semaine=2026-12-28", "a")).toBe("/planning?e=b&semaine=2026-12-28");
    expect(avecLieu("/planning", null)).toBe("/planning");
    expect(avecLieu("https://exemple.test/x", "a")).toBe("https://exemple.test/x");
  });

  it("les quatre cartes « Aujourd'hui » gardent le restaurant choisi", () => {
    const tiles = dayTiles(
      {
        team: { midi: 1, soir: 1, open: 0, away: 0 },
        deliveries: { today: [], late: 0, unsent: 0 },
        bookings: { count: 0, covers: 0 },
      },
      { done: 0, left: 2, late: 0, eve: false },
      "/reservations-google",
      "a",
    );
    expect(tiles.map((t) => t.href)).toEqual([
      "/planning?e=a",
      "/haccp?e=a",
      "/achats/receptions?e=a",
      "/reservations-google?e=a",
    ]);
  });
});

describe("accueil de tous les restaurants : la carte ouvre celui qui a un problème (C08-187)", () => {
  it("le plus de problèmes d'abord, sinon celui où il se passe quelque chose", () => {
    expect(busiestPlace([place("a", 0, 9), place("b", 3, 1)])).toEqual({ id: "b", name: "Restaurant b" });
    expect(busiestPlace([place("a", 1, 9), place("b", 3, 1)])).toEqual({ id: "b", name: null });
    expect(busiestPlace([place("a", 0, 0), place("b", 0, 1)])).toEqual({ id: "b", name: null });
    expect(busiestPlace([place("a", 0, 0), place("b", 0, 0)])).toBeUndefined();
    expect(busiestPlace([place("a", 5, 5)])).toBeUndefined();
  });

  it("nomme le restaurant en retard et ouvre sa page, même si « Tous » est demandé", () => {
    const at = { id: "b", name: "Restaurant b" };
    const [haccp] = dayTiles({}, { done: 0, left: 21, late: 3, eve: false, at }, null, "all");
    expect(haccp).toMatchObject({ href: "/haccp?e=b", detail: "3 contrôles en retard, Restaurant b" });
    const [team] = dayTiles({ team: { midi: 2, soir: 2, open: 1, away: 1, at } }, undefined, null, "all");
    expect(team).toMatchObject({ href: "/planning?e=b", detail: "1 absent à remplacer · 1 à pourvoir, Restaurant b" });
  });
});

describe("rappel d'un lot : la page lit tous les restaurants (C08-189)", () => {
  it("le restaurant retenu dans l'en-tête ne limite pas la recherche, un restaurant demandé dans l'adresse oui", () => {
    const page = readFileSync("src/app/(app)/haccp/tracabilite/lot/page.tsx", "utf8");
    expect(page).toContain('loadScope(s.ctx, { ...sp, e: sp.e ?? "all" }, { allowAll: true })');
  });
});
