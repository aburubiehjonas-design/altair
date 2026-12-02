import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { addDocument } from "@/lib/services/business-docs";
import { ComplianceError, complianceOverview, setComplianceItem, setObligationActive, validateObligation } from "@/lib/services/compliance";
import { sosDossier, sosFile } from "@/lib/services/compliance-sos";
import { INSPECTORS } from "@/lib/compliance/inspections";
import { collectStream, zipStream } from "@/lib/files/zip";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const plus = (n: number) => new Date(Date.parse(`${T}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const file = (tag: string) => new TextEncoder().encode(`%PDF-1.4\n% ${tag}\n`);
const VALID = { validatorName: "Me Exemple (fictif)", validatorQuality: "avocate (test)", validatedOn: T, sourceUrl: "https://exemple.invalid/texte", verifiedAt: T };

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let paris: string, lyon: string, estB: string, admin: string;
let extincteurs: string, contratRestreint: string, banque: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Sos");
  B = await makeTenant("SosVoisin");
  const co = await createCompany(A.ctx, { legalName: "SOS SAS" });
  paris = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Paris" })).id;
  lyon = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Lyon" })).id;
  estB = (await createEstablishment(B.ctx, { companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id, name: "Voisin" })).id;
  extincteurs = await addDocument(A.ctx, { establishmentId: paris, category: "controle", title: "Vérification extincteurs (fictif)", expiresOn: plus(200), reminderDays: "30" }, { fileName: "ext.pdf", bytes: file("ext") });
  contratRestreint = await addDocument(A.ctx, { establishmentId: paris, category: "contrat", title: "Contrat prestataire (fictif)", sensitivity: "restreint" }, { fileName: "contrat.pdf", bytes: file("contrat") });
  banque = await addDocument(A.ctx, { establishmentId: paris, category: "banque", title: "Prêt (fictif)" }, { fileName: "pret.pdf", bytes: file("pret") });
  await addDocument(A.ctx, { establishmentId: lyon, category: "controle", title: "Contrôle Lyon (fictif)" }, { fileName: "lyon.pdf", bytes: file("lyon") });
  await addDocument(B.ctx, { establishmentId: estB, category: "controle", title: "Contrôle voisin (fictif)" }, { fileName: "b.pdf", bytes: file("b") });
  admin = (await makeTenant("SosPlateforme")).userId;
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, admin));
});
afterAll(async () => { await pool.end(); });

describe("score de préparation (§15.1)", () => {
  it("sans obligation validée : non vérifiable, valeur manquante, jamais 0 ni 100", async () => {
    const [o] = await complianceOverview(A.ctx, [paris], T);
    expect(o!.readiness.computable).toBe(false);
    expect(o!.readinessFigure.value).toBeNull();
    expect(o!.readinessFigure.status).toBe("missing");
    expect(o!.readinessFigure.warnings.join(" ")).toMatch(/ni une certification officielle/);
  });

  it("calculé seulement sur les obligations validées et activées, hors non applicables", async () => {
    for (const code of ["SEC-VERIFICATIONS", "SEC-REGISTRE-ERP", "SEC-ACCESSIBILITE", "LIC-TERRASSE"]) {
      await validateObligation(admin, code, { ...VALID, sourceReference: "Référence fictive de test" });
      await setObligationActive(admin, code, true);
    }
    // Validée mais non activée : n'entre pas dans le score.
    await validateObligation(admin, "HYG-PMS", { ...VALID, sourceReference: "Référence fictive de test" });
    await setComplianceItem(A.ctx, { establishmentId: paris, obligationCode: "SEC-VERIFICATIONS", status: "verifie", documentId: extincteurs });
    await setComplianceItem(A.ctx, { establishmentId: paris, obligationCode: "LIC-TERRASSE", status: "non_applicable_declare", reason: "Pas de terrasse" });
    await expect(setComplianceItem(A.ctx, { establishmentId: paris, obligationCode: "SEC-ACCESSIBILITE", status: "en_cours" })).rejects.toThrow(ComplianceError);
    await setComplianceItem(A.ctx, { establishmentId: paris, obligationCode: "SEC-ACCESSIBILITE", status: "en_cours", note: "Devis demandé" });
    const [o] = await complianceOverview(A.ctx, [paris], T);
    // Retenues : 3 (vert, rouge, bleu) → 2 demi-points sur 6 → 33.
    expect(o!.readiness).toMatchObject({ computable: true, score: 33, retained: 3, tally: { vert: 1, rouge: 1, bleu: 1, gris: 1, orange: 0 } });
    expect(o!.readinessFigure.value).toBe("33");
    expect(o!.counts.en_cours).toBe(1);
    // Lyon n'a aucun justificatif : 0 sur 4 retenues (rien déclaré non applicable).
    const [l] = await complianceOverview(A.ctx, [lyon], T);
    expect(l!.readiness).toMatchObject({ computable: true, score: 0, retained: 4 });
  });

  it("en cours : contrainte en base (note obligatoire) et audit", async () => {
    const I = schema.complianceItems;
    const [row] = await db.select().from(I).where(and(eq(I.establishmentId, paris), eq(I.status, "en_cours")));
    await expect(db.update(I).set({ note: null }).where(eq(I.id, row!.id))).rejects.toThrow();
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "compliance_item.set"));
    expect(audit.some((a) => (a.after as { status?: string } | null)?.status === "en_cours")).toBe(true);
  });
});

describe("mode S.O.S. contrôle (§15.2)", () => {
  it("catalogue : 18 organismes, aucun délai, aucune sanction, aucun montant", () => {
    expect(INSPECTORS).toHaveLength(18);
    expect(new Set(INSPECTORS.map((i) => i.code)).size).toBe(18);
    for (const i of INSPECTORS) expect(`${i.role} ${i.pieces.join(" ")}`.toLowerCase(), i.code).not.toMatch(/amende|sanction|€|\bjours?\b|\bmois\b/);
  });

  it("fiche : documents des catégories de l'organisme seulement, pièces manquantes = obligations validées en rouge", async () => {
    const f = await sosFile(A.ctx, paris, "commission_securite", T);
    expect(f.documents.map((d) => d.title)).toEqual(["Vérification extincteurs (fictif)"]);
    expect(f.activated.map((r) => `${r.obligation.code}:${r.color}`).sort()).toEqual(["SEC-ACCESSIBILITE:bleu", "SEC-REGISTRE-ERP:rouge", "SEC-VERIFICATIONS:vert"]);
    expect(f.missing.map((r) => r.obligation.code)).toEqual(["SEC-REGISTRE-ERP"]);
    expect(f.haccp).toBe(false);
    // Un organisme sans obligation validée : rien n'est déclaré manquant.
    const u = await sosFile(A.ctx, paris, "urssaf", T);
    expect(u.activated).toHaveLength(0);
    expect(u.missing).toHaveLength(0);
    expect(u.pending.length).toBeGreaterThan(0);
    expect(u.register).toBe(true);
  });

  it("refus : organisme inconnu, autre organisation, rôle sans conformité, gérant hors périmètre", async () => {
    await expect(sosFile(A.ctx, paris, "inconnu", T)).rejects.toThrow(ComplianceError);
    await expect(sosFile(A.ctx, estB, "urssaf", T)).rejects.toThrow(PermissionDeniedError);
    await expect(sosFile({ ...A.ctx, role: "chef" }, paris, "urssaf", T)).rejects.toThrow(PermissionDeniedError);
    await expect(sosFile({ ...A.ctx, role: "manager", establishmentIds: [lyon] }, paris, "urssaf", T)).rejects.toThrow(PermissionDeniedError);
  });

  it("dossier ZIP : sommaire, pièces de l'organisme seulement, HACCP, tracé avant envoi", async () => {
    const out = await sosDossier(A.ctx, paris, "commission_securite", { today: T, author: "Test" });
    const zip = unzipSync(await collectStream(zipStream(out.entries)));
    const names = Object.keys(zip).sort();
    expect(names[0]).toBe("00-sommaire.pdf");
    expect(names.some((n) => n.includes("Vérification extincteurs"))).toBe(true);
    expect(names.some((n) => n.includes("Prêt") || n.includes("Lyon") || n.includes("voisin"))).toBe(false);
    expect(strFromU8(zip["00-sommaire.pdf"]!.slice(0, 5))).toBe("%PDF-");
    const [audit] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "compliance.sos_dossier"));
    expect((audit!.after as { inspector: string; files: string[] }).inspector).toBe("commission_securite");
    expect((audit!.after as { files: string[] }).files).toEqual(out.files);

    const d = await sosDossier(A.ctx, paris, "ddpp", { today: T, author: "Test" });
    const dz = unzipSync(await collectStream(zipStream(d.entries)));
    expect(Object.keys(dz).some((n) => n.startsWith("HACCP/") && n.endsWith(".pdf"))).toBe(true);
    await expect(sosDossier(A.ctx, paris, "ddpp", { today: T, author: "Test", haccpFrom: plus(-400) })).rejects.toThrow(ComplianceError);
  });

  it("sensibilité : une pièce restreinte n'est remise qu'au rôle qui peut la lire, et sa remise est journalisée", async () => {
    const owner = await sosDossier(A.ctx, paris, "urssaf", { today: T, author: "Test" });
    expect(owner.files.some((n) => n.includes("Contrat prestataire"))).toBe(true);
    expect(owner.files.some((n) => n.startsWith("Personnel/registre"))).toBe(true);
    const logs = await db.select().from(schema.fileDownloads).where(and(eq(schema.fileDownloads.source, "sos_zip"), eq(schema.fileDownloads.entityId, contratRestreint)));
    expect(logs).toHaveLength(1);
    const manager = await sosDossier({ ...A.ctx, role: "manager" }, paris, "urssaf", { today: T, author: "Test" });
    expect(manager.files.some((n) => n.includes("Contrat prestataire"))).toBe(false);
    // La banque n'est remise qu'à l'administration fiscale.
    expect(owner.files.some((n) => n.includes("Prêt"))).toBe(false);
    expect((await sosDossier(A.ctx, paris, "fiscal", { today: T, author: "Test" })).files.some((n) => n.includes("Prêt"))).toBe(true);
    expect(banque).toBeTruthy();
  });

  it("REG-008 : titre de travail remis aux agents du contrôle du travail illégal, même par lien ; partie stagiaires", async () => {
    await createEmployee(A.ctx, { establishmentId: paris, team: "Salle", firstName: "Ana", birthName: "Exemple", nationality: "brésilienne", workPermitType: "Titre de séjour salarié", workPermitNumber: "TS-0001", workPermitExpiry: plus(300),
      contract: { kind: "cdi", startDate: "2026-01-05", position: "Serveuse", weeklyHours: "35", hourlyRateGross: "12" } } as never);
    await createEmployee(A.ctx, { establishmentId: paris, team: "Cuisine", firstName: "Téo", birthName: "Stagiaire", contract: { kind: "stage", startDate: "2026-02-02", endDate: "2026-03-27", position: "Stagiaire cuisine" } } as never);
    const csv = async (code: string, external: boolean) => {
      const out = await sosDossier(A.ctx, paris, code, { today: T, author: "Test", external, workPermits: true });
      const z = unzipSync(await collectStream(zipStream(out.entries)));
      return strFromU8(z[Object.keys(z).find((n) => n.startsWith("Personnel/registre"))!]!);
    };
    for (const code of ["inspection_travail", "urssaf", "police_nationale"]) {
      const c = await csv(code, true);
      expect(c).toContain("Titre de séjour salarié TS-0001");
      expect(c).not.toContain("Non communiqué");
    }
    const lines = (await csv("inspection_travail", false)).split("\r\n");
    expect(lines[0]).toMatch(/^\uFEFF?Partie du registre;N° d'ordre/);
    expect(lines.at(-1)).toMatch(/^Stagiaires;1;/);
    // Sans le droit « données sensibles » (gérant) : titre non communiqué.
    const m = await sosDossier({ ...A.ctx, role: "manager" }, paris, "inspection_travail", { today: T, author: "Test" });
    const mz = unzipSync(await collectStream(zipStream(m.entries)));
    expect(strFromU8(mz[Object.keys(mz).find((n) => n.startsWith("Personnel/registre"))!]!)).toContain("Non communiqué (droit restreint)");
  });

  it("droits du dossier : documents.view requis, registre seulement avec team.view", async () => {
    await expect(sosDossier({ ...A.ctx, role: "chef" }, paris, "urssaf", { today: T, author: "Test" })).rejects.toThrow(PermissionDeniedError);
    const viewer = await sosDossier({ ...A.ctx, role: "viewer" }, paris, "urssaf", { today: T, author: "Test" });
    expect(viewer.files.some((n) => n.startsWith("Personnel/"))).toBe(false);
  });
});
