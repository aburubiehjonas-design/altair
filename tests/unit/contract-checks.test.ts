import { describe, expect, it } from "vitest";
import { suggestedDocTitle, contractWarnings, type CheckedContract } from "@/lib/team/contract-checks";
import { wholeContract } from "@/lib/team/hr";

/** Audit RH RHP-08 (v0.597) : alertes de contrat non bloquantes. */
const base: CheckedContract = {
  kind: "cdi",
  category: "employe",
  startDate: "2026-01-05",
  endDate: null,
  trialEndDate: null,
  weeklyHours: "35",
};

describe("contrôles de contrat (RHP-08)", () => {
  it("contrat ordinaire : aucune alerte", () => {
    expect(contractWarnings(base)).toEqual([]);
    expect(contractWarnings({ ...base, trialEndDate: "2026-03-04" })).toEqual([]);
  });
  it("essai de CDI au-delà du maximum du statut", () => {
    expect(contractWarnings({ ...base, trialEndDate: "2026-03-05" })[0]).toMatch(/plus de 2 mois/);
    expect(contractWarnings({ ...base, category: "agent_maitrise", trialEndDate: "2026-04-04" })).toEqual([]);
    expect(contractWarnings({ ...base, category: "cadre", trialEndDate: "2026-05-05" })[0]).toMatch(/4 mois/);
  });
  it("CDD de plus de 18 mois et essai de CDD trop long", () => {
    const cdd = { ...base, kind: "cdd", endDate: "2027-07-05" };
    expect(contractWarnings(cdd)[0]).toMatch(/18 mois/);
    expect(contractWarnings({ ...cdd, endDate: "2027-07-04" })).toEqual([]);
    // CDD de 2 mois (9 semaines) : 9 jours d'essai au plus.
    const short = { ...base, kind: "cdd", endDate: "2026-03-05" };
    expect(contractWarnings({ ...short, trialEndDate: "2026-01-13" })).toEqual([]);
    expect(contractWarnings({ ...short, trialEndDate: "2026-01-20" })[0]).toMatch(/9 jour/);
  });
  it("essai d'un CDD : 6 mois du calendrier, un mois au-delà, saisonnier compris (C02-147)", () => {
    const half = { ...base, kind: "cdd", startDate: "2026-07-01", endDate: "2026-12-31" };
    expect(contractWarnings({ ...half, trialEndDate: "2026-07-14" })).toEqual([]);
    expect(contractWarnings({ ...half, trialEndDate: "2026-07-30" })[0]).toMatch(/14 jours/);
    expect(contractWarnings({ ...half, kind: "saisonnier", trialEndDate: "2026-07-30" })[0]).toMatch(/14 jours/);
    const longer = { ...half, endDate: "2027-01-01" };
    // Un mois entier de 31 jours est permis.
    expect(contractWarnings({ ...longer, trialEndDate: "2026-07-31" })).toEqual([]);
    expect(contractWarnings({ ...longer, trialEndDate: "2026-08-01" })[0]).toMatch(/1 mois au plus/);
  });
  it("contrat commencé un 31 : le délai finit au dernier jour du mois (C02-153)", () => {
    const c = { ...base, kind: "cdd", startDate: "2026-08-31", trialEndDate: "2026-09-29" };
    expect(contractWarnings({ ...c, endDate: "2027-02-28" })[0]).toMatch(/14 jours/);
    expect(contractWarnings({ ...c, endDate: "2027-03-01" })).toEqual([]);
    const cdi = { ...base, kind: "cdi", category: "employe", startDate: "2026-12-31" };
    expect(contractWarnings({ ...cdi, trialEndDate: "2027-02-28" })).toEqual([]);
    expect(contractWarnings({ ...cdi, trialEndDate: "2027-03-01" })[0]).toMatch(/plus de 2 mois/);
  });
  it("CDD prolongé par avenant : la durée se compte depuis l'embauche (C02-190)", () => {
    const v = (id: string, amendsId: string | null, startDate: string, endDate: string | null, kind = "cdd") => ({
      ...base,
      id,
      amendsId,
      kind,
      startDate,
      endDate,
      endReason: null,
    });
    const v1 = v("v1", null, "2026-01-05", "2026-12-31");
    const v2 = v("v2", "v1", "2027-01-01", "2027-09-30");
    // Le dernier avenant seul dure 9 mois, le contrat entier près de 21 mois.
    expect(contractWarnings(v2)).toEqual([]);
    for (const seen of [v1, v2])
      expect(contractWarnings(wholeContract([v2, v1], seen))[0]).toMatch(/du 05\/01\/2026 au 30\/09\/2027/);
    // CDD devenu CDI : ni les 18 mois du CDD, ni son début pour l'essai du CDI.
    const cdi = v("v3", "v1", "2027-01-01", null, "cdi");
    expect(wholeContract([cdi, v1], v1).endDate).toBe("2026-12-31");
    expect(wholeContract([cdi, v1], cdi).startDate).toBe("2027-01-01");
  });
  it("nom proposé : la consigne au responsable n'y entre pas (C02-157)", () => {
    const m = { label: "Avertissement", detail: "retard, vol ou autre manquement", needsInput: true };
    expect(suggestedDocTitle(m)).toBe("Avertissement");
    expect(suggestedDocTitle({ label: "Contrat de travail", detail: "CDI du 05/01/2026", needsInput: false })).toBe(
      "Contrat de travail · CDI du 05/01/2026",
    );
  });
  it("temps partiel sous 24 h, sauf extra et stage", () => {
    expect(contractWarnings({ ...base, weeklyHours: "20" })[0]).toMatch(/24 h/);
    expect(contractWarnings({ ...base, weeklyHours: "24" })).toEqual([]);
    expect(contractWarnings({ ...base, kind: "extra", endDate: "2026-01-05", weeklyHours: "10" })).toEqual([]);
  });
});
