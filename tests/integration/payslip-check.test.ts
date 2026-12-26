import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { pdfLines, payslipControl } from "@/lib/services/team/payslip-check";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Bulletin fictif en colonnes (libellé, base, taux, montant), comme un logiciel de paie : chaque cellule est un morceau
// de texte séparé du PDF. Aucune donnée réelle.
async function bulletin(lines: [string, string, string, string][]) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([595, 842]);
  page.drawText("BULLETIN DE PAIE - Periode du 01/11/2026 au 30/11/2026 - document fictif", {
    x: 40,
    y: 800,
    size: 9,
    font,
  });
  lines.forEach(([label, base, rate, amount], i) => {
    const y = 760 - i * 16;
    page.drawText(label, { x: 40, y, size: 9, font });
    if (base) page.drawText(base, { x: 300, y, size: 9, font });
    if (rate) page.drawText(rate, { x: 380, y, size: 9, font });
    if (amount) page.drawText(amount, { x: 480, y, size: 9, font });
  });
  return new Uint8Array(await pdf.save());
}
const LINES: [string, string, string, string][] = [
  ["Salaire de base", "151,67", "12,1300", "1 839,76"],
  ["Heures supplementaires 20 %", "4,00", "14,5560", "58,22"],
  ["Avantage en nature nourriture", "22", "4,39", "96,58"],
  ["Prime exceptionnelle", "", "", "120,00"],
  ["Versement mobilite", "2 114,56", "2,95", "62,38"],
  ["Remboursement Navigo 50 %", "90,80", "", "45,40"],
  ["SALAIRE BRUT", "", "", "2 114,56"],
];

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lina: string, tom: string, sam: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Bulletins");
  const co = await createCompany(A.ctx, { legalName: "Bulletins SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Bulletin" })).id;
  const mk = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          weeklyHours: "35",
          hourlyRateGross: "12.13",
          position: "Serveur",
        },
      })
    ).id;
  lina = await mk("Lina");
  tom = await mk("Tom");
  sam = await mk("Sam");
  const values = {
    repas: "22",
    sup20: "4,00",
    primes: "120,00 € (Prime exceptionnelle)",
    transport: "Navigo mois 45,40 €",
  };
  await db.insert(schema.payrollMonthClosings).values({
    organizationId: A.org.id,
    establishmentId: est,
    month: "2026-11",
    version: 1,
    snapshot: [
      { employeeId: lina, name: "Lina Fictif", team: "Salle", values },
      { employeeId: tom, name: "Tom Fictif", team: "Salle", values: { ...values, repas: "20" } },
      { employeeId: sam, name: "Sam Fictif", team: "Salle", values },
    ],
    sentBy: A.ctx.userId,
  });
});
afterAll(async () => {
  await pool.end();
});

describe("contrôle des bulletins", () => {
  it("les colonnes du PDF restent séparées dans le texte lu", async () => {
    const text = await pdfLines(await bulletin(LINES));
    expect(text).toContain("Avantage en nature nourriture 22 4,39 96,58");
  });

  it("conforme, écart et bulletin manquant", async () => {
    const bytes = await bulletin(LINES);
    for (const who of [lina, tom])
      await uploadEmployeeFile(A.ctx, who, {
        category: "bulletin",
        period: "2026-11",
        fileName: "bulletin.pdf",
        bytes,
      });
    const c = await payslipControl(A.ctx, est, "2026-11");
    const by = Object.fromEntries(c.rows.map((r) => [r.employeeId, r]));
    expect(by[lina]!.verdict).toBe("conforme");
    expect(by[tom]!.verdict).toBe("a_verifier");
    expect(by[tom]!.items.find((i) => i.key === "repas")).toMatchObject({
      sent: "20.00",
      read: "22.00",
      status: "ecart",
    });
    expect(by[sam]!.verdict).toBe("manquant");
    expect(c.counts).toEqual({ conforme: 1, aVerifier: 1, illisible: 0, manquant: 1 });
    // Ordre : ce qui demande une action d'abord.
    expect(c.rows[0]!.employeeId).toBe(tom);
  });

  it("réservé aux données sensibles", async () => {
    await expect(payslipControl({ ...A.ctx, role: "manager" }, est, "2026-11")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });
});
