import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { createShift } from "@/lib/services/planning";
import { recordTemperatures, saveEquipment } from "@/lib/services/haccp";
import { reportIssue } from "@/lib/services/maintenance";
import { groupOperations } from "@/lib/services/group-operations";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// MET-012 : exploitation du jour par site, feu tricolore, sites à risque en tête. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let paris: string, lyon: string, nice: string, tomId: string;
const today = todayParis();
// 10 h à Paris (hiver comme été : l'heure exacte importe peu, seul l'ordre compte).
const at10 = new Date(`${today}T09:00:00Z`);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupe");
  const co = await createCompany(A.ctx, { legalName: "Groupe SAS" });
  paris = (await createEstablishment(A.ctx, { companyId: co.id, name: "Paris" })).id;
  lyon = (await createEstablishment(A.ctx, { companyId: co.id, name: "Lyon" })).id;
  nice = (await createEstablishment(A.ctx, { companyId: co.id, name: "Nice" })).id;
  // Paris : relevé non conforme ce matin et panne bloquante.
  const frigo = (await saveEquipment(A.ctx, null, { establishmentId: paris, name: "Frigo", kind: "refrigerateur", tempMin: "0", tempMax: "4" })).id;
  await recordTemperatures(A.ctx, { establishmentId: paris, entries: [{ equipmentId: frigo, temperature: "9", correctiveAction: "Produits déplacés" }] }, db, new Date(`${today}T08:00:00Z`));
  await reportIssue(A.ctx, { equipmentId: frigo, title: "Compresseur arrêté", severity: "bloquant" }, null);
  // Lyon : un serveur prévu à 7 h 30, pas d'arrivée pointée.
  const tom = await createEmployee(A.ctx, { establishmentId: lyon, team: "Salle", firstName: "Tom", birthName: "Fictif", contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" } });
  tomId = tom.id;
  await createShift(A.ctx, { establishmentId: lyon, employeeId: tom.id, date: today, startTime: "07:30", endTime: "15:00" });
  // Nice : un frigo relevé, conforme.
  const f2 = (await saveEquipment(A.ctx, null, { establishmentId: nice, name: "Frigo", kind: "refrigerateur", tempMin: "0", tempMax: "4" })).id;
  await recordTemperatures(A.ctx, { establishmentId: nice, entries: [{ equipmentId: f2, temperature: "3" }] }, db, new Date(`${today}T08:00:00Z`));
});
afterAll(async () => { await pool.end(); });

describe("Exploitation du jour (vue groupe)", () => {
  it("feu par site, raisons nommées, sites à risque en tête", async () => {
    const s = await groupOperations(A.ctx, at10);
    expect(s.map((x) => [x.name, x.light])).toEqual([["Paris", "rouge"], ["Lyon", "orange"], ["Nice", "vert"]]);
    const p = s[0]!;
    expect(p.reasons.join(" | ")).toMatch(/1 relevé\(s\) de température non conforme\(s\).*1 panne\(s\) bloquante\(s\)/);
    expect(p.maintenance).toEqual({ open: 1, blocking: 1 });
    expect(s[1]!.staff).toMatchObject({ planned: 1, absent: 0 });
    expect(s[1]!.staff!.late).toEqual(["Tom F. (07:30)"]);
    expect(s[2]!.haccp).toMatchObject({ done: 1, nonConform: 0 });
  });

  it("selon les droits : un bloc non visible vaut null (« Donnée manquante »), jamais 0", async () => {
    const controller = await groupOperations({ ...A.ctx, role: "controller" } as AccessContext, at10);
    expect(controller.every((x) => x.haccp === null && x.maintenance === null && x.incidents === null)).toBe(true);
    // Sans les blocs hygiène et maintenance, Paris n'est jamais présenté « vert » : vue partielle.
    expect(controller.find((x) => x.name === "Paris")!.light).toBe("incomplet");
    await expect(groupOperations({ ...A.ctx, role: "staff" } as AccessContext, at10)).rejects.toThrow(PermissionDeniedError);
  });

  it("un pointage annulé ne vaut pas arrivée ; un site sans rien d'attendu n'est pas vert (revue lot 10)", async () => {
    await db.insert(schema.clockEvents).values({ organizationId: A.ctx.organizationId, establishmentId: lyon, employeeId: tomId, kind: "in", at: new Date(`${today}T06:31:00Z`),
      day: today, source: "manuel", status: "annule", cancelReason: "Erreur de saisie", createdBy: A.ctx.userId });
    const co = await createCompany(A.ctx, { legalName: "Brest SAS" });
    await createEstablishment(A.ctx, { companyId: co.id, name: "Brest" });
    const s = await groupOperations(A.ctx, at10);
    expect(s.find((x) => x.name === "Lyon")!.staff!.late).toEqual(["Tom F. (07:30)"]);
    const brest = s.find((x) => x.name === "Brest")!;
    expect(brest.light).toBe("incomplet");
    expect(brest.reasons.join(" ")).toMatch(/rien à comparer/);
  });
});
