/**
 * Lecture des dates d'un document déposé (v0.155) : échéance et date du document, quand elles sont écrites en clair.
 *
 * - PDF texte seulement (flux décompressés, chaînes des opérateurs de texte) ; une photo ou un scan n'est pas lu (pas d'OCR).
 * - Une date n'est retenue que si elle suit un mot qui l'annonce (« valable jusqu'au », « échéance », « prochaine vérification »…) :
 *   ALTAIR ne devine jamais une échéance à partir d'une date isolée, ni ne calcule une périodicité.
 * - Le résultat est une proposition, affichée comme « lue dans le document, à vérifier ».
 */
import { inflateSync } from "node:zlib";

const PDF_TEXTE_MAX_OCTETS = 40_000_000;

/** Texte lisible d'un PDF : chaînes littérales des flux (compressés ou non). Limité pour rester rapide. */
export function pdfText(bytes: Uint8Array, maxChars = 200_000): string {
  const raw = new TextDecoder("latin1").decode(bytes);
  if (!raw.startsWith("%PDF-")) return "";
  const parts: string[] = [];
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  let total = 0;
  // Contenu décompressé au plus : 1 Mo compressé peut en contenir 1 000, jamais lus en entier (C13-032).
  let reste = PDF_TEXTE_MAX_OCTETS;
  while ((m = re.exec(raw)) && total < maxChars) {
    const start = m.index + m[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    const header = raw.slice(Math.max(0, m.index - 300), m.index);
    let content: string;
    if (/\/FlateDecode/.test(header)) {
      try {
        content = new TextDecoder("latin1").decode(
          inflateSync(bytes.subarray(start, end), { maxOutputLength: Math.max(1, reste) }),
        );
      } catch (e) {
        if ((e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") break;
        re.lastIndex = end;
        continue;
      }
    } else if (/\/Filter/.test(header)) {
      re.lastIndex = end;
      continue;
    } else content = raw.slice(start, end);
    re.lastIndex = end;
    reste -= content.length;
    if (reste <= 0) break;
    const text = textOps(content);
    if (text) {
      parts.push(text);
      total += text.length;
    }
  }
  return parts.join("\n").slice(0, maxChars);
}

/** Chaînes des opérateurs Tj / TJ / ' / " ; une ligne par bloc BT…ET. */
function textOps(content: string): string {
  if (!/\bBT\b/.test(content)) return "";
  const out: string[] = [];
  for (const block of content.split(/\bET\b/)) {
    // Chaînes littérales (…) et hexadécimales <…> (police simple : un octet par caractère).
    // Une chaîne jamais fermée est lue jusqu'au bout puis écartée : jamais relue depuis chaque parenthèse (C13-031).
    const strings = [...block.matchAll(/\((?:\\[^]|[^\\)])*(?:\)|\\?$)|<([0-9A-Fa-f\s]+)>/g)]
      .filter((s) => s[1] !== undefined || s[0].endsWith(")"))
      .map((s) => (s[1] !== undefined ? hexString(s[1]) : unescapePdf(s[0].slice(1, -1))));
    if (strings.length) out.push(strings.join(""));
  }
  return out.join("\n");
}

function hexString(h: string): string {
  const clean = h.replace(/\s+/g, "");
  let out = "";
  for (let i = 0; i + 1 < clean.length; i += 2) out += String.fromCharCode(parseInt(clean.slice(i, i + 2), 16));
  return out;
}

function unescapePdf(s: string): string {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, c: string) => {
    if (/^[0-7]+$/.test(c)) return String.fromCharCode(parseInt(c, 8));
    return (
      ({ n: "\n", r: "\r", t: "\t", b: "", f: "", "(": "(", ")": ")", "\\": "\\" } as Record<string, string>)[c] ?? c
    );
  });
}
