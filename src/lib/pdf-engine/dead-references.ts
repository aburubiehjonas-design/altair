/**
 * AltairPDF, « Word en PDF » (tour 54). Un renvoi Word (« voir l'article 3 ») dont la cible a été supprimée garde à l'écran et
 * à l'impression le dernier texte connu. LibreOffice, lui, refait le renvoi et écrit « Reference source not found » à la place.
 * L'ordre de recalcul est retiré ici : le texte que Word montre reste.
 */
import { strFromU8, strToU8 } from "fflate";
import { compteur, parMorceaux, remplacerMotif, zipParMorceaux, type Morceaux } from "@/lib/files/par-morceaux";
import { openZip } from "@/lib/files/unzip";

const PART = /^word\/(document|footnotes|endnotes|header\d*|footer\d*)\.xml$/;
const MAX_TEXT = 200 * 1024 * 1024;

/** Cible d'un renvoi ; null pour tout autre champ. Règle pure. */
export function referenceTarget(order: string): string | null {
  return /^\s*(?:REF|PAGEREF|NOTEREF)\s+(?:"|&quot;)?([^\s"&\\]+)/i.exec(order)?.[1]?.toLowerCase() ?? null;
}

type Field = { order: string; places: number[]; result: boolean };

/** Rangs des ordres (`w:instrText`) des renvois sans cible, champs imbriqués compris. */
function* deadOrders(xml: string, targets: Set<string>): Morceaux<Set<number>> {
  const dead = new Set<number>();
  const open: Field[] = [];
  const fatigue = compteur();
  let rank = 0;
  for (const m of xml.matchAll(/<w:fldChar\b[^<>]*>|<w:instrText\b[^<>]*>([^<]*)/g)) {
    if (fatigue(m[0].length)) yield;
    if (m[1] !== undefined) {
      const field = open.at(-1);
      if (field && !field.result) {
        field.order += m[1];
        field.places.push(rank);
      }
      rank++;
      continue;
    }
    const kind = /\bw:fldCharType="(\w+)"/.exec(m[0])?.[1];
    if (kind === "begin") open.push({ order: "", places: [], result: false });
    else if (kind === "separate" && open.length) open.at(-1)!.result = true;
    else if (kind === "end") {
      const field = open.pop();
      const target = field?.result ? referenceTarget(field.order) : null;
      if (target && !targets.has(target)) for (const p of field!.places) dead.add(p);
    }
  }
  return dead;
}

/** Une partie du document, renvois sans cible figés sur leur dernier texte. */
export function* frozenReferences(xml: string, targets: Set<string>): Morceaux<string> {
  const dead = yield* deadOrders(xml, targets);
  let rank = 0;
  return yield* remplacerMotif(
    xml,
    /(<w:instrText\b[^<>]*>)[^<]*|(<w:fldSimple\b[^<>]*?\bw:instr=)"([^"]*)"/g,
    compteur(),
    ([m, order, simple, instr]) => {
      if (order !== undefined) return dead.has(rank++) ? order : m;
      const target = referenceTarget(instr!);
      return target && !targets.has(target) ? `${simple}""` : m;
    },
  );
}

/** Le même Word, ou null s'il n'y a rien à figer ou s'il ne se lit pas : il part alors tel quel. */
export const withoutDeadReferences = (bytes: Uint8Array) => parMorceaux(everyPart(bytes));

function* everyPart(bytes: Uint8Array): Morceaux<Uint8Array | null> {
  try {
    let size = 0;
    const files = openZip(bytes, { filter: (f) => (size += f.originalSize) <= MAX_TEXT });
    if (size > MAX_TEXT) return null;
    const names = Object.keys(files).filter((f) => PART.test(f));
    const parts = new Map<string, string>();
    const targets = new Set<string>();
    const fatigue = compteur();
    for (const name of names) {
      const xml = strFromU8(files[name]!);
      parts.set(name, xml);
      for (const [m, target] of xml.matchAll(/<w:bookmarkStart\b[^<>]*?\bw:name="([^"]*)"/g)) {
        if (fatigue(m.length)) yield;
        targets.add(target!.toLowerCase());
      }
      yield;
    }
    let changed = false;
    for (const [name, xml] of parts) {
      if (!/\b(REF|PAGEREF|NOTEREF)\b/i.test(xml)) continue;
      const frozen = yield* frozenReferences(xml, targets);
      if (frozen === xml) continue;
      changed = true;
      files[name] = strToU8(frozen);
    }
    return changed ? yield* zipParMorceaux(files) : null;
  } catch {
    return null;
  }
}
