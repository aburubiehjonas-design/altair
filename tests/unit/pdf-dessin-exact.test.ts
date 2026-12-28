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
  it("mercuriale : fournisseur répété, textes au bord de leur colonne, saut de page au milieu d'une ligne haute", async () => {
    const mots = (n: number) => Array.from({ length: n }, (_, i) => `m${i}`).join(" ");
    // Des noms de toutes les longueurs : le retour à la ligne tombe juste avant, juste sur et juste après le bord.
    const l = Array.from({ length: 34 }, (_, i) => [
      i < 3 ? `Fictif ${"Primeurs du Marché ".repeat(4)}` : "x".repeat(20 + i),
      mots(i),
      i % 5 ? `${i}` : "Donnée manquante",
      "1".repeat(i),
    ]);
    await fige("dessin-mercuriale-bords.txt", await renderExportPdf(table(l, { note: mots(90) })));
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
      etat("partiel", "3 jours signés sur 5, reste la dernière semaine"),
      etat("a_resigner", "x"),
      etat("non_signe", "x"),
      etat("aucun", "x"),
    ];
    const codes = ["work", "conge_paye", "accident_trajet", "off", "recup_bande", "evenement_familial"];
    const mois = (nombre: number): MonthGridInput => ({
      establishment: "Brasserie Fictive",
      monthLabel: "novembre 2026",
      status: "Publié",
      generatedAt: "01/12/2026 à 10:00",
      days,
      groups: [
        {
          name: "Salle",
          rows: Array.from({ length: nombre }, (_, i) => ({
            name: `Fictif ${"Personne".repeat(1 + (i % 6))}${i}`,
            contract: "35h",
            cells: days.map((_, j) => ({ text: "7h", style: codes[j % codes.length]! })),
            hours: "196h",
            workedDays: 28,
            signature: signatures[i % signatures.length],
          })),
        },
      ],
      totalHours: "1176h",
    });
    await fige("dessin-planning-du-mois.txt", await renderMonthPlanningPdf(mois(18)), 2);
  });
});
