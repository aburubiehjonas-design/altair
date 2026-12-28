/** Audit 360°, chantier 06, tour 68 : nouvelles d'une panne et réparations passées (C06-197, C06-198). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { setIssueStatus } from "@/lib/services/compliance/maintenance-etat";
import { addIssueNote, issueNotes, pastRepairs } from "@/lib/services/compliance/maintenance-suivi";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string, autre: string;
const report = async (equipmentId: string, title: string) =>
  (await reportIssue(A.ctx, { equipmentId, title, severity: "genant" }, null)).id;
const texts = async (id: string) => ((await issueNotes(A.ctx, [id])).get(id) ?? []).map((n) => n.text);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("PanneSuivi");
  B = await makeTenant("PanneSuiviVoisin");
  const co = await createCompany(A.ctx, { legalName: "Suivi SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  await addStarterEquipment(A.ctx, est, [
    { name: "Frigo", kind: "refrigerateur", location: "" },
    { name: "Congélateur", kind: "congelateur", location: "" },
  ]);
  const rows = await listEquipment(A.ctx, [est]);
  frigo = rows.find((e) => e.name === "Frigo")!.id;
  autre = rows.find((e) => e.name === "Congélateur")!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("suivi d'une panne", () => {
  it("C06-198 : une nouvelle est lue par l'équipe, la plus récente d'abord, jamais en double", async () => {
    const id = await report(frigo, "Ne refroidit plus");
    expect(await texts(id)).toEqual([]);
    await Promise.all([addIssueNote(A.ctx, id, "Réparateur appelé"), addIssueNote(A.ctx, id, " Réparateur appelé ")]);
    await addIssueNote(A.ctx, id, "Réparateur attendu jeudi à 14 h");
    expect(await texts(id)).toEqual(["Réparateur attendu jeudi à 14 h", "Réparateur appelé"]);
    const staff = { ...A.ctx, role: "staff" as const, establishmentIds: [est] };
    expect((await issueNotes(staff, [id])).get(id)).toHaveLength(2);
    await expect(addIssueNote(staff, id, "Essai de l'équipe")).rejects.toThrow();
    await expect(addIssueNote(B.ctx, id, "Essai du voisin")).rejects.toThrow(/introuvable/);
    expect((await issueNotes(B.ctx, [id])).size).toBe(0);
    await expect(addIssueNote(A.ctx, id, " ")).rejects.toThrow();
    await setIssueStatus(A.ctx, { id, status: "resolu", resolution: "Gaz rechargé" });
    await expect(addIssueNote(A.ctx, id, "Trop tard")).rejects.toThrow(/réparée/);
  });

  it("C06-197 : une panne montre ce qui avait réparé le même équipement, pas un autre", async () => {
    const ailleurs = await report(autre, "Givre");
    await setIssueStatus(A.ctx, { id: ailleurs, status: "resolu", resolution: "Dégivré" });
    const id = await report(frigo, "Ne refroidit plus, encore");
    const issue = { id, equipmentId: frigo, establishmentId: est };
    expect((await pastRepairs(A.ctx, issue)).map((x) => [x.title, x.resolution])).toEqual([
      ["Ne refroidit plus", "Gaz rechargé"],
    ]);
    await expect(pastRepairs(B.ctx, issue)).rejects.toThrow();
  });
});
