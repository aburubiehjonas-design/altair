/**
 * Ouverture d'une archive reçue (.zip, .xlsx, .docx, .pptx, OpenDocument), à la place de `unzipSync` de fflate (C13-085).
 *
 * Même usage (`filter`, contenus par nom) et mêmes contenus, avec un travail borné par la taille du fichier reçu. La table
 * d'une archive est écrite par celui qui l'envoie : rien n'y est cru sans être vérifié.
 */
import { inflateRawSync } from "node:zlib";
import { strFromU8 } from "fflate";

/** Total décompressé au plus, même quand l'appelant n'a pas de plafond à lui. */
export const UNZIP_MAX_BYTES = 256 * 1024 * 1024;
/** Un vrai classeur ou document en a quelques centaines ; une archive de photos ou de contrats, quelques milliers. */
export const UNZIP_MAX_ENTRIES = 65_535;

export class UnzipError extends Error {}

export interface UnzipEntry {
  name: string;
  /** Taille dans l'archive. */
  size: number;
  /** Taille annoncée une fois ouvert : le contenu ne la dépasse jamais. */
  originalSize: number;
}

const END = 0x06054b50,
  END64_LOCATOR = 0x07064b50,
  END64 = 0x06064b50,
  CENTRAL = 0x02014b50,
  LOCAL = 0x04034b50;
const broken = () => new UnzipError("Archive illisible.");

export function openZip(
  bytes: Uint8Array,
  opts: { filter?: (entry: UnzipEntry) => boolean } = {},
): Record<string, Uint8Array> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => v.getUint16(at, true),
    u32 = (at: number) => v.getUint32(at, true),
    u64 = (at: number) => Number(v.getBigUint64(at, true));
  /** Le morceau [at, at + size[ tient dans le fichier. */
  const need = (at: number, size: number) => {
    if (!(at >= 0 && size >= 0 && at + size <= bytes.length)) throw broken();
  };

  let end = bytes.length - 22;
  for (const last = Math.max(0, end - 65_535); end >= last && u32(end) !== END; end--);
  if (end < 0 || u32(end) !== END) throw broken();
  let count = u16(end + 10),
    at = u32(end + 16);
  const zip64 = end >= 20 && u32(end - 20) === END64_LOCATOR;
  if (zip64) {
    const e64 = u64(end - 12);
    need(e64, 56);
    if (u32(e64) !== END64) throw broken();
    count = u64(e64 + 32);
    at = u64(e64 + 48);
  }
  if (count > UNZIP_MAX_ENTRIES) throw broken();

  const files: Record<string, Uint8Array> = {};
  let total = 0,
    packed = 0;
  for (let i = 0; i < count; i++) {
    need(at, 46);
    if (u32(at) !== CENTRAL) throw broken();
    const flags = u16(at + 8),
      method = u16(at + 10),
      nameEnd = at + 46 + u16(at + 28),
      next = nameEnd + u16(at + 30) + u16(at + 32);
    need(at, next - at);
    let size = u32(at + 20),
      originalSize = u32(at + 24),
      offset = u32(at + 42);
    if (size === 0xffff_ffff || originalSize === 0xffff_ffff || offset === 0xffff_ffff) {
      // Tailles sur 64 bits : seules les valeurs saturées sont écrites, dans cet ordre.
      let x = nameEnd;
      const stop = nameEnd + u16(at + 30);
      while (x + 4 <= stop && u16(x) !== 1) x += 4 + u16(x + 2);
      if (x + 4 > stop) throw broken();
      x += 4;
      const wide = (value: number) => {
        if (value !== 0xffff_ffff) return value;
        need(x, 8);
        x += 8;
        return u64(x - 8);
      };
      originalSize = wide(originalSize);
      size = wide(size);
      offset = wide(offset);
    }
    const name = strFromU8(bytes.subarray(at + 46, nameEnd), !(flags & 2048));
    at = next;
    if (opts.filter && !opts.filter({ name, size, originalSize })) continue;
    need(offset, 30);
    if (u32(offset) !== LOCAL) throw broken();
    const start = offset + 30 + u16(offset + 26) + u16(offset + 28);
    need(start, size);
    // Deux fichiers ne partagent jamais leur contenu : sans cela, quelques octets seraient relus des milliers de fois.
    packed += size;
    total += Math.max(size, originalSize);
    if (packed > bytes.length || total > UNZIP_MAX_BYTES) throw new UnzipError("Archive trop lourde une fois ouverte.");
    const data = bytes.subarray(start, start + size);
    let content: Uint8Array;
    if (method === 0) content = data.slice();
    else if (method === 8) content = inflate(data, originalSize);
    else throw broken();
    // Un nom comme « __proto__ » reste un simple nom.
    Object.defineProperty(files, name, { value: content, enumerable: true, configurable: true, writable: true });
  }
  return files;
}

/** Contenu décompressé, arrêté dès qu'il dépasse la taille annoncée. */
function inflate(data: Uint8Array, originalSize: number): Uint8Array {
  try {
    const out = inflateRawSync(data, { maxOutputLength: Math.max(1, originalSize) });
    if (out.length > originalSize) throw broken();
    return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
  } catch {
    throw broken();
  }
}
