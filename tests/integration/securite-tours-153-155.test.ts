/** Audit 360°, chantier 06, tours 153 à 155 : année mal tapée dans le passé, registre d'accidents effacé. Données fictives. */
import { eq } from "drizzle-orm";
import { extractText, getDocumentProxy } from "unpdf";
import { afterAll, beforeAll, expect, it } from "vitest";
import { accidentsKeptFrom } from "@/lib/admin/accidents";
import { db, pool, schema } from "@/lib/db/pool";
import { dueAlready } from "@/lib/format/echeance-loin";
import { oldInvoice, visitMessage } from "@/lib/maintenance/visit";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { accidentsPdf } from "@/lib/services/administratif/administratif-registre-pdf";
import {
  addAccident,
  correctAccident,
  eraseOldAccidents,
} from "@/lib/services/administratif/administratif-registre-accidents";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
const VIEUX = addDays(accidentsKeptFrom(T), -30);
let A: Awaited<ReturnType<typeof makeTenant>>;
let company: string;
const accident = (establishmentId: string, occurredOn: string) => ({
  establishmentId,
  personName: "Zoé Fictive",
  occurredOn,
  occurredTime: "00:00",
  place: "Cuisine",
  circumstances: "Coupure en taillant des légumes",
  injury: "Index gauche",
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tours153");
  company = (await createCompany(A.ctx, { legalName: "Tours SAS" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-359 : un accident de plus de 5 ans est une année mal tapée, il ne s'enregistre pas pour être aussitôt proposé à l'effacement", async () => {
  const est = (await createEstablishment(A.ctx, { companyId: company, name: "Bistrot Date" })).id;
  await expect(addAccident(A.ctx, accident(est, VIEUX), T)).rejects.toThrow(/Vérifiez l'année.*plus de 5 ans/);
  // Le premier jour qui se garde encore passe.
  const row = await addAccident(A.ctx, accident(est, accidentsKeptFrom(T)), T);
  expect(row.recordNo).toBe(1);
  const { establishmentId: _, ...faux } = accident(est, VIEUX);
  await expect(correctAccident(A.ctx, row.id, faux, T)).rejects.toThrow(/Vérifiez l'année/);
  // Ligne déjà ancienne : ses autres champs se corrigent encore.
  await db.update(schema.accidentRecords).set({ occurredOn: VIEUX }).where(eq(schema.accidentRecords.id, row.id));
  expect((await correctAccident(A.ctx, row.id, { ...faux, injury: "Pouce gauche" }, T)).recordNo).toBe(2);
});

it("C06-361 : tous les accidents effacés, le registre imprimé dit combien au lieu d'« aucun enregistré »", async () => {
  const est = (await createEstablishment(A.ctx, { companyId: company, name: "Bistrot Effacé" })).id;
  const texte = async () =>
    (await extractText(await getDocumentProxy(await accidentsPdf(A.ctx, est, T)))).text.join(" ").replace(/\s+/g, " ");
  expect(await texte()).not.toContain("Effacés après");
  const { id } = await addAccident(A.ctx, accident(est, T), T);
  await db.update(schema.accidentRecords).set({ occurredOn: VIEUX }).where(eq(schema.accidentRecords.id, id));
  await eraseOldAccidents(A.ctx, est, T);
  expect(await texte()).toContain("Effacés après 5 ans de conservation : 1 accident");
});

it("C06-360 : une prochaine date déjà passée se dit tout de suite", () => {
  expect(dueAlready([null, T, addDays(T, 30)], T)).toBe("");
  expect(dueAlready(["2017-12-20", "2018-01-01"], T)).toContain("déjà passée (20/12/2017)");
  expect(visitMessage([{ kind: "preventive", nextDueOn: "2017-12-20" }], T)).toMatch(/enregistrée\. Attention.*année/);
  expect(oldInvoice(addDays(T, -300), T)).toBe("");
  expect(oldInvoice("2016-12-20", T)).toContain("compte dans les coûts de 2016");
});
