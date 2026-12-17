import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee, belowSmicEmployees } from "@/lib/services/team/team";
import { listAlerts } from "@/lib/services/core/alerts";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, low: string;
const TODAY = "2026-11-29";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Smic");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Smic SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Relais" })).id;
  const mk = (firstName: string, contract: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName,
      birthName: "Fictif",
      ...extra,
      contract: { kind: "cdi", startDate: "2026-01-05", position: "Serveur", weeklyHours: "35", ...contract },
    });
  low = (await mk("Léo", { hourlyRateGross: "12,00" })).id;
  await mk("Ana", { hourlyRateGross: "12,50" });
  await mk("Max", { kind: "apprentissage", hourlyRateGross: "7,00", endDate: "2027-06-30" });
  await mk("Eli", { hourlyRateGross: "11,00" }, { birthDate: "2010-05-01" });
  await mk("Sam", { kind: "cdd", hourlyRateGross: "11,00", endDate: "2026-06-30", cddReason: "accroissement" });
});
afterAll(async () => {
  await pool.end();
});

describe("SMIC dans le centre d'alertes", () => {
  it("seul le contrat en cours d'un salarié majeur sous le SMIC est signalé", async () => {
    expect(await belowSmicEmployees(A.ctx, [est], TODAY)).toEqual([
      { id: low, name: "Léo Fictif", rate: "12.00", smic: "12.31" },
    ]);
    const alerts = (await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.kind === "equipe");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ severity: "danger", href: `/equipe/${low}?onglet=contrats` });
  });
  it("droits et cloisonnement", async () => {
    await expect(belowSmicEmployees({ ...A.ctx, role: "chef" }, [est], TODAY)).rejects.toThrow(PermissionDeniedError);
    expect((await listAlerts({ ...A.ctx, role: "chef" }, [est], TODAY)).some((a) => a.kind === "equipe")).toBe(false);
    expect(await belowSmicEmployees(B.ctx, [est], TODAY)).toEqual([]);
  });
});
