/** Audit 360°, chantier 06, tours 117 à 119 : facture redatée dans Pennylane, remise déjà rendue, promesse de rattachement. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  addSafetyTraining,
  alreadyTrained,
  setSafetyTrainingCancelled,
} from "@/lib/services/administratif/administratif-formations";
import {
  addAccident,
  cancelAccident,
  restoreAccident,
  sameAccident,
} from "@/lib/services/administratif/administratif-registre-accidents";
import {
  addSafetyDevice,
  alreadyPlaced,
  archiveSafetyDevice,
  restoreSafetyDevice,
} from "@/lib/services/administratif/administratif-registre-equipements";
import { correctGear, markGearReturned } from "@/lib/services/administratif/administratif-rendus";
import { workGear } from "@/lib/services/administratif/administratif-remises";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { maintenanceCostReport } from "@/lib/services/compliance/maintenance-couts";
import { addQuote, decideQuote } from "@/lib/services/compliance/maintenance-devis";
import { attachInvoice, autoLinkInvoices } from "@/lib/services/compliance/maintenance-factures";
import { issueRepairs } from "@/lib/services/compliance/maintenance-repairs";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-20T10:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, four: string;

const quoted = async (title: string) => {
  const i = await reportIssue(A.ctx, { equipmentId: four, title, severity: "genant" }, null);
  const q = await addQuote(A.ctx, { issueId: i.id, repairer: "Gaz Fictif", amountHt: "300" }, null, NOW);
  return { issueId: i.id, quoteId: q.id };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tours117");
  B = await makeTenant("Tours117Voisin");
  const co = await createCompany(A.ctx, { legalName: "Tours SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  await addStarterEquipment(A.ctx, est, [{ name: "Four mixte", kind: "four", location: "Cuisine" }]);
  four = (await listEquipment(A.ctx, [est]))[0]!.id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-285 : la date et le numéro corrigés dans Pennylane suivent, le coût change de mois", async () => {
  const { issueId } = await quoted("Brûleur éteint");
  const [rec] = await db
    .insert(schema.pennylaneRecords)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      kind: "supplier_invoice",
      externalId: "ext-117",
      amount: "360.00",
      raw: { currency_amount_before_tax: "300.00" },
    })
    .returning({ id: schema.pennylaneRecords.id });
  const read = (v: Partial<typeof schema.pennylaneRecords.$inferInsert>) =>
    db.update(schema.pennylaneRecords).set(v).where(eq(schema.pennylaneRecords.id, rec!.id));
  const active = async () => (await issueRepairs(A.ctx, issueId)).invoices.find((i) => !i.cancelledAt);
  // Pièce lue avant que Pennylane ait fini de la remplir : ni date, ni numéro, ni fournisseur.
  await attachInvoice(A.ctx, { issueId, pennylaneRecordId: rec!.id }, null, NOW);
  expect(await active()).toMatchObject({ invoiceDate: "2026-12-20", invoiceNumber: null, repairer: null });
  await read({ date: "2026-10-05", number: "FA-88", thirdParty: "GAZ FICTIF" });
  await autoLinkInvoices(A.org.id, est, NOW);
  const good = { invoiceDate: "2026-10-05", invoiceNumber: "FA-88", repairer: "GAZ FICTIF", amountHt: "300.0000" };
  expect(await active()).toMatchObject(good);
  const { report } = await maintenanceCostReport(A.ctx, est, 2026, NOW);
  expect([report.months[9]!.totalHt, report.months[11]!.totalHt]).toEqual(["300.00", "0.00"]);
  // Ce qui n'est plus lisible n'efface rien, et une lecture sans changement n'écrit rien au journal.
  await read({ date: null, number: null, thirdParty: null });
  await autoLinkInvoices(A.org.id, est, NOW);
  expect(await active()).toMatchObject(good);
  const said = await db
    .select({ id: schema.auditLog.id })
    .from(schema.auditLog)
    .where(eq(schema.auditLog.action, "maintenance_invoice.update"));
  expect(said).toHaveLength(1);
});

it("C06-286 : une remise déjà rendue ne se corrige pas depuis une page restée ouverte, son retour reste", async () => {
  const employeeId = (
    await createEmployee(A.ctx, { establishmentId: est, team: "salle", firstName: "Lise", birthName: "Fictif" })
  ).id;
  const T = "2026-12-20";
  const o = { employeeId, topic: "tenue", performedOn: "2026-11-02" };
  const g = await addRegisterEntry(A.ctx, { establishmentId: est, kind: "epi", ...o }, T);
  await markGearReturned(A.ctx, g.id, T, T);
  await expect(correctGear(A.ctx, g.id, { ...o, size: "42" }, T)).rejects.toThrow(/noté comme rendu/);
  expect((await workGear(A.ctx, est, T)).map((x) => [x.id, x.returnedOn, x.cancelledAt])).toEqual([[g.id, T, null]]);
  await expect(correctGear(B.ctx, g.id, { ...o, size: "42" }, T)).rejects.toThrow(/introuvable/);
  await expect(correctGear(A.ctx, "pas-un-id", o, T)).rejects.toThrow(/introuvable/);
  await markGearReturned(A.ctx, g.id, null, T);
  const fixed = await correctGear(A.ctx, g.id, { ...o, size: "42" }, T);
  expect(fixed).toMatchObject({ size: "42", cancelledAt: null });
});

it("C06-287 : le rattachement automatique n'est promis que si Pennylane est relié", async () => {
  const { issueId, quoteId } = await quoted("Porte du four");
  expect((await issueRepairs(A.ctx, issueId)).invoicesArrive).toBe(false);
  expect(await decideQuote(A.ctx, { id: quoteId, decision: "valide" }, NOW)).toEqual({ invoiceArrives: false });
  const C = schema.integrationConnections;
  await db.insert(C).values({
    organizationId: A.org.id,
    establishmentId: est,
    provider: "pennylane",
    status: "connected",
    secretEnc: "fictif",
  });
  expect((await issueRepairs(A.ctx, issueId)).invoicesArrive).toBe(true);
  const other = await quoted("Joint du four");
  expect(await decideQuote(A.ctx, { id: other.quoteId, decision: "valide" }, NOW)).toEqual({ invoiceArrives: true });
  await db.update(C).set({ status: "disabled" }).where(eq(C.establishmentId, est));
  expect((await issueRepairs(A.ctx, issueId)).invoicesArrive).toBe(false);
});

it("C06-288 : un 29 février se compare au 28 février de l'année d'avant", async () => {
  const r = await maintenanceCostReport(A.ctx, est, 2028, new Date("2028-02-29T10:00:00Z"));
  expect(r.prevFigure.period).toEqual({ from: "2027-01-01", to: "2027-02-28" });
});

it("C06-289 : une ligne remise alors qu'elle a été notée de nouveau se dit, sans rien refuser", async () => {
  const T = "2026-12-20";
  const employeeId = (
    await createEmployee(A.ctx, { establishmentId: est, team: "cuisine", firstName: "Nour", birthName: "Fictif" })
  ).id;
  const story = { employeeId, occurredOn: "2026-12-10", occurredTime: "11:00", place: "Cuisine" };
  const write = () =>
    addAccident(A.ctx, { establishmentId: est, ...story, circumstances: "Couteau glissé", injury: "Coupure" }, T);
  const first = await write();
  await cancelAccident(A.ctx, first.id, "Saisi par erreur");
  const again = await write();
  expect(await sameAccident(A.ctx, await restoreAccident(A.ctx, first.id))).toBe(again.recordNo);

  const learn = () =>
    addSafetyTraining(A.ctx, { establishmentId: est, employeeId, category: "sst", doneOn: "2026-10-01" }, T);
  const one = await learn();
  await setSafetyTrainingCancelled(A.ctx, one.id, true);
  expect(await setSafetyTrainingCancelled(A.ctx, one.id, false)).toBe(est);
  expect(await alreadyTrained(A.ctx, est, [one])).toEqual([]);
  await setSafetyTrainingCancelled(A.ctx, one.id, true);
  await learn();
  await setSafetyTrainingCancelled(A.ctx, one.id, false);
  expect(await alreadyTrained(A.ctx, est, [one])).toEqual(["Nour Fictif"]);

  const place = () => addSafetyDevice(A.ctx, { establishmentId: est, kind: "extincteur", location: "Bar" });
  const old = await place();
  await archiveSafetyDevice(A.ctx, old.id);
  await place();
  expect(await alreadyPlaced(A.ctx, [await restoreSafetyDevice(A.ctx, old.id)])).toEqual(["Bar"]);
});
