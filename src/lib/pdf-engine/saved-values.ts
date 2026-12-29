/**
 * AltairPDF, « Excel en PDF » (tour 123) : le PDF montre les valeurs enregistrées dans le classeur, celles qu'Excel a calculées.
 * LibreOffice recalcule certaines formules à l'ouverture : celles qu'il ne connaît pas (RECHERCHEX, TRIER, FILTRE…) devenaient
 * « #NOM? » à la place d'un montant. Une formule qui a son résultat est donc remplacée par ce résultat. Règles pures.
 */
import { strFromU8, strToU8 } from "fflate";
import { balises, balisesSeules } from "@/lib/files/balises";
import { compteur, parMorceaux, remplacerParMorceaux, zipParMorceaux, type Morceaux } from "@/lib/files/par-morceaux";
import { openZip } from "@/lib/files/unzip";
import { attr, MAX_UNZIPPED } from "./sheet-fit";

const SHEET = /^xl\/worksheets\/[^/]+\.xml$/;

/** Place d'une balise dans une cellule, et son contenu ; null si elle n'y est pas. */
function tagIn(cell: string, name: string): { start: number; end: number; open: string; text: string } | null {
  let start = cell.indexOf(`<${name}`);
  while (start >= 0 && !/[\s/>]/.test(cell[start + name.length + 1] ?? "")) start = cell.indexOf(`<${name}`, start + 1);
  const shut = start < 0 ? -1 : cell.indexOf(">", start);
  if (shut < 0) return null;
  const open = cell.slice(start, shut + 1);
  if (open.endsWith("/>")) return { start, end: shut + 1, open, text: "" };
  const close = cell.indexOf(`</${name}>`, shut);
  return close < 0 ? null : { start, end: close + name.length + 3, open, text: cell.slice(shut + 1, close) };
}

/**
 * Fonctions que LibreOffice 7.4 ne sait pas calculer (TEXTE : « 0,00 » se lit autrement selon la langue), valeurs d'un autre classeur, et ce qui dépend de la machine : seul le
 * résultat enregistré a un sens.
 */
const ONLY_SAVED =
  /_xlws\.|\b(?:XLOOKUP|XMATCH|LET|LAMBDA|UNIQUE|SORTBY|SEQUENCE|RANDARRAY|VSTACK|HSTACK|TOCOL|TOROW|WRAPROWS|WRAPCOLS|TAKE|DROP|EXPAND|CHOOSECOLS|CHOOSEROWS|TEXTBEFORE|TEXTAFTER|TEXTSPLIT|MAP|REDUCE|SCAN|BYROW|BYCOL|MAKEARRAY|ISOMITTED|VALUETOTEXT|ARRAYTOTEXT|GROUPBY|PIVOTBY|IMAGE|CELL|INFO|TEXT)\(|\[\d+\]/i;
/** Rôle d'une cellule calculée : `saved`, son résultat remplace la formule ; `again`, elle est calculée de nouveau ; sinon rien. */
type Use = "saved" | "again" | null;

/** Formule d'une cellule et son rôle. `stale` : l'auteur du fichier demande un nouveau calcul à l'ouverture. */
function formulaIn(cell: string, open: string, stale: boolean) {
  const f = tagIn(cell, "f");
  if (!f) return null;
  const v = tagIn(cell, "v");
  // Une valeur vide est un vrai résultat pour du texte ; pour le reste, rien n'a été calculé.
  const known = v !== null && (v.text !== "" || attr(open, "t") === "str");
  let use: Use = null;
  // Un lien reste cliquable.
  if (known && !/\bHYPERLINK\(/i.test(f.text)) {
    if (!stale) use = "saved";
    else if (!ONLY_SAVED.test(f.text)) use = "again";
    else if (v.text !== "0" && v.text !== "") use = "saved";
  }
  return { ...f, v, use };
}

/** `today` : date du jour gardée à celle de l'enregistrement ; `old` : résultats qui peuvent dater, faute de savoir les recalculer. */
type Saved = { bytes: Uint8Array; today: boolean; old: boolean };

/** Le classeur avec ses valeurs enregistrées à la place des formules ; null s'il n'y a rien à changer. */
export const withSavedValues = (book: Uint8Array) => parMorceaux(savedValues(book));

function* savedValues(book: Uint8Array): Morceaux<Saved | null> {
  let size = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = openZip(book, { filter: (f) => (size += f.originalSize) <= MAX_UNZIPPED });
  } catch {
    return null;
  }
  if (size > MAX_UNZIPPED) return null;
  const [calc] = balisesSeules(files["xl/workbook.xml"] ? strFromU8(files["xl/workbook.xml"]) : "", "calcPr");
  const stale = /\sfullCalcOnLoad="(1|true)"/.test(calc ?? "");
  const fatigue = compteur();
  let changed = false;
  let today = false;
  let old = false;
  for (const path of Object.keys(files).filter((p) => SHEET.test(p))) {
    yield;
    const xml = strFromU8(files[path]!);
    if (!xml.includes("<f")) continue;
    // Une formule partagée n'est écrite qu'une fois : si une seule cellule en a encore besoin, toutes la gardent.
    let shared = false;
    for (const c of balises(xml, "c")) {
      if (fatigue(c.contenu?.length ?? 0)) yield;
      const f = c.contenu?.includes("<f") ? formulaIn(c.contenu, c.attributs, stale) : null;
      if (f && f.use !== "saved" && attr(f.open, "t") === "shared") shared = true;
    }
    const next = yield* remplacerParMorceaux(xml, "c", fatigue, function* (cell, open) {
      if (fatigue(cell.length)) yield;
      const f = cell.includes("<f") ? formulaIn(cell, open, stale) : null;
      if (f?.use === "again" && f.v) return cell.slice(0, f.v.start) + cell.slice(f.v.end);
      if (f?.use !== "saved" || (shared && attr(f.open, "t") === "shared")) return cell;
      today ||= /\b(TODAY|NOW)\(/i.test(f.text);
      old ||= stale;
      return cell.slice(0, f.start) + cell.slice(f.end);
    });
    if (next === xml) continue;
    files[path] = strToU8(next);
    changed = true;
  }
  return changed ? { bytes: yield* zipParMorceaux(files), today, old } : null;
}
