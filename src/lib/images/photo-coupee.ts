/**
 * Photo arrivée incomplète (copie ou téléchargement interrompu) : le navigateur l'affiche quand même, le bas en gris, et la
 * réenregistre comme une image normale. On la reconnaît donc sur le fichier d'origine, avant toute retouche.
 * Une photo entière suivie d'autres données (« photo animée » d'Android) n'est pas coupée.
 */
export function photoCoupee(b: Uint8Array): boolean {
  if (b.length < 12) return false;
  if (b[0] === 0xff && b[1] === 0xd8) return jpegCoupe(b);
  const u32 = (o: number, le: boolean) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(o, le);
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    let i = 8;
    while (i + 12 <= b.length) {
      if (u32(i + 4, false) === 0x49454e44) return false; // IEND
      i += 12 + u32(i, false);
    }
    return true;
  }
  const riff = u32(0, false) === 0x52494646 && u32(8, false) === 0x57454250;
  return riff && u32(4, true) + 8 > b.length;
}

/** Va jusqu'aux données de l'image (sans se fier à la vignette EXIF, qui a sa propre fin), puis cherche la fin FFD9. */
function jpegCoupe(b: Uint8Array): boolean {
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return false; // structure inhabituelle : laissée au contrôle habituel
    const type = b[i + 1]!;
    if (type === 0xff) {
      i++;
      continue;
    }
    if (type === 0xd9) return false;
    if (type === 0xda) {
      for (let j = b.indexOf(0xff, i + 4); j >= 0 && j + 1 < b.length; j = b.indexOf(0xff, j + 1))
        if (b[j + 1] === 0xd9) return false;
      return true;
    }
    i += 2 + (b[i + 2]! << 8) + b[i + 3]!;
  }
  return true;
}

export const PHOTO_COUPEE = "la photo est incomplète (copie interrompue). Reprenez-la depuis l'appareil d'origine.";
