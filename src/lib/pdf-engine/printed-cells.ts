/**
 * AltairPDF, « Excel en PDF » : ce qu'un classeur n'imprime pas (feuilles, lignes et colonnes masquées, cellules hors de
 * la zone d'impression). Le contrôle du PDF ne doit pas les croire perdues, et la personne doit le savoir. Règles pures.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { attr, columnNumber, MAX_UNZIPPED, plain, relsOf } from "./sheet-fit";

type Area = { c0: number; c1: number; r0: number; r1: number };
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
export function printedOnly(book: Uint8Array): { bytes: Uint8Array; sheets: string[]; cells: boolean } | null {
  let size = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(book, { filter: (f) => (size += f.originalSize) <= MAX_UNZIPPED });
  } catch {
    return null;
  }
  const main = files["xl/workbook.xml"];
  if (size > MAX_UNZIPPED || !main) return null;
  const workbook = strFromU8(main);
  const rels = relsOf(files, "xl/workbook.xml");
  const areas = new Map(
    [...workbook.matchAll(/(<definedName\s[^>]*>)([^<]*)</g)]
      .filter(([, tag]) => attr(tag!, "name") === "_xlnm.Print_Area")
      .map(([, tag, text]) => [Number(attr(tag!, "localSheetId")), areasOf(plain(text!))]),
  );
  const sheets: string[] = [];
  let cells = false;
  for (const [i, [tag]] of [...workbook.matchAll(/<sheet\s[^>]*>/g)].entries()) {
    const path = rels.find((r) => r.id === attr(tag, "r:id"))?.path;
    const data = path ? files[path] : undefined;
    if (!data || !path) continue;
    const xml = strFromU8(data);
    if (/^(very)?hidden$/i.test(attr(tag, "state") ?? "")) {
      sheets.push(plain(attr(tag, "name") ?? ""));
      files[path] = strToU8(xml.replace(/<sheetData>.*<\/sheetData>/s, "<sheetData/>"));
      continue;
    }
    const columns = [...xml.matchAll(/<col\s[^>]*>/g)]
      .filter(([t]) => shut(t))
      .map(([t]) => [Number(attr(t, "min")), Number(attr(t, "max"))] as const);
    const area = areas.get(i);
    const printed = (c: number, r: number) =>
      !columns.some(([from, to]) => c >= from && c <= to) &&
      (!area?.length || area.some((a) => c >= a.c0 && c <= a.c1 && r >= a.r0 && r <= a.r1));
    let gone = false;
    const next = xml.replace(/<row\s[^>]*[^/]>.*?<\/row>/gs, (row) => {
      const head = /^<row\s[^>]*>/.exec(row)![0];
      if (shut(head)) {
        gone ||= row.includes("<c ");
        return "";
      }
      if (!columns.length && !area?.length) return row;
      return row.replace(/<c\s[^>]*?(?:\/>|>.*?<\/c>)/gs, (cell) => {
        const at = /\sr="([A-Z]{1,3})(\d+)"/.exec(cell);
        if (!at || printed(columnNumber(at[1]!), Number(at[2]))) return cell;
        gone = true;
        return "";
      });
    });
    if (!gone) continue;
    cells = true;
    // Les formules gardent leur résultat affiché : un total ne doit pas être recalculé sans les lignes masquées.
    files[path] = strToU8(next.replace(/<f[^>]*(?:\/>|>[^<]*<\/f>)(?=<v>)/g, ""));
  }
  return sheets.length || cells ? { bytes: zipSync(files, { level: 1 }), sheets, cells } : null;
}
