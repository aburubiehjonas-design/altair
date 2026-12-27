import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  addLabDocuments,
  cancelLabVisit,
  labOverview,
  nextLabVisitDue,
  readLabDocument,
  recordLabVisit,
  removeLabDocument,
  saveLabContract,
  setLabResult,
} from "@/lib/services/haccp/lab-sampling";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, staff: AccessContext;
const now = new Date("2026-12-07T10:00:00Z");
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const pdf = new TextEncoder().encode("%PDF-1.4 rapport");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Labo");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Labo SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  staff = { ...A.ctx, role: "staff" };
});
afterAll(async () => {
  await pool.end();
});

describe("prélèvements laboratoire (v0.252)", () => {
  it("contrat, passage, résultat complété ensuite, rapports et contrat joints, retrait masqué et gardé", async () => {
    const c = await saveLabContract(A.ctx, null, {
      establishmentId: est,
      providerName: "Labo Analyses",
      visitsPerYear: "4",
      startsOn: "2026-01-01",
    });
    await expect(saveLabContract(staff, null, { establishmentId: est, providerName: "X" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(saveLabContract(B.ctx, null, { establishmentId: est, providerName: "Intrus" })).rejects.toThrow();
    await expect(recordLabVisit(staff, { establishmentId: est, visitOn: "2026-12-08" }, now)).rejects.toThrow(/futur/);
    // Tour 48 : « 1990 » était enregistré puis n'apparaissait dans aucun registre.
    await expect(recordLabVisit(staff, { establishmentId: est, visitOn: "1990-12-01" }, now)).rejects.toThrow(/année/);
    const v = await recordLabVisit(
      staff,
      {
        establishmentId: est,
        visitOn: "2026-12-01",
        technicianName: "M. Dupont",
        samples: "Blanquette, plan de travail",
      },
      now,
    );
    expect(v.result).toBe("en_attente");
    expect(v.contractId).toBe(c.id);
    await setLabResult(staff, v.id, { result: "non_conforme", resultNote: "Flore totale élevée" });
    await addLabDocuments(staff, "rapport", v.id, [{ bytes: pdf, name: "rapport.pdf" }, { bytes: jpeg }]);
    await addLabDocuments(A.ctx, "contrat", c.id, [{ bytes: pdf, name: "contrat.pdf" }]);
    await expect(addLabDocuments(staff, "contrat", c.id, [{ bytes: pdf }])).rejects.toThrow(PermissionDeniedError);
    await expect(
      addLabDocuments(staff, "rapport", v.id, [{ bytes: new TextEncoder().encode("hello") }]),
    ).rejects.toThrow(/PDF/);
    await expect(addLabDocuments(B.ctx, "rapport", v.id, [{ bytes: jpeg }])).rejects.toThrow();
    let o = await labOverview(A.ctx, est, now);
    expect(o.contract!.documents.map((d) => d.name)).toEqual(["contrat.pdf"]);
    const row = o.visits.find((x) => x.id === v.id)!;
    expect(row.result).toBe("non_conforme");
    expect(row.documents.map((d) => d.mime).sort()).toEqual(["application/pdf", "image/jpeg"]);
    expect(o.nonConform).toBe(1);
    expect(o.nextDue).toBe(nextLabVisitDue("2026-12-01", "2026-01-01", 4));
    const jp = row.documents.find((d) => d.mime === "image/jpeg")!;
    expect((await readLabDocument(A.ctx, jp.id))!.mime).toBe("image/jpeg");
    expect(await readLabDocument(B.ctx, jp.id).catch(() => null)).toBeNull();
    await removeLabDocument(staff, jp.id);
    o = await labOverview(A.ctx, est, now);
    expect(o.visits.find((x) => x.id === v.id)!.documents).toHaveLength(1);
    await expect(db.execute(sql`delete from lab_documents where id = ${jp.id}`)).rejects.toThrow();
    await expect(
      db.execute(sql`update lab_documents set removed_at = null, removed_by = null where id = ${jp.id}`),
    ).rejects.toThrow();
    // Passage : seul le résultat change ; jamais effacé ; annulé = figé.
    await expect(db.execute(sql`update lab_visits set samples = 'x' where id = ${v.id}`)).rejects.toThrow();
    await expect(db.execute(sql`delete from lab_visits where id = ${v.id}`)).rejects.toThrow();
    await expect(cancelLabVisit(staff, v.id, "erreur")).rejects.toThrow(PermissionDeniedError);
    // C01-151 : le commentaire d'un résultat rendu ne se vide plus sans droit ni motif.
    await expect(setLabResult(staff, v.id, { result: "non_conforme", resultNote: "" })).rejects.toThrow(/responsable/);
    await expect(setLabResult(A.ctx, v.id, { result: "non_conforme", resultNote: "" })).rejects.toThrow(/motif/);
    await setLabResult(staff, v.id, { result: "non_conforme", resultNote: "Flore totale élevée" });
    expect((await labOverview(A.ctx, est, now)).visits.find((x) => x.id === v.id)!.resultNote).toBe(
      "Flore totale élevée",
    );
    await cancelLabVisit(A.ctx, v.id, "Doublon");
    await expect(setLabResult(staff, v.id, { result: "conforme" })).rejects.toThrow(/annulé/);
    await expect(addLabDocuments(staff, "rapport", v.id, [{ bytes: jpeg }])).rejects.toThrow(/annulé/);
    await expect(labOverview(B.ctx, est, now)).rejects.toThrow();
  });

  it("C01-348 : un résultat encore attendu n'est jamais annoncé comme rendu", async () => {
    const v = await recordLabVisit(
      staff,
      { establishmentId: est, visitOn: "2026-07-02", samples: "Riz", result: "en_attente" },
      now,
    );
    expect(await setLabResult(staff, v.id, { result: "en_attente" })).toMatchObject({ suite: "inchange" });
    expect(await setLabResult(staff, v.id, { result: "en_attente", resultNote: "Rapport promis lundi" })).toMatchObject(
      { suite: "en_attente" },
    );
    expect(await setLabResult(staff, v.id, { result: "conforme", resultNote: "Rapport promis lundi" })).toMatchObject({
      suite: "rendu",
    });
    // Renvoyé tel quel : aucune seconde ligne au journal.
    expect(await setLabResult(staff, v.id, { result: "conforme", resultNote: "Rapport promis lundi" })).toMatchObject({
      suite: "inchange",
    });
    const lignes = await db.execute(
      sql`select action from audit_log where entity_id = ${v.id} and action like 'lab_visit.result%'`,
    );
    expect(lignes.rows.length).toBe(2);
  });

  it("C01-158 : changer de laboratoire garde l'ancien contrat, consultable et figé", async () => {
    const { contract: old } = await labOverview(A.ctx, est, now);
    const next = await saveLabContract(A.ctx, null, { establishmentId: est, providerName: "Labo Deux" });
    const o = await labOverview(A.ctx, est, now);
    expect(o.contract?.id).toBe(next.id);
    expect(o.formerContracts.map((x) => [x.id, x.documents.length])).toEqual([[old!.id, old!.documents.length]]);
    await expect(
      saveLabContract(A.ctx, old!.id, { establishmentId: est, providerName: "Écran resté ouvert" }),
    ).rejects.toThrow(/remplacé/);
  });

  it("deux analyses non conformes au même motif : deux alertes, chacune datée (C16-209)", async () => {
    const { userId } = await makeTenant("Chef labo");
    await db.insert(schema.memberships).values({ userId, organizationId: A.org.id, role: "director" });
    for (const visitOn of ["2026-11-03", "2026-11-04"])
      await recordLabVisit(
        staff,
        { establishmentId: est, visitOn, samples: "Mousse", result: "non_conforme", resultNote: "Flore élevée" },
        now,
      );
    const rows = await db.execute<{ title: string }>(
      sql`select title from notifications where user_id = ${userId} and kind = 'ecart_ouvert' order by title`,
    );
    expect(rows.rows.map((r) => r.title)).toEqual([
      "Analyse du laboratoire non conforme (prélèvement du 03/11/2026)",
      "Analyse du laboratoire non conforme (prélèvement du 04/11/2026)",
    ]);
  });
});
