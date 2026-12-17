/**
 * Archives ZIP produites en flux (lot 12, v0.87) avec fflate (déjà utilisé par les exports Excel) : aucune nouvelle dépendance.
 * Les PDF et photos sont déjà compressés : ils sont rangés tels quels (ZipPassThrough) ; les CSV et textes sont compressés.
 * Les fichiers sont ajoutés un par un : l'archive n'est jamais construite entière en mémoire.
 */
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";

export type ZipEntry = { name: string; bytes: Uint8Array; compress?: boolean };

const MAX_PART = 120;

/** Un segment de chemin sûr : ni séparateur, ni caractère interdit sous Windows, ni « .. », ni vide ; 120 caractères au plus. */
export function safeZipPart(raw: string, keepExtension = false): string {
  let s = raw
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (s.length > MAX_PART) {
    const m = keepExtension ? s.match(/\.[a-z0-9]{1,5}$/i) : null;
    s = m ? `${s.slice(0, MAX_PART - m[0].length).trimEnd()}${m[0]}` : s.slice(0, MAX_PART).trimEnd();
  }
  return s || "_";
}

/**
 * Chemin sûr dans l'archive à partir de segments (ex. Établissement/Catégorie/AAAA-MM-JJ Titre [id8] v3.pdf). Jamais de chemin
 * absolu ni de remontée. Avec `used`, un nom déjà pris reçoit le suffixe « (2) », « (3) »… (comparaison sans casse).
 */
export function safeZipName(parts: string[], used?: Set<string>): string {
  const clean = parts.map((p, i) => safeZipPart(p, i === parts.length - 1));
  let path = clean.join("/");
  if (used) {
    const dot = clean.at(-1)!.match(/\.[a-z0-9]{1,5}$/i)?.[0] ?? "";
    const base = path.slice(0, path.length - dot.length);
    for (let i = 2; used.has(path.toLowerCase()); i++) path = `${base} (${i})${dot}`;
    used.add(path.toLowerCase());
  }
  return path;
}

/** Archive ZIP en flux à partir d'entrées lues au fur et à mesure (un fichier lu = un fichier ajouté). */
export function zipStream(entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>): ReadableStream<Uint8Array> {
  const it =
    Symbol.asyncIterator in entries
      ? (entries as AsyncIterable<ZipEntry>)[Symbol.asyncIterator]()
      : (entries as Iterable<ZipEntry>)[Symbol.iterator]();
  let zip: Zip;
  let done = false;
  return new ReadableStream<Uint8Array>({
    start(c) {
      zip = new Zip((err, chunk, final) => {
        if (err) {
          c.error(err);
          return;
        }
        if (chunk.length) c.enqueue(chunk);
        if (final) {
          done = true;
          c.close();
        }
      });
    },
    async pull() {
      if (done) return;
      const r = await it.next();
      if (r.done) {
        zip.end();
        return;
      }
      const e = r.value;
      const f = e.compress ? new ZipDeflate(e.name, { level: 6 }) : new ZipPassThrough(e.name);
      zip.add(f);
      f.push(e.bytes, true);
    },
    async cancel() {
      await it.return?.();
    },
  });
}

/** Lit un flux en entier (tests, petits exports). */
export async function collectStream(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    parts.push(value);
  }
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
