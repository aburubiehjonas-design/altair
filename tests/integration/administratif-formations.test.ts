/** Audit 360°, chantier 06, tour 44 : secouristes et formations à la sécurité. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { trainingRenewal } from "@/lib/admin/safety";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  addSafetySession,
  addSafetyTraining,
  alreadyTrained,
  safetyTrainings,
  setSafetyTrainingCancelled,
  updateSafetyTraining,
} from "@/lib/services/administratif/administratif-formations";
import { safetyRegisterPdf } from "@/lib/services/administratif/administratif-registre-pdf";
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

  it("C06-163 : une formation se corrige sur place, l'ancienne version reste au journal", async () => {
    const t = await add({ employeeId: noa, doneOn: "2025-02-01", provider: "Centre fictif" });
    const line = {
      category: "sst" as const,
      provider: "Centre fictif",
      doneOn: "2025-02-01",
      validUntil: "2027-02-01",
    };
    const fix = (o: Partial<Parameters<typeof updateSafetyTraining>[2]>, ctx = A.ctx) =>
      updateSafetyTraining(ctx, t.id, { ...line, ...o }, T);
    await expect(fix({})).rejects.toThrow(/Rien n'a changé/);
    await expect(fix({ doneOn: "2026-12-24" })).rejects.toThrow(/futur/);
    await expect(fix({ category: "securite" })).rejects.toThrow(/nom de la formation/);
    await expect(fix({ provider: "X" }, B.ctx)).rejects.toThrow(/introuvable/);
    await expect(fix({ provider: "X" }, { ...A.ctx, role: "viewer" as const })).rejects.toThrow(PermissionDeniedError);
    // La date proposée suit la date corrigée ; une date choisie reste.
    await fix({ doneOn: "2025-03-01" });
    const read = async () => (await list()).find((r) => r.id === t.id)!;
    expect(await read()).toMatchObject({ doneOn: "2025-03-01", validUntil: "2027-03-01", provider: "Centre fictif" });
    await fix({ doneOn: "2025-03-01", validUntil: "2026-09-01" });
    await fix({ doneOn: "2025-03-02", validUntil: "2026-09-01" });
    expect(await read()).toMatchObject({ doneOn: "2025-03-02", validUntil: "2026-09-01" });
    await fix({ category: "securite", title: "Gestes et postures", doneOn: "2025-03-02", validUntil: "" });
    expect(await read()).toMatchObject({ category: "securite", title: "Gestes et postures", validUntil: null });
    const logs = await db
      .select({ before: schema.auditLog.before })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, t.id), eq(schema.auditLog.action, "safety_training.update")));
    expect(logs).toHaveLength(4);
    expect(logs.map((l) => (l.before as { doneOn: string }).doneOn)).toContain("2025-02-01");
    await setSafetyTrainingCancelled(A.ctx, t.id, true);
    await expect(fix({ provider: "X" })).rejects.toThrow(/annulée/);
  });

  it("une session de groupe : une ligne par salarié, ou aucune si l'un est refusé (C06-186)", async () => {
    const session = { establishmentId: est.id, category: "incendie" as const, doneOn: "2026-11-03" };
    // Une équipe à part : les tests précédents ont fait partir des salariés.
    const person = async (firstName: string) =>
      (
        await createEmployee(A.ctx, {
          establishmentId: est.id,
          team: "Salle",
          firstName,
          birthName: "Fictif",
          lastName: "Fictif",
        })
      ).id;
    const [lou, max] = [await person("Lou"), await person("Max")];
    const mine = async () => (await list()).filter((r) => r.category === "incendie" && r.doneOn === "2026-11-03");
    const stranger = "00000000-0000-4000-8000-000000000000";
    await expect(addSafetySession(A.ctx, { ...session, employeeIds: [lou, stranger] }, T)).rejects.toThrow(
      /introuvable/,
    );
    await expect(addSafetySession(A.ctx, { ...session, employeeIds: [""] }, T)).rejects.toThrow(/Choisissez/);
    await expect(addSafetySession(B.ctx, { ...session, employeeIds: [lou] }, T)).rejects.toThrow();
    expect(await mine()).toEqual([]);
    // Le salarié du menu, coché une seconde fois, ne compte qu'une fois.
    expect(await addSafetySession(A.ctx, { ...session, employeeIds: [lou, max, lou] }, T)).toHaveLength(2);
    expect((await mine()).map((r) => r.employeeId).sort()).toEqual([lou, max].sort());
  });
});

describe("deux personnes notent la même formation (C05-126)", () => {
  it("prévient en nommant le salarié, sans rien refuser", async () => {
    const person = async (firstName: string) =>
      (
        await createEmployee(A.ctx, {
          establishmentId: est.id,
          team: "Salle",
          firstName,
          birthName: "Fictif",
          lastName: "Fictif",
        })
      ).id;
    const [lou, max] = [await person("Lou"), await person("Max")];
    const day = { category: "incendie" as const, doneOn: "2026-09-14" };
    const first = await add({ employeeId: lou, ...day });
    expect(await alreadyTrained(A.ctx, est.id, [first])).toEqual([]);
    const session = await addSafetySession(A.ctx, { establishmentId: est.id, employeeIds: [lou, max], ...day }, T);
    expect(session).toHaveLength(2);
    expect(await alreadyTrained(A.ctx, est.id, session)).toEqual(["Lou Fictif"]);
    await setSafetyTrainingCancelled(A.ctx, first.id, true);
    expect(await alreadyTrained(A.ctx, est.id, session)).toEqual([]);
    await expect(alreadyTrained(B.ctx, est.id, session)).rejects.toThrow();
  });
});

describe("la même formation écrite de deux façons (C06-275)", () => {
  it("la nouvelle remplace l'ancienne, malgré un tiret ou un accent", async () => {
    await add({ employeeId: noa, category: "securite", title: "Travail en hauteur", doneOn: "2025-01-10" });
    const recent = await add({
      employeeId: noa,
      category: "securite",
      title: "travail  en-Hauteur",
      doneOn: "2026-10-10",
    });
    const mine = (await list()).filter((t) => t.employeeId === noa && /hauteur/i.test(t.title) && !t.cancelled);
    expect(mine.filter((t) => !t.replaced).map((t) => t.id)).toEqual([recent.id]);
  });
});
