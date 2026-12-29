import { expect, it } from "vitest";
import { spokenDay, spokenHours, spokenLength } from "@/lib/team/dit-a-voix-haute";
import { swipeOf } from "@/lib/web/glisser";

it("un jour se lit en entier, avec ce qui le concerne", () => {
  expect(spokenDay("2026-12-28", { changed: true })).toBe("lundi 28 décembre, modifié");
  expect(spokenDay("2027-01-01", { today: true })).toBe("vendredi 1er janvier, aujourd'hui");
});
it("un service se lit en heures, fin le lendemain comprise", () => {
  expect(spokenHours("18:00", "02:00")).toBe("de 18 h à 2 h le lendemain");
  expect(spokenHours("09:30", "15:05")).toBe("de 9 h 30 à 15 h 05");
  expect([480, 330, 60, 45, -300, 0].map(spokenLength)).toEqual([
    "8 heures",
    "5 heures 30",
    "1 heure",
    "45 minutes",
    "moins 5 heures",
    "0 minute",
  ]);
});
it("glisser change de semaine, défiler ou revenir en arrière non", () => {
  const go = (x: number, y: number, dx: number, dy = 0, ms = 200) =>
    swipeOf({ x, y, at: 0 }, { x: x + dx, y: y + dy, at: ms }, 390);
  expect(go(300, 400, -150)).toBe("after");
  expect(go(100, 400, 150, 20)).toBe("before");
  // Bord de l'écran (« Retour »), geste court, en biais ou lent.
  expect([
    go(10, 400, 200),
    go(385, 400, -200),
    go(200, 400, -40),
    go(200, 400, -90, 80),
    go(300, 400, -150, 0, 900),
  ]).toEqual([null, null, null, null, null]);
});
