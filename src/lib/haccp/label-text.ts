/**
 * H-11 (audit HACCP v0.429) : lot et date limite lus sur la photo d'une étiquette (texte reconnu par Tesseract, local et
 * gratuit). Règles simples, sans IA payante : mots-clés usuels des étiquettes françaises (« LOT », « L: », « À consommer
 * jusqu'au », « DLC », « À consommer de préférence avant », « DDM »…). Le résultat pré-remplit le formulaire : l'équipe
 * vérifie et corrige, rien n'est enregistré sans elle. Fonctions pures, testées.
 */
export type LabelRead = { lot: string | null; dlc: string | null; dateKind: "dlc" | "ddm" | null };

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/[’']/g, "'");
const DATE = String.raw`(\d{1,2})\s?[\/.\-]\s?(\d{1,2})\s?[\/.\-]\s?(\d{4}|\d{2})(?!\d)`;
const DLC_KEY = String.raw`(?:DLC|A\s?CONSOMMER\s?JUSQU.{0,3}AU|CONSOMMER\s?JUSQU|USE\s?BY|DATE\s?LIMITE(?!\s?D'\s?UTIL)(?:\s?DE\s?CONSOMMATION)?|\bEXP(?:IRY|\.)?(?![A-Z]))`;
const DDM_KEY = String.raw`(?:DDM|DLUO|DATE\s?LIMITE\s?D'\s?UTILISATION\s?OPTIMALE|DE\s?PREFERENCE\s?AVANT|BEST\s?BEFORE|BBE|A\s?CONSOMMER\s?DE\s?PREFERENCE)`;

/** Juste avant une date qui n'est pas une limite (expédition, emballage, fabrication…) : jamais proposée comme DLC. */
const OTHER_DATE = /\b(?:EXPEDI|EMBALLE|CONDITIONNE|FABRIQUE(?! EN)|FABRICATION|FAB\b|ABATT|CONGELE)[^0-9\n]{0,24}$/;

/** « 05/03/27 » → « 2027-03-05 » si la date existe et tombe entre un an avant et six ans après aujourd'hui. */
function isoDate(d: string, m: string, y: string, today: string): string | null {
  const year = y.length === 2 ? 2000 + Number(y) : Number(y);
  const day = Number(d),
    month = Number(m);
  const t = new Date(Date.UTC(year, month - 1, day));
  if (t.getUTCFullYear() !== year || t.getUTCMonth() !== month - 1 || t.getUTCDate() !== day) return null;
  const iso = t.toISOString().slice(0, 10);
  const ty = Number(today.slice(0, 4));
  if (iso < `${ty - 1}${today.slice(4)}` || iso > `${ty + 6}${today.slice(4)}`) return null;
  return iso;
}

function keyed(text: string, key: string, today: string): string | null {
  const re = new RegExp(`${key}[^0-9\\n]{0,24}${DATE}`, "g");
  for (const m of text.matchAll(re)) {
    const iso = isoDate(m[1]!, m[2]!, m[3]!, today);
    if (iso) return iso;
  }
  return null;
}

export function parseLabelText(raw: string, today: string): LabelRead {
  const text = fold(raw);
  let dlc = keyed(text, DLC_KEY, today);
  let dateKind: LabelRead["dateKind"] = dlc ? "dlc" : null;
  if (!dlc) {
    dlc = keyed(text, DDM_KEY, today);
    if (dlc) dateKind = "ddm";
  }
  if (!dlc) {
    // Sans mot-clé : une seule date plausible sur l'étiquette (souvent la DLC imprimée à côté du lot).
    const dates = new Set(
      [...text.matchAll(new RegExp(DATE, "g"))]
        .filter((m) => !OTHER_DATE.test(text.slice(0, m.index)))
        .map((m) => isoDate(m[1]!, m[2]!, m[3]!, today))
        .filter((x): x is string => !!x && x >= today),
    );
    if (dates.size === 1) dlc = [...dates][0]!;
  }
  let lot: string | null = null;
  const lotRe = /\bLOT\s?(?:N\s?[°O.]?\s?)?[:.\-#]?\s?([A-Z0-9][A-Z0-9\-\/.]{2,24})/g;
  for (const m of text.matchAll(lotRe)) {
    const v = m[1]!.replace(/[.\-\/]+$/, "");
    if (/\d/.test(v) && !new RegExp(`^${DATE}$`).test(v)) {
      lot = v;
      break;
    }
  }
  if (!lot) {
    const m = text.match(/(?:^|[\s(])L\s?[:.]?\s?(\d[A-Z0-9]{3,15})\b/);
    if (m) lot = m[1]!;
  }
  return { lot, dlc, dateKind };
}
