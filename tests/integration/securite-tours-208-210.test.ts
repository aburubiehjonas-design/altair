/** Audit 360°, chantier 06, tours 208 à 210 : arrivées et longues absences vues par la sécurité. Données fictives. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { firstAidersAway, safetyArrivals } from "@/lib/services/administratif/administratif-arrivees";
import { addSafetyTraining } from "@/lib/services/administratif/administratif-formations";
import { safetyPoints } from "@/lib/services/administratif/administratif-securite";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { createEmployee } from "@/lib/services/team/team";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
const T = todayParis();
const day = (n: number) => todayParis(new Date(Date.now() + n * 86_400_000));
const C = schema.employeeContracts,
  P = schema.planningAbsences;
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A, est: string, old: string;

const contract = (employeeId: string, startDate: string, endDate: string | null = null) =>
  db.insert(C).values({
    organizationId: A.ctx.organizationId,
    employeeId,
    kind: endDate ? "cdd" : "cdi",
    startDate,
    endDate,
    position: "Équipe",
    createdBy: A.ctx.userId,
  });
const hire = async (firstName: string, team: string, start: string) => {
  const { id } = await createEmployee(A.ctx, {
    establishmentId: est,
    team,
    firstName,
    birthName: "Fictif",
    lastName: "Fictif",
  });
  await contract(id, start);
  return id;
};
const point = async (key: string) =>
  (await safetyPoints(A.ctx, est, { rh: true, today: T })).find((p) => p.key === key) ?? null;
const arrivals = () => safetyArrivals(A.ctx.organizationId, est, T, db);
const train = (employeeId: string, category: "accueil" | "sst") =>
  addSafetyTraining(A.ctx, { establishmentId: est, employeeId, category, doneOn: day(-1) }, T);
const shoes = (employeeId: string) =>
  addRegisterEntry(
    A.ctx,
    { establishmentId: est, kind: "epi", topic: "chaussures", employeeId, performedOn: day(-1) } as never,
    T,
  );
const away = (employeeId: string, n: number) =>
  db.insert(P).values(
    Array.from({ length: n }, (_, i) => ({
      organizationId: A.ctx.organizationId,
      employeeId,
      date: day(i),
      kind: "maladie" as const,
      createdBy: A.ctx.userId,
    })),
  );

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Arrivees");
  B = await makeTenant("Voisins");
  const co = await createCompany(A.ctx, { legalName: "Arrivées SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  old = await hire("Ancien", "Cuisine", day(-900));
});
afterAll(async () => {
  await pool.end();
});

it("C06-408 : la formation à la sécurité d'une personne qui arrive est demandée, jusqu'à ce qu'elle soit notée", async () => {
  // CDD renouvelé : ce n'est pas une arrivée.
  const renewed = await hire("Renouvele", "Salle", day(-300));
  await contract(renewed, day(-5));
  const id = await hire("Nouveau", "Salle", day(-3));
  await hire("Futur", "Salle", day(5));
  await hire("Installe", "Salle", day(-61));
  expect((await arrivals()).untrained.map((a) => a.name)).toEqual(["Nouveau Fictif"]);
  // Le restaurant ne tient encore aucune formation ici : la page le montre, l'accueil n'insiste pas.
  expect(await point("arrivee-formation")).toBeNull();
  await train(old, "sst");
  const p = await point("arrivee-formation");
  expect(p?.label).toBe("Formation à la sécurité à noter pour une personne arrivée récemment");
  expect(JSON.stringify(p)).not.toContain("Nouveau");
  await train(id, "accueil");
  expect(await point("arrivee-formation")).toBeNull();
  expect((await safetyArrivals(B.ctx.organizationId, est, T, db)).untrained).toEqual([]);
});

it("C06-409 : le seul secouriste absent deux semaines se dit, sans nom ni motif", async () => {
  expect(await point("secouriste-absent")).toBeNull();
  await away(old, 9);
  expect(await point("secouriste-absent")).toBeNull();
  await db.delete(P).where(eq(P.employeeId, old));
  await away(old, 12);
  const p = await point("secouriste-absent");
  expect(p?.label).toBe("Aucun secouriste présent pendant deux semaines");
  expect(JSON.stringify(p)).not.toMatch(/Ancien|maladie/i);
  expect(await firstAidersAway(B.ctx.organizationId, est, T, db)).toBe(false);
  const shift = (date: string) =>
    db.insert(schema.shifts).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      employeeId: old,
      team: "Cuisine",
      date,
      startTime: "10:00",
      endTime: "15:00",
      createdBy: A.ctx.userId,
    } as never);
  // Créneau resté sur un jour d'absence : toujours absent. Créneau au retour : présent.
  await shift(day(2));
  expect(await point("secouriste-absent")).not.toBeNull();
  await shift(day(13));
  expect(await point("secouriste-absent")).toBeNull();
  await db.delete(schema.shifts).where(eq(schema.shifts.employeeId, old));
  // Un second secouriste présent suffit.
  const other = await hire("Second", "Salle", day(-400));
  await train(other, "sst");
  expect(await point("secouriste-absent")).toBeNull();
});

it("C06-410 : l'équipement déjà remis à l'équipe est demandé pour la personne qui arrive", async () => {
  const mate = await hire("Collegue", "Cuisine", day(-500));
  const id = await hire("Arrivant", "Cuisine", day(-2));
  await shoes(old);
  // Une seule personne équipée ne fait pas une règle.
  expect(await point("arrivee-equipement")).toBeNull();
  await shoes(mate);
  const p = await point("arrivee-equipement");
  expect(p?.label).toBe("Équipement de protection à remettre à une personne arrivée récemment");
  expect(JSON.stringify(p)).not.toContain("Arrivant");
  expect((await arrivals()).unequipped.map((a) => a.id)).toEqual([id]);
  await shoes(id);
  expect(await point("arrivee-equipement")).toBeNull();
  // Partie depuis : plus rien à remettre.
  await db
    .delete(schema.registerEntries)
    .where(eq(schema.registerEntries.employeeId, id))
    .catch(() => {});
  await db
    .update(C)
    .set({ endDate: day(-1), kind: "cdd" })
    .where(and(eq(C.employeeId, id)));
  expect((await arrivals()).unequipped).toEqual([]);
});
