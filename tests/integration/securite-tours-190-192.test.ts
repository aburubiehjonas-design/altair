/** Audit 360°, chantier 06, tours 190 à 192 : la recherche générale trouve le registre, le document unique et les sociétés. Données fictives. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Permission } from "@/lib/auth/permissions";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { archiveDuerpRisk, saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { cancelIntervention, recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { cancelRegisterEntry } from "@/lib/services/compliance/registers-corrections";
import { globalSearch } from "@/lib/services/core/search";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { createEmployee } from "@/lib/services/team/team";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
const T = todayParis();
const ago = (n: number) => todayParis(new Date(Date.now() - n * 86_400_000));
const fr = (d: string) => d.split("-").reverse().join("/");
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A, est: string;
const avec = (...droits: Permission[]) => ({ ...A.ctx, role: "director" as const, permissions: new Set(droits) });
const find = async (q: string, key: string, ctx = A.ctx) =>
  (await globalSearch(ctx, q, T)).groups.find((g) => g.key === key)?.items ?? [];

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Chercher");
  B = await makeTenant("Voisins");
  const co = await createCompany(A.ctx, { legalName: "Chercher SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-389 : contrôles et exercices du registre, par leur nom ou leur organisme, jamais les remises aux salariés", async () => {
  const add = (performedOn: string, organism: string) =>
    addRegisterEntry(
      A.ctx,
      { establishmentId: est, kind: "controle", topic: "electricite", performedOn, organism, result: "conforme" },
      T,
    );
  await add(ago(400), "Bureau Zinnia");
  const last = await add(ago(20), "Bureau Zinnia");
  await addRegisterEntry(
    A.ctx,
    { establishmentId: est, kind: "exercice_incendie", topic: "evacuation", performedOn: ago(5), participants: "6" },
    T,
  );
  const employeeId = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Lou",
      birthName: "Fictif",
      lastName: "Fictif",
    })
  ).id;
  await addRegisterEntry(
    A.ctx,
    { establishmentId: est, kind: "epi", topic: "chaussures", performedOn: ago(5), employeeId, quantity: "1" },
    T,
  );
  const found = await find("zinnia", "registre");
  expect(found).toHaveLength(2);
  expect(found[0]).toMatchObject({
    title: "Vérification des installations électriques",
    detail: `le ${fr(ago(20))} · Bureau Zinnia · Conforme`,
    href: `/administratif/securite?e=${est}#historique`,
  });
  expect(await find("exercice evacuation", "registre")).toHaveLength(1);
  expect(await find("chaussures", "registre")).toEqual([]);
  await cancelRegisterEntry(A.ctx, last.id, "Saisi par erreur");
  expect(await find("zinnia", "registre")).toHaveLength(1);
  expect(await find("zinnia", "registre", avec("maintenance.view"))).toEqual([]);
  expect(await find("zinnia", "registre", B.ctx)).toEqual([]);
});

it("C06-390 : un risque du document unique, par la situation ou le danger", async () => {
  const unit = await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Plonge" });
  const risk = await saveDuerpRisk(A.ctx, { unitId: unit.id, hazard: "chute", situation: "Caillebotis mouillé" });
  const [x] = await find("caillebotis", "duerp");
  expect(x).toMatchObject({ detail: "Plonge", href: `/rh/duerp?e=${est}#unite-${unit.id}` });
  expect(x!.title).toContain("Caillebotis mouillé");
  expect(await find("chutes", "duerp")).toHaveLength(1);
  expect(await find("caillebotis", "duerp", avec("team.view"))).toEqual([]);
  expect(await find("caillebotis", "duerp", B.ctx)).toEqual([]);
  await archiveDuerpRisk(A.ctx, risk.id);
  expect(await find("caillebotis", "duerp")).toEqual([]);
});

it("C06-391 : le nom d'une société ouvre les équipements qu'elle suit et les pannes qu'elle a réparées", async () => {
  await addStarterEquipment(A.ctx, est, [
    { name: "Four mixte", kind: "four", location: "" },
    { name: "Hotte", kind: "hotte", location: "" },
  ]);
  const rows = await listEquipment(A.ctx, [est]);
  const four = rows.find((e) => e.name === "Four mixte")!.id,
    hotte = rows.find((e) => e.name === "Hotte")!.id;
  await saveEquipmentDetails(A.ctx, four, { servicePartner: "Dahlia Froid" });
  const issue = await reportIssue(A.ctx, { equipmentId: hotte, title: "Bruit", severity: "genant" }, null);
  const visit = await recordIntervention(A.ctx, {
    equipmentId: hotte,
    issueId: issue.id,
    performedOn: T,
    kind: "curative",
    provider: "Dahlia Froid",
    description: "Courroie",
  });
  const names = async (ctx = A.ctx) => (await find("dahlia", "haccp", ctx)).map((e) => e.title);
  expect(await names()).toEqual(["Four mixte", "Hotte"]);
  expect((await find("dahlia", "haccp"))[0]!.detail).toContain("suivi par Dahlia Froid");
  expect((await find("dahlia", "pannes")).map((p) => p.id)).toEqual([issue.id]);
  expect(await names(avec("haccp.view"))).toEqual([]);
  expect(await names(B.ctx)).toEqual([]);
  await cancelIntervention(A.ctx, visit.id, "Saisie par erreur");
  expect(await names()).toEqual(["Four mixte"]);
  expect(await find("dahlia", "pannes")).toEqual([]);
});
