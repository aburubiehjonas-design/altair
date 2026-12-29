/** Audit 360°, chantier 06, tours 211 à 213 : une personne change de restaurant dans le même compte. Données fictives. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { safetyArrivals } from "@/lib/services/administratif/administratif-arrivees";
import { addSafetyTraining } from "@/lib/services/administratif/administratif-formations";
import { orphanActions } from "@/lib/services/administratif/administratif-partis";
import { runSafetyReminders, safetyPoints } from "@/lib/services/administratif/administratif-securite";
import { saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { fireInstructions, savePosting } from "@/lib/services/compliance/compliance-postings";
import { moveEmployee } from "@/lib/services/team/employee-move";
import { createEmployee } from "@/lib/services/team/team";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
const T = todayParis();
const day = (n: number) => todayParis(new Date(Date.now() + n * 86_400_000));
const E = schema.employees;
let A: Awaited<ReturnType<typeof makeTenant>>, quai: string, gare: string, noa: string;

const hire = async (firstName: string, establishmentId: string) => {
  const { id } = await createEmployee(A.ctx, {
    establishmentId,
    team: "Cuisine",
    firstName,
    birthName: "Fictif",
    lastName: "Fictif",
  });
  await db.insert(schema.employeeContracts).values({
    organizationId: A.ctx.organizationId,
    employeeId: id,
    kind: "cdi",
    startDate: day(-400),
    position: "Cuisine",
    createdBy: A.ctx.userId,
  });
  return id;
};
const move = (id: string, from: string, to: string) =>
  db.transaction(async (tx) => {
    await tx.update(E).set({ establishmentId: to }).where(eq(E.id, id));
    await moveEmployee(tx, A.ctx, { id, userId: null, establishmentId: from }, to, T);
  });
const point = async (est: string, key: string) =>
  (await safetyPoints(A.ctx, est, { rh: true, today: T })).find((p) => p.key === key) ?? null;
const train = (establishmentId: string, employeeId: string, category: "sst" | "accueil", doneOn: string) =>
  addSafetyTraining(A.ctx, { establishmentId, employeeId, category, doneOn }, T);
const shift = (establishmentId: string, employeeId: string, date: string) =>
  db.insert(schema.shifts).values({
    organizationId: A.ctx.organizationId,
    establishmentId,
    employeeId,
    team: "Cuisine",
    date,
    startTime: "10:00",
    endTime: "15:00",
    createdBy: A.ctx.userId,
  } as never);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Mutation");
  const co = await createCompany(A.ctx, { legalName: "Mutation SAS" });
  const place = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  quai = await place("Bistrot du Quai");
  gare = await place("Bistrot de la Gare");
  noa = await hire("Noa", quai);
  await hire("Lou", gare);
  await train(quai, noa, "sst", day(-100));
});
afterAll(async () => {
  await pool.end();
});

it("C06-412 : le dernier secouriste muté ailleurs se dit dans le restaurant qu'il quitte, cloche comprise", async () => {
  expect(await point(quai, "secouriste")).toBeNull();
  await move(noa, quai, gare);
  const p = await point(quai, "secouriste");
  expect(p?.detail).toBe(`dernier départ le ${T.split("-").reverse().join("/")}`);
  expect(JSON.stringify(p)).not.toContain("Noa");
  expect(await point(gare, "secouriste")).toBeNull();
  // Rien d'autre n'est écrit dans ce restaurant : la cloche le regarde quand même.
  await runSafetyReminders(new Date(`${T}T09:00:00Z`), 10, db);
  const N = schema.notifications;
  const told = await db
    .select({ title: N.title })
    .from(N)
    .where(and(eq(N.kind, "securite_a_jour"), like(N.body, "%secouriste à jour%")));
  expect(told.map((n) => n.title.split(" :")[0])).toEqual(["Bistrot du Quai"]);
});

it("C06-411 : l'affiche d'incendie et les actions d'un restaurant ne comptent plus sur une personne mutée ailleurs", async () => {
  const save = (establishmentId: string) =>
    savePosting(A.ctx, {
      establishmentId,
      code: "incendie",
      values: { evacuation: "Noa Fictif", alerte: "Lou Fictif" },
    });
  await save(quai);
  await save(gare);
  // Lou n'a jamais travaillé au Quai : une personne du compte peut y être citée exprès.
  expect((await fireInstructions(A.ctx, quai)).lines.map((l) => l.gone)).toEqual([
    null,
    "Noa Fictif",
    null,
    null,
    null,
  ]);
  expect(await point(quai, "consignes-depart")).toMatchObject({ detail: "Dirige l'évacuation" });
  expect(await point(gare, "consignes-depart")).toBeNull();
  const unit = await saveDuerpUnit(A.ctx, { establishmentId: quai, name: "Plonge" });
  await saveDuerpRisk(A.ctx, {
    unitId: unit.id,
    hazard: "chute",
    situation: "Sol mouillé",
    plannedAction: "Poser un tapis",
    actionOwner: "Noa Fictif",
  } as never);
  expect(await orphanActions(A.ctx.organizationId, quai, T, db)).toHaveLength(1);
  // Encore prévu ici au planning : la personne n'est pas partie.
  await shift(quai, noa, day(3));
  expect(await point(quai, "consignes-depart")).toBeNull();
  expect(await orphanActions(A.ctx.organizationId, quai, T, db)).toEqual([]);
  await db.delete(schema.shifts).where(eq(schema.shifts.employeeId, noa));
});

it("C06-413 : la personne mutée est à former aux lieux, même déjà formée ailleurs", async () => {
  const list = async (est: string) => (await safetyArrivals(A.ctx.organizationId, est, T, db)).untrained;
  expect(await list(gare)).toEqual([{ id: noa, name: "Noa Fictif", on: T, moved: true, from: null }]);
  expect(await point(gare, "arrivee-formation")).not.toBeNull();
  await train(gare, noa, "accueil", T);
  expect(await list(gare)).toEqual([]);
  // Muté puis revenu : il connaît déjà son premier restaurant, et plus rien n'est signalé.
  await move(noa, gare, quai);
  expect(await list(quai)).toEqual([]);
  expect(await point(quai, "consignes-depart")).toBeNull();
  expect(await point(quai, "secouriste")).toBeNull();
  expect(await list(gare)).toEqual([]);
});
