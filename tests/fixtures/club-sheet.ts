/**
 * Fiche de groupe du Club FICTIVE (agence, groupe, menu et prix inventés), même mise en page que les vraies fiches
 * (positions relevées le 17/12/2026). Les vraies fiches ne sont jamais versionnées : tarifs confidentiels.
 */
import { PDFDocument, StandardFonts } from "pdf-lib";
import type { SheetItem } from "@/lib/groups/club-pdf";

export const FICTIONAL_SHEET: SheetItem[] = [
  { s: "RESERVATION", x: 418, y: 742 },
  { s: "LE RESTAURANT EXEMPLE", x: 129, y: 734 },
  { s: "Tarifs confidentiels à ne jamais divulguer aux clients ou guides.", x: 31, y: 704 },
  { s: "FACTURE APRES PASSAGE", x: 408, y: 680 },
  { s: "mardi 19 janvier 2027", x: 372, y: 627 },
  { s: "Client et Référence du Groupe", x: 72, y: 626 },
  { s: "VOYAGES EXEMPLE", x: 83, y: 605 },
  { s: "GRP BETA", x: 94, y: 587 },
  { s: "DEJEUNER", x: 315, y: 586 },
  { s: "12H00", x: 412, y: 586 },
  { s: "40", x: 486, y: 586 },
  { s: "PAX", x: 511, y: 585 },
  { s: "Nationalité :", x: 37, y: 563 },
  { s: "BELGIQUE", x: 114, y: 563 },
  { s: "MENU 2 + KIR + CAFE", x: 127, y: 541 },
  { s: "Tva 10,00 %", x: 265, y: 522 },
  { s: "Tva 20,00 %", x: 332, y: 522 },
  { s: "Nbre Pax", x: 411, y: 522 },
  { s: "Dont Free", x: 465, y: 522 },
  { s: "Prix / pers", x: 518, y: 522 },
  { s: "Nbre Pax", x: 52, y: 521 },
  { s: "Dont Free", x: 119, y: 521 },
  { s: "Prix / Pers", x: 193, y: 521 },
  { s: "28.00 €", x: 275, y: 509 },
  { s: "4.00 €", x: 344, y: 509 },
  { s: "40", x: 64, y: 508 },
  { s: "2", x: 136, y: 508 },
  { s: "32.00 €", x: 193, y: 508 },
  { s: "0", x: 426, y: 508 },
  { s: "0", x: 482, y: 508 },
  { s: "0.00 €", x: 521, y: 508 },
  { s: "VELOUTE DE SAISON", x: 78, y: 469 },
  { s: "POULET RÔTI - GRATIN", x: 72, y: 453 },
  { s: "TARTE DU JOUR", x: 151, y: 438 },
  { s: "°°°°", x: 202, y: 423 },
  { s: "KIR ET CAFE", x: 124, y: 408 },
  { s: "DIVERS", x: 463, y: 346 },
  { s: "Divers 10 %", x: 413, y: 330 },
  { s: "Divers 20 %", x: 505, y: 330 },
  { s: "10.00 €", x: 420, y: 316 },
  { s: "0.00 €", x: 512, y: 316 },
  { s: "Total :", x: 441, y: 300 },
  { s: "10.00 €", x: 478, y: 300 },
  { s: "GRP 1 : 20 PAX ARRIVEE 11H45 DEPART 13H15", x: 80, y: 270 },
  { s: "GRP 2 : 20 PAX ARRIVEE 12H30", x: 80, y: 262 },
  { s: "Pain et carafes eau sont inclus !", x: 132, y: 254 },
  { s: "INFOS", x: 39, y: 189 },
  { s: "Synthèse comptable", x: 436, y: 99 },
];

/** La même fiche en vrai PDF (pdf-lib), pour tester la lecture du fichier de bout en bout. */
export async function fictionalSheetPdf(items: SheetItem[] = FICTIONAL_SHEET): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.32, 841.92]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const i of items) page.drawText(i.s, { x: i.x, y: i.y, size: 9, font });
  return doc.save();
}
