import { describe, expect, it } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import { reviewSheetMissing, reviewSheetSchema } from "@/lib/services/team/team-development";
import { reviewReportPdf } from "@/lib/team/review-pdf";

// Données fictives uniquement.
describe("fiche d'entretien professionnel (v0.389)", () => {
  it("les 5 points du compte rendu sont exigés avant signature", () => {
    const empty = reviewSheetSchema.parse({});
    expect(reviewSheetMissing("professionnel", empty)).toHaveLength(5);
    const full = reviewSheetSchema.parse({
      competences: "a",
      career: "b",
      trainingWishes: "c",
      evolutionWishes: "d",
      checks: { cpf: true },
    });
    expect(reviewSheetMissing("professionnel", full)).toEqual([]);
    expect(reviewSheetMissing("etat_des_lieux", { ...full, checks: {} })).toEqual([
      "Information CPF et conseil en évolution professionnelle",
    ]);
    expect(reviewSheetMissing("annuel", reviewSheetSchema.parse({ summary: "ok" }))).toEqual([]);
  });

  it("PDF avec les deux signatures tracées", async () => {
    const c = createCanvas(120, 40);
    const g = c.getContext("2d");
    g.strokeStyle = "#0b2a66";
    g.beginPath();
    g.moveTo(5, 30);
    g.lineTo(110, 8);
    g.stroke();
    const png = new Uint8Array(c.toBuffer("image/png"));
    const at = new Date("2026-12-13T10:00:00Z");
    const pdf = await reviewReportPdf({
      kind: "etat_des_lieux",
      doneOn: "2026-12-13",
      summary: null,
      objectives: null,
      trainingWishes: "Vins",
      employeeComment: null,
      competences: "Service",
      career: "Serveuse",
      evolutionWishes: "Chef de rang",
      checks: { cpf: true, formation: true },
      employeeSignature: png,
      employeeSignedAt: at,
      reviewerSignature: png,
      reviewerSignedAt: at,
      reviewer: "Responsable Fictif",
      employee: { firstName: "Lina", lastName: "Fictive", team: "Salle" },
    });
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1500);
  });
});
