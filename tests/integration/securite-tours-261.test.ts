/** Audit 360°, chantier 06, tours 261 à 263 : PDF de réparateur et rapport de contrôle lus au dépôt (C06-474 à C06-476). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { readDeposit } from "@/lib/services/administratif/administratif-lecture";
import { addQuote } from "@/lib/services/compliance/maintenance-devis";
import { attachInvoice } from "@/lib/services/compliance/maintenance-factures";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { makeTenant, resetTestDatabase } from "./helpers";

const now = new Date("2026-12-29T10:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>;
let four: string;

async function pdf(cells: [x: number, y: number, text: string][]) {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const [x, y, t] of cells) page.drawText(t, { x, y, size: 10, font });
  return doc.save();
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lignes");
  const co = await createCompany(A.ctx, { legalName: "Lignes Fictives SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  four = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Four",
      kind: "four",
      tempTracked: false,
    })
  ).id;
  await db.update(schema.equipment).set({ servicePartner: "Froid Fictif" }).where(eq(schema.equipment.id, four));
});
afterAll(async () => {
  await pool.end();
});

describe("PDF déposés", () => {
  it("le restaurant écrit en tête n'est jamais son propre réparateur", async () => {
    const { id: issueId } = await reportIssue(A.ctx, { equipmentId: four, title: "Porte", severity: "genant" }, null);
    const lignes = (titre: string, nom: string) =>
      pdf([
        [50, 800, nom],
        [50, 785, "12 rue Imaginaire"],
        [300, 740, titre],
        [50, 400, "Total HT"],
        [200, 400, "100,00 €"],
        [50, 370, "Total TTC"],
        [200, 370, "120,00 €"],
      ]);
    await addQuote(A.ctx, { issueId }, { bytes: await lignes("DEVIS N° D-1", "BISTROT FICTIF"), name: "d.pdf" }, now);
    const [q] = await db.select().from(schema.maintenanceQuotes).where(eq(schema.maintenanceQuotes.issueId, issueId));
    expect(q!.repairer).toBe("Froid Fictif");
    await attachInvoice(
      A.ctx,
      { issueId },
      { bytes: await lignes("FACTURE N° F-1", "Lignes Fictives"), name: "f.pdf" },
      now,
    );
    const [f] = await db
      .select()
      .from(schema.maintenanceInvoices)
      .where(eq(schema.maintenanceInvoices.issueId, issueId));
    expect(f).toMatchObject({ repairer: null, invoiceNumber: "F-1", amountHt: "100.0000" });
  });

  it("un rapport dont les dates sont écrites avant leur libellé, avec un appareil non conforme", async () => {
    const bytes = await pdf([
      [50, 800, "Rapport de vérification des extincteurs"],
      [300, 760, "08/04/2026"],
      [50, 760, "Date de vérification"],
      [300, 740, "08/04/2027"],
      [50, 740, "Prochaine vérification"],
      [50, 700, "Extincteur n° 1"],
      [300, 700, "Conforme"],
      [50, 680, "Extincteur n° 2"],
      [300, 680, "Non conforme"],
    ]);
    expect(await readDeposit(A.ctx, { fileName: "rapport.pdf", bytes })).toMatchObject({
      piece: "ext",
      issuedOn: "2026-04-08",
      expiresOn: "2027-04-08",
      result: "non_conforme",
    });
  });
});
