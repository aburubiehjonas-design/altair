/**
 * AltairPDF, « Word en PDF » (tour 123) : dates automatiques, totaux de tableau, « SI » et propriétés gardent la valeur que le
 * document montre. LibreOffice les recalculait : la date d'un devis devenait celle du jour, un total disparaissait.
 * Numéros de page, sommaire et liens restent des champs. Règles pures, en une seule lecture.
 */
import { strFromU8, strToU8 } from "fflate";
import { compteur, parMorceaux, remplacerParMorceaux, zipParMorceaux, type Morceaux } from "@/lib/files/par-morceaux";
import { attr } from "./sheet-fit";
import { SLIDE_PARTS, WORD_PARTS, partsOf, tagsOf, without } from "./office-hidden";

/** Champs dont la valeur affichée est gardée. */
const KEPT =
  /^\s*(?:=|(?:DATE|TIME|CREATEDATE|SAVEDATE|PRINTDATE|EDITTIME|FILENAME|FILESIZE|TEMPLATE|AUTHOR|TITLE|SUBJECT|KEYWORDS|COMMENTS|USERNAME|USERINITIALS|USERADDRESS|LASTSAVEDBY|REVNUM|NUMWORDS|NUMCHARS|DOCPROPERTY|INFO|IF|COMPARE|SEQ)(?![A-Z]))/i;
const TODAY = /^\s*(?:DATE|TIME)(?![A-Z])/i;
const PAGED = /^\s*(?:PAGE|NUMPAGES|SECTION|SECTIONPAGES)(?![A-Z])/i;
/** Champs les uns dans les autres, et morceaux à retirer, au plus : au-delà, le document reste tel quel. */
const DEEPEST = 50;
const MOST = 500_000;
/** Début d'un champ, seul lu pour savoir ce qu'il est. */
const CODE = 200;

interface Field {
  code: string;
  /** Avant le résultat : le texte y décrit le champ et ne se voit pas. */
  asking: boolean;
  /** Sa description contient un numéro de page : sa valeur change d'une page à l'autre. */
  paged: boolean;
  /** Un résultat est enregistré. */
  shown: boolean;
  cuts: [number, number][];
}

/** Texte où les champs voulus sont remplacés par leur valeur. */
export function* fieldsAsShown(xml: string): Morceaux<{ xml: string; today: boolean; paged: boolean }> {
  const same = { xml, today: false, paged: false };
  if (!/<w:(fldChar|fldSimple)[\s>]/.test(xml)) return same;
  const fatigue = compteur();
  const open: Field[] = [];
  const cuts = new Map<number, number>();
  let text: { start: number; from: number } | null = null;
  let mark = -1;
  let today = false;
  let paged = false;
  let found = 0;
  const cut = (f: Field | undefined, a: number, b: number) => {
    found++;
    f?.cuts.push([a, b]);
  };
  const outer = () => open.find((f) => f.asking);
  const end = (f: Field | undefined) => {
    if (!f?.shown || !KEPT.test(f.code)) return;
    today ||= TODAY.test(f.code);
    paged ||= f.paged;
    for (const [a, b] of f.cuts) cuts.set(a, b);
  };
  for (const t of tagsOf(xml, "w:fldChar|w:fldSimple|w:instrText|w:t")) {
    if (fatigue(t.attrs.length)) yield;
    if (open.length > DEEPEST || found > MOST) return same;
    if (t.name === "w:t" || t.name === "w:instrText") {
      if (t.empty) continue;
      if (!t.closes) {
        text = { start: t.start, from: t.end };
        continue;
      }
      if (!text) continue;
      const asked = outer();
      const inner = open.at(-1);
      if (t.name === "w:instrText" && inner?.asking && inner.code.length < CODE)
        inner.code += xml.slice(text.from, Math.min(t.start, text.from + CODE));
      if (asked) cut(asked, text.start, t.end);
      else if (t.start > text.from) for (const f of open) f.shown = true;
      text = null;
    } else if (t.name === "w:fldSimple") {
      if (t.empty) continue;
      if (!t.closes)
        open.push({
          code: attr(t.attrs, "w:instr") ?? "",
          asking: false,
          paged: false,
          shown: false,
          cuts: [[t.start, t.end]],
        });
      else {
        const f = open.pop();
        cut(f, t.start, t.end);
        end(f);
      }
    } else if (t.closes) {
      // « <w:fldChar>…</w:fldChar> » : données d'un champ, retirées avec lui.
      const last = open.at(-1)?.cuts.at(-1);
      if (last?.[0] === mark) last[1] = t.end;
    } else {
      mark = t.start;
      const kind = attr(t.attrs, "w:fldCharType");
      if (kind === "begin") open.push({ code: "", asking: true, paged: false, shown: false, cuts: [] });
      const f = open.at(-1);
      cut(f, t.start, t.end);
      if (kind === "separate" && f) f.asking = false;
      if (kind === "end") {
        open.pop();
        // Un champ dans la description d'un autre part avec elle.
        const asked = outer();
        if (asked && f && PAGED.test(f.code)) asked.paged = true;
        if (asked && f) for (const c of f.cuts) cut(asked, c[0], c[1]);
        end(f);
      }
    }
  }
  if (!cuts.size) return same;
  const sorted = [...cuts].sort((a, b) => a[0] - b[0]);
  return { xml: without(xml, sorted), today, paged };
}

/** Diapositive où la date et l'heure automatiques sont écrites comme du texte. */
function* datesAsShown(xml: string): Morceaux<{ xml: string; today: boolean; paged: boolean }> {
  if (!xml.includes('type="datetime')) return { xml, today: false, paged: false };
  const next = yield* remplacerParMorceaux(xml, "a:fld", compteur(), function* (raw, open, close) {
    if (!/\stype="datetime/.test(open) || !/<a:t>[^<]/.test(raw)) return raw;
    return `<a:r>${raw.slice(open.length, -close.length)}</a:r>`;
  });
  return { xml: next, today: next !== xml, paged: false };
}

/** Le document a-t-il une date du jour ? Pour les anciens formats, où elle ne peut pas être figée. */
export async function hasToday(word: Uint8Array): Promise<boolean> {
  return (await withSavedFields(word))?.today ?? false;
}

/** Document Word ou PowerPoint dont les champs montrent leur valeur enregistrée ; null s'il n'y a rien à changer. */
export const withSavedFields = (bytes: Uint8Array) => parMorceaux(savedFields(bytes));

function* savedFields(bytes: Uint8Array): Morceaux<{ bytes: Uint8Array; today: boolean; paged: boolean } | null> {
  const files = partsOf(bytes, () => true);
  if (!files) return null;
  let changed = false;
  let today = false;
  let paged = false;
  for (const name of Object.keys(files).filter((n) => WORD_PARTS.test(n) || SLIDE_PARTS.test(n))) {
    yield;
    const xml = strFromU8(files[name]!);
    const next = yield* name.startsWith("ppt/") ? datesAsShown(xml) : fieldsAsShown(xml);
    if (next.xml === xml) continue;
    files[name] = strToU8(next.xml);
    changed = true;
    today ||= next.today;
    paged ||= next.paged;
  }
  return changed ? { bytes: yield* zipParMorceaux(files), today, paged } : null;
}
