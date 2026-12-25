/**
 * Nom d'un fichier lu dans un ZIP. Le Finder du Mac écrit les noms en UTF-8 et l'Explorateur de Windows dans l'alphabet de
 * l'ancien DOS (page 850), sans le dire dans l'archive : lus lettre par lettre, « crème brûlée.jpg » devenait « creÌme
 * bruÌleÌe.jpg », et la photo n'allait sur aucun produit (C14-120). Un nom déjà bien lu est rendu tel quel, accents recomposés.
 */
const PAGE_850 =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0";

export function nomDansZip(brut: string): string {
  const codes = Array.from(brut, (c) => c.codePointAt(0)!);
  // Une seule lettre au-delà d'un octet : l'archive annonçait l'UTF-8, le nom est déjà juste.
  if (codes.every((c) => c < 0x80) || codes.some((c) => c > 0xff)) return brut.normalize("NFC");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(codes)).normalize("NFC");
  } catch {
    // Les codes 80 à 9F ne sont jamais des lettres dans un nom bien lu : ce sont les accents de la page 850.
    if (!codes.some((c) => c >= 0x80 && c <= 0x9f)) return brut.normalize("NFC");
    return codes.map((c) => (c < 0x80 ? String.fromCharCode(c) : PAGE_850[c - 0x80]!)).join("");
  }
}
