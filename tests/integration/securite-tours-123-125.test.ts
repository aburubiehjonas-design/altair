/** Audit 360°, chantier 06, tours 123 à 125 : ligne des locaux, gravité corrigée, feuille de remise. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import type { AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { PREMISES, PREMISES_NAME } from "@/lib/maintenance/rules";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  addAccident,
  correctAccident,
  sameAccident,
} from "@/lib/services/administratif/administratif-registre-accidents";
import { workGearPdf } from "@/lib/services/administratif/administratif-remises";
import { correctIssue, reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { addRegisterEntry, alreadyThatDay } from "@/lib/services/compliance/registers";
import { correctRegisterEntry } from "@/lib/services/compliance/registers-corrections";
import { saveEquipment, setEquipmentArchived } from "@/lib/services/haccp/haccp-materiel";
import { createEmployee } from "@/lib/services/team/team";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
const E = schema.equipment,
  N = schema.notifications;
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, oven: string;
/** Un membre de l'équipe signale, la direction reçoit l'alerte. */
let staff: AccessContext;
const premises = () =>
  db
    .select()
    .from(E)
    .where(and(eq(E.establishmentId, est), eq(E.name, PREMISES_NAME)));
const unread = async (issue: string) =>
  (
    await db
      .select({ title: N.title })
      .from(N)
      .where(and(eq(N.userId, A.ctx.userId), eq(N.href, `/maintenance/pannes/${issue}`), isNull(N.readAt)))
  ).map((n) => n.title);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tours123");
  const co = await createCompany(A.ctx, { legalName: "Tours SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  oven = (
    await saveEquipment(A.ctx, null, { establishmentId: est, name: "Four fictif", kind: "autre", tempTracked: false })
  ).id;
  const [u] = await db
    .insert(schema.users)
    .values({ email: "commis@tours123.test", displayName: "Commis Fictif", passwordHash: "x" })
    .returning();
  await db.insert(schema.memberships).values({ organizationId: A.ctx.organizationId, userId: u!.id, role: "staff" });
  staff = { ...A.ctx, userId: u!.id, role: "staff" };
});
afterAll(async () => {
  await pool.end();
});

it("C06-296 : la ligne des locaux garde son nom, le reste de sa fiche s'écrit", async () => {
  await reportIssue(
    A.ctx,
    { equipmentId: PREMISES, establishmentId: est, title: "Porte cassée", severity: "genant" },
    null,
  );
  const [row] = await premises();
  await expect(saveEquipmentDetails(A.ctx, row!.id, { name: "Bâtiment", location: "" })).rejects.toThrow(
    /garde son nom/,
  );
  const same = { establishmentId: est, tempTracked: false } as const;
  await expect(saveEquipment(A.ctx, row!.id, { ...same, name: "Bâtiment", kind: "autre" })).rejects.toThrow(
    /garde son nom/,
  );
  await expect(saveEquipment(A.ctx, row!.id, { ...same, name: PREMISES_NAME, kind: "four" })).rejects.toThrow(
    /son type/,
  );
  await saveEquipmentDetails(A.ctx, row!.id, { servicePartner: "Plombier Fictif" });
  expect((await premises()).map((x) => x.servicePartner)).toEqual(["Plombier Fictif"]);
  // Un autre équipement se renomme comme avant.
  await saveEquipmentDetails(A.ctx, oven, { name: "Four mixte fictif" });
});

it("C06-297 : retirée puis utile de nouveau, la ligne des locaux revient avec son historique", async () => {
  const [row] = await premises();
  await setEquipmentArchived(A.ctx, row!.id, true);
  await reportIssue(
    A.ctx,
    { equipmentId: PREMISES, establishmentId: est, title: "Ampoule grillée", severity: "mineur" },
    null,
  );
  const after = await premises();
  expect(after.map((x) => [x.id, x.archivedAt])).toEqual([[row!.id, null]]);
  const log = await db
    .select({ id: schema.auditLog.id })
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entityId, row!.id), eq(schema.auditLog.action, "equipment.restore")));
  expect(log).toHaveLength(1);
});

it("C06-298 : une panne qui n'est plus bloquante ne reste pas annoncée comme telle", async () => {
  const report = { equipmentId: oven, title: "Ne chauffe plus", severity: "bloquant" as const };
  const { id } = await reportIssue(staff, report, null);
  expect(await unread(id)).toEqual(["Panne bloquante : Four mixte fictif"]);
  await correctIssue(staff, id, { ...report, severity: "mineur" });
  expect(await unread(id)).toEqual(["Petite panne : Four mixte fictif"]);
  // Alerte déjà lue : une panne moins grave ne dérange pas une seconde fois.
  await correctIssue(staff, id, report);
  await db.update(N).set({ readAt: new Date() }).where(eq(N.userId, A.ctx.userId));
  await correctIssue(staff, id, { ...report, severity: "genant" });
  expect(await unread(id)).toEqual([]);
});

it("C06-299 : une quantité laissée vide n'est pas « 1 » sur la feuille à signer", async () => {
  const employeeId = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      firstName: "Zoé",
      lastName: "Fictive",
      birthName: "Fictive",
      team: "cuisine",
    })
  ).id;
  const gear = { establishmentId: est, kind: "epi" as const, employeeId, performedOn: T };
  await addRegisterEntry(A.ctx, { ...gear, topic: "chaussures", quantity: 2 }, T);
  await addRegisterEntry(A.ctx, { ...gear, topic: "gants_coupure" }, T);
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(await workGearPdf(A.ctx, est, T))), {
    mergePages: true,
  });
  expect(text.match(/Donnée\s+manquante/g)).toHaveLength(1);
});

it("C06-301 : une date corrigée qui tombe sur un passage déjà noté se voit", async () => {
  const control = { establishmentId: est, kind: "controle" as const, topic: "gaz", result: "conforme" as const };
  await addRegisterEntry(A.ctx, { ...control, performedOn: addDays(T, -3) }, T);
  const wrong = await addRegisterEntry(A.ctx, { ...control, performedOn: T }, T);
  const fixed = await correctRegisterEntry(A.ctx, wrong.id, { ...control, performedOn: addDays(T, -3) }, T);
  expect(await alreadyThatDay(A.ctx, [fixed])).toHaveLength(1);

  const accident = {
    establishmentId: est,
    personName: "Alix Fictif",
    occurredTime: "00:01",
    place: "Cuisine",
    circumstances: "Coupure au couteau",
    injury: "Doigt",
  };
  const first = await addAccident(A.ctx, { ...accident, occurredOn: addDays(T, -2) }, T);
  const other = await addAccident(A.ctx, { ...accident, occurredOn: addDays(T, -1) }, T);
  const moved = await correctAccident(A.ctx, other.id, { ...accident, occurredOn: addDays(T, -2) }, T);
  expect(await sameAccident(A.ctx, moved)).toBe(first.recordNo);
});
