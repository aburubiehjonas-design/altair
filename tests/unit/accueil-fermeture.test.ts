/** Audit 360°, chantier 08, tour 71 : un restaurant en congés est dit fermé, avec sa date de reprise. Données fictives. */
import { describe, expect, it } from "vitest";
import { dayTiles } from "@/components/home/service-briefing";
import { fermeturesDuJour, HORIZON_FERMETURE, phrasesFermeture } from "@/lib/home/fermeture";
import { addDaysIso } from "@/lib/reports/period";

const T = "2026-12-27";
const A = { id: "a", name: "Café Démo" },
  B = { id: "b", name: "Brasserie Démo" };
const jours = (id: string, n: number, depuis = T) =>
  Array.from({ length: n }, (_, i) => ({ establishmentId: id, date: addDaysIso(depuis, i) }));

describe("fermeture du restaurant sur l'accueil", () => {
  it("s'arrête au dernier jour qui se suit, et ignore une fermeture qui commence demain", () => {
    const closed = [...jours("a", 15), ...jours("a", 2, "2027-01-20"), ...jours("b", 3, "2026-12-28")];
    expect(fermeturesDuJour([A, B], closed, T)).toEqual([{ ...A, until: "2027-01-10" }]);
  });
  it("ne donne pas de date quand la fermeture dépasse ce qui a été lu", () => {
    const [f] = fermeturesDuJour([A], jours("a", HORIZON_FERMETURE + 1), T);
    expect(f!.until).toBeNull();
    expect(phrasesFermeture([f!], T, false)).toEqual(["Fermé pour plusieurs semaines"]);
  });
  it("une phrase par date, avec les noms seulement s'il y a plusieurs restaurants", () => {
    const deux = [
      { ...A, until: "2027-01-10" },
      { ...B, until: "2027-01-10" },
    ];
    expect(phrasesFermeture(deux, T, true)).toEqual([
      "Fermés jusqu'au dimanche 10 janvier inclus : Café Démo, Brasserie Démo",
    ]);
    expect(phrasesFermeture([{ ...A, until: T }, deux[1]!], T, true)).toEqual([
      "Fermé aujourd'hui : Café Démo",
      "Fermé jusqu'au dimanche 10 janvier inclus : Brasserie Démo",
    ]);
    expect(phrasesFermeture([deux[0]!], T, false)).toEqual(["Fermé jusqu'au dimanche 10 janvier inclus"]);
  });
  it("la tuile Équipe dit « restaurant fermé » seulement si tous le sont", () => {
    const team = { midi: 0, soir: 0, open: 0, away: 0 };
    const detail = (all: boolean) => dayTiles({ team, closed: { lines: [], all } }, undefined, null)[0]!.detail;
    expect(detail(true)).toBe("restaurant fermé");
    expect(detail(false)).toBe("aucun shift prévu");
  });
});
