/**
 * Mise en page exacte de trois documents imprimés : places, tailles, couleurs et ordre du dessin. Les autres essais disent ce
 * qui est écrit ; celui-ci voit un décalage d'un point ou une couleur changée. Changement voulu : relancer ce fichier avec -u,
 * puis regarder le PDF avant d'enregistrer. Données fictives.
 */
import { describe, expect, it } from "vitest";
import { renderExportPdf, type ExportTable } from "@/lib/purchasing/mercuriale-export";
import type { MonthGridInput, MonthGridSignature } from "@/lib/team/planning-month-grille";
import { renderMonthPlanningPdf } from "@/lib/team/planning-month-pdf";
import { dessinDuPdf } from "../aides/pdf-dessin";
import { testPng } from "../fixtures/png";

const table = (rows: ExportTable["rows"], o: Partial<ExportTable> = {}): ExportTable => ({
  fileBase: "essai",
  title: "Mercuriale fictive",
  subtitle: "Fournisseur Fictif, le 28/12/2026",
  head: ["Fournisseur", "Produit", "Prix HT", "Contenu"],
  money: ["Prix HT"],
  widths: [2, 3, 1, 1],
  rows,
  ...o,
});
const fige = async (fichier: string, pdf: Uint8Array, depuis = 1) =>
  expect(await dessinDuPdf(pdf, depuis)).toMatchFileSnapshot(`./textes/${fichier}`);

describe("mise en page au point près", () => {
  it("mercuriale : nom long sur plusieurs lignes, prix, donnée manquante, note", async () => {
    const long = Array.from({ length: 60 }, (_, i) => `Produit${i}`).join(" ");
    const t = table(
      [
        ["Fictif Primeurs", "Citron", "1234,5", "1"],
        ["Fictif Primeurs", long, "2,25", "6"],
        ["Fictif Marée", "Bar", "Donnée manquante", null],
      ],
      { title: long, subtitle: long, note: Array.from({ length: 40 }, () => "remarque").join(" "), footer: "essai" },
    );
    await fige("dessin-mercuriale.txt", await renderExportPdf(t));
  });
  it("mercuriale vide, puis une seule ligne", async () => {
    await fige("dessin-mercuriale-vide.txt", await renderExportPdf(table([])));
    await fige("dessin-mercuriale-une-ligne.txt", await renderExportPdf(table([["A", "B", "1", "2"]])));
  });
  it("mercuriale sur deux pages : la note passe à la suite", async () => {
    const pleine = Array.from({ length: 30 }, (_, i) => [`F${i}`, "P", "1,1", "2"]);
    const note = Array.from({ length: 60 }, () => "remarque").join(" ");
    await fige(
      "dessin-mercuriale-suite.txt",
      await renderExportPdf(table(pleine, { note, title: "Mercuriale ".repeat(30) })),
    );
  });
  it("planning du mois : signatures, images et règles de paie", async () => {
    const signe = (png: Uint8Array | null, n: number): MonthGridSignature => ({
      status: "signe",
      label: "Signé",
      png,
      periods: Array.from({ length: n }, (_, i) => ({ label: `Période ${i + 1}`, signedAt: "01/12 à 09:00" })),
    });
    const etat = (status: MonthGridSignature["status"], label: string) => ({ status, label }) as MonthGridSignature;
    const days = Array.from({ length: 28 }, (_, i) => ({ day: i + 1, weekday: "L", weekend: false, holiday: null }));
    const signatures = [
      signe(testPng(300, 60), 1),
      signe(testPng(40, 200), 3),
      etat("partiel", "3 jours sur 5"),
      etat("a_resigner", "x"),
      etat("non_signe", "x"),
      etat("aucun", "x"),
    ];
    const mois: MonthGridInput = {
      establishment: "Brasserie Fictive",
      monthLabel: "novembre 2026",
      status: "Publié",
      generatedAt: "01/12/2026 à 10:00",
      days,
      groups: [
        {
          name: "Salle",
          rows: signatures.map((signature, i) => ({
            name: `Fictif Personne${i}`,
            contract: "35h",
            cells: days.map(() => ({ text: "7h", style: "work" })),
            hours: "196h",
            workedDays: 28,
            signature,
          })),
        },
      ],
      totalHours: "1176h",
    };
    await fige("dessin-planning-du-mois.txt", await renderMonthPlanningPdf(mois), 2);
  });
});
