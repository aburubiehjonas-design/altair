import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { ComplianceError, saveRegulatoryProfile } from "@/lib/services/compliance";
import { listPostings, postingsPdf, readPostingPhoto, savePosting, setPostingPhoto, validatePosting } from "@/lib/services/compliance-postings";
import { POSTINGS } from "@/lib/compliance/postings";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let paris: string, lyon: string;
const audits = (action: string) => db.select().from(schema.auditLog).where(eq(schema.auditLog.action, action));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Affiches");
  B = await makeTenant("AffichesVoisin");
  const co = await createCompany(A.ctx, { legalName: "Affiches SAS" });
  paris = (await createEstablishment(A.ctx, { companyId: co.id, name: "Café Paris" })).id;
  lyon = (await createEstablishment(A.ctx, { companyId: co.id, name: "Café Lyon" })).id;
  await saveRegulatoryProfile(A.ctx, paris, { alcoholLicence: "licence_4" });
});
afterAll(async () => { await pool.end(); });

describe("affichages (§15.10)", () => {
  it("catalogue : salariés et clients, rien de préparé, préremplissage depuis les données saisies seulement", async () => {
    const l = await listPostings(A.ctx, paris);
    expect(l.postings).toHaveLength(POSTINGS.length);
    expect(l.postings.every((p) => p.state === "a_preparer")).toBe(true);
    const licence = l.postings.find((p) => p.model.code === "licence")!;
    expect(licence.values).toMatchObject({ etablissement: "Café Paris", licence: "Licence IV", numero: "" });
    // Lyon : aucune licence saisie, rien d'inventé.
    expect((await listPostings(A.ctx, lyon)).postings.find((p) => p.model.code === "licence")!.values.licence).toBe("");
  });

  it("enregistrer, photo, valider ; toute modification retire la validation ; écritures auditées", async () => {
    await expect(validatePosting(A.ctx, paris, "mediation", "Resp")).rejects.toThrow(/Préparez d'abord/);
    await savePosting(A.ctx, { establishmentId: paris, code: "mediation", values: { mediateur: "Médiateur fictif" }, location: "Comptoir" });
    let p = (await listPostings(A.ctx, paris)).postings.find((x) => x.model.code === "mediation")!;
    expect(p.state).toBe("a_completer");
    await savePosting(A.ctx, { establishmentId: paris, code: "mediation", values: { mediateur: "Médiateur fictif", coordonnees: "exemple.invalid" }, location: "Comptoir", installedOn: T });
    expect((await listPostings(A.ctx, paris)).postings.find((x) => x.model.code === "mediation")!.state).toBe("prete");
    await expect(validatePosting(A.ctx, paris, "mediation", "Resp")).rejects.toThrow(/photo/);
    await expect(setPostingPhoto(A.ctx, paris, "mediation", new TextEncoder().encode("%PDF-1.4"))).rejects.toThrow(/JPEG, PNG ou WebP/);
    await setPostingPhoto(A.ctx, paris, "mediation", PNG);
    expect((await readPostingPhoto(A.ctx, paris, "mediation"))!.mime).toBe("image/png");
    await validatePosting(A.ctx, paris, "mediation", "Resp");
    p = (await listPostings(A.ctx, paris)).postings.find((x) => x.model.code === "mediation")!;
    expect(p.state).toBe("validee");
    expect(p.record!.validatedByName).toBe("Resp");
    await savePosting(A.ctx, { establishmentId: paris, code: "mediation", values: { mediateur: "Autre", coordonnees: "x" } });
    expect((await listPostings(A.ctx, paris)).postings.find((x) => x.model.code === "mediation")!.state).toBe("installee");
    expect(await audits("posting.save")).toHaveLength(3);
    expect(await audits("posting.validate")).toHaveLength(1);
  });

  it("PDF : une affiche en A4 ou A3, toutes, par public ; champ vide « À compléter »", async () => {
    const one = await postingsPdf(A.ctx, paris, { code: "inspection_travail", paper: "A3", today: T });
    const doc = await PDFDocument.load(one.bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(Math.round(doc.getPage(0).getWidth())).toBe(842);
    const all = await postingsPdf(A.ctx, paris, { paper: "A4", today: T });
    expect(all.count).toBe(POSTINGS.length);
    expect((await PDFDocument.load(all.bytes)).getPageCount()).toBe(POSTINGS.length);
    const clients = await postingsPdf(A.ctx, paris, { paper: "A4", today: T, audience: "clients" });
    expect(clients.count).toBe(POSTINGS.filter((p) => p.audience === "clients").length);
    await expect(postingsPdf(A.ctx, paris, { code: "inconnue", paper: "A4", today: T })).rejects.toThrow(ComplianceError);
  });

  it("droits et isolation", async () => {
    await expect(listPostings({ ...A.ctx, role: "chef" }, paris)).rejects.toThrow(PermissionDeniedError);
    await expect(savePosting({ ...A.ctx, role: "viewer" }, { establishmentId: paris, code: "eau", values: {} })).rejects.toThrow(PermissionDeniedError);
    await expect(listPostings(B.ctx, paris)).rejects.toThrow(PermissionDeniedError);
    await expect(readPostingPhoto(B.ctx, paris, "mediation")).rejects.toThrow(PermissionDeniedError);
    await expect(savePosting(A.ctx, { establishmentId: paris, code: "inconnue", values: {} })).rejects.toThrow(ComplianceError);
    await expect(db.update(schema.postingRecords).set({ validatedAt: new Date() }).where(eq(schema.postingRecords.code, "mediation"))).rejects.toThrow();
  });
});
