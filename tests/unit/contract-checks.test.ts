import { describe, expect, it } from "vitest";
import {
  cddSequenceWarnings,
  suggestedDocTitle,
  contractWarnings,
  type CheckedContract,
} from "@/lib/team/contract-checks";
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

describe("CDD qui se suivent et contrat saisonnier (C02-223)", () => {
  const TODAY = "2026-10-01";
  const v = (id: string, startDate: string, endDate: string, over: object = {}) => ({
    id,
    amendsId: null as string | null,
    kind: "cdd",
    cddReason: "accroissement" as string | null,
    position: "Serveur",
    startDate,
    endDate: endDate as string | null,
    endReason: "fin_cdd" as string | null,
    ...over,
  });

  it("délai avant un nouveau CDD : le tiers dès 14 jours, la moitié en dessous", () => {
    // Du 1er juillet au 28 septembre : 90 jours, donc 30 jours d'attente.
    const long = v("a", "2026-07-01", "2026-09-28");
    expect(cddSequenceWarnings([long, v("b", "2026-10-28", "2026-12-31")], TODAY)[0]).toMatch(
      /29 jours entre les deux, il en faut au moins 30/,
    );
    expect(cddSequenceWarnings([long, v("b", "2026-10-29", "2026-12-31")], TODAY)).toEqual([]);
    expect(cddSequenceWarnings([long, v("b", "2026-09-29", "2026-12-31")], TODAY)[0]).toMatch(/aucun jour entre/);
    // 13 jours : la moitié, 7 jours ; 14 jours : le tiers, 5 jours.
    const next = v("b", "2026-10-06", "2026-12-31");
    expect(cddSequenceWarnings([v("a", "2026-09-17", "2026-09-29"), next], TODAY)).toHaveLength(1);
    expect(cddSequenceWarnings([v("a", "2026-09-16", "2026-09-29"), next], TODAY)).toEqual([]);
  });

  it("exceptions : autre motif, autre poste, démission, CDI, contrat déjà fini", () => {
    const a = v("a", "2026-07-01", "2026-09-28");
    const b = v("b", "2026-09-29", "2026-12-31");
    const none = (x: object, y: object, today = TODAY) =>
      expect(
        cddSequenceWarnings(
          [
            { ...a, ...x },
            { ...b, ...y },
          ],
          today,
        ),
      ).toEqual([]);
    for (const cddReason of ["remplacement", "saisonnier", "usage"]) none({}, { cddReason });
    none({ cddReason: "remplacement" }, {});
    none({}, { position: "Barman" });
    none({ endReason: "demission" }, {});
    none({}, { kind: "cdi", endDate: null });
    none({}, {}, "2027-01-01");
  });

  it("deux renouvellements au plus ; un avenant sans nouvelle date n'en est pas un", () => {
    const chain = [
      v("a", "2026-01-05", "2026-03-31"),
      v("b", "2026-04-01", "2026-06-30", { amendsId: "a" }),
      v("c", "2026-07-01", "2026-09-30", { amendsId: "b" }),
    ];
    const more = (endDate: string) => [...chain, v("d", "2026-08-01", endDate, { amendsId: "c" })];
    expect(cddSequenceWarnings(chain, "2026-09-01")).toEqual([]);
    expect(cddSequenceWarnings(more("2026-09-30"), "2026-09-01")).toEqual([]);
    expect(cddSequenceWarnings(more("2026-10-31"), "2026-09-01")[0]).toMatch(/renouvelé 3 fois/);
  });

  it("saisonnier : 9 mois au plus", () => {
    const season = { ...base, kind: "saisonnier", startDate: "2026-03-01" };
    expect(contractWarnings({ ...season, endDate: "2026-11-30" })).toEqual([]);
    expect(contractWarnings({ ...season, endDate: "2026-12-01" })[0]).toMatch(/plus de 9 mois/);
  });
});
