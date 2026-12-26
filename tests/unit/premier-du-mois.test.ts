/** Dates écrites en toutes lettres et passage d'une année à l'autre (audit 360°, C05-116 et C05-117). */
import { describe, expect, it } from "vitest";
import { openWeekLabel } from "@/lib/administratif/objectives";
import { quizDayLabel } from "@/lib/administratif/sales-steps";
import { premierDuMois } from "@/lib/format/premier-du-mois";

describe("premier du mois", () => {
  it("« 1 janvier » s'écrit « 1er janvier », les autres jours ne changent pas", () => {
    expect(quizDayLabel("2027-01-01")).toBe("vendredi 1er janvier");
    expect(quizDayLabel("2026-08-01")).toBe("samedi 1er août");
    expect(quizDayLabel("2026-12-21")).toBe("lundi 21 décembre");
    expect(premierDuMois("dimanche 31 mai à 21:01")).toBe("dimanche 31 mai à 21:01");
    expect(premierDuMois("1 mai à 01:00")).toBe("1er mai à 01:00");
  });
});
describe("semaine sans toutes ses ventes", () => {
  it("« En cours » jusqu'à son dernier jour, puis « Ventes à compléter »", () => {
    expect(openWeekLabel("2026-12-27", "2026-12-26")).toBe("En cours");
    expect(openWeekLabel("2026-12-27", "2026-12-27")).toBe("En cours");
    expect(openWeekLabel("2026-12-27", "2027-01-01")).toBe("Ventes à compléter");
  });
});
