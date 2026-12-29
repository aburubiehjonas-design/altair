/** Audit 360°, chantier 06, tours 258 à 260 : factures et devis de réparation lus dans leur PDF (C06-467 à C06-470). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addQuote } from "@/lib/services/compliance/maintenance-devis";
import { attachInvoice } from "@/lib/services/compliance/maintenance-factures";
import { setIssueStatus } from "@/lib/services/compliance/maintenance-etat";
import { makeTenant, resetTestDatabase } from "./helpers";

const now = new Date("2026-12-29T10:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, four: string;

async function pdf(lines: string[]) {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  lines.forEach((t, i) => page.drawText(t, { x: 50, y: 780 - i * 18, size: 11, font }));
  return { bytes: await doc.save(), name: "papier.pdf" };
}
const panne = async (title: string) => {
  const { id } = await reportIssue(A.ctx, { equipmentId: four, title, severity: "genant" }, null);
  await setIssueStatus(A.ctx, { id, status: "resolu", resolution: "Réparé" });
  return id;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lecture");
  const co = await createCompany(A.ctx, { legalName: "Lecture SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  four = (await saveEquipment(A.ctx, null, { establishmentId: est, name: "Four", kind: "four", tempTracked: false }))
    .id;
});
afterAll(async () => {
  await pool.end();
});

describe("factures et devis de réparation lus dans leur PDF", () => {
  it("l'échéance ne date pas la facture, et une facture sans TVA compte en HT", async () => {
    const issueId = await panne("Porte bloquée");
    const file = await pdf([
      "Jean Fictif Plomberie",
      "FACTURE F-2026-113",
      "Échéance 20/12/2026",
      "Émise le 20 novembre 2026",
      "Total : 250,00 €",
      "TVA non applicable, art. 293 B du CGI",
    ]);
    expect((await attachInvoice(A.ctx, { issueId }, file, now)).dateMissing).toBe(false);
    const [row] = await db
      .select()
      .from(schema.maintenanceInvoices)
      .where(eq(schema.maintenanceInvoices.issueId, issueId));
    expect(row).toMatchObject({
      invoiceDate: "2026-11-20",
      invoiceNumber: "F-2026-113",
      repairer: "Jean Fictif Plomberie",
      amountHt: "250.0000",
      amountTtc: "250.0000",
    });
  });

  it("sans date lisible, le jour même est noté et la personne le sait (C06-471)", async () => {
    const issueId = await panne("Voyant allumé");
    const file = await pdf(["Froid Fictif", "Facture n° F-43", "Date d'échéance : 31/01/2027", "Total TTC 12,00"]);
    expect(await attachInvoice(A.ctx, { issueId }, file, now)).toMatchObject({
      dateMissing: true,
      invoiceDate: "2026-12-29",
    });
  });

  it("un devis déposé comme facture est refusé, et une facture déposée comme devis aussi", async () => {
    const devis = await pdf(["Froid Fictif", "Devis n° D-42", "Total HT 100,00", "TVA 20 % 20,00", "Total TTC 120,00"]);
    const facture = await pdf(["Froid Fictif", "Facture n° F-42", "Total HT 100,00", "Total TTC 120,00"]);
    const issueId = await panne("Moteur en panne");
    await expect(attachInvoice(A.ctx, { issueId }, devis, now)).rejects.toThrow("est un devis");
    const { id } = await reportIssue(A.ctx, { equipmentId: four, title: "Joint abîmé", severity: "genant" }, null);
    await expect(addQuote(A.ctx, { issueId: id }, facture, now)).rejects.toThrow("pas un devis");
    expect(await addQuote(A.ctx, { issueId: id }, devis, now)).toMatchObject({
      amountHt: "100.00",
      amountTtc: "120.00",
    });
  });
});
