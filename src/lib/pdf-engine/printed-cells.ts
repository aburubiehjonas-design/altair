/**
 * AltairPDF, « Excel en PDF » : ce qu'un classeur n'imprime pas (feuilles, lignes et colonnes masquées, cellules hors de
 * la zone d'impression). Le contrôle du PDF ne doit pas les croire perdues, et la personne doit le savoir. Règles pures.
 */
import { strFromU8, strToU8 } from "fflate";
import { openZip } from "@/lib/files/unzip";
import { balises, balisesSeules, remplacerBalises } from "@/lib/files/balises";
import { compteur, type Morceaux, parMorceaux, remplacerParMorceaux, zipParMorceaux } from "@/lib/files/par-morceaux";
import { attr, colTags, columnNumber, MAX_COLUMNS, MAX_UNZIPPED, plain, premiers, relsOf } from "./sheet-fit";

type Area = { c0: number; c1: number; r0: number; r1: number };
/** Feuilles, zones et colonnes masquées au plus : un vrai classeur en a quelques dizaines. */
const MAX_FRAMES = 1000;
/** Zones d'impression d'une feuille au plus : chacune est relue pour chaque cellule. */
const MAX_AREAS = 100;
/** Contenu d'une cellule au plus (Excel s'arrête à 32 767 signes) : au-delà, elle est laissée telle quelle. */
const MAX_CELL = 1_000_000;
const shut = (tag: string) => /\shidden="(1|true)"/.test(tag);

/** « 'Prix'!$A$1:$D$20,'Prix'!$F:$G » → cadres ; colonnes ou lignes entières acceptées. */
function areasOf(text: string): Area[] {
  return [...text.matchAll(/!\$?([A-Z]{1,3})?\$?(\d+)?(?::\$?([A-Z]{1,3})?\$?(\d+)?)?/g)].map((m) => ({
    c0: m[1] ? columnNumber(m[1]) : 1,
    c1: (m[3] ?? m[1]) ? columnNumber((m[3] ?? m[1])!) : Infinity,
    r0: Number(m[2] ?? 1),
    r1: Number(m[4] ?? m[2] ?? Infinity),
  }));
}

/** Le même classeur sans ce qui ne s'imprime pas. Rend null si tout s'imprime. */
export const printedOnly = (book: Uint8Array) => parMorceaux(printed(book));

function* printed(book: Uint8Array): Morceaux<{ bytes: Uint8Array; sheets: string[]; cells: boolean } | null> {
  let size = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = openZip(book, { filter: (f) => (size += f.originalSize) <= MAX_UNZIPPED });
  } catch {
    return null;
  }
  const main = files["xl/workbook.xml"];
  if (size > MAX_UNZIPPED || !main) return null;
  const workbook = strFromU8(main);
  const rels = relsOf(files, "xl/workbook.xml");
  const areas = new Map<number, Area[]>();
  const fatigue = compteur();
  for (const name of balises(workbook, "definedName")) {
    if (fatigue(0)) yield;
    if (attr(name.attributs, "name") === "_xlnm.Print_Area")
      areas.set(Number(attr(name.attributs, "localSheetId")), areasOf(plain(name.contenu ?? "")).slice(0, MAX_AREAS));
  }
  const sheets: string[] = [];
  let cells = false;
  const tags = premiers(balisesSeules(workbook, "sheet"), MAX_FRAMES + 1);
  if (tags.length > MAX_FRAMES) return null;
  // Chaque partie n'est lue qu'une fois : des feuilles qui désignent la même ne la font pas relire (C13-077).
  const seen = new Set<string>();
  for (const [i, tag] of tags.entries()) {
    const path = rels.find((r) => r.id === attr(tag, "r:id"))?.path;
    if (!path || seen.has(path) || !Object.hasOwn(files, path)) continue;
    seen.add(path);
    yield;
    const data = files[path]!;
    const xml = strFromU8(data);
    if (/^(very)?hidden$/i.test(attr(tag, "state") ?? "")) {
      sheets.push(plain(attr(tag, "name") ?? ""));
      files[path] = strToU8(remplacerBalises(xml, "sheetData", () => "<sheetData/>"));
      continue;
    }
    // Relu pour chaque cellule : une place par colonne, et non une liste de réglages à parcourir (C13-173).
    const columns = new Uint8Array(MAX_COLUMNS + 1);
    for (const t of colTags(xml).filter(shut).slice(0, MAX_FRAMES)) {
      const [from, to] = [Number(attr(t, "min")), Number(attr(t, "max"))];
      if (from >= 1 && to >= from) columns.fill(1, from, to + 1);
    }
    const someHidden = columns.includes(1);
    const area = areas.get(i);
    const isPrinted = (c: number, r: number) =>
      !columns[c] && (!area?.length || area.some((a) => c >= a.c0 && c <= a.c1 && r >= a.r0 && r <= a.r1));
    let gone = false;
    const next = yield* remplacerParMorceaux(xml, "row", fatigue, function* (row, open, close) {
      if (shut(open)) {
        gone ||= row.includes("<c ");
        return "";
      }
      if (!someHidden && !area?.length) return row;
      const inside = yield* remplacerParMorceaux(
        row.slice(open.length, -close.length),
        "c",
        fatigue,
        function* (cell, head) {
          if (fatigue(cell.length)) yield;
          const at = /^([A-Z]{1,3})(\d+)$/.exec(attr(head, "r") ?? "");
          if (!at || isPrinted(columnNumber(at[1]!), Number(at[2]))) return cell;
          gone = true;
          return "";
        },
      );
      return open + inside + close;
    });
    if (!gone) continue;
    cells = true;
    // Les formules gardent leur résultat affiché : un total ne doit pas être recalculé sans les lignes masquées.
    files[path] = strToU8(
      yield* remplacerParMorceaux(next, "c", fatigue, function* (cell) {
        if (fatigue(cell.length)) yield;
        return cell.length <= MAX_CELL && cell.includes("<v>") ? remplacerBalises(cell, "f", () => "") : cell;
      }),
    );
  }
  return sheets.length || cells ? { bytes: yield* zipParMorceaux(files), sheets, cells } : null;
}
