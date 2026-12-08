/**
 * Signatures tracées à l'écran (v0.101) : image PNG envoyée par le navigateur (data URL), vérifiée côté serveur
 * avant d'être reproduite sur un PDF. Fonctions pures, testées.
 */
import type { Block } from "./pdf";

export const MAX_DRAWN_BYTES = 100 * 1024;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export class DrawnSignatureError extends Error {}

/** Largeur et hauteur d'un PNG (en-tête IHDR), ou null si ce n'est pas un PNG. */
export function pngSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 24 || !PNG_MAGIC.every((x, i) => b[i] === x)) return null;
  if (String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!) !== "IHDR") return null;
  const u32 = (o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
  return { width: u32(16), height: u32(20) };
}

/** Data URL « data:image/png;base64,… » → octets PNG vérifiés. Chaîne vide : aucune signature tracée (null). */
export function parseDrawnSignature(raw: string | null | undefined): Uint8Array | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(v);
  if (!m) throw new DrawnSignatureError("Signature tracée illisible : recommencez le tracé.");
  const bytes = new Uint8Array(Buffer.from(m[1]!, "base64"));
  if (bytes.length > MAX_DRAWN_BYTES) throw new DrawnSignatureError("Signature tracée trop lourde : effacez et recommencez.");
  const size = pngSize(bytes);
  if (!size || size.width < 40 || size.height < 20 || size.width > 2000 || size.height > 1000) throw new DrawnSignatureError("Signature tracée illisible : recommencez le tracé.");
  return bytes;
}

/** Appose la signature de l'employeur dans la colonne de l'employeur (« Pour la Société », « L'Employeur », « Signature et cachet ») de chaque bloc de signatures. */
export function withEmployerSignature(blocks: Block[], png: Uint8Array | null, at: Date = new Date()): Block[] {
  if (!png) return blocks;
  // v0.271 : date et heure de la signature sous la signature (demande du porteur, 08/12).
  const caption = signedAtCaption(at);
  const isEmployer = (col: string[]) => /^(Pour la Société|L'Employeur)/.test(col[0] ?? "") || /Signature et cachet/.test(col[col.length - 1] ?? "");
  return blocks.map((b) => b.kind !== "signatures" ? b
    : isEmployer(b.left) ? { ...b, leftImage: png, leftCaption: caption } : isEmployer(b.right) ? { ...b, rightImage: png, rightCaption: caption } : b);
}

/** « Signé le 08/12/2026 à 13:25:04 (heure de Paris) ». */
export function signedAtCaption(at: Date) {
  const d = at.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric" });
  const t = at.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return `Signé le ${d} à ${t} (heure de Paris)`;
}
