import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openFileData } from "@/lib/team/file-crypt";
import { and, eq } from "drizzle-orm";
import { PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  PayslipBatchError,
  cancelPayslipBatch,
  createPayslipBatch,
  distributePayslipBatch,
  getPayslipBatch,
  payslipBatchPage,
  payslipMonthStatus,
} from "@/lib/services/team/payslip-batches";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (noms et NIR inventés).
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, ines: string, lou: string, noe: string;

async function pdf(pages: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const t of pages) {
    const p = doc.addPage([595, 842]);
    t.split("\n").forEach((line, i) => p.drawText(line, { x: 40, y: 800 - i * 16, size: 11, font }));
  }
  return doc.save();
}
const head = "BULLETIN DE PAIE\nPeriode du 01/11/2026 au 30/11/2026\nEspace Restauration SAS";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Paie");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Espace Restauration SAS", legalForm: "SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Espace Paris" })).id;
  const mk = (firstName: string, lastName: string, nir?: string) =>
    createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName,
      birthName: lastName,
      lastName,
      socialSecurity: nir,
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12,5",
      },
    }).then((r) => r.id);
  ines = await mk("Inès", "Exemple", "295037512345683");
  lou = await mk("Lou", "Fictif");
  noe = await mk("Noé", "Témoin");
});
afterAll(async () => {
  await pool.end();
});

describe("Bulletins en un seul dépôt", () => {
  it("refuse sans team.sensitive, autre organisation, fichier non PDF", async () => {
    const bytes = await pdf([`${head}\nLou FICTIF`]);
    await expect(
      createPayslipBatch(
        { ...A.ctx, role: "chef" },
        { establishmentId: est, fileName: "b.pdf", bytes, today: "2026-12-13" },
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      createPayslipBatch(B.ctx, { establishmentId: est, fileName: "b.pdf", bytes, today: "2026-12-13" }),
    ).rejects.toThrow();
    await expect(
      createPayslipBatch(A.ctx, {
        establishmentId: est,
        fileName: "b.txt",
        bytes: new TextEncoder().encode("bonjour"),
        today: "2026-12-13",
      }),
    ).rejects.toThrow(PayslipBatchError);
  });

  it("réponse qui disparaîtrait au découpage : refusé avec la marche à suivre, rien n'est gardé (C02-294)", async () => {
    const doc = await PDFDocument.load(await pdf([`${head}\nLou FICTIF`]));
    const field = doc.getForm().createTextField("cachet");
    field.setText("CACHET EMPLOYEUR");
    field.addToPage(doc.getPage(0), { x: 40, y: 200, width: 200, height: 24 });
    for (const w of field.acroField.getWidgets()) w.dict.delete(PDFName.of("AP"));
    const bytes = await doc.save({ updateFieldAppearances: false });
    await expect(
      createPayslipBatch(A.ctx, { establishmentId: est, fileName: "b.pdf", bytes, today: "2026-12-13" }),
    ).rejects.toThrow(/contient des champs.*imprimez-le « en PDF »/);
    expect(await db.select().from(schema.payslipBatches)).toHaveLength(0);
  });

  it("PDF coupé en route (téléchargement interrompu) : message clair, pas d'erreur technique", async () => {
    const entier = await pdf([head, head]);
    await expect(
      createPayslipBatch(A.ctx, {
        establishmentId: est,
        fileName: "coupe.pdf",
        bytes: entier.slice(0, Math.floor(entier.length / 2)),
        period: null,
        today: "2026-12-05",
      }),
    ).rejects.toThrow(/PDF illisible/);
  });

  it("tout reconnu : mois lu dans le PDF, pages par NIR et par nom, sûr", async () => {
    const bytes = await pdf([`${head}\nMme Ines EXEMPLE\nN SS 2 95 03 75 123 456 83`, `${head}\nM. Lou FICTIF`]);
    const r = await createPayslipBatch(A.ctx, {
      establishmentId: est,
      fileName: "paie-novembre.pdf",
      bytes,
      today: "2026-12-13",
    });
    expect(r.period).toBe("2026-11");
    expect(r.pages.map((p) => [p.employeeId, p.reason])).toEqual([
      [ines, "nir"],
      [lou, "nom"],
    ]);
    expect(r.certain).toBe(true);
    const d = await distributePayslipBatch(A.ctx, r.id, { period: r.period, assignments: {} });
    expect(d).toEqual({ employees: 2, skippedPages: [] });
    const files = await db
      .select()
      .from(schema.employeeFiles)
      .where(and(eq(schema.employeeFiles.employeeId, ines), eq(schema.employeeFiles.category, "bulletin")));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({
      period: "2026-11",
      title: "Bulletin de paie 11/2026",
      visibleToEmployee: true,
      mime: "application/pdf",
    });
    expect((await PDFDocument.load(openFileData(files[0]!.data))).getPageCount()).toBe(1);
    // PDF d'origine effacé, deuxième distribution refusée.
    const [b] = await db.select().from(schema.payslipBatches).where(eq(schema.payslipBatches.id, r.id));
    expect(b).toMatchObject({ status: "distribue", data: null, distributedCount: 2 });
    await expect(distributePayslipBatch(A.ctx, r.id, { period: "2026-11", assignments: {} })).rejects.toThrow(
      PayslipBatchError,
    );
    await expect(payslipBatchPage(A.ctx, r.id, 1)).rejects.toThrow(/effacé/);
  });

  it("même mois déposé deux fois : jamais redistribué sans vérification (C02-043)", async () => {
    const r = await createPayslipBatch(A.ctx, {
      establishmentId: est,
      fileName: "paie-novembre-bis.pdf",
      bytes: await pdf([`${head}\nM. Lou FICTIF`]),
      today: "2026-12-13",
    });
    expect(r.pages[0]).toMatchObject({ employeeId: lou, reason: "nom" });
    expect(r.certain).toBe(false);
    expect((await getPayslipBatch(A.ctx, r.id)).alreadyFor).toContain(lou);
    await cancelPayslipBatch(A.ctx, r.id);
  });

  it("pages à classer : suite, inconnue ; correction à la main puis distribution", async () => {
    const bytes = await pdf([
      `${head}\nM. Lou FICTIF`,
      `${head}\nsuite cotisations`,
      "",
      `${head}\nRecapitulatif employeur`,
    ]);
    const r = await createPayslipBatch(A.ctx, {
      establishmentId: est,
      fileName: "decembre.pdf",
      bytes,
      period: "2026-10",
      today: "2026-12-13",
    });
    expect(r.certain).toBe(false);
    expect(r.pages.map((p) => p.reason)).toEqual(["nom", "suite", "illisible", "recap"]);
    const view = await getPayslipBatch(A.ctx, r.id);
    expect(view.batch.hasFile).toBe(true);
    expect(view.employees.map((e) => e.id)).toEqual(expect.arrayContaining([ines, lou, noe]));
    expect((await PDFDocument.load((await payslipBatchPage(A.ctx, r.id, 3)).bytes)).getPageCount()).toBe(1);
    await expect(
      distributePayslipBatch(A.ctx, r.id, { period: "2026-10", assignments: { "3": B.ctx.userId } }),
    ).rejects.toThrow(/introuvable/);
    const d = await distributePayslipBatch(A.ctx, r.id, { period: "2026-10", assignments: { "3": noe, "4": "" } });
    expect(d).toEqual({ employees: 2, skippedPages: [4] });
    const [louFile] = await db
      .select()
      .from(schema.employeeFiles)
      .where(and(eq(schema.employeeFiles.employeeId, lou), eq(schema.employeeFiles.period, "2026-10")));
    expect((await PDFDocument.load(openFileData(louFile!.data))).getPageCount()).toBe(2);
  });

  it("deux appuis simultanés sur Distribuer : chaque bulletin rangé une seule fois", async () => {
    const r = await createPayslipBatch(A.ctx, {
      establishmentId: est,
      fileName: "double.pdf",
      bytes: await pdf([`${head.replaceAll("11/2026", "09/2026")}\nNom : LOU FICTIF`]),
      period: "2026-09",
      today: "2026-12-13",
    });
    const send = () => distributePayslipBatch(A.ctx, r.id, { period: "2026-09", assignments: { "1": lou } });
    const done = await Promise.allSettled([send(), send()]);
    expect(done.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const files = await db
      .select({ id: schema.employeeFiles.id })
      .from(schema.employeeFiles)
      .where(and(eq(schema.employeeFiles.employeeId, lou), eq(schema.employeeFiles.period, "2026-09")));
    expect(files).toHaveLength(1);
  });

  it("annulation efface le PDF ; suivi du mois : déposé, manquant", async () => {
    const r = await createPayslipBatch(A.ctx, {
      establishmentId: est,
      fileName: "erreur.pdf",
      bytes: await pdf([`${head}\nNoe TEMOIN`]),
      today: "2026-12-13",
    });
    await cancelPayslipBatch(A.ctx, r.id);
    const [b] = await db.select().from(schema.payslipBatches).where(eq(schema.payslipBatches.id, r.id));
    expect(b).toMatchObject({ status: "annule", data: null });
    const st = await payslipMonthStatus(A.ctx, est, "2026-11");
    expect(st[0]).toMatchObject({ employeeId: noe, slips: 0 });
    expect(new Set(st.slice(1).map((x) => x.employeeId))).toEqual(new Set([lou, ines]));
    expect(st.find((x) => x.employeeId === noe)!.slips).toBe(0);
  });
});
