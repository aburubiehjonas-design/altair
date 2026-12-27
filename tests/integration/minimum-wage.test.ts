import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { belowMinimumEmployees } from "@/lib/services/team/team-lecture";
import { listAlerts } from "@/lib/services/core/alerts";
import { PermissionDeniedError, effectivePermissions } from "@/lib/auth/permissions";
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
  it("seul le contrat en cours d'un salarié majeur sous le minimum est signalé", async () => {
    expect(await belowMinimumEmployees(A.ctx, [est], TODAY)).toEqual([
      { id: low, name: "Léo Fictif", rate: "12.00", minimum: "12.37", source: "hcr", level: "I-2" },
    ]);
    const alerts = (await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.kind === "equipe");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ severity: "danger", href: `/equipe/${low}?onglet=contrats` });
  });
  it("minimum HCR du niveau : signalé avec le montant à atteindre (C02-135)", async () => {
    const chef = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Zoé",
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        startDate: "2026-11-02",
        position: "Second",
        weeklyHours: "35",
        hourlyRateGross: "12,60",
        level: "III",
        step: "2",
      },
    });
    expect((await belowMinimumEmployees(A.ctx, [est], TODAY)).find((x) => x.id === chef.id)).toEqual({
      id: chef.id,
      name: "Zoé Fictif",
      rate: "12.60",
      minimum: "13.81",
      source: "hcr",
      level: "III-2",
    });
    const a = (await listAlerts(A.ctx, [est], TODAY)).find((x) => x.title.startsWith("Zoé"));
    expect(a?.title).toBe("Zoé Fictif : taux horaire sous le minimum HCR");
    expect(a?.detail).toContain("un minimum HCR (niveau III-2) à 13,81 €");
  });
  it("apprenti : minimum selon l'âge et l'année, comptée depuis le début du contrat (C02-237)", async () => {
    const mk = (firstName: string, rate: string, startDate: string) =>
      createEmployee(A.ctx, {
        establishmentId: est,
        team: "Cuisine",
        firstName,
        birthName: "Fictif",
        birthDate: "2007-05-10",
        contract: {
          kind: "apprentissage",
          startDate,
          endDate: "2027-08-31",
          position: "Cuisinier",
          weeklyHours: "35",
          hourlyRateGross: rate,
        },
      });
    const second = await mk("Noé", "6,00", "2025-09-01");
    const first = await mk("Tom", "6,00", "2026-09-01");
    const found = await belowMinimumEmployees(A.ctx, [est], TODAY);
    expect(found.find((x) => x.id === first.id)).toBeUndefined();
    expect(found.find((x) => x.id === second.id)).toMatchObject({
      rate: "6.00",
      minimum: "6.77",
      source: "apprenti",
      level: "18 à 20 ans, 2e année, 55 %",
    });
    const pro = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Ugo",
      birthName: "Fictif",
      birthDate: "2003-02-02",
      contract: {
        kind: "professionnalisation",
        startDate: "2026-09-01",
        endDate: "2027-08-31",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "8,00",
      },
    });
    expect((await belowMinimumEmployees(A.ctx, [est], TODAY)).find((x) => x.id === pro.id)).toMatchObject({
      minimum: "8.62",
      source: "pro",
      level: "21 ans et plus, 70 % du SMIC",
    });
    const a = (await listAlerts(A.ctx, [est], TODAY)).find((x) => x.title.startsWith("Noé"));
    expect(a?.title).toBe("Noé Fictif : taux horaire sous le minimum d'un apprenti");
  });
  it("le taux n'est jamais écrit à un membre qui ne lit pas la paie (C02-135)", async () => {
    const reader = {
      ...A.ctx,
      role: "manager" as const,
      permissions: effectivePermissions("manager", [], ["clock.manage"]),
    };
    expect(await belowMinimumEmployees(reader, [est], TODAY)).toEqual([]);
    expect((await belowMinimumEmployees({ ...A.ctx, role: "manager" }, [est], TODAY)).length).toBeGreaterThan(0);
  });
  it("droits et cloisonnement", async () => {
    await expect(belowMinimumEmployees({ ...A.ctx, role: "chef" }, [est], TODAY)).rejects.toThrow(
      PermissionDeniedError,
    );
    expect((await listAlerts({ ...A.ctx, role: "chef" }, [est], TODAY)).some((a) => a.kind === "equipe")).toBe(false);
    expect(await belowMinimumEmployees(B.ctx, [est], TODAY)).toEqual([]);
  });
});
