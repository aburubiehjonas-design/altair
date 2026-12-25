/**
 * En-tête d'une image TIFF, lu avant de la confier au lecteur de Tesseract : il rend une page noire si le fond est
 * transparent, et ne lit pas les gris de 16 bits. Mieux vaut le dire que produire une page noire. Règle pure.
 */
const [BITS, SAMPLES, EXTRA] = [258, 277, 338];

export function unreadableTiff(b: Uint8Array): "transparente" | "gris 16 bits" | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const little = b[0] === 0x49;
  const seen = new Set<number>();
  try {
    for (let at = v.getUint32(4, little); at && !seen.has(at) && seen.size < 100;) {
      seen.add(at);
      const n = v.getUint16(at, little);
      const tags = new Map<number, number>();
      for (let i = 0; i < n; i++) tags.set(v.getUint16(at + 2 + i * 12, little), v.getUint16(at + 10 + i * 12, little));
      // 1 et 2 : couche de transparence ; 0 : donnée supplémentaire sans effet sur l'image.
      if (tags.get(EXTRA)) return "transparente";
      if (tags.get(BITS) === 16 && (tags.get(SAMPLES) ?? 1) === 1) return "gris 16 bits";
      at = v.getUint32(at + 2 + n * 12, little);
    }
  } catch {
    // En-tête coupé : le lecteur dira que l'image est illisible.
  }
  return null;
}
