/**
 * Planning du mois en PDF (A4 paysage), pour la ou le comptable : un tableau unique, salariés groupés par poste à
 * gauche, une colonne par jour du 1er à la fin du mois. Chaque case : heures du jour (jour travaillé), « R » (repos),
 * code coloré pour une absence (« AM » arrêt maladie, « CP » congé payé…), « - » hors contrat. Légende en bas de page.
 * Polices standard de pdf-lib : caractères hors WinAnsi remplacés.
 */
import { preparerDocument } from "./planning-month-dessin";
import type { MonthGridInput } from "./planning-month-grille";
import { mesurer } from "./planning-month-mesures";
import { pagesDuTableau } from "./planning-month-tableau";
import { numeroterLesPages, pagesDesRegles, pagesDesSignatures } from "./planning-month-annexes";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

export async function renderMonthPlanningPdf(p: MonthGridInput): Promise<Uint8Array> {
  const d = await preparerDocument(p);
  const g = await mesurer(d);
  await pagesDuTableau(d, g);
  if (g.hasSignature) await pagesDesSignatures(d, g);
  pagesDesRegles(d, g);
  numeroterLesPages(d);
  return enregistrerPdf(d.doc);
}
