import { describe, expect, it } from "vitest";
import { controleSaisie } from "@/lib/team/controle-saisie";
import { lignesIgnorees, semaineSource, semainesACopier } from "@/lib/team/copie-semaine";

describe("copier une semaine du planning (tour 237)", () => {
  it("la précédente d'abord, la semaine 53 nommée, un an avant à la fin", () => {
    const s = semainesACopier("2027-01-11");
    expect(s[0]).toEqual({ value: "2027-01-04", label: "S1, 04/01 au 10/01" });
    expect(s[1]).toEqual({ value: "2026-12-28", label: "S53, 28/12 au 03/01" });
    expect(s[2]).toEqual({ value: "2026-12-21", label: "S52, 21/12 au 27/12" });
    expect(s.at(-1)).toEqual({ value: "2026-01-12", label: "Un an avant, 12/01" });
    for (const x of s) expect(new Date(`${x.value}T12:00:00Z`).getUTCDay()).toBe(1);
  });
  it("une semaine jamais proposée redevient la précédente", () => {
    expect(semaineSource("2026-12-28", "2027-01-11")).toBe("2026-12-28");
    expect(semaineSource("2030-01-01", "2027-01-13")).toBe("2027-01-04");
    expect(semaineSource("", "2027-01-11")).toBe("2027-01-04");
  });
  it("dit qui n'a pas été recopié et pourquoi, une ligne par raison", () => {
    expect(
      lignesIgnorees([
        { nom: "Noa Essai", date: "2027-03-04", raison: "absence" },
        { nom: "Noa Essai", date: "2027-03-05", raison: "absence" },
        { nom: "Lina Essai", date: "2027-03-04", raison: "deja" },
      ]),
    ).toEqual(["Déjà au planning : Lina Essai (jeudi 04/03)", "Absence posée : Noa Essai (2 jours)"]);
    const huit = Array.from({ length: 8 }, (_, i) => ({ nom: `P${i}`, date: "2027-03-04", raison: "parti" as const }));
    expect(lignesIgnorees(huit)[0]).toMatch(/P5 \(jeudi 04\/03\) et 2 autres$/);
  });
});

describe("durée affichée à la saisie la nuit du changement d'heure (tour 235)", () => {
  const v = (date: string, startTime = "22:00", endTime = "06:00") =>
    controleSaisie({ employeeId: "noa", date, startTime, endTime, pause: "" }).duree;
  it("une heure de moins en mars, une de plus en octobre, rien les autres nuits", () => {
    expect(v("2027-03-27")).toBe(
      "Durée : 7h, fin le lendemain à 6h00. Passage à l'heure d'été : une heure de moins cette nuit-là.",
    );
    expect(v("2027-10-30")).toBe(
      "Durée : 9h, fin le lendemain à 6h00. Passage à l'heure d'hiver : une heure de plus cette nuit-là.",
    );
    expect(v("2027-03-20")).toBe("Durée : 8h, fin le lendemain à 6h00");
    expect(v("2027-03-27", "10:00", "15:00")).toBe("Durée : 5h");
  });
});
