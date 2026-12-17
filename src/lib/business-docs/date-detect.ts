/**
 * Lecture des dates d'un document déposé (v0.155) : échéance et date du document, quand elles sont écrites en clair.
 *
 * - PDF texte seulement (flux décompressés, chaînes des opérateurs de texte) ; une photo ou un scan n'est pas lu (pas d'OCR).
 * - Une date n'est retenue que si elle suit un mot qui l'annonce (« valable jusqu'au », « échéance », « prochaine vérification »…) :
 *   ALTAIR ne devine jamais une échéance à partir d'une date isolée, ni ne calcule une périodicité.
 * - Le résultat est une proposition, affichée comme « lue dans le document, à vérifier ».
 */
import { unzlibSync } from "fflate";

const MONTHS: Record<string, number> = {
  janvier: 1,
  fevrier: 2,
  mars: 3,
  avril: 4,
  mai: 5,
  juin: 6,
  juillet: 7,
  aout: 8,
  septembre: 9,
  octobre: 10,
  novembre: 11,
  decembre: 12,
};
const plain = (t: string) =>
  t
    .replace(/[\u2018\u2019]/g, "'")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Texte lisible d'un PDF : chaînes littérales des flux (compressés ou non). Limité pour rester rapide. */
export function pdfText(bytes: Uint8Array, maxChars = 200_000): string {
  const raw = new TextDecoder("latin1").decode(bytes);
  if (!raw.startsWith("%PDF-")) return "";
  const parts: string[] = [];
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  let total = 0;
  while ((m = re.exec(raw)) && total < maxChars) {
    const start = m.index + m[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    const header = raw.slice(Math.max(0, m.index - 300), m.index);
    let content: string;
    if (/\/FlateDecode/.test(header)) {
      try {
        content = new TextDecoder("latin1").decode(unzlibSync(bytes.subarray(start, end)));
      } catch {
        re.lastIndex = end;
        continue;
      }
    } else if (/\/Filter/.test(header)) {
      re.lastIndex = end;
      continue;
    } else content = raw.slice(start, end);
    re.lastIndex = end;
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
    const strings = [...block.matchAll(/\((?:\\.|[^\\)])*\)|<([0-9A-Fa-f\s]+)>/g)].map((s) =>
      s[1] !== undefined ? hexString(s[1]) : unescapePdf(s[0].slice(1, -1)),
    );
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

const iso = (y: number, mo: number, d: number) => {
  if (y < 100) y += 2000;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCMonth() === mo - 1 ? dt.toISOString().slice(0, 10) : null;
};

/** Dates d'un texte, avec leur position : JJ/MM/AAAA, JJ.MM.AAAA, JJ-MM-AAAA, AAAA-MM-JJ, « 12 mars 2027 ». */
export function findDates(text: string): { iso: string; index: number }[] {
  const t = plain(text);
  const out: { iso: string; index: number }[] = [];
  for (const m of t.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/g)) {
    const v = iso(+m[3]!, +m[2]!, +m[1]!);
    if (v) out.push({ iso: v, index: m.index! });
  }
  for (const m of t.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    const v = iso(+m[1]!, +m[2]!, +m[3]!);
    if (v) out.push({ iso: v, index: m.index! });
  }
  for (const m of t.matchAll(
    /\b(\d{1,2})(?:er)?\s+(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)\s+(\d{4})\b/g,
  )) {
    const v = iso(+m[3]!, MONTHS[m[2]!]!, +m[1]!);
    if (v) out.push({ iso: v, index: m.index! });
  }
  return out.sort((a, b) => a.index - b.index);
}

const EXPIRY_WORDS =
  /(valable|valide|validite|jusqu'?au|jusqu'a|echeance|expir|prochaine? (?:verification|visite|controle|passage|intervention)|a renouveler|date limite|fin de (?:contrat|validite|garantie)|au plus tard|periode (?:du|de garantie) .{0,40}au)/g;
const ISSUE_WORDS =
  /(fait le|etabli le|emis le|edite le|delivre le|date (?:de (?:la )?)?(?:verification|visite|controle|intervention|emission|du document|d'effet)|realise le|signe le|date :)/g;

/** Première date qui suit un mot annonciateur, dans une fenêtre courte (80 caractères). */
function dateAfter(text: string, words: RegExp, dates: { iso: string; index: number }[]): string | null {
  const t = plain(text);
  for (const m of t.matchAll(words)) {
    const from = m.index! + m[0].length;
    const d = dates.find((x) => x.index >= m.index! && x.index <= from + 80);
    if (d) return d.iso;
  }
  return null;
}

export type DetectedDates = { expiresOn: string | null; issuedOn: string | null; readable: boolean };

/** Dates proposées pour un fichier déposé (PDF texte seulement). L'échéance retenue est postérieure à la date du document. */
export function detectDocumentDates(bytes: Uint8Array): DetectedDates {
  const text = pdfText(bytes);
  if (!text.trim()) return { expiresOn: null, issuedOn: null, readable: false };
  const dates = findDates(text);
  const issuedOn = dateAfter(text, ISSUE_WORDS, dates);
  let expiresOn = dateAfter(text, EXPIRY_WORDS, dates);
  if (expiresOn && issuedOn && expiresOn <= issuedOn) expiresOn = null;
  return { expiresOn, issuedOn, readable: true };
}
