/** Audit 360°, tour 21 (C02-100) : l'abonnement de transport n'est remboursé que pendant le contrat. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { monthVariables } from "@/lib/services/finance/month-close";
import { createEmployee } from "@/lib/services/team/team";
import { addPass } from "@/lib/services/team/transport";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lea: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Transport");
  const co = await createCompany(A.ctx, { legalName: "Transport SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Transport Paris" })).id;
  lea = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Léa",
      birthName: "Fictif",
      contract: {
        kind: "cdd",
        startDate: "2026-06-15",
        endDate: "2026-09-10",
        position: "Équipière",
        weeklyHours: "35",
        hourlyRateGross: "13",
        cddReason: "saisonnier",
      },
    })
  ).id;
  await addPass(
    A.ctx,
    lea,
    {
      kind: "navigo_annuel",
      amount: "1200",
      coverStart: "2026-03-01",
      coverEnd: "2027-02-28",
      employerRatePct: "50",
      verified: true,
    },
    null,
  );
});
afterAll(async () => {
  await pool.end();
});
const transport = async (month: string) =>
  (await monthVariables(A.ctx, est, month)).find((r) => r.employeeId === lea)?.values.transport ?? null;

it("remboursé du mois d'entrée au mois de sortie, jamais avant ni après", async () => {
  expect(await transport("2026-06")).toMatch(/50,00/);
  expect(await transport("2026-09")).toMatch(/50,00/);
  expect(await transport("2026-10")).toBeNull();
  expect(await transport("2026-05")).toBeNull();
});
