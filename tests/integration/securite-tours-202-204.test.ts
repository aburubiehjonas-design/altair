/** Audit 360°, chantier 06, tours 202 à 204 : le travail change, le document unique est à relire. Données fictives. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { WORKS_TOPIC } from "@/lib/admin/registers";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { safetyPoints } from "@/lib/services/administratif/administratif-securite";
import { duerpReview, getDuerp } from "@/lib/services/compliance/compliance-duerp";
import { saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { publishDuerp } from "@/lib/services/compliance/compliance-duerp-versions";
import { workChangesSince } from "@/lib/services/compliance/duerp-changements";
import { safetyArrivals } from "@/lib/services/administratif/administratif-arrivees";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { createEmployee, updateEmployee } from "@/lib/services/team/team";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
const T = todayParis();
const day = (n: number) => todayParis(new Date(Date.now() + n * 86_400_000));
const fr = (d: string) => d.split("-").reverse().join("/");
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A, est: string;

const point = async () =>
  (await safetyPoints(A.ctx, est, { rh: true, today: T })).find((p) => p.key === "duerp-travail");
const work = async () => (await duerpReview(A.ctx, await getDuerp(A.ctx, est))).work;
/** Version publiée il y a `n` jours : la dernière est vieillie, rien d'autre ne change. */
const publish = async (n: number) => {
  await publishDuerp(A.ctx, est, { note: "Relecture", authorName: "Lou Fictif" });
  const at = new Date(Date.now() - n * 86_400_000);
  await db.execute(
    `alter table duerp_versions disable trigger user; update duerp_versions set published_at = '${at.toISOString()}' where establishment_id = '${est}'; update duerp_units set updated_at = '${at.toISOString()}' where establishment_id = '${est}'; update duerp_risks set updated_at = '${at.toISOString()}' where establishment_id = '${est}'; alter table duerp_versions enable trigger user;`,
  );
};
const hire = async (firstName: string, team: string, startDate: string | null) => {
  const { id } = await createEmployee(A.ctx, {
    establishmentId: est,
    team,
    firstName,
    birthName: "Fictif",
    lastName: "Fictif",
  });
  if (startDate)
    await db.insert(schema.employeeContracts).values({
      organizationId: A.ctx.organizationId,
      employeeId: id,
      kind: "cdi",
      startDate,
      position: team,
      createdBy: A.ctx.userId,
    });
  return id;
};
const machine = (name: string, kind: string, installedOn: string | null) =>
  saveEquipment(A.ctx, null, { establishmentId: est, name, kind: kind as never, tempTracked: false }).then(({ id }) =>
    db.update(schema.equipment).set({ installedOn }).where(eq(schema.equipment.id, id)),
  );

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Travail");
  B = await makeTenant("Voisins");
  const co = await createCompany(A.ctx, { legalName: "Travail SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  const unit = await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Cuisine et plonge" });
  await saveDuerpRisk(A.ctx, {
    unitId: unit.id,
    hazard: "chute",
    situation: "Sol mouillé",
    gravity: 2,
    probability: 2,
  });
  await hire("Sacha", "Cuisine", day(-400));
  await machine("Four ancien", "four", day(-900));
  await publish(100);
});
afterAll(async () => {
  await pool.end();
});

it("C06-402 : des travaux notés après la version demandent de la relire", async () => {
  expect([await point(), await work()]).toEqual([undefined, []]);
  const add = (performedOn: string, title: string) =>
    addRegisterEntry(
      A.ctx,
      { establishmentId: est, kind: "controle", topic: WORKS_TOPIC, title, performedOn } as never,
      T,
    );
  // Avant la version : elle les connaissait.
  await add(day(-120), "Peinture");
  expect(await work()).toEqual([]);
  await add(day(-10), "Cloison déplacée");
  expect(await work()).toEqual([{ what: "travaux", on: day(-10), name: "Cloison déplacée" }]);
  expect(await point()).toMatchObject({
    label: "Document unique (DUERP) à relire, le travail a changé",
    detail: `travaux du ${fr(day(-10))} : Cloison déplacée`,
    late: false,
  });
  // Une autre organisation ne voit rien.
  expect(await workChangesSince(B.ctx.organizationId, est, new Date(0), T, db)).toEqual([]);
  await publish(5);
  expect([await point(), await work()]).toEqual([undefined, []]);
});

it("C06-403 : première personne d'une équipe sans unité de travail", async () => {
  await publish(9);
  // Déjà une unité à ce nom, contrat à venir, ou sans contrat : rien à dire.
  await hire("Noa", "Plonge", day(-5));
  await hire("Lou", "Bar", day(10));
  await hire("Max", "Accueil", null);
  expect(await work()).toEqual([]);
  await hire("Ada", "Livraison", day(-4));
  expect((await point())?.detail).toBe(`nouvelle équipe « Livraison » depuis le ${fr(day(-4))}, sans unité de travail`);
  await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Livraison à vélo" });
  expect(await work()).toEqual([]);
});

it("C06-425 et C06-426 : équipe ouverte avec quelqu'un de la maison, unité au nom trompeur", async () => {
  await publish(9);
  const to = (id: string, firstName: string, team: string) =>
    updateEmployee(A.ctx, id, { establishmentId: est, team, firstName, birthName: "Fictif", lastName: "Fictif" });
  await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Barbecue" });
  const max = await hire("Milo", "Cuisine", day(-300));
  expect(await work()).toEqual([]);
  await to(max, "Milo", "Traiteur");
  expect(await work()).toEqual([{ what: "equipe", on: T, name: "Traiteur" }]);
  // Revenu en cuisine : l'équipe n'existe plus.
  await to(max, "Milo", "Cuisine");
  expect(await work()).toEqual([]);
  // « Barbecue » n'est pas l'unité du bar.
  await hire("Iris", "bar", day(-3));
  expect((await work()).map((w) => w.name)).toEqual(["bar"]);
  // L'équipe existait avant, écrite autrement : la nouvelle personne ne la crée pas.
  await hire("Joe", "Bar", day(-200));
  expect(await work()).toEqual([]);
  // La seule personne de l'équipe « Caisse » passe au bar et une autre la remplace : la caisse n'est pas nouvelle.
  const eve = await hire("Eve", "Caisse", day(-300));
  await hire("Tom", "Caisse", day(-2));
  await to(eve, "Eve", "Bar");
  expect(await work()).toEqual([]);
});

it("C06-404 : machine à risque d'un genre nouveau, avec sa date de mise en service", async () => {
  await publish(9);
  // Même genre qu'avant, froid sans danger, ou date inconnue : rien à dire.
  await machine("Four neuf", "four", day(-5));
  await machine("Frigo bar", "refrigerateur", day(-5));
  await machine("Trancheuse sans date", "autre", null);
  await machine("Balance", "autre", day(-5));
  expect(await work()).toEqual([]);
  await machine("Friteuse double", "friteuse", day(-3));
  expect((await point())?.detail).toBe(`Friteuse double, en service depuis le ${fr(day(-3))}`);
  await machine("Pétrin 20 L", "autre", day(-1));
  expect(await work()).toEqual([{ what: "machine", on: day(-1), name: "Pétrin 20 L" }]);
  await publish(0);
  expect(await work()).toEqual([]);
});

it("C06-427 : « cuisine » et « Cuisine » sont la même équipe pour les équipements", async () => {
  const gear = (employeeId: string) =>
    addRegisterEntry(
      A.ctx,
      { establishmentId: est, kind: "epi", topic: "chaussures", employeeId, performedOn: day(-100) } as never,
      T,
    );
  for (const n of ["Una", "Dos", "Tres"]) await gear(await hire(n, "Four à pain", day(-300)));
  const id = await hire("Nova", "four à pain", day(-3));
  const { unequipped } = await safetyArrivals(A.ctx.organizationId, est, T, db);
  expect(unequipped.map((a) => a.id)).toEqual([id]);
});
