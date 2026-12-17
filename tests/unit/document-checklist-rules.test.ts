import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  CHECKLIST,
  CHECKLIST_DISCLAIMER,
  CHECKLIST_SLOTS,
  UPLOAD_SLOTS,
  slotState,
} from "@/lib/business-docs/checklist";
import { isDocCategory } from "@/lib/business-docs/rules";
import { detectDocumentDates, findDates } from "@/lib/business-docs/date-detect";

async function pdf(lines: string[]) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage();
  lines.forEach((t, i) => p.drawText(t, { x: 40, y: 780 - i * 20, font: f, size: 11 }));
  return d.save();
}

describe("pièces de l'établissement : liste (v0.155)", () => {
  it("codes uniques, catégories connues, aucune pièce déclarée obligatoire ni périodicité inventée", () => {
    expect(new Set(CHECKLIST_SLOTS.map((s) => s.code)).size).toBe(CHECKLIST_SLOTS.length);
    for (const s of CHECKLIST_SLOTS) expect(isDocCategory(s.category), s.code).toBe(true);
    const all = JSON.stringify(CHECKLIST).toLowerCase();
    expect(all).not.toMatch(/obligatoire|tous les \d|chaque année|annuel|\d+ (?:mois|ans?)\b/);
    expect(CHECKLIST_DISCLAIMER).toMatch(/à valider par un professionnel/);
    expect(UPLOAD_SLOTS.every((s) => !s.generated)).toBe(true);
    expect(CHECKLIST.length).toBeGreaterThanOrEqual(5);
  });
  it("état d'une ligne", () => {
    const s = UPLOAD_SLOTS[0]!;
    expect(slotState(s, null)).toBe("a_fournir");
    expect(slotState(s, { hasFile: true, due: "ok" })).toBe("fourni");
    expect(slotState(s, { hasFile: true, due: "none" })).toBe("fourni");
    expect(slotState(s, { hasFile: true, due: "soon" })).toBe("bientot");
    expect(slotState(s, { hasFile: true, due: "expired" })).toBe("echu");
    expect(slotState(s, { hasFile: false, due: "ok" })).toBe("sans_fichier");
    expect(
      slotState(
        CHECKLIST_SLOTS.find((x) => x.generated)!,
        null,
      ),
    ).toBe("genere");
  });
});

describe("lecture des dates d'un PDF", () => {
  it("formats français et ISO, dates impossibles écartées", () => {
    expect(findDates("le 31/02/2027, le 01/03/2027, le 2027-04-05 et le 1er mai 2027").map((d) => d.iso)).toEqual([
      "2027-03-01",
      "2027-04-05",
      "2027-05-01",
    ]);
  });
  it("échéance et date du document annoncées par un mot", async () => {
    const b = await pdf([
      "Rapport de vérification des extincteurs",
      "Date de la vérification : 12/03/2026",
      "Prochaine vérification avant le 12 mars 2027",
    ]);
    expect(detectDocumentDates(b)).toEqual({ expiresOn: "2027-03-12", issuedOn: "2026-03-12", readable: true });
    const a = await pdf(["Attestation d'assurance", "Valable jusqu’au 31.12.2027"]);
    expect(detectDocumentDates(a).expiresOn).toBe("2027-12-31");
  });
  it("une date isolée n'est jamais prise pour une échéance ; photo non lue", async () => {
    expect(detectDocumentDates(await pdf(["Kbis", "Immatriculation 04/05/2019", "Édité le 10/11/2026"]))).toMatchObject(
      { expiresOn: null, issuedOn: "2026-11-10", readable: true },
    );
    expect(detectDocumentDates(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))).toEqual({
      expiresOn: null,
      issuedOn: null,
      readable: false,
    });
    // Échéance antérieure à la date du document : écartée.
    expect(detectDocumentDates(await pdf(["Fait le 10/10/2026", "valable jusqu'au 01/01/2026"])).expiresOn).toBeNull();
  });
});
