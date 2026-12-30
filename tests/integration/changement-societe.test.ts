import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "@/lib/db/schema";
import { db, pool } from "@/lib/db/pool";
import { jourParis } from "@/lib/format/date-heure";
import { writeAudit } from "@/lib/services/core/audit";
import { changementSociete, changerDeSociete } from "@/lib/services/account/changement-societe";
import {
  createCompany,
  createEstablishment,
  listEstablishments,
  restaurantsHorsSiren,
  updateCompany,
} from "@/lib/services/account/structure";
import { listAuditLog, parseAuditFilters } from "@/lib/services/compliance/audit-journal";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° du 23/12/2026, chantier 07 (Réglages), tours 180 à 182 : changements lourds et historique des réglages.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, un: string, deux: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupe");
  B = await makeTenant("Voisin");
  un = (await createCompany(A.ctx, { legalName: "Première SAS", siren: "732829320" })).id;
  est = (await createEstablishment(A.ctx, { companyId: un, name: "Paris", siret: "73282932000074" })).id;
});
afterAll(async () => {
  await pool.end();
});
const societeDe = async () => (await listEstablishments(A.ctx)).find((x) => x.e.id === est)!.companyName;

describe("C07-298 : un restaurant rangé dans la mauvaise société", () => {
  it("une seule société : rien à proposer ; deux : l'autre", async () => {
    expect(await changementSociete(A.ctx, est)).toBeNull();
    deux = (await createCompany(A.ctx, { legalName: "Seconde SARL" })).id;
    expect(await changementSociete(A.ctx, est)).toEqual({
      autres: [{ id: deux, legalName: "Seconde SARL" }],
      empeche: [],
    });
  });

  it("change de société avec ses mentions, sans toucher à celles des autres", async () => {
    await db
      .update(schema.companies)
      .set({
        hrSettings: {
          nafLabel: "x",
          restaurants: { [est]: { urssaf: "Île-de-France" }, autre: { urssaf: "y" } },
        } as never,
      })
      .where(eq(schema.companies.id, un));
    await changerDeSociete(A.ctx, { establishmentId: est, companyId: deux });
    expect(await societeDe()).toBe("Seconde SARL");
    const hr = async (id: string) =>
      (await db.select().from(schema.companies).where(eq(schema.companies.id, id)))[0]!.hrSettings;
    expect(await hr(un)).toEqual({ nafLabel: "x", restaurants: { autre: { urssaf: "y" } } });
    expect(await hr(deux)).toMatchObject({ restaurants: { [est]: { urssaf: "Île-de-France" } } });
    await expect(changerDeSociete(A.ctx, { establishmentId: est, companyId: deux })).rejects.toThrow(/déjà dans/);
  });

  describe("embauches et prêts en cours", () => {
    const organizationId = () => A.ctx.organizationId;
    let lyon: string, zoe: string, contrat: string;
    beforeAll(async () => {
      lyon = (await createEstablishment(A.ctx, { companyId: deux, name: "Lyon" })).id;
      const [f] = await db
        .insert(schema.employees)
        .values({
          organizationId: organizationId(),
          establishmentId: est,
          team: "salle",
          registryNumber: 1,
          birthName: "Test",
          firstName: "Zoé",
          lastName: "Test",
        } as never)
        .returning();
      zoe = f!.id;
      const [c] = await db
        .insert(schema.employeeContracts)
        .values({
          organizationId: organizationId(),
          employeeId: zoe,
          kind: "cdi",
          position: "Serveur",
          startDate: "2026-01-05",
          weeklyHours: "35",
          hourlyRateGross: "13.00",
          monthlyGross: "1971.71",
          createdBy: A.ctx.userId,
        } as never)
        .returning();
      contrat = c!.id;
    });
    const empeche = async (id = est) => (await changementSociete(A.ctx, id))!.empeche;
    const envoi = (action: string, after: object) =>
      writeAudit(db, {
        organizationId: organizationId(),
        userId: A.ctx.userId,
        action,
        entityType: "employee_contract",
        entityId: contrat,
        after,
      });

    it("DPAE partie, accusé pas encore reçu : refusé ; essai, refus ou rejet : non", async () => {
      await envoi("dpae.send", { test: true, fluxId: "essai", accepted: true });
      await envoi("dpae.send", { test: false, fluxId: null, accepted: false });
      expect(await empeche()).toEqual([]);
      await envoi("dpae.send", { test: false, fluxId: "vrai", accepted: true });
      expect(await empeche()).toEqual(["1 embauche déclarée"]);
      expect(await empeche(lyon)).toEqual([]);
      await expect(changerDeSociete(A.ctx, { establishmentId: est, companyId: un })).rejects.toThrow(
        /1 embauche déclarée.*Seconde SARL/,
      );
      await envoi("dpae.ar", { test: false, fluxId: "vrai", registered: false });
      expect(await empeche()).toEqual([]);
    });

    it("salarié prêté à l'autre restaurant : refusé des deux côtés, sauf un prêt ancien", async () => {
      const service = (date: string) =>
        db
          .insert(schema.shifts)
          .values({
            organizationId: organizationId(),
            establishmentId: lyon,
            employeeId: zoe,
            team: "salle",
            date,
            startTime: "10:00",
            endTime: "15:00",
            createdBy: A.ctx.userId,
          } as never)
          .returning();
      await service("2025-01-15");
      expect(await empeche()).toEqual([]);
      const [s] = await service(jourParis(new Date(Date.now() + 5 * 86_400_000)));
      expect(await empeche()).toEqual([expect.stringMatching(/^1 service prêté entre restaurants depuis le 01/)]);
      expect(await empeche(lyon)).toEqual([expect.stringMatching(/^1 service prêté/)]);
      await expect(changerDeSociete(A.ctx, { establishmentId: lyon, companyId: un })).rejects.toThrow(/prêté/);
      await db.delete(schema.shifts).where(eq(schema.shifts.id, s!.id));
      expect(await empeche()).toEqual([]);
    });
  });

  it("refusé dès qu'un compte Pennylane de la société est relié, sans rien changer", async () => {
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      provider: "pennylane",
      status: "connected",
      secretEnc: "x",
    } as never);
    expect((await changementSociete(A.ctx, est))!.empeche).toEqual(["un compte Pennylane relié"]);
    await expect(changerDeSociete(A.ctx, { establishmentId: est, companyId: un })).rejects.toThrow(/Pennylane/);
    expect(await societeDe()).toBe("Seconde SARL");
  });

  it("refusé vers la société d'un autre compte, ou avec un accès limité", async () => {
    const ailleurs = (await createCompany(B.ctx, { legalName: "Ailleurs" })).id;
    await expect(changerDeSociete(A.ctx, { establishmentId: est, companyId: ailleurs })).rejects.toThrow(/introuvable/);
    const limite = { ...A.ctx, establishmentIds: [est] };
    expect(await changementSociete(limite, est)).toBeNull();
    await expect(changerDeSociete(limite, { establishmentId: est, companyId: un })).rejects.toThrow();
    await expect(changerDeSociete(B.ctx, { establishmentId: est, companyId: ailleurs })).rejects.toThrow();
  });
});

it("C07-297 : SIREN changé, les restaurants restés sur l'ancien sont nommés", async () => {
  const c = await updateCompany(A.ctx, deux, { legalName: "Seconde SARL", siren: "552100554" });
  expect(await restaurantsHorsSiren(A.ctx, c)).toEqual(["Paris"]);
  expect(await restaurantsHorsSiren(A.ctx, { id: deux, siren: "732829320" })).toEqual([]);
});

it("C07-296 : le filtre « Réglages » du journal ne montre que les réglages, de tous les modules", async () => {
  await db.insert(schema.auditLog).values({
    organizationId: A.ctx.organizationId,
    userId: A.ctx.userId,
    action: "purchase_order.send",
    entityType: "purchase_order",
  } as never);
  const lignes = async (module?: string) =>
    (await listAuditLog(A.ctx, parseAuditFilters(module ? { module } : {}), 1)).rows.map((r) => r.action);
  expect(await lignes()).toContain("purchase_order.send");
  const reglages = await lignes("reglages");
  expect(reglages).toContain("establishment.company_changed");
  expect(reglages).toContain("company.update");
  expect(reglages).not.toContain("purchase_order.send");
});
