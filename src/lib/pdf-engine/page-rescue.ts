/**
 * AltairPDF, « Réparer » (tour 117) : pages d'un PDF reçu incomplet. La liste des pages et la table des objets sont le plus
 * souvent écrites à la fin : un téléchargement coupé les perd, et les moteurs renoncent alors que des pages entières sont
 * encore là. Les objets du fichier sont relus un à un, puis une liste et une table neuves sont écrites à la suite.
 */
import { promisify } from "node:util";
import { constants, inflate } from "node:zlib";
import { compteur, type Morceaux } from "@/lib/files/par-morceaux";
import { PDF_MAX_PAGES } from "./limits";

const unpack = promisify(inflate);
const MOST_OBJECTS = 500_000;
/** Groupes d'objets compressés, chacun puis tous ensemble. */
const GROUP_MAX_BYTES = 32 * 1024 * 1024;
const GROUPS_MAX_BYTES = 128 * 1024 * 1024;
/** Table d'un groupe : numéro et place de chaque objet (une centaine d'objets d'ordinaire). */
const GROUP_HEAD_MAX = 256 * 1024;
/** Une page ou une liste de pages se décrit en quelques lignes. */
const DICT_MAX = 1_000_000;
const MOST_LEVELS = 50;
const HEIRLOOMS = ["MediaBox", "CropBox", "Resources", "Rotate"];

export interface Found {
  gen: number;
  /** Place dans le fichier ; -1 : objet sorti d'un groupe compressé, à récrire. */
  at: number;
  text: string;
  /** Dessin, image ou police : ses octets dans le fichier. `cut` : le fichier s'arrête avant sa fin. */
  data?: { from: number; to: number; cut: boolean };
}
interface Entry {
  key: string;
  from: number;
  to: number;
  value: string;
}

/** Fin d'un texte entre parenthèses commencé en `i`. */
function afterString(s: string, i: number): number {
  let depth = 0;
  for (; i < s.length; i++) {
    if (s[i] === "\\") i++;
    else if (s[i] === "(") depth++;
    else if (s[i] === ")" && --depth === 0) return i + 1;
  }
  return s.length;
}

/** Entrées de premier niveau d'un dictionnaire « << … >> ». Règle pure. */
export function dictEntries(text: string): Entry[] {
  const out: Entry[] = [];
  const start = text.indexOf("<<");
  if (start < 0) return out;
  let [depth, key, from, value] = [0, "", 0, 0];
  const close = (to: number) => {
    if (key) out.push({ key, from, to, value: text.slice(value, to).trim() });
    key = "";
  };
  for (let i = start + 2; i < text.length;) {
    const two = text.slice(i, i + 2);
    if (two === ">>" && depth === 0) {
      close(i);
      break;
    }
    if (text[i] === "(") i = afterString(text, i);
    else if (two === "<<" || two === ">>") {
      depth += two === "<<" ? 1 : -1;
      i += 2;
    } else if (text[i] === "[" || text[i] === "]") depth += text[i++] === "[" ? 1 : -1;
    else if (text[i] === "/") {
      const name = /\/[^\s()<>[\]{}/%]*/y;
      name.lastIndex = i;
      const word = name.exec(text)![0];
      // Un nom suit une clé (« /Type /Page ») ou en ouvre une autre.
      if (depth === 0 && (!key || text.slice(value, i).trim())) {
        close(i);
        [key, from, value] = [word.slice(1), i, i + word.length];
      }
      i += word.length;
    } else i++;
  }
  return out;
}

export const refs = (value: string) =>
  [...value.matchAll(/(\d{1,10})\s{1,4}\d{1,5}\s{1,4}R\b/g)].map((m) => Number(m[1]));
export const typeOf = (text: string) => /\/Type\s{0,9}\/(Pages|Page|Catalog|ObjStm)(?![A-Za-z])/.exec(text)?.[1];

/** Objets rangés dans un groupe compressé ; un groupe coupé donne ceux qui sont entiers. `size` : texte décompressé. */
async function grouped(dict: string, packed: Buffer): Promise<{ size: number; inside: [number, string][] }> {
  const none = { size: 0, inside: [] };
  const entries = new Map(dictEntries(dict).map((e) => [e.key, e.value]));
  const filter = entries.get("Filter");
  const first = Number(entries.get("First"));
  if (!(first > 0) || first > GROUP_HEAD_MAX) return none;
  if (entries.has("DecodeParms") || (filter && !/^\[?\s*\/(FlateDecode|Fl)\s*\]?$/.test(filter))) return none;
  const options = { maxOutputLength: GROUP_MAX_BYTES, finishFlush: constants.Z_SYNC_FLUSH };
  const plain = filter ? await unpack(packed, options).catch(() => null) : packed;
  // Illisible, il compte pour ce qu'il a pu coûter.
  if (!plain) return { size: GROUP_MAX_BYTES, inside: [] };
  const numbers = plain.toString("latin1", 0, first).trim().split(/\s+/).map(Number);
  // Rangés par place : chaque signe du groupe n'est lu qu'une fois, quel que soit l'ordre annoncé.
  const places: { n: number; from: number }[] = [];
  for (let i = 0; i + 1 < numbers.length; i += 2)
    if (numbers[i + 1]! >= 0) places.push({ n: numbers[i]!, from: first + numbers[i + 1]! });
  places.sort((x, y) => x.from - y.from);
  const inside: [number, string][] = [];
  for (const [i, { n, from }] of places.entries()) {
    const to = places[i + 1]?.from ?? plain.length;
    if (to > plain.length) break;
    // Le dernier d'un groupe coupé peut l'être aussi : il n'a pas de voisin pour le dire.
    if (to - from >= 2) inside.push([n, plain.toString("latin1", from, to)]);
  }
  return { size: plain.length, inside };
}

/** Objets du fichier, la dernière version de chacun. */
export function* readObjects(source: Buffer, text: string): Morceaux<Map<number, Found> | null> {
  const objects = new Map<number, Found>();
  const tired = compteur();
  const head = /(\d{1,8})\s{1,4}(\d{1,5})\s{1,4}obj\b/g;
  const next = /endobj|stream\r?\n|\d{1,8}\s{1,4}\d{1,5}\s{1,4}obj\b/g;
  let unpacked = 0;
  for (let m = head.exec(text); m; m = head.exec(text)) {
    const [at, body] = [m.index, head.lastIndex];
    next.lastIndex = body;
    const stop = next.exec(text);
    // Sans fin ni suite : la description elle-même est coupée.
    if (!stop) break;
    const number = Number(m[1]);
    const dict = text.slice(body, Math.min(stop.index, body + DICT_MAX));
    let end = stop.index;
    let stream: Found["data"];
    if (stop[0].startsWith("stream")) {
      const data = stop.index + stop[0].length;
      const close = text.indexOf("endstream", data);
      end = close < 0 ? text.length : close;
      stream = { from: data, to: end, cut: close < 0 };
      if (typeOf(dict) === "ObjStm" && unpacked < GROUPS_MAX_BYTES) {
        let group: Awaited<ReturnType<typeof grouped>> = { size: 0, inside: [] };
        yield grouped(dict, source.subarray(data, end)).then((r) => void (group = r));
        unpacked += group.size;
        for (const [n, t] of group.inside) {
          objects.delete(n);
          objects.set(n, { gen: 0, at: -1, text: t });
        }
      }
    }
    objects.delete(number);
    objects.set(number, { gen: Number(m[2]), at, text: dict, data: stream });
    if (objects.size > MOST_OBJECTS) return null;
    head.lastIndex = end;
    if (tired(end - at)) yield;
  }
  return objects;
}

/**
 * Pages dans leur ordre : celui des listes encore là, sinon celui du fichier, chacune avec les listes dont elle hérite.
 * `missing` : pages nommées par une liste et absentes du fichier.
 */
export function* orderedPages(
  objects: Map<number, Found>,
): Morceaux<{ pages: Map<number, number[]>; missing: number }> {
  const tired = compteur();
  const lists = new Map<number, number[]>();
  const above = new Map<number, number>();
  const pages: number[] = [];
  for (const [n, o] of objects) {
    if (tired(o.text.length)) yield;
    const type = typeOf(o.text);
    if (type === "Page") pages.push(n);
    if (type !== "Pages") continue;
    lists.set(n, refs(dictEntries(o.text).find((e) => e.key === "Kids")?.value ?? ""));
  }
  for (const [n, kids] of lists) for (const k of kids) above.set(k, n);
  const isPage = new Set(pages);
  const out = new Map<number, number[]>();
  const seen = new Set<number>();
  const missing = new Set<number>();
  for (const page of pages) {
    if (out.size >= PDF_MAX_PAGES) break;
    if (out.has(page)) continue;
    let top = above.get(page);
    if (top === undefined) {
      // Sa liste est là et ne la nomme plus : page retirée du document autrefois, elle ne doit pas revenir.
      const parent = refs(dictEntries(objects.get(page)!.text).find((e) => e.key === "Parent")?.value ?? "")[0];
      if (parent === undefined || !lists.has(parent)) out.set(page, []);
      continue;
    }
    for (let i = 0; i < MOST_LEVELS && above.has(top); i++) top = above.get(top)!;
    const stack = [{ n: top, from: [] as number[] }];
    while (stack.length) {
      const { n, from } = stack.pop()!;
      if (isPage.has(n) && !out.has(n)) out.set(n, from);
      if (!objects.has(n)) missing.add(n);
      if (!lists.has(n) || seen.has(n) || from.length >= MOST_LEVELS) continue;
      seen.add(n);
      const kids = lists.get(n)!;
      if (tired(kids.length * 40)) yield;
      for (let i = kids.length - 1; i >= 0; i--) stack.push({ n: kids[i]!, from: [n, ...from] });
    }
    if (!out.has(page)) out.set(page, []);
  }
  return { pages: out, missing: missing.size };
}

/** Dictionnaire récrit : `drop` retirées, `add` ajoutées. */
function rewritten(text: string, drop: string[], add: string): string {
  const kept = dictEntries(text).filter((e) => !drop.includes(e.key));
  return `<<${kept.map((e) => `/${e.key} ${e.value}`).join("\n")}\n${add}>>`;
}

/** Un en-tête de message peut précéder le PDF : les places se comptent depuis son vrai début. */
export function fromHeader(bytes: Uint8Array): Buffer {
  const whole = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return whole.subarray(Math.max(0, whole.subarray(0, 1024).indexOf("%PDF-")));
}

/** Le même fichier, suivi d'une liste des pages et d'une table neuves. null : aucune page retrouvée, ou fichier chiffré. */
export function* rescuedPages(bytes: Uint8Array): Morceaux<{ bytes: Buffer; pages: number } | null> {
  const source = fromHeader(bytes);
  // Chiffré, il faut la fin du fichier pour l'ouvrir.
  if (source.includes("/Encrypt")) return null;
  const text = source.toString("latin1");
  yield;
  const objects = yield* readObjects(source, text);
  if (!objects) return null;
  const { pages } = yield* orderedPages(objects);
  if (!pages.size) return null;

  let free = 1;
  for (const n of objects.keys()) free = Math.max(free, n + 1);
  const parts: string[] = [[...objects.values()].at(-1)!.data?.cut ? "\nendstream\nendobj\n" : "\n"];
  const places: [number, number, number][] = [];
  let length = source.length + parts[0]!.length;
  const write = (n: number, gen: number, body: string) => {
    const out = `${n} ${gen} obj\n${body}\nendobj\n`;
    places.push([n, gen, length]);
    parts.push(out);
    length += out.length;
  };
  const catalog = [...objects].filter(([, o]) => typeOf(o.text) === "Catalog").at(-1);
  // Ce qu'une liste donne à toutes ses pages est écrit une fois, et cité par chacune.
  let last = free + 1;
  const given = new Map<number, Map<string, string>>();
  const givenBy = (list: number) => {
    let named = given.get(list);
    if (!named) {
      given.set(list, (named = new Map()));
      for (const e of dictEntries(objects.get(list)!.text)) {
        if (!HEIRLOOMS.includes(e.key)) continue;
        write(++last, 0, e.value);
        named.set(e.key, `${last} 0 R`);
      }
    }
    return named;
  };
  const tired = compteur();
  for (const [n, o] of objects) {
    if (tired(100)) yield;
    if (n === catalog?.[0]) continue;
    const from = pages.get(n);
    if (from) {
      const own = dictEntries(o.text);
      const heirs = HEIRLOOMS.filter((k) => !own.some((e) => e.key === k)).flatMap((k) => {
        const list = from.find((l) => givenBy(l).has(k));
        return list === undefined ? [] : [`/${k} ${givenBy(list).get(k)}`];
      });
      write(n, o.gen, rewritten(o.text, ["Parent"], [...heirs, `/Parent ${free} 0 R`].join("\n")));
    } else if (o.at < 0) write(n, 0, o.text);
    else places.push([n, o.gen, o.at]);
  }
  const kids = [...pages.keys()].map((n) => `${n} ${objects.get(n)!.gen} R`).join("\n");
  write(free, 0, `<</Type/Pages/MediaBox[0 0 595 842]/Count ${pages.size}/Kids[${kids}]>>`);
  write(free + 1, 0, rewritten(catalog?.[1].text ?? "<</Type/Catalog>>", ["Pages"], `/Pages ${free} 0 R`));
  const table = places
    .map(([n, gen, at]) => `${n} 1\n${String(at).padStart(10, "0")} ${String(gen).padStart(5, "0")} n \n`)
    .join("");
  parts.push(`xref\n0 1\n0000000000 65535 f \n${table}trailer\n<</Size ${last + 1}/Root ${free + 1} 0 R>>\n`);
  parts.push(`startxref\n${length}\n%%EOF\n`);
  return { bytes: Buffer.concat([source, Buffer.from(parts.join(""), "latin1")]), pages: pages.size };
}
