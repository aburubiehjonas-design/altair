import { describe, expect, it } from "vitest";
import {
  addMonths,
  candidateExpired,
  latestTrainings,
  onboardingProgress,
  pipelineStats,
  reviewsDue,
  skillCoverage,
  suggestedValidUntil,
  trainingState,
} from "@/lib/team/development";

describe("dates", () => {
  it("ajoute des mois en bornant à la fin du mois", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-12-15", 12)).toBe("2027-12-15");
    expect(addMonths("2026-03-10", -24)).toBe("2024-03-10");
  });
});

describe("entretiens (loi du 24/10/2025)", () => {
  const today = "2026-12-01";
  it("premier entretien de parcours dans l'année de l'embauche, puis tous les 4 ans", () => {
    const [pro] = reviewsDue("2026-03-01", [], today);
    expect(pro).toMatchObject({ kind: "professionnel", dueOn: "2027-03-01", late: false, planned: null });
    const [after] = reviewsDue(
      "2020-01-01",
      [{ id: "a", kind: "professionnel", status: "realise", doneOn: "2025-06-10", scheduledOn: null }],
      today,
    );
    expect(after!.dueOn).toBe("2029-06-10");
  });
  it("en retard si aucun entretien un an après l'embauche ; un entretien prévu est rattaché", () => {
    const [late] = reviewsDue("2025-06-01", [], today);
    expect(late).toMatchObject({ dueOn: "2026-06-01", late: true });
    const [planned] = reviewsDue(
      "2025-06-01",
      [{ id: "p", kind: "professionnel", status: "prevu", doneOn: null, scheduledOn: "2026-12-10" }],
      today,
    );
    expect(planned!.planned).toEqual({ id: "p", scheduledOn: "2026-12-10" });
  });
  it("état des lieux à 8 ans d'ancienneté, proposé seulement à moins d'un an", () => {
    expect(reviewsDue("2024-01-01", [], today).some((d) => d.kind === "etat_des_lieux")).toBe(false);
    const d = reviewsDue("2019-06-01", [], today).find((x) => x.kind === "etat_des_lieux");
    expect(d).toMatchObject({ dueOn: "2027-06-01", late: false });
    const done = reviewsDue(
      "2018-01-01",
      [{ id: "e", kind: "etat_des_lieux", status: "realise", doneOn: "2026-01-15", scheduledOn: null }],
      today,
    );
    expect(done.some((x) => x.kind === "etat_des_lieux")).toBe(false);
  });
  it("entretien annuel seulement si la maison en fait", () => {
    expect(reviewsDue("2026-01-10", [], today).some((d) => d.kind === "annuel")).toBe(false);
    expect(reviewsDue("2026-01-10", [], today, { withAnnual: true }).find((d) => d.kind === "annuel")!.dueOn).toBe(
      "2027-01-10",
    );
  });
  it("sans date d'embauche : aucune échéance inventée", () => {
    expect(reviewsDue(null, [], today)).toEqual([]);
  });
});

describe("formations", () => {
  it("échéance proposée seulement quand une règle publique existe", () => {
    expect(suggestedValidUntil("sst", "2026-02-10")).toBe("2028-02-10");
    expect(suggestedValidUntil("permis_exploitation", "2026-02-10")).toBe("2036-02-10");
    expect(suggestedValidUntil("hygiene", "2026-02-10")).toBeNull();
  });
  it("états : expirée, à renouveler (60 j), à jour, sans échéance, prévue", () => {
    expect(trainingState({ status: "realisee", validUntil: "2026-11-30" }, "2026-12-01")).toBe("expiree");
    expect(trainingState({ status: "realisee", validUntil: "2027-01-15" }, "2026-12-01")).toBe("a_renouveler");
    expect(trainingState({ status: "realisee", validUntil: "2027-06-01" }, "2026-12-01")).toBe("a_jour");
    expect(trainingState({ status: "realisee", validUntil: null }, "2026-12-01")).toBe("sans_echeance");
    expect(trainingState({ status: "prevue", validUntil: null }, "2026-12-01")).toBe("prevue");
  });
  it("un recyclage remplace l'ancienne formation de même intitulé", () => {
    const rows = [
      { id: "1", employeeId: "e", category: "sst", title: "SST", status: "realisee", doneOn: "2022-01-01" },
      { id: "2", employeeId: "e", category: "sst", title: "sst ", status: "realisee", doneOn: "2024-01-01" },
      { id: "3", employeeId: "f", category: "sst", title: "SST", status: "realisee", doneOn: "2022-01-01" },
    ];
    expect(
      latestTrainings(rows)
        .map((r) => r.id)
        .sort(),
    ).toEqual(["2", "3"]);
  });
});

describe("recrutement", () => {
  it("conservation 2 ans après le dernier contact, jamais pour un embauché", () => {
    expect(candidateExpired({ stage: "refuse", lastContactAt: "2024-12-01T10:00:00Z" }, "2026-12-01")).toBe(true);
    expect(candidateExpired({ stage: "refuse", lastContactAt: "2024-12-02T10:00:00Z" }, "2026-12-01")).toBe(false);
    expect(candidateExpired({ stage: "embauche", lastContactAt: "2020-01-01T10:00:00Z" }, "2026-12-01")).toBe(false);
  });
  it("délai moyen d'embauche : Donnée manquante (null) sans embauche", () => {
    const d = (s: string) => new Date(s);
    expect(
      pipelineStats([{ stage: "nouveau", createdAt: d("2026-11-01"), stageChangedAt: d("2026-11-01") }])
        .averageDaysToHire,
    ).toBeNull();
    const s = pipelineStats([
      { stage: "embauche", createdAt: d("2026-11-01"), stageChangedAt: d("2026-11-11") },
      { stage: "embauche", createdAt: d("2026-11-01"), stageChangedAt: d("2026-11-21") },
      { stage: "entretien", createdAt: d("2026-11-01"), stageChangedAt: d("2026-11-05") },
    ]);
    expect(s).toMatchObject({ averageDaysToHire: 15, hired: 2, open: 1 });
    expect(s.byStage.entretien).toBe(1);
  });
});

describe("intégration et compétences", () => {
  it("progression : faites, en retard, prochaine échéance", () => {
    const p = onboardingProgress(
      [
        { dueOn: "2026-11-20", doneAt: null },
        { dueOn: "2026-12-05", doneAt: null },
        { dueOn: "2026-11-01", doneAt: new Date() },
      ],
      "2026-12-01",
    );
    expect(p).toEqual({ total: 3, done: 1, late: 1, nextDue: "2026-11-20" });
  });
  it("une compétence tenue par moins de 2 personnes autonomes est fragile", () => {
    expect(skillCoverage([3, 1, 0])).toEqual({ autonomous: 1, referents: 0, fragile: true });
    expect(skillCoverage([2, 4, 0])).toEqual({ autonomous: 2, referents: 1, fragile: false });
  });
});
