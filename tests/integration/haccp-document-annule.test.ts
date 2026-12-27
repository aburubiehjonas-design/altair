import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { todayParis } from "@/lib/web/scope";
import {
  addLabDocuments,
  cancelLabVisit,
  MAX_LAB_DOCS,
  recordLabVisit,
  saveLabContract,
} from "@/lib/services/haccp/lab-sampling";
import { addPestDocuments, cancelVisit, recordVisit } from "@/lib/services/haccp/pest-control";
import { makeTenant, resetTestDatabase } from "./helpers";

// Appli HACCP, tour 143 : un fichier joint pendant qu'un collègue annule le passage.
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Document annule");
  const co = await createCompany(A.ctx, { legalName: "Documents SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
});
afterAll(async () => {
  await pool.end();
});

async function pendant(annule: (tx: DB) => Promise<unknown>, joint: () => Promise<unknown>) {
  let suite: Promise<string> = Promise.resolve("");
  await db.transaction(async (tx) => {
    await annule(tx as unknown as DB);
    suite = joint().then(
      () => "enregistré",
      (e: Error) => e.message,
    );
    await new Promise((r) => setTimeout(r, 400));
  });
  return suite;
}

describe("fichier joint à un passage que l'on annule au même moment", () => {
  it("laboratoire : la personne est prévenue, rien n'est rangé dans le passage annulé", async () => {
    const v = await recordLabVisit(A.ctx, { establishmentId: est, visitOn: todayParis() });
    const reponse = await pendant(
      (tx) => cancelLabVisit(A.ctx, v.id, "Saisi deux fois", tx),
      () => addLabDocuments(A.ctx, "rapport", v.id, [{ bytes: jpeg }]),
    );
    expect(reponse).toMatch(/vient d'annuler ce passage/);
    const D = schema.labDocuments;
    expect(await db.select({ id: D.id }).from(D).where(eq(D.visitId, v.id))).toHaveLength(0);
  });

  it("nuisibles : même protection pour le bon de passage", async () => {
    const { visit } = await recordVisit(A.ctx, { establishmentId: est, visitOn: todayParis(), kind: "contrat" });
    const reponse = await pendant(
      (tx) => cancelVisit(A.ctx, visit.id, "Saisi deux fois", tx),
      () => addPestDocuments(A.ctx, "bon_passage", visit.id, [{ bytes: jpeg }]),
    );
    expect(reponse).toMatch(/vient d'annuler ce passage/);
    const D = schema.pestControlDocuments;
    expect(await db.select({ id: D.id }).from(D).where(eq(D.visitId, visit.id))).toHaveLength(0);
  });

  it("deux envois à la fois sur un contrat ne dépassent pas le nombre de fichiers permis", async () => {
    const c = await saveLabContract(A.ctx, null, { establishmentId: est, providerName: "Labo" });
    const lot = Array.from({ length: MAX_LAB_DOCS - 5 }, () => ({ bytes: jpeg }));
    const r = await Promise.allSettled([1, 2].map(() => addLabDocuments(A.ctx, "contrat", c.id, lot)));
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
  });
});
