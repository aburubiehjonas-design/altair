/** Audit 360°, chantier 06, tours 196 à 198 : congés, travaux et jours de fermeture. Données fictives. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { maintenanceTodos } from "@/lib/services/administratif/administratif-entretien";
import { closedVisitNote } from "@/lib/services/administratif/administratif-fermetures";
import { safetyPoints } from "@/lib/services/administratif/administratif-securite";
import { planEquipmentVisit } from "@/lib/services/compliance/maintenance-passages";
import { addIssueNote } from "@/lib/services/compliance/maintenance-suivi";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { removeClosure, saveClosedWeekdays, saveClosure } from "@/lib/services/haccp/haccp-now";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { dayWords } from "@/lib/maintenance/passage";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
const T = todayParis();
const day = (n: number) => todayParis(new Date(Date.parse(`${T}T12:00:00Z`) + n * 86_400_000));
const fr = (d: string) => d.split("-").reverse().join("/");
let A: Awaited<ReturnType<typeof makeTenant>>, est: { id: string; name: string }, frigo: string, panne: string;
const fermes = async (today = T) =>
  (await maintenanceTodos(A.ctx, est, { multi: false, today })).filter((t) => t.key.startsWith("entretien-fermes"));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fermetures");
  const co = await createCompany(A.ctx, { legalName: "Fermetures SAS" });
  est = {
    id: (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id,
    name: "Bistrot Fictif",
  };
  frigo = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est.id,
      name: "Frigo Fictif",
      kind: "refrigerateur",
      location: "",
      tempTracked: false,
    })
  ).id;
  panne = (await reportIssue(A.ctx, { equipmentId: frigo, title: "Joint abîmé", severity: "genant" }, null)).id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-396 : le rendez-vous noté un jour de fermeture le dit tout de suite", async () => {
  await saveClosure(A.ctx, est.id, { from: day(10), to: day(20), label: "Congés" });
  const note = (d: string, ctx = A.ctx) => closedVisitNote(ctx, "equipment", frigo, d);
  expect(await note(day(12))).toContain("prévoyez quelqu'un pour ouvrir");
  expect(await closedVisitNote(A.ctx, "maintenance_issue", panne, day(20))).toContain("fermé ce jour-là");
  expect(await note(day(9))).toBe("");
  // Repos hebdomadaire : même avertissement.
  await saveClosedWeekdays(A.ctx, est.id, [(new Date(`${day(9)}T12:00:00Z`).getUTCDay() + 6) % 7]);
  expect(await note(day(9))).toContain("fermé ce jour-là");
  await saveClosedWeekdays(A.ctx, est.id, []);
  const B = await makeTenant("Voisins");
  expect(await note(day(12), B.ctx)).toBe("");
});

it("C06-397 : le passage pendant les congés est rappelé une semaine avant, pas la veille", async () => {
  await planEquipmentVisit(A.ctx, frigo, day(15));
  expect(await fermes()).toEqual([]);
  const [t] = await fermes(day(3));
  expect(t).toMatchObject({
    title: "Dépanneur attendu pendant votre fermeture : Frigo Fictif",
    detail: `${dayWords(day(15))}, entretien : prévoyez quelqu'un pour ouvrir`,
  });
  await addIssueNote(A.ctx, panne, "", undefined, day(16));
  expect((await fermes(day(3)))[0]!.title).toBe("2 passages de dépanneur pendant votre fermeture");
  // La veille, le rappel habituel prend le relais et dit que c'est fermé.
  const eve = await maintenanceTodos(A.ctx, est, { multi: false, today: day(14) });
  expect(eve.find((x) => x.key.startsWith("entretien-passages"))!.detail).toBe("demain, entretien, restaurant fermé");
  await removeClosure(A.ctx, est.id, day(10));
  expect(await fermes(day(3))).toEqual([]);
});

it("C06-398 : des travaux finis se notent au registre, des congés non", async () => {
  const travaux = async (today = T) =>
    (await safetyPoints(A.ctx, est.id, { rh: false, today })).filter((p) => p.key === "travaux");
  await saveClosure(A.ctx, est.id, { from: day(-40), to: day(-35), label: "Congés d'été" });
  expect(await travaux()).toEqual([]);
  await saveClosure(A.ctx, est.id, { from: day(-12), to: day(-3), label: "Rénovation de la cuisine" });
  expect(await travaux(day(-3))).toEqual([]);
  expect((await travaux())[0]).toMatchObject({
    label: "Travaux terminés : à noter au registre",
    detail: `fermeture du ${fr(day(-12))} au ${fr(day(-3))}`,
    href: `/administratif/securite?e=${est.id}&noter=travaux#noter`,
  });
  expect(await travaux(day(70))).toEqual([]);
  await addRegisterEntry(
    A.ctx,
    { establishmentId: est.id, kind: "controle", topic: "travaux", title: "Cuisine refaite", performedOn: day(-4) },
    T,
  );
  expect(await travaux()).toEqual([]);
});
