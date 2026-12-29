/**
 * AltairPDF, « Réparer » (tour 117) : ce qui manque dans un PDF abîmé, page par page. Les moteurs rouvrent le fichier et
 * laissent en blanc ce qu'ils n'ont pas pu relire : sans ce contrôle, une copie incomplète passait pour réussie.
 */
import { createInflate } from "node:zlib";
import { compteur, type Morceaux } from "@/lib/files/par-morceaux";
import { runEngine } from "./exec";
import { dictEntries, fromHeader, orderedPages, readObjects, refs, typeOf, type Found } from "./page-rescue";

/** Octets décompressés au plus pour tout le document : au-delà, le reste n'est pas contrôlé ici. */
const MOST_UNPACKED = 1024 * 1024 * 1024;
/** Éléments suivis au plus, toutes pages ensemble. */
const MOST_STEPS = 2_000_000;
/** Liens vers une autre page ou vers la page elle-même : ils ne font pas partie de ce qu'elle montre. */
const ELSEWHERE = new Set([
  "Parent",
  "P",
  "Popup",
  "Dest",
  "A",
  "AA",
  "StructParent",
  "StructParents",
  "Metadata",
  "B",
]);

/** Les mêmes liens, écrits à l'intérieur d'une valeur (note rangée dans la page elle-même). */
const ELSEWHERE_INSIDE =
  /\/(?:Parent|P|Popup|Dest|A|AA|B)\s{0,4}(?:\[[^[\]]{0,200}\]|\d{1,10}\s{1,4}\d{1,5}\s{1,4}R\b)/g;
/** Images de scanner, de télécopie et photos : rien ne dit qu'un de leurs octets est faux, sauf un trou. */
const SEEN_WHOLE = new Set(["CCITTFaxDecode", "JBIG2Decode", "DCTDecode", "JPXDecode"]);
/** Ces images n'ont jamais tant de zéros d'affilée : ce morceau du fichier a été effacé. */
const HOLE = Buffer.alloc(1024);

/** Le flux se décompresse-t-il jusqu'au bout ? Rien n'est gardé en mémoire. */
function unpacks(packed: Buffer, room: { left: number }): Promise<boolean> {
  return new Promise((resolve) => {
    const z = createInflate();
    const end = (whole: boolean) => {
      z.destroy();
      resolve(whole);
    };
    z.on("data", (d: Buffer) => {
      room.left -= d.length;
      if (room.left < 0) end(true);
    });
    z.on("end", () => end(true));
    z.on("error", () => end(false));
    z.end(packed);
  });
}

/** Un dessin, une image ou une police abîmés ? */
function* broken(source: Buffer, o: Found, room: { left: number }): Morceaux<boolean> {
  if (!o.data) return false;
  if (o.data.cut) return true;
  const data = source.subarray(o.data.from, o.data.to);
  const filter = dictEntries(o.text).find((e) => e.key === "Filter")?.value ?? "";
  const first = /\/(\w+)/.exec(filter)?.[1];
  if (first && SEEN_WHOLE.has(first) && data.includes(HOLE)) return true;
  if (first === "DCTDecode") return data.lastIndexOf(Buffer.from([0xff, 0xd9])) < data.length - 64;
  if ((first !== "FlateDecode" && first !== "Fl") || !data.length || room.left < 0) return false;
  let whole = true;
  yield unpacks(data, room).then((r) => void (whole = r));
  return !whole;
}

/** Pages où un élément manque ou ne se relit pas ; `missing` : pages entières absentes. null : fichier chiffré ou trop chargé. */
export function* damagedPages(bytes: Uint8Array): Morceaux<{ pages: number[]; of: number; missing: number } | null> {
  const source = fromHeader(bytes);
  if (source.includes("/Encrypt")) return null;
  const objects = yield* readObjects(source, source.toString("latin1"));
  if (!objects) return null;
  const { pages, missing } = yield* orderedPages(objects);
  const tired = compteur();
  const room = { left: MOST_UNPACKED };
  const state = new Map<number, { bad: boolean; next: number[] }>();
  const types = new Map<number, string | undefined>();
  const kindOf = (n: number) => {
    if (!types.has(n)) types.set(n, typeOf(objects.get(n)?.text ?? ""));
    return types.get(n);
  };
  let steps = 0;
  const found: number[] = [];
  for (const [i, [page, lists]] of [...pages].entries()) {
    const seen = new Set<number>([page]);
    const stack = [page];
    if (!objects.get(page)!.text.includes("/Resources")) stack.push(...lists);
    let bad = false;
    while (stack.length && !bad) {
      const n = stack.pop()!;
      if (++steps > MOST_STEPS) return null;
      if (tired(40)) yield;
      let known = state.get(n);
      if (!known) {
        const o = objects.get(n);
        const entries = o && o.text.includes("<<") ? dictEntries(o.text) : [];
        const inside = lists.includes(n)
          ? entries.filter((e) => e.key === "Resources")
          : entries.filter((e) => !ELSEWHERE.has(e.key));
        const next = entries.length
          ? inside.flatMap((e) => refs(e.value.replace(ELSEWHERE_INSIDE, "")))
          : o
            ? refs(o.text)
            : [];
        known = { bad: !o || (yield* broken(source, o, room)), next };
        state.set(n, known);
      }
      bad = known.bad;
      steps += known.next.length;
      if (tired(known.next.length * 20)) yield;
      for (const k of known.next) {
        const type = kindOf(k);
        if (seen.has(k) || type === "Page" || type === "Pages" || type === "Catalog") continue;
        seen.add(k);
        stack.push(k);
      }
    }
    if (bad) found.push(i + 1);
  }
  return { pages: found, of: pages.size, missing };
}

/** Pages que Poppler affiche en signalant une erreur de contenu. */
export async function unreadPages(dir: string, path: string, pages: number[]): Promise<number[]> {
  const errors = async (from: number, to: number) => {
    const args = ["-r", "10", "-gray", "-f", String(from), "-l", String(to), path];
    const r = await runEngine("pdftoppm", args, { cwd: dir }).catch(() => null);
    return !r || /^(Syntax Error|Corrupt JPEG)/m.test(r.stderr);
  };
  if (!pages.length || !(await errors(pages[0]!, pages.at(-1)!))) return [];
  const out: number[] = [];
  for (const p of pages) if (await errors(p, p)) out.push(p);
  return out;
}
