import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { employeeDossier } from "@/lib/services/team/hr-documents";
import { rhWatch } from "@/lib/services/team/rh-overview";
import { addContract } from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import { rhDeadlines } from "@/lib/team/rh-deadlines";
import { addDays } from "@/lib/team/planning";
import { addWorkingDays } from "@/lib/team/working-days";
import type { AccessContext } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360°, tour 85 (C02-226 à C02-228). Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const today = todayParis();

const hire = async (firstName: string, kind: "cdi" | "cdd" | "saisonnier", from: number, to: number | null) => {
  const { id } = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName,
    birthName: "Fictif",
    contract: {
      kind,
      cddReason: kind === "cdi" ? undefined : "accroissement",
      startDate: addDays(today, from),
      endDate: to === null ? null : addDays(today, to),
      position: "Serveur",
      weeklyHours: "35",
      hourlyRateGross: "13",
    },
  });
  return id;
};
const item = async (key: string, ctx: AccessContext = A.ctx) =>
  (await rhWatch(ctx, est, today, undefined, { staffOnly: true })).items.find((i) => i.key === key);
const file = (employeeId: string, category: string, at: string) =>
  db.insert(schema.employeeFiles).values({
    organizationId: A.ctx.organizationId,
    employeeId,
    category,
    title: "Fichier fictif",
    fileName: "fictif.pdf",
    mime: "application/pdf",
    size: 4,
    data: Buffer.from("%PDF"),
    uploadedBy: A.ctx.userId,
    createdAt: new Date(`${at}T12:00:00Z`),
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("PapiersEmbauche");
  const co = await createCompany(A.ctx, { legalName: "Papiers SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Papiers" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("jours ouvrables", () => {
  it("dimanche et jours fériés sautés, dans les deux sens", () => {
    expect(addWorkingDays("2026-12-24", 2)).toBe("2026-12-28");
    expect(addWorkingDays("2026-12-28", -2)).toBe("2026-12-24");
    expect(addWorkingDays("2026-12-07", 2)).toBe("2026-12-09");
  });
});

describe("CDD à remettre dans les 2 jours ouvrables (L1242-13)", () => {
  it("à remettre, puis en retard ; un CDI, un contrat déposé ou un vieux CDD ne sont pas signalés", async () => {
    const fresh = await hire("Ana", "cdd", 0, 60),
      late = await hire("Bao", "saisonnier", -10, 60),
      cdi = await hire("Cleo", "cdi", -10, null),
      old = await hire("Dina", "cdd", -40, 60);
    expect(await item(`contrat_remis-${fresh}`)).toMatchObject({ severity: "orange", date: addWorkingDays(today, 2) });
    const red = await item(`contrat_remis-${late}`);
    expect(red).toMatchObject({ severity: "rouge" });
    expect(rhDeadlines([red!], today)[0]!.text).toContain("Contrat à remettre : Bao Fictif");
    expect(await item(`contrat_remis-${cdi}`)).toBeUndefined();
    expect(await item(`contrat_remis-${old}`)).toBeUndefined();
    expect(await item(`contrat_remis-${late}`, { ...A.ctx, role: "chef" })).toBeUndefined();
    // Le fichier d'un ancien contrat ne vaut pas pour celui-ci.
    await file(late, "contrat", addDays(today, -200));
    expect(await item(`contrat_remis-${late}`)).toBeDefined();
    await file(late, "contrat", today);
    expect(await item(`contrat_remis-${late}`)).toBeUndefined();
  });
});

describe("dossier après une réembauche (C02-227)", () => {
  it("contrat, DPAE et solde de l'ancien emploi ne comptent plus ; l'identité suit la personne", async () => {
    const id = await hire("Eli", "cdd", -400, -300);
    for (const c of ["contrat", "dpae", "fin_contrat", "identite"]) await file(id, c, addDays(today, -300));
    const status = async () =>
      Object.fromEntries((await employeeDossier(A.ctx, id)).items.map((i) => [i.code, i.status]));
    expect(await status()).toMatchObject({ contrat: "ok", dpae: "ok", stc: "ok", identite: "ok" });
    await addContract(A.ctx, id, {
      kind: "cdd",
      cddReason: "accroissement",
      startDate: today,
      endDate: addDays(today, 90),
      position: "Serveur",
      weeklyHours: "35",
      hourlyRateGross: "13",
    });
    expect(await status()).toMatchObject({ contrat: "manquant", dpae: "manquant", identite: "ok" });
    await file(id, "contrat", today);
    expect((await status()).contrat).toBe("ok");
  });
});

describe("titre de séjour d'une embauche à venir (C02-228)", () => {
  const permit = (id: string, v: Partial<typeof schema.employees.$inferInsert>) =>
    db.update(schema.employees).set(v).where(eq(schema.employees.id, id));
  it("à faire vérifier 2 jours ouvrables avant ; périmé ou non reçu : signalé avant l'arrivée ; droit réservé", async () => {
    const id = await hire("Fatou", "cdi", 12, null);
    expect(await item(`titre_prefecture-${id}`)).toBeUndefined();
    await permit(id, { workPermitType: "Carte de résident", workPermitExpiry: addDays(today, 900) });
    const check = await item(`titre_prefecture-${id}`);
    expect(check).toMatchObject({ date: addWorkingDays(addDays(today, 12), -2) });
    expect(rhDeadlines([check!], today)[0]!.text).not.toContain("Fatou");
    expect(await item(`titre_prefecture-${id}`, { ...A.ctx, role: "manager" })).toBeUndefined();
    await permit(id, { workPermitExpiry: addDays(today, 5) });
    expect(await item(`sejour-${id}`)).toMatchObject({ severity: "rouge" });
    expect(await item(`titre_prefecture-${id}`)).toBeUndefined();
    await permit(id, {
      workPermitExpiry: null,
      workPermits: [
        {
          type: "Carte de résident",
          number: null,
          validFrom: null,
          expiry: null,
          authorizationDate: null,
          pending: true,
        },
      ],
    });
    expect(await item(`autorisation-${id}`)).toMatchObject({ severity: "rouge" });
  });
});
