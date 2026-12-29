/** Audit 360°, chantier 06, tours 199 à 201 : une personne clé de la sécurité s'en va. Données fictives. */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addSafetyTraining } from "@/lib/services/administratif/administratif-formations";
import { goneIn, orphanActions } from "@/lib/services/administratif/administratif-partis";
import { runSafetyReminders, safetyPoints } from "@/lib/services/administratif/administratif-securite";
import { saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { fireInstructions, savePosting } from "@/lib/services/compliance/compliance-postings";
import { createEmployee } from "@/lib/services/team/team";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
const T = todayParis();
const day = (n: number) => todayParis(new Date(Date.now() + n * 86_400_000));
const C = schema.employeeContracts;
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A;
let est: string, sacha: string, noa: string;

const person = async (ctx: typeof A.ctx, establishmentId: string, firstName: string, lastName: string) =>
  (await createEmployee(ctx, { establishmentId, team: "Cuisine", firstName, birthName: lastName, lastName })).id;
/** Un seul contrat par personne : le sien prend fin au jour donné, ou court toujours. */
const contract = async (employeeId: string, endDate: string | null) => {
  await db.delete(C).where(eq(C.employeeId, employeeId));
  await db.insert(C).values({
    organizationId: A.ctx.organizationId,
    employeeId,
    kind: endDate ? "cdd" : "cdi",
    startDate: day(-400),
    endDate,
    position: "Cuisine",
    createdBy: A.ctx.userId,
  });
};
const point = async (key: string, rh = true) =>
  (await safetyPoints(A.ctx, est, { rh, today: T })).find((p) => p.key === key) ?? null;
const gone = async (text: string) => (await goneIn(A.ctx.organizationId, est, [text], T, db)).get(text) ?? null;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Départs");
  B = await makeTenant("Voisins");
  const co = await createCompany(A.ctx, { legalName: "Départs SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  sacha = await person(A.ctx, est, "Sacha", "Fictif-Léger");
  noa = await person(A.ctx, est, "Noa", "Exemple");
});
beforeEach(async () => {
  await contract(sacha, null);
  await contract(noa, null);
});
afterAll(async () => {
  await pool.end();
});

it("reconnaît un nom sans accent ni ordre, jamais un poste ni un doute", async () => {
  expect(await gone("Sacha Fictif-Léger")).toBeNull();
  await contract(sacha, day(-3));
  for (const t of ["SACHA FICTIF LEGER", "Fictif-Léger Sacha, puis le second", "Sacha"])
    expect(await gone(t)).toBe("Sacha Fictif-Léger");
  for (const t of ["Chef de cuisine", "Noa Exemple", "Sachant tout", "Demander à Sacha en salle"])
    expect(await gone(t)).toBeNull();
  // Départ à venir : la personne est encore là.
  await contract(sacha, day(5));
  expect(await gone("Sacha Fictif-Léger")).toBeNull();
  // Le nom d'une personne d'un autre client ne dit rien.
  expect((await goneIn(B.ctx.organizationId, est, ["Sacha Fictif-Léger"], T, db)).size).toBe(0);
});

it("un homonyme encore dans l'équipe suffit à ne rien signaler", async () => {
  await contract(sacha, day(-3));
  const [{ id: twin }] = (await db
    .insert(schema.employees)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      team: "Cuisine",
      registryNumber: 999,
      firstName: "Sacha",
      birthName: "Autre",
      lastName: "Fictif-Léger",
    })
    .returning({ id: schema.employees.id })) as [{ id: string }];
  await contract(twin, null);
  expect([await gone("Sacha Fictif-Léger"), await gone("Sacha")]).toEqual([null, null]);
  await db.delete(C).where(eq(C.employeeId, twin));
  await db.delete(schema.employees).where(eq(schema.employees.id, twin));
});

it("C06-399 : les consignes d'incendie confiées à une personne partie sont à revoir", async () => {
  const save = (evacuation: string) =>
    savePosting(A.ctx, { establishmentId: est, code: "incendie", values: { evacuation, alerte: "Noa Exemple" } });
  await save("Sacha Fictif-Léger");
  const line = async () => (await fireInstructions(A.ctx, est)).lines.map((l) => l.gone);
  expect([await point("consignes-depart"), await line()]).toEqual([null, [null, null, null, null, null]]);
  await contract(sacha, day(-3));
  expect(await line()).toEqual([null, "Sacha Fictif-Léger", null, null, null]);
  const p = await point("consignes-depart");
  expect(p).toMatchObject({ detail: "Dirige l'évacuation", late: false });
  expect(JSON.stringify(p)).not.toContain("Sacha");
  // La cloche aussi, même si cette affiche est la seule chose écrite dans ce restaurant.
  expect(await runSafetyReminders(new Date(`${T}T09:00:00Z`), 10, db)).toBe(1);
  await save("Responsable de salle");
  expect(await point("consignes-depart")).toBeNull();
});

it("C06-400 : une action de prévention sans responsable présent est signalée jusqu'à ce qu'elle change", async () => {
  const unit = await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Plonge" });
  const risk = (more: Record<string, unknown>) => ({
    unitId: unit.id,
    hazard: "chute",
    situation: "Sol mouillé",
    plannedAction: "Poser un tapis",
    ...more,
  });
  const { id } = await saveDuerpRisk(A.ctx, risk({ actionOwner: "Sacha Fictif-Léger" }) as never);
  expect(await point("duerp-responsable")).toBeNull();
  await contract(sacha, day(-3));
  expect(await orphanActions(A.ctx.organizationId, est, T, db)).toEqual([
    { id, action: "Poser un tapis", owner: "Sacha Fictif-Léger" },
  ]);
  const p = await point("duerp-responsable");
  expect(p).toMatchObject({ detail: "Poser un tapis" });
  expect(JSON.stringify(p)).not.toContain("Sacha");
  expect(await point("duerp-responsable", false)).toBeNull();
  await db.update(schema.duerpRisks).set({ actionStatus: "faite" }).where(eq(schema.duerpRisks.id, id));
  expect(await point("duerp-responsable")).toBeNull();
});

it("C06-401 : le départ du dernier secouriste se dit, et se tait dès qu'un autre est formé", async () => {
  const sst = (employeeId: string) =>
    addSafetyTraining(A.ctx, { establishmentId: est, employeeId, category: "sst", doneOn: day(-100) }, T);
  expect(await point("secouriste")).toBeNull();
  await sst(sacha);
  expect(await point("secouriste")).toBeNull();
  await contract(sacha, day(-3));
  expect((await point("secouriste"))?.detail).toBe(`dernier départ le ${day(-3).split("-").reverse().join("/")}`);
  // Trois mois après, le restaurant a choisi : plus de rappel.
  await contract(sacha, day(-95));
  expect(await point("secouriste")).toBeNull();
  await contract(sacha, day(-3));
  await sst(noa);
  expect(await point("secouriste")).toBeNull();
});
