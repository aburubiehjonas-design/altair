/**
 * Signatures tracées à l'écran (v0.101) : image PNG envoyée par le navigateur (data URL), vérifiée côté serveur
 * avant d'être reproduite sur un PDF. Fonctions pures, testées.
 */
import type { Block, Offset } from "./pdf";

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
  if (bytes.length > MAX_DRAWN_BYTES)
    throw new DrawnSignatureError("Signature tracée trop lourde : effacez et recommencez.");
  const size = pngSize(bytes);
  if (!size || size.width < 40 || size.height < 20 || size.width > 2000 || size.height > 1000)
    throw new DrawnSignatureError("Signature tracée illisible : recommencez le tracé.");
  return bytes;
}

/** Appose la signature de l'employeur dans la colonne de l'employeur (« Pour la Société », « L'Employeur », « Signature et cachet ») de chaque bloc de signatures. */
export function withEmployerSignature(
  blocks: Block[],
  png: Uint8Array | null,
  at: Date = new Date(),
  extra: EmployerMarks = {},
): Block[] {
  const stamp = extra.stamp ?? null;
  if (!png && !stamp) return blocks;
  // v0.272 : date et heure de la signature sous la signature (demande du porteur, 08/12).
  const caption = png ? signedAtCaption(at) : undefined;
  const isEmployer = (col: string[]) =>
    /^(Pour la Société|L'Employeur)/.test(col[0] ?? "") || /Signature et cachet/.test(col[col.length - 1] ?? "");
  // v0.286 : tampon de la société et emplacements choisis à l'écran (glisser-déposer avant « Signer et tamponner »).
  return blocks.map((b) =>
    b.kind !== "signatures"
      ? b
      : isEmployer(b.left)
        ? {
            ...b,
            leftImage: png,
            leftCaption: caption,
            leftStamp: stamp,
            leftOffset: extra.signatureOffset,
            leftStampOffset: extra.stampOffset,
          }
        : isEmployer(b.right)
          ? {
              ...b,
              rightImage: png,
              rightCaption: caption,
              rightStamp: stamp,
              rightOffset: extra.signatureOffset,
              rightStampOffset: extra.stampOffset,
            }
          : b,
  );
}

export interface EmployerMarks {
  stamp?: { bytes: Uint8Array; mime: string } | null;
  signatureOffset?: Offset;
  stampOffset?: Offset;
}

/** Paraphe par défaut : initiale du prénom et du nom, « J.D. » (le nom en majuscules peut être écrit en premier : « DUPONT Jean »). */
export function initialsOf(name: string | null | undefined, last?: string | null): string {
  const clean = (s: string) => s.trim().replace(/\s+/g, " ");
  if (last !== undefined) {
    const f = clean(name ?? "")[0],
      l = clean(last ?? "")[0];
    return [f, l]
      .filter(Boolean)
      .map((c) => `${c!.toUpperCase()}.`)
      .join("");
  }
  const words = clean(name ?? "")
    .split(" ")
    .filter((w) => /\p{L}/u.test(w));
  if (!words.length) return "";
  // « DUPONT Jean » : le mot tout en majuscules est le nom.
  const upper = words.findIndex((w) => w.length > 1 && w === w.toUpperCase());
  const [first, lastWord] =
    upper === 0 && words.length > 1 ? [words[1]!, words[0]!] : [words[0]!, words[words.length - 1]!];
  return words.length === 1
    ? `${first[0]!.toUpperCase()}.`
    : `${first[0]!.toUpperCase()}.${lastWord[0]!.toUpperCase()}.`;
}

/** « Signé le 08/12/2026 à 13:25:04 (heure de Paris) ». */
export function signedAtCaption(at: Date) {
  const d = at.toLocaleDateString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  const t = at.toLocaleTimeString("fr-FR", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  return `Signé le ${d} à ${t} (heure de Paris)`;
}

export const MAX_STAMP_BYTES = 300 * 1024;

/** Tampon de la société (v0.286) : data URL PNG ou JPEG, 300 Ko au plus, vérifié par ses premiers octets. */
export function parseStampImage(
  raw: string | null | undefined,
): { bytes: Uint8Array; mime: "image/png" | "image/jpeg" } | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  const m = /^data:(image\/png|image\/jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(v);
  if (!m) throw new DrawnSignatureError("Tampon illisible : choisissez une image PNG ou JPEG.");
  const bytes = new Uint8Array(Buffer.from(m[2]!, "base64"));
  if (bytes.length > MAX_STAMP_BYTES)
    throw new DrawnSignatureError("Tampon trop lourd : 300 Ko au plus (une image de 600 px de large suffit).");
  const isPng = !!pngSize(bytes),
    isJpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!isPng && !isJpeg) throw new DrawnSignatureError("Tampon illisible : choisissez une image PNG ou JPEG.");
  return { bytes, mime: isPng ? "image/png" : "image/jpeg" };
}

/** Paraphe saisi : lettres, points, tirets et espaces, 12 caractères au plus ; vide → null (paraphe automatique). */
export function cleanInitials(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!v) return null;
  if (v.length > 12 || !/^[\p{L}.\- ]+$/u.test(v))
    throw new DrawnSignatureError("Paraphe : vos initiales seulement (ex. « J.D. »), 12 caractères au plus.");
  return v;
}
