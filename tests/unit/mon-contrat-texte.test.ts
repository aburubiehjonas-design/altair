import { describe, expect, it } from "vitest";
import { emptyContractText, noCurrentContractText } from "@/app/mon-planning/documents/contract-text";

const c = { kind: "cdi", weeklyHours: "39.00", startDate: "2026-06-06", endDate: null as string | null };
describe("Mes documents : contrat sans document déposé", () => {
  it("dit si le contrat est en cours, terminé, à venir ou absent", () => {
    expect(emptyContractText(c, "2026-12-24")).toMatch(/39 h depuis le 06\/06\/2026\. Le document signé/);
    expect(emptyContractText({ ...c, endDate: "2026-12-20" }, "2026-12-24")).toMatch(
      /du 06\/06\/2026 au 20\/12\/2026, terminé/,
    );
    // Le dernier jour compte encore.
    expect(emptyContractText({ ...c, endDate: "2026-12-24" }, "2026-12-24")).toMatch(/jusqu'au 24\/12\/2026/);
    expect(emptyContractText({ ...c, startDate: "2027-01-04" }, "2026-12-24")).toMatch(/à partir du 04\/01\/2027/);
    expect(emptyContractText(null, "2026-12-24")).toMatch(/Pas encore de contrat/);
    // Passé au forfait en jours, le contrat garde son ancienne durée en base : elle n'est plus affichée (tour 99).
    expect(emptyContractText({ ...c, timeMeasure: "jours" }, "2026-12-24")).toMatch(/au forfait en jours depuis/);
    // Avenant à venir : annoncé, sans faire croire que le CDI s'arrête (C02-189).
    const next = { ...c, weeklyHours: "24.00", startDate: "2027-02-01" };
    const said = emptyContractText(c, "2026-12-24", next);
    expect(said).toMatch(/depuis le 06\/06\/2026\. Un avenant prend effet le 01\/02\/2027 : .*24 h\./);
    expect(said).not.toContain("jusqu'au");
    expect(emptyContractText(c, "2026-12-24", { ...next, weeklyHours: "39.00" })).toMatch(/le 01\/02\/2027\. Le doc/);
  });

  it("onglet Moi, sans contrat en cours : contrat à venir, terminé ou absent (tour 60)", () => {
    expect(noCurrentContractText({ ...c, startDate: "2027-01-04" }, "2026-12-24")).toMatch(
      /39 h\) commence le 04\/01\/2027\./,
    );
    expect(noCurrentContractText({ ...c, endDate: "2026-12-20" }, "2026-12-24")).toMatch(
      /a pris fin le 20\/12\/2026\./,
    );
    expect(noCurrentContractText(null, "2026-12-24")).toBe("Aucun contrat en cours.");
  });
});
