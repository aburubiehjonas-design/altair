/**
 * Planning du mois et feuille de présence en PDF : aucun horaire coupé (audit 360°, chantier 12, C12-222 et C12-223).
 * Avec beaucoup de colonnes de paie, « 10h30 » se lisait « 10… » et le 12 du mois « 1… ».
 */
import { PDFDocument } from "pdf-lib";
import { extractText, getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";
import type { MonthGridCell, MonthGridInput } from "@/lib/team/planning-month-grille";
import { renderMonthPlanningPdf } from "@/lib/team/planning-month-pdf";
import { renderPresenceSheetPdf, type PresencePdfInput } from "@/lib/team/presence-sheet-pdf";

const lire = async (pdf: Uint8Array) =>
  (await extractText(await getDocumentProxy(pdf.slice()), { mergePages: false })).text[0]!.replace(/\s+/g, " ");

function mois(charge: boolean): MonthGridInput {
  const cells = Array.from({ length: 31 }, (_, i): MonthGridCell => {
    if (!charge || i > 3) return { text: "10h30", style: "work" };
    return [
      { text: "RC", style: "recuperation" },
      { text: "F", style: "ferie" },
      { text: "FO", style: "formation" },
      { text: "EF", style: "evenement_familial" },
    ][i]!;
  });
  return {
    establishment: "Bistrot fictif",
    monthLabel: "décembre 2026",
    status: "Publié",
    generatedAt: "27/12/2026",
    totalHours: "283h30",
    days: cells.map((_, i) => ({ day: i + 1, weekday: "LMMJVSD"[i % 7]!, weekend: i % 7 > 4, holiday: null })),
    groups: [
      {
        name: "Salle",
        rows: [
          {
            name: "Camille Fictif",
            contract: "35h",
            cells,
            hours: "283h30",
            workedDays: 21.5,
            ...(charge
              ? {
                  bank: "+6h",
                  meals: 3,
                  acompte: "300,00 €",
                  saisie: "50,00 €",
                  signature: { status: "partiel" as const, label: "Partiel" },
                }
              : {}),
          },
        ],
      },
    ],
  };
}

describe("planning du mois en PDF", () => {
  it("un mois chargé en colonnes garde ses heures et ses jours entiers, sur une page plus grande", async () => {
    const pdf = await renderMonthPlanningPdf(mois(true));
    const texte = await lire(pdf);
    expect(texte.match(/10h30/g)).toHaveLength(27);
    for (const jour of ["12", "25", "31"]) expect(texte).toMatch(new RegExp(`(^| )${jour} `));
    expect(texte).toContain("21,5");
    const [tableau, signatures] = (await PDFDocument.load(pdf)).getPages();
    expect(tableau!.getWidth()).toBeGreaterThan(842);
    expect(tableau!.getWidth() / tableau!.getHeight()).toBeCloseTo(841.89 / 595.28, 3);
    expect(signatures!.getWidth()).toBeCloseTo(841.89, 1);
  });

  it("un mois simple reste en A4", async () => {
    const [tableau] = (await PDFDocument.load(await renderMonthPlanningPdf(mois(false)))).getPages();
    expect(tableau!.getSize()).toEqual({ width: 841.89, height: 595.28 });
  });
});

describe("feuille de présence", () => {
  const feuille = (jour: Partial<PresencePdfInput["rows"][number]["days"][number]>, noms = "Camille Fictif") =>
    renderPresenceSheetPdf({
      establishment:
        noms.length > 40 ? "Boulangerie artisanale traditionnelle des Trois Provinces fictives" : "Bistrot fictif",
      periodLabel: "du 1er au 31 décembre 2026",
      generatedAt: "27/12/2026 10:00",
      newPagePerEmployee: true,
      kioskSignatures: new Map(),
      rows: [
        {
          employee: { name: noms, team: "Salle" },
          plannedMin: 600,
          workedMin: 600,
          daysPresent: 21,
          daysEmarged: 19,
          daysMissing: 2,
          daysIncomplete: 0,
          signature: { status: "a_signer", label: "Non signé", signedAt: null, png: null, detail: "" },
          days: [
            {
              date: "2026-12-01",
              planned: [],
              absences: [],
              arrival: null,
              departure: null,
              plannedMin: 0,
              workedMin: null,
              breakMin: null,
              validated: false,
              incomplete: false,
              proof: "manquant",
              ...jour,
            },
          ],
        },
      ],
    });
  const shift = (start: string, end: string) => ({ start, end, breakMinutes: 0 });

  it("trois shifts dans la journée s'affichent en entier", async () => {
    const planned = [shift("06:00", "08:00"), shift("10:00", "15:00"), shift("18:00", "00:30")];
    const texte = await lire(await feuille({ planned }));
    for (const s of planned) expect(texte).toContain(`${s.start}-${s.end}`);
  });

  it("une demi-journée d'absence se lit à côté du shift travaillé", async () => {
    const texte = await lire(
      await feuille({ planned: [shift("18:00", "23:00")], absences: [{ kind: "conge_paye", part: "matin" }] }),
    );
    expect(texte).toContain("18:00-23:00");
    expect(texte).toContain("Congé payé (1/2 j)");
  });

  it("un nom d'établissement très long ne pousse pas la période hors de la page", async () => {
    const texte = await lire(await feuille({}, "Marie-Christine de Montesquiou-Fezensac Fictive"));
    expect(texte).toContain("du 1er au 31 décembre 2026");
    expect(texte).toContain("Édité le 27/12/2026 10:00 par ALTAIR");
    expect(texte).not.toContain("Trois Provinces fictives");
  });
});
