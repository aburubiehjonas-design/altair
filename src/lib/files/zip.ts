/**
 * Archives ZIP produites en flux (lot 12, v0.87) avec fflate (déjà utilisé par les exports Excel) : aucune nouvelle dépendance.
 * Les PDF et photos sont déjà compressés : ils sont rangés tels quels (ZipPassThrough) ; les CSV et textes sont compressés.
 * Les fichiers sont ajoutés un par un : l'archive n'est jamais construite entière en mémoire.
 */
import { createDeflateRaw } from "node:zlib";
import { Zip, ZipPassThrough } from "fflate";

/**
 * Un fichier de l'archive : `bytes` entier, ou `parts` lus au fur et à mesure (gros CSV de l'export complet, PERF-04) ; un
 * morceau est ajouté à chaque demande du lecteur, jamais plus vite que le téléchargement.
 */
export type ZipEntry =
  | { name: string; bytes: Uint8Array; parts?: undefined; compress?: boolean }
  | { name: string; parts: AsyncIterable<Uint8Array>; bytes?: undefined; compress?: boolean };

const u32 = (v: DataView, at: number) => v.getUint32(at, true);

/**
 * Fin d'archive au format ZIP64 quand il le faut (C07-033) : fflate écrit les positions sur 32 bits et le nombre de fichiers
 * sur 16 bits, donc au-delà de 4 Go ou de 65 535 fichiers (plusieurs années de photos HACCP) l'archive était illisible sans
 * aucune erreur. `tail` est la table des fichiers écrite par fflate, `start` sa position. Les fichiers y sont dans l'ordre :
 * une position qui recule a dépassé 4 Go. Petite archive : rendue telle quelle.
 */
export function zip64Tail(tail: Uint8Array, start: number): Uint8Array {
  const v = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const records: { at: number; fixed: number; end: number; offset: number }[] = [];
  let at = 0,
    high = 0,
    last = 0;
  while (at + 46 <= tail.length && u32(v, at) === 0x02014b50) {
    const fixed = at + 46 + v.getUint16(at + 28, true);
    const end = fixed + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    const low = u32(v, at + 42);
    if (low < last) high += 0x1_0000_0000;
    last = low;
    records.push({ at, fixed, end, offset: high + low });
    at = end;
  }
  const far = records.filter((r) => r.offset >= 0xffff_ffff).length;
  if (!far && records.length < 0xffff && start + at < 0xffff_ffff) return tail;
  const out = new Uint8Array(at + far * 12 + 56 + 20 + 22);
  const w = new DataView(out.buffer);
  let o = 0;
  for (const r of records) {
    out.set(tail.subarray(r.at, r.fixed), o);
    const head = o;
    o += r.fixed - r.at;
    if (r.offset >= 0xffff_ffff) {
      w.setUint16(head + 6, 45, true);
      w.setUint16(head + 30, v.getUint16(r.at + 30, true) + 12, true);
      w.setUint32(head + 42, 0xffff_ffff, true);
      w.setUint16(o, 1, true);
      w.setUint16(o + 2, 8, true);
      w.setBigUint64(o + 4, BigInt(r.offset), true);
      o += 12;
    }
    out.set(tail.subarray(r.fixed, r.end), o);
    o += r.end - r.fixed;
  }
  const size = o;
  // Fin ZIP64, son repère, puis la fin classique dont les valeurs renvoient à la fin ZIP64.
  w.setUint32(o, 0x06064b50, true);
  w.setBigUint64(o + 4, 44n, true);
  w.setUint16(o + 12, 45, true);
  w.setUint16(o + 14, 45, true);
  w.setBigUint64(o + 24, BigInt(records.length), true);
  w.setBigUint64(o + 32, BigInt(records.length), true);
  w.setBigUint64(o + 40, BigInt(size), true);
  w.setBigUint64(o + 48, BigInt(start), true);
  w.setUint32(o + 56, 0x07064b50, true);
  w.setBigUint64(o + 64, BigInt(start + size), true);
  w.setUint32(o + 72, 1, true);
  w.setUint32(o + 76, 0x06054b50, true);
  w.setUint16(o + 84, 0xffff, true);
  w.setUint16(o + 86, 0xffff, true);
  w.setUint32(o + 88, 0xffff_ffff, true);
  w.setUint32(o + 92, 0xffff_ffff, true);
  return out;
}

const MAX_PART = 120;

/** Un segment de chemin sûr : ni séparateur, ni caractère interdit sous Windows, ni « .. », ni vide ; 120 caractères au plus. */
export function safeZipPart(raw: string, keepExtension = false): string {
  let s = raw
    .normalize("NFC")
    .replace(/\p{Cf}/gu, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (s.length > MAX_PART) {
    const m = keepExtension ? s.match(/\.[a-z0-9]{1,5}$/i) : null;
    s = m ? `${s.slice(0, MAX_PART - m[0].length).trimEnd()}${m[0]}` : s.slice(0, MAX_PART).trimEnd();
  }
  // Émoji coupé en deux : sa moitié ne s'écrit dans aucun nom de fichier.
  s = s.replace(/\p{Cs}/gu, "");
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

/**
 * Fichier compressé par le zlib de Node, hors du fil principal (C10-021). La compression JavaScript de fflate occupait le
 * serveur plusieurs secondes pour un export complet : les pages des autres attendaient. `settled` : fin du dernier morceau.
 */
class NativeDeflate extends ZipPassThrough {
  override compression = 8;
  settled: Promise<void> = Promise.resolve();
  private readonly z = createDeflateRaw({ level: 6 });
  private fail: (e: Error) => void = () => {};

  constructor(name: string) {
    super(name);
    this.z.on("data", (d: Buffer<ArrayBuffer>) => this.ondata(null, d, false));
    this.z.on("error", (e) => this.fail(e));
  }
  protected override process(chunk: Uint8Array, final: boolean) {
    this.settled = new Promise((resolve, reject) => {
      this.fail = reject;
      if (!final) return void this.z.write(chunk, () => resolve());
      this.z.once("end", () => {
        this.ondata(null, new Uint8Array(0), true);
        resolve();
      });
      this.z.end(chunk);
    });
  }
  destroy() {
    this.z.destroy();
  }
}

/** Archive ZIP en flux à partir d'entrées lues au fur et à mesure (un fichier lu = un fichier ajouté). */
export function zipStream(entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>): ReadableStream<Uint8Array> {
  const it =
    Symbol.asyncIterator in entries
      ? (entries as AsyncIterable<ZipEntry>)[Symbol.asyncIterator]()
      : (entries as Iterable<ZipEntry>)[Symbol.iterator]();
  let zip: Zip;
  let done = false;
  let sent = 0,
    ended = false;
  let written = 0;
  let current: { file: NativeDeflate | ZipPassThrough; parts: AsyncIterator<Uint8Array> } | null = null;
  return new ReadableStream<Uint8Array>({
    start(c) {
      zip = new Zip((err, chunk, final) => {
        if (err) {
          c.error(err);
          return;
        }
        const out = final ? zip64Tail(chunk, written) : chunk;
        if (out.length) {
          c.enqueue(out);
          written += out.length;
          sent++;
        }
        if (final) {
          done = true;
          c.close();
        }
      });
    },
    // Un appel du lecteur doit produire au moins un morceau (ou finir) : sinon le flux n'appelle plus `pull` (un
    // morceau de CSV peut rester dans le compresseur sans rien émettre).
    async pull() {
      const before = sent;
      while (!done && !ended && sent === before) await step();
    },
    async cancel() {
      if (current?.file instanceof NativeDeflate) current.file.destroy();
      await current?.parts.return?.();
      await it.return?.();
    },
  });
  async function push(f: NativeDeflate | ZipPassThrough, bytes: Uint8Array, last: boolean) {
    f.push(bytes, last);
    if (f instanceof NativeDeflate) await f.settled;
  }
  async function step() {
    if (current) {
      const { file, parts } = current;
      const p = await parts.next();
      if (p.done) {
        current = null;
        await push(file, new Uint8Array(0), true);
      } else await push(file, p.value, false);
      return;
    }
    const r = await it.next();
    if (r.done) {
      ended = true;
      zip.end();
      return;
    }
    const e = r.value;
    const f = e.compress ? new NativeDeflate(e.name) : new ZipPassThrough(e.name);
    zip.add(f);
    if (e.parts) current = { file: f, parts: e.parts[Symbol.asyncIterator]() };
    else await push(f, e.bytes, true);
  }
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
