import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { availableDocuments, getEmployer } from "@/lib/services/team/hr-documents";
import { contractMentionsMissing } from "@/lib/team/documents";
import { makeTenant, resetTestDatabase } from "./helpers";

// v0.298 : les contrats se remplissent depuis Structure et administration ; la durée hebdomadaire vient du contrat. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Mentions");
  const co = await createCompany(A.ctx, { legalName: "Mentions SAS" });
  est = (
    await createEstablishment(A.ctx, {
      companyId: co.id,
      name: "Mentions Paris",
      addressLine: "1 rue Exemple",
      postalCode: "75011",
      city: "Paris",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("mentions employeur des contrats (v0.298)", () => {
  it("URSSAF de rattachement déduite du code postal ; liste de ce qu'il manque pour les contrats", async () => {
    const { employer } = await getEmployer(A.ctx, est);
    expect(employer.urssaf).toBe("URSSAF Île-de-France");
    expect(contractMentionsMissing(employer)).toEqual([
      "nom du représentant (président ou gérant)",
      "numéro de cotisant URSSAF",
      "SIRET",
    ]);
  });

  it("un contrat sans durée hebdomadaire est refusé (sauf extra) ; le document ne réclame plus la durée", async () => {
    const base = { kind: "cdi", position: "Serveur", hourlyRateGross: "13", startDate: "2026-12-01" } as const;
    await expect(
      createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Léo",
        birthName: "Fictif",
        contract: base,
      }),
    ).rejects.toThrow(/Durée hebdomadaire/);
    const id = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Léo",
        birthName: "Fictif",
        contract: { ...base, weeklyHours: "39" },
      })
    ).id;
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Eva",
      birthName: "Extra",
      contract: {
        kind: "extra",
        position: "Serveur",
        hourlyRateGross: "13",
        startDate: "2026-12-01",
        endDate: "2026-12-01",
      },
    });
    const docs = await availableDocuments(A.ctx, id);
    expect(docs.flatMap((d) => d.missing).some((m) => /Durée hebdomadaire/.test(m))).toBe(false);
  });
});
