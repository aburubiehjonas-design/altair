import { describe, expect, it } from "vitest";
import { heuresSaisies } from "@/lib/format/heures-saisies";
import { contractSchema } from "@/lib/services/team/team-commun";
import { parseObjectiveInput } from "@/lib/finance/planning-objectives";

const cdi = {
  kind: "cdi",
  startDate: "2026-01-05",
  position: "Commis de cuisine",
  weeklyHours: "39",
  hourlyRateGross: "12,50",
};
const messages = (v: object) => {
  const r = contractSchema.safeParse({ ...cdi, ...v });
  return r.success ? [] : r.error.issues.map((i) => i.message);
};

describe("Heures tapées à la main", () => {
  it.each([
    ["35h30", "35.5"],
    ["35 h 30", "35.5"],
    ["39 h", "39"],
    ["24h20", "24.33"],
    ["7H05", "7.08"],
    ["120h00", "120"],
    ["24,5", "24.5"],
    ["1 200", "1200"],
    ["12h75", "12h75"],
    ["abc", "abc"],
  ])("%s donne %s", (saisi, attendu) => expect(heuresSaisies(saisi)).toBe(attendu));

  it("objectif du planning : 120h30 n'est plus lu 12 030 heures", () => {
    expect(parseObjectiveInput("120h30")).toBe("120.5");
    expect(parseObjectiveInput("15 000 €")).toBe("15000");
    expect(parseObjectiveInput("25 %")).toBe("25");
  });
});

describe("Contrat : saisies invraisemblables", () => {
  it("accepte une durée en heures et minutes", () => {
    const r = contractSchema.parse({ ...cdi, weeklyHours: "35h30" });
    expect(r.weeklyHours).toBe("35.5");
  });
  it("refuse une virgule oubliée, au lieu d'enregistrer 1 250 € de l'heure", () => {
    expect(messages({ hourlyRateGross: "1250" })[0]).toMatch(/Taux horaire brut : 500 € au plus/);
    expect(messages({ hourlyRateGross: "9999999999" })[0]).toMatch(/500 € au plus/);
    expect(messages({ monthlyGross: "250000" })[0]).toMatch(/100 000 € au plus/);
    expect(messages({})).toEqual([]);
  });
});
