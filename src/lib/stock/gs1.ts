import { gs1CheckDigit, normalizeBarcode } from "./barcode";

/**
 * Étiquette logistique GS1 d'un carton (GS1-128, GS1 DataMatrix) : le produit, la date limite et le lot dans un seul code
 * (appli HACCP, tour 147). La caméra l'ignorait et la douchette répondait « code invalide » : tout était recopié à la main.
 * Règle : un lot ou une date qui ne se lit pas avec certitude n'est pas rendu. Il vaut mieux un champ vide qu'un faux lot.
 */
export type Gs1 = { gtin: string | null; dlc: string | null; lot: string | null };

const GS = "\u001d";
/** Identifiants à longueur fixe (spécifications générales GS1) : nombre de caractères après l'identifiant. */
const FIXES: Record<string, number> = {
  "00": 18,
  "01": 14,
  "02": 14,
  "11": 6,
  "12": 6,
  "13": 6,
  "15": 6,
  "16": 6,
  "17": 6,
  "20": 2,
};
/** Identifiants à longueur variable : longueur maximale. Ils se terminent par un séparateur ou à la fin du code. */
const VARIABLES: Record<string, number> = {
  "10": 20,
  "21": 20,
  "30": 8,
  "37": 8,
  "240": 30,
  "241": 30,
  "250": 30,
  "251": 30,
  "400": 30,
  "7030": 30,
};

/** AAMMJJ vers AAAA-MM-JJ ; jour 00 = dernier jour du mois (règle GS1). null si la date n'existe pas. */
function dateGs1(v: string): string | null {
  if (!/^\d{6}$/.test(v)) return null;
  const y = 2000 + Number(v.slice(0, 2)),
    m = Number(v.slice(2, 4)),
    d = Number(v.slice(4, 6));
  if (m < 1 || m > 12) return null;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > last) return null;
  return `${y}-${v.slice(2, 4)}-${String(d || last).padStart(2, "0")}`;
}

function champs(raw: string): [string, string][] | null {
  // Texte lisible sous le code, tapé ou envoyé tel quel par certaines douchettes : (01)…(17)…(10)…
  if (raw.startsWith("(")) {
    const out = [...raw.matchAll(/\((\d{2,4})\)([^(]*)/g)].map((m) => [m[1]!, m[2]!.trim()] as [string, string]);
    return out.length ? out : null;
  }
  const out: [string, string][] = [];
  let s = raw;
  const separe = raw.includes(GS);
  while (s) {
    if (s.startsWith(GS)) {
      s = s.slice(1);
      continue;
    }
    const fixe = FIXES[s.slice(0, 2)];
    // Poids et mesures (310x à 369x) : quatre chiffres d'identifiant, six de valeur.
    const mesure = /^3[1-6]\d\d\d{6}/.test(s);
    if (fixe || mesure) {
      const n = mesure ? 4 : 2,
        len = mesure ? 6 : fixe!;
      if (s.length < n + len || !/^\d+$/.test(s.slice(n, n + len))) return null;
      out.push([s.slice(0, n), s.slice(n, n + len)]);
      s = s.slice(n + len);
      continue;
    }
    const ai = [2, 3, 4].map((n) => s.slice(0, n)).find((x) => VARIABLES[x]);
    // Identifiant inconnu : la suite ne se découpe plus avec certitude, ce qui précède reste valable.
    if (!ai) break;
    const fin = s.indexOf(GS);
    const v = s.slice(ai.length, fin < 0 ? undefined : fin);
    if (!v || v.length > VARIABLES[ai]!) return null;
    // Douchette qui avale les séparateurs : une date ou une quantité collée derrière le lot passerait pour sa fin.
    const colle = !separe && /(?:1[1-7]\d{6}|37\d{1,8}|3[1-6]\d{8}|21.+)$/.test(v.slice(1));
    if (!(ai === "10" && colle)) out.push([ai, v]);
    s = fin < 0 ? "" : s.slice(fin + 1);
  }
  return out;
}

/** Ce que dit une étiquette GS1, ou null si le code n'en est pas une. */
export function lireGs1(brut: string): Gs1 | null {
  const marque = /^\](?:C1|d2|Q3|e0)/.test(brut) || brut.startsWith(GS);
  const raw = brut.replace(/^\](?:C1|d2|Q3|e0)/, "").trim();
  // Un simple EAN (8 à 14 chiffres) n'est pas une étiquette GS1.
  if (raw.length < 16 && !marque && !raw.startsWith("(")) return null;
  const lus = champs(raw);
  if (!lus) return null;
  const val = (...ais: string[]) => ais.map((a) => lus.find(([k]) => k === a)?.[1]).find((v) => v !== undefined);
  const code = val("01", "02");
  let gtin: string | null = null;
  if (code !== undefined) {
    if (!/^\d{14}$/.test(code) || gs1CheckDigit(code.slice(0, 13)) !== Number(code[13])) return null;
    gtin = normalizeBarcode(code);
  }
  // 17 = à consommer jusqu'au (DLC) ; 15 = à consommer de préférence avant (DDM).
  const date = val("17", "15");
  const dlc = date === undefined ? null : dateGs1(date);
  const lot = val("10")?.trim() || null;
  // Sans produit ni marque GS1, un code interne quelconque peut ressembler à un lot : il en faut deux pour y croire.
  if (!gtin && !(dlc && lot) && !(marque && (dlc || lot))) return null;
  return { gtin, dlc, lot };
}

/** Code de l'unité contenue dans un carton (premier chiffre 1 à 8 d'un GTIN-14), ou null. 9 = poids variable. */
export function uniteDuCarton(gtin: string): string | null {
  if (!/^[1-8]\d{13}$/.test(gtin)) return null;
  const body = gtin.slice(1, 13);
  return body + gs1CheckDigit(body);
}

/**
 * N° de lot tapé par une douchette (tour 148) : pointée sur le champ « N° de lot » ou sur la recherche, elle y écrit tout le code
 * du carton. Seul le lot compte, sinon un rappel ne retrouvait jamais ce produit. Tout autre texte est rendu tel quel.
 */
export function lotDuCode(v: string): string {
  const lu = lireGs1(v);
  return lu?.gtin && lu.lot ? lu.lot : v;
}
