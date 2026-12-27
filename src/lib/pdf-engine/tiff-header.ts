/**
 * En-tête d'une image TIFF, lu avant de la confier au lecteur de Tesseract : il rend une page noire si le fond est
 * transparent, et ne lit pas les gris de 16 bits. Mieux vaut le dire que produire une page noire. Règle pure.
 */
const [BITS, SAMPLES, EXTRA] = [258, 277, 338];

export interface TiffDir {
  /** Place du pointeur vers la page suivante. */
  next: number;
  /** Valeurs de chaque étiquette. */
  tags: Map<number, number[]>;
}

const SIZES: Record<number, number> = { 1: 1, 3: 2, 4: 4 };
/** Pages regardées au plus : au-delà, l'image est refusée de toute façon. */
const MOST_DIRS = 200;
/** Valeurs lues au plus par étiquette : assez pour une image de 80 mégapixels en petits carreaux. */
const MOST_VALUES = 400_000;

/** Pages d'un TIFF, chacune une seule fois même si leur suite tourne en rond. Règle pure. */
export function tiffDirs(b: Uint8Array): TiffDir[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const little = b[0] === 0x49;
  const seen = new Set<number>();
  const dirs: TiffDir[] = [];
  let left = MOST_VALUES;
  try {
    for (let at = v.getUint32(4, little); at && !seen.has(at) && seen.size < MOST_DIRS;) {
      seen.add(at);
      const n = v.getUint16(at, little);
      const next = at + 2 + n * 12;
      const tags = new Map<number, number[]>();
      for (let i = 0; i < n; i++) {
        const e = at + 2 + i * 12;
        const type = v.getUint16(e + 2, little);
        const size = SIZES[type];
        const count = v.getUint32(e + 4, little);
        if (!size || !count) continue;
        const from = count * size <= 4 ? e + 8 : v.getUint32(e + 8, little);
        if (count > left || from + count * size > b.length) continue;
        left -= count;
        const get = (p: number) =>
          size === 1 ? v.getUint8(p) : size === 2 ? v.getUint16(p, little) : v.getUint32(p, little);
        tags.set(
          v.getUint16(e, little),
          Array.from({ length: count }, (_, k) => get(from + k * size)),
        );
      }
      dirs.push({ next, tags });
      at = v.getUint32(next, little);
    }
  } catch {
    // En-tête coupé : le lecteur dira que l'image est illisible.
  }
  return dirs;
}

/** Copie dont la dernière page n'annonce plus de suite, si la suite des pages tourne en rond ; sinon le fichier tel quel. */
export function endedTiff(b: Uint8Array): Uint8Array {
  const last = tiffDirs(b).at(-1);
  if (!last || last.next + 4 > b.length || b.subarray(last.next, last.next + 4).every((x) => x === 0)) return b;
  const copy = b.slice();
  copy.fill(0, last.next, last.next + 4);
  return copy;
}

export function unreadableTiff(b: Uint8Array): "transparente" | "gris 16 bits" | null {
  for (const { tags } of tiffDirs(b)) {
    // 1 et 2 : couche de transparence ; 0 : donnée supplémentaire sans effet sur l'image.
    if (tags.get(EXTRA)?.[0]) return "transparente";
    if (tags.get(BITS)?.[0] === 16 && (tags.get(SAMPLES)?.[0] ?? 1) === 1) return "gris 16 bits";
  }
  return null;
}
