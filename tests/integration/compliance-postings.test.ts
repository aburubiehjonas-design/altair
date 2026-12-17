import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { ComplianceError, saveRegulatoryProfile } from "@/lib/services/compliance/compliance";
import {
  listPostings,
  markPostingsPosted,
  postingsPdf,
  readPostingPhoto,
  savePosting,
  setPostingPhoto,
  validatePosting,
} from "@/lib/services/compliance/compliance-postings";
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
afterAll(async () => {
  await pool.end();
});

describe("affichages (§15.10)", () => {
  it("catalogue : salariés et clients, rien de préparé, préremplissage depuis les données saisies seulement", async () => {
    const l = await listPostings(A.ctx, paris);
    expect(l.postings).toHaveLength(POSTINGS.length);
    // Clients : rien de préparé (sauf ce qui vient des données saisies : établissement, licence).
    expect(
      l.postings
        .filter((p) => p.model.audience === "clients" && p.model.code !== "licence")
        .every((p) => p.state === "a_preparer"),
    ).toBe(true);
    // v0.409 : affiches salariés remplies toutes seules (numéros nationaux, textes du Code du travail, propositions ALTAIR).
    const st = (c: string) => l.postings.find((p) => p.model.code === c)!.state;
    expect([st("secours"), st("egalite"), st("discriminations"), st("duerp"), st("conges"), st("syndicats")]).toEqual([
      "prete",
      "prete",
      "prete",
      "prete",
      "prete",
      "prete",
    ]);
    expect(st("inspection_travail")).toBe("a_preparer"); // annuaire coupé en test : rien d'inventé
    expect(st("cse")).toBe("non_concernee"); // aucun salarié sous contrat
    expect(l.headcount).toBe(0);
    const licence = l.postings.find((p) => p.model.code === "licence")!;
    expect(licence.values).toMatchObject({ etablissement: "Café Paris", licence: "Licence IV", numero: "" });
    // Lyon : aucune licence saisie, rien d'inventé.
    expect((await listPostings(A.ctx, lyon)).postings.find((p) => p.model.code === "licence")!.values.licence).toBe("");
  });

  it("enregistrer, photo, valider ; toute modification retire la validation ; écritures auditées", async () => {
    await expect(validatePosting(A.ctx, paris, "mediation", "Resp")).rejects.toThrow(/Préparez d'abord/);
    await savePosting(A.ctx, {
      establishmentId: paris,
      code: "mediation",
      values: { mediateur: "Médiateur fictif" },
      location: "Comptoir",
    });
    let p = (await listPostings(A.ctx, paris)).postings.find((x) => x.model.code === "mediation")!;
    expect(p.state).toBe("a_completer");
    await savePosting(A.ctx, {
      establishmentId: paris,
      code: "mediation",
      values: { mediateur: "Médiateur fictif", coordonnees: "exemple.invalid" },
      location: "Comptoir",
      installedOn: T,
    });
    expect((await listPostings(A.ctx, paris)).postings.find((x) => x.model.code === "mediation")!.state).toBe("prete");
    await expect(validatePosting(A.ctx, paris, "mediation", "Resp")).rejects.toThrow(/photo/);
    await expect(setPostingPhoto(A.ctx, paris, "mediation", new TextEncoder().encode("%PDF-1.4"))).rejects.toThrow(
      /JPEG, PNG ou WebP/,
    );
    await setPostingPhoto(A.ctx, paris, "mediation", PNG);
    expect((await readPostingPhoto(A.ctx, paris, "mediation"))!.mime).toBe("image/png");
    await validatePosting(A.ctx, paris, "mediation", "Resp");
    p = (await listPostings(A.ctx, paris)).postings.find((x) => x.model.code === "mediation")!;
    expect(p.state).toBe("validee");
    expect(p.record!.validatedByName).toBe("Resp");
    await savePosting(A.ctx, {
      establishmentId: paris,
      code: "mediation",
      values: { mediateur: "Autre", coordonnees: "x" },
    });
    expect((await listPostings(A.ctx, paris)).postings.find((x) => x.model.code === "mediation")!.state).toBe(
      "installee",
    );
    expect(await audits("posting.save")).toHaveLength(3);
    expect(await audits("posting.validate")).toHaveLength(1);
  });

  it("PDF : une affiche en A4 ou A3, toutes, par public ; champ vide « À compléter »", async () => {
    const one = await postingsPdf(A.ctx, paris, { code: "inspection_travail", paper: "A3", today: T });
    const doc = await PDFDocument.load(one.bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(Math.round(doc.getPage(0).getWidth())).toBe(842);
    const all = await postingsPdf(A.ctx, paris, { paper: "A4", today: T });
    expect(all.count).toBe(POSTINGS.length - 2); // CSE et règlement intérieur non concernés
    expect((await PDFDocument.load(all.bytes)).getPageCount()).toBeGreaterThanOrEqual(POSTINGS.length - 2);
    const clients = await postingsPdf(A.ctx, paris, { paper: "A4", today: T, audience: "clients" });
    expect(clients.count).toBe(POSTINGS.filter((p) => p.audience === "clients").length);
    await expect(postingsPdf(A.ctx, paris, { code: "inconnue", paper: "A4", today: T })).rejects.toThrow(
      ComplianceError,
    );
  });

  it("v0.96 : prix et allergènes tirés automatiquement des fiches techniques ; un champ inchangé reste automatique", async () => {
    const empty = (await listPostings(A.ctx, paris)).postings.find((p) => p.model.code === "prix")!;
    expect(empty.values.prix).toBe(""); // aucune fiche vendue : rien d'inventé
    const R = schema.recipes;
    const [pate] = await db
      .insert(R)
      .values({
        organizationId: A.org.id,
        name: "Pâte brisée",
        course: "preparation",
        allergens: ["gluten"],
        allergenTraces: ["oeufs"],
        createdBy: A.userId,
      })
      .returning();
    const [tarte] = await db
      .insert(R)
      .values({
        organizationId: A.org.id,
        name: "Tarte du jour",
        course: "dessert",
        sellingPriceTtc: "8.5",
        allergens: ["lait"],
        createdBy: A.userId,
      })
      .returning();
    await db.insert(schema.recipeLines).values({
      organizationId: A.org.id,
      recipeId: tarte!.id,
      position: 0,
      subRecipeId: pate!.id,
      quantity: "1",
      unit: "portion",
    });
    await db.insert(R).values({
      organizationId: A.org.id,
      name: "Steak frites",
      course: "plat",
      sellingPriceTtc: "18",
      createdBy: A.userId,
    });
    await db.insert(R).values({
      organizationId: A.org.id,
      name: "Ancien plat",
      course: "plat",
      sellingPriceTtc: "10",
      archivedAt: new Date(),
      createdBy: A.userId,
    });
    const l = (await listPostings(A.ctx, paris)).postings;
    const prix = l.find((p) => p.model.code === "prix")!.values.prix!;
    expect(prix.replace(/\u00a0/g, " ").split("\n")).toEqual([
      "Plat",
      "Steak frites : 18,00 €",
      "Dessert",
      "Tarte du jour : 8,50 €",
    ]);
    const allerg = l.find((p) => p.model.code === "allergenes")!.values.liste!;
    expect(allerg).toContain("Tarte du jour : contient Gluten, Lait ; traces possibles : Œufs");
    expect(allerg).toContain("Steak frites : allergènes à vérifier");
    expect(allerg).not.toMatch(/Ancien plat|Pâte brisée/);
    // Enregistrer sans toucher au champ : il n'est pas figé et suit la carte.
    await savePosting(A.ctx, {
      establishmentId: paris,
      code: "prix",
      values: { prix: prix.replace(/\n/g, "\r\n"), service: "Service compris" },
    });
    const [rec] = await db.select().from(schema.postingRecords).where(eq(schema.postingRecords.code, "prix"));
    expect(rec!.values).toEqual({ service: "Service compris" });
    await db.update(R).set({ sellingPriceTtc: "19" }).where(eq(R.name, "Steak frites"));
    const after = (await listPostings(A.ctx, paris)).postings.find((p) => p.model.code === "prix")!;
    expect(after.values.prix!.replace(/\u00a0/g, " ")).toContain("Steak frites : 19,00 €");
    expect(after.state).toBe("prete");
    // Une saisie différente fige le champ.
    await savePosting(A.ctx, {
      establishmentId: paris,
      code: "prix",
      values: { prix: "Menu à 25 €", service: "Service compris" },
    });
    expect((await listPostings(A.ctx, paris)).postings.find((p) => p.model.code === "prix")!.values.prix).toBe(
      "Menu à 25 €",
    );
    const pdf = await postingsPdf(A.ctx, paris, { code: "allergenes", paper: "A4", today: T });
    expect((await PDFDocument.load(pdf.bytes)).getPageCount()).toBe(1);
  });

  it("droits et isolation", async () => {
    await expect(listPostings({ ...A.ctx, role: "chef" }, paris)).rejects.toThrow(PermissionDeniedError);
    await expect(
      savePosting({ ...A.ctx, role: "viewer" }, { establishmentId: paris, code: "eau", values: {} }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(listPostings(B.ctx, paris)).rejects.toThrow(PermissionDeniedError);
    await expect(readPostingPhoto(B.ctx, paris, "mediation")).rejects.toThrow(PermissionDeniedError);
    await expect(savePosting(A.ctx, { establishmentId: paris, code: "inconnue", values: {} })).rejects.toThrow(
      ComplianceError,
    );
    await expect(
      db
        .update(schema.postingRecords)
        .set({ validatedAt: new Date() })
        .where(eq(schema.postingRecords.code, "mediation")),
    ).rejects.toThrow();
  });
  it("REG-008 : « C'est au mur » note la date des affiches prêtes ; une modification l'efface (à réimprimer)", async () => {
    await expect(
      markPostingsPosted({ ...A.ctx, role: "chef" }, lyon, null, T, undefined, { rh: true }),
    ).rejects.toThrow(PermissionDeniedError);
    const before = await listPostings(A.ctx, lyon, undefined, { rh: true });
    const ready = before.postings.filter((p) => p.applies && !p.missing.length);
    expect(ready.length).toBeGreaterThan(0);
    expect(await markPostingsPosted(A.ctx, lyon, null, T, undefined, { rh: true })).toBe(ready.length);
    const after = await listPostings(A.ctx, lyon, undefined, { rh: true });
    expect(after.postings.filter((p) => p.record?.installedOn === T)).toHaveLength(ready.length);
    expect((await audits("posting.posted")).length).toBe(ready.length);
    const one = ready[0]!;
    await savePosting(
      A.ctx,
      { establishmentId: lyon, code: one.model.code, values: one.record?.values ?? {} },
      undefined,
      { rh: true },
    );
    expect(
      (await listPostings(A.ctx, lyon, undefined, { rh: true })).postings.find((p) => p.model.code === one.model.code)!
        .record!.installedOn,
    ).toBeNull();
  });
});
