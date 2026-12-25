/** Audit 360°, chantier 06, tour 44 : secouristes et formations à la sécurité. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { extractText, getDocumentProxy } from "unpdf";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { trainingRenewal } from "@/lib/admin/safety";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  addSafetyTraining,
  safetyTrainings,
  setSafetyTrainingCancelled,
} from "@/lib/services/administratif/administratif-formations";
import { safetyRegisterPdf } from "@/lib/services/administratif/administratif-registre";
import { runSafetyReminders, safetyTodos } from "@/lib/services/administratif/administratif-securite";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = "2026-12-23";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: { id: string; name: string };
let sacha: string, noa: string;
const add = (o: Partial<Parameters<typeof addSafetyTraining>[1]> = {}) =>
  addSafetyTraining(
    A.ctx,
    { establishmentId: est.id, employeeId: sacha, category: "sst", doneOn: "2026-06-01", ...o },
    T,
  );
const todo = async () =>
  (await safetyTodos(A.ctx, est, { rh: false, multi: false, today: T })).filter((t) => /formation/.test(t.title));
const list = () => safetyTrainings(A.ctx, est.id, T);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Formations");
  B = await makeTenant("FormationsVoisin");
  const co = await createCompany(A.ctx, { legalName: "Formations SAS" });
  est = {
    id: (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id,
    name: "Bistrot Fictif",
  };
  const person = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est.id,
        team: "Cuisine",
        firstName,
        birthName: "Fictif",
        lastName: "Fictif",
      })
    ).id;
  sacha = await person("Sacha");
  noa = await person("Noa");
});
afterAll(async () => {
  await pool.end();
});

describe("formations à la sécurité (C06-153)", () => {
  it("deux ans proposés pour un secouriste seulement", () => {
    expect(trainingRenewal("sst", "2024-02-29")).toBe("2026-02-28");
    expect(trainingRenewal("incendie", "2024-02-29")).toBeNull();
  });

  it("saisie refusée quand elle serait fausse ou perdue", async () => {
    await expect(add({ doneOn: "2026-12-24" })).rejects.toThrow(/futur/);
    await expect(add({ doneOn: "2026-02-30" })).rejects.toThrow(/incomplète/);
    await expect(add({ title: "Gestes et postures" })).rejects.toThrow(/Autre formation/);
    await expect(add({ category: "securite" })).rejects.toThrow(/nom de la formation/);
    await expect(add({ validUntil: "2026-05-01" })).rejects.toThrow(/doit suivre/);
    expect(await list()).toEqual([]);
  });

  it("rappel sans nom à l'accueil et dans la cloche, éteint par la formation suivante", async () => {
    const old = await add({ doneOn: "2024-11-01" });
    expect(old.validUntil).toBe("2026-11-01");
    expect(await list()).toMatchObject([{ state: "expired", employeeName: "Sacha Fictif", replaced: false }]);
    const before = await todo();
    expect(before).toMatchObject([{ level: "urgent", title: "1 formation à la sécurité à renouveler" }]);
    expect(JSON.stringify(before)).not.toMatch(/Sacha|Fictif,/);
    // Aucun document ni contrôle dans ce restaurant : la cloche prévient quand même.
    expect(await runSafetyReminders(new Date(`${T}T10:00:00Z`), 11)).toBe(1);
    const [bell] = await db
      .select({ body: schema.notifications.body })
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, A.ctx.userId), like(schema.notifications.title, "%sécurité%")));
    expect(bell!.body).toMatch(/1 formation à la sécurité à renouveler/);
    expect(bell!.body).not.toMatch(/Sacha/);
    const next = await add({ doneOn: "2026-12-01" });
    expect(await todo()).toEqual([]);
    expect((await list()).map((r) => [r.id, r.replaced])).toEqual([
      [next.id, false],
      [old.id, true],
    ]);
    // Annulée par erreur puis remise : l'ancienne reprend sa place entre les deux.
    await setSafetyTrainingCancelled(A.ctx, next.id, true);
    expect(await todo()).toHaveLength(1);
    await expect(setSafetyTrainingCancelled(A.ctx, next.id, true)).rejects.toThrow(/déjà annulée/);
    await setSafetyTrainingCancelled(A.ctx, next.id, false);
    expect(await todo()).toEqual([]);
  });

  it("registre en PDF : des nombres, aucun nom ; formation périmée non comptée", async () => {
    await add({ employeeId: noa, doneOn: "2026-10-01" });
    await add({ employeeId: noa, category: "securite", title: "Gestes et postures", doneOn: "2026-01-10" });
    await add({ category: "electrique", doneOn: "2022-01-10", validUntil: "2025-01-10" });
    const { text } = await extractText(await getDocumentProxy(await safetyRegisterPdf(A.ctx, est.id, T)), {
      mergePages: true,
    });
    expect(text).toMatch(/Sauveteur secouriste du travail \(SST\)\s+2\s+01\/12\/2026/);
    expect(text).toMatch(/Gestes et postures\s+1\s+10\/01\/2026/);
    expect(text).not.toMatch(/Habilitation électrique|Sacha|Noa/);
  });

  it("salarié parti, autre compte et lecture seule", async () => {
    await expect(safetyTrainings({ ...A.ctx, role: "viewer" }, est.id, T)).rejects.toThrow(PermissionDeniedError);
    await expect(safetyTrainings(B.ctx, est.id, T)).rejects.toThrow(PermissionDeniedError);
    const mine = (await list())[0]!;
    await expect(setSafetyTrainingCancelled(B.ctx, mine.id, true)).rejects.toThrow(/introuvable/);
    await db.update(schema.employees).set({ archivedAt: new Date() }).where(eq(schema.employees.id, sacha));
    expect((await list()).every((r) => r.employeeName === "Noa Fictif")).toBe(true);
    expect(await todo()).toEqual([]);
    await expect(add()).rejects.toThrow(/introuvable/);
  });
});
