import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { addDocument, getDocument, listDocuments, readDocumentFile, renewDocument, setDocumentArchived, updateDocument } from "@/lib/services/business-docs";
import { listAlerts } from "@/lib/services/alerts";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-28";
const PDF = new TextEncoder().encode("%PDF-1.4\n% document de test\n");
const base = { category: "controle", title: "Contrôle des extincteurs", party: "Société de contrôle (test)", expiresOn: "2026-12-10" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Docs");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
});
afterAll(async () => { await pool.end(); });

describe("documents et échéances", () => {
  it("ajout avec fichier contrôlé, rappel par défaut de la catégorie, droits", async () => {
    const id = await addDocument(A.ctx, { ...base, establishmentId: est }, { fileName: "extincteurs.pdf", bytes: PDF });
    const d = await getDocument(A.ctx, id, TODAY);
    expect(d).toMatchObject({ reminderDays: 30, mime: "application/pdf", due: { state: "soon", days: 12 } });
    expect(d.sha256).toHaveLength(64);
    expect((await readDocumentFile(A.ctx, id)).fileName).toBe("extincteurs.pdf");
    await expect(addDocument(A.ctx, { ...base, establishmentId: est }, { fileName: "x.exe", bytes: new Uint8Array([0x4d, 0x5a, 0, 0]) })).rejects.toThrow(/Format/);
    await expect(addDocument({ ...A.ctx, role: "chef" }, { ...base, establishmentId: est }, null)).rejects.toThrow(PermissionDeniedError);
    await expect(addDocument(B.ctx, { ...base, establishmentId: est }, null)).rejects.toThrow(PermissionDeniedError);
    await expect(getDocument(B.ctx, id, TODAY)).rejects.toThrow(/introuvable/);
    await expect(addDocument(A.ctx, { ...base, establishmentId: est, issuedOn: "2027-01-01" }, null)).rejects.toThrow(/précède/);
  });

  it("alertes : échéance dépassée en rouge, proche en orange ; archivage les retire", async () => {
    const late = await addDocument(A.ctx, { establishmentId: est, category: "assurance", title: "Assurance multirisque", expiresOn: "2026-11-01", annualCost: "2 400,00" }, null);
    await addDocument(A.ctx, { establishmentId: est, category: "bail", title: "Bail commercial", expiresOn: "2030-06-30" }, null);
    const alerts = (await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.kind === "document");
    expect(alerts.map((a) => [a.title, a.severity])).toEqual([["Assurance multirisque : échue depuis 27 jours", "danger"], ["Contrôle des extincteurs : échéance dans 12 jours", "warning"]]);
    const list = await listDocuments(A.ctx, { selection: est }, TODAY);
    expect(list.counts).toEqual({ expired: 1, soon: 1, total: 3 });
    await setDocumentArchived(A.ctx, late, true);
    expect((await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.kind === "document")).toHaveLength(1);
    expect((await listDocuments(A.ctx, { selection: est, archived: true }, TODAY)).rows.map((r) => r.title)).toEqual(["Assurance multirisque"]);
    await setDocumentArchived(A.ctx, late, false);
    expect((await listDocuments({ ...A.ctx, role: "viewer" }, { selection: est, category: "assurance" }, TODAY)).rows).toHaveLength(1);
  });

  it("renouvellement : nouvelle version, ancienne archivée et liée ; modification", async () => {
    const [ext] = (await listDocuments(A.ctx, { selection: est, category: "controle" }, TODAY)).rows;
    await expect(renewDocument(A.ctx, ext!.id, { expiresOn: "2026-12-01" }, null)).rejects.toThrow(/après/);
    const next = await renewDocument(A.ctx, ext!.id, { issuedOn: TODAY, expiresOn: "2027-12-10" }, { fileName: "extincteurs-2027.pdf", bytes: PDF });
    const n = await getDocument(A.ctx, next, TODAY);
    expect(n).toMatchObject({ title: "Contrôle des extincteurs", expiresOn: "2027-12-10", due: { state: "ok" } });
    expect(n.previous.map((p) => p.expiresOn)).toEqual(["2026-12-10"]);
    await expect(renewDocument(A.ctx, ext!.id, { expiresOn: "2028-01-01" }, null)).rejects.toThrow(/déjà/);
    await expect(setDocumentArchived(A.ctx, ext!.id, false)).rejects.toThrow(/remplacé/);
    await updateDocument(A.ctx, next, { establishmentId: est, category: "controle", title: "Extincteurs (contrôle annuel)", expiresOn: "2027-12-10", reminderDays: 45 }, null);
    const u = await getDocument(A.ctx, next, TODAY);
    expect(u).toMatchObject({ title: "Extincteurs (contrôle annuel)", reminderDays: 45, fileName: "extincteurs-2027.pdf" });
  });
  it("renouvellement concurrent : le second est refusé, une seule version active", async () => {
    const id = await addDocument(A.ctx, { establishmentId: est, category: "assurance", title: "Assurance RC (course)", expiresOn: "2026-12-31" }, null);
    // Le second appel a déjà lu le document (non archivé) quand le premier renouvellement s'exécute juste avant sa transaction.
    let raced = false;
    const racing = new Proxy(db, {
      get(target, prop, recv) {
        if (prop === "transaction") {
          return async (...args: unknown[]) => {
            if (!raced) { raced = true; await renewDocument(A.ctx, id, { expiresOn: "2027-12-31" }, null); }
            return (target.transaction as (...a: unknown[]) => unknown).apply(target, args);
          };
        }
        return Reflect.get(target, prop, recv);
      },
    }) as DB;
    await expect(renewDocument(A.ctx, id, { expiresOn: "2028-01-15" }, null, racing)).rejects.toThrow(/déjà/);
    const active = (await listDocuments(A.ctx, { selection: est, category: "assurance" }, TODAY)).rows.filter((r) => r.title === "Assurance RC (course)");
    expect(active.map((r) => r.expiresOn)).toEqual(["2027-12-31"]);
  });
});
