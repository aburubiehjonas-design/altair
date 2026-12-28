/**
 * Numéros et montants tapés à la main ou collés depuis un relevé, un e-mail, une facture (audit 360° chantier 08, tour 39) :
 * « SIRET : 123.456.789.00012 », « 1593,95 EUR », « -1 593,95 € », « FA20260042 » ne trouvaient rien. Règles pures.
 */

/** Ce qu'un copier-coller ajoute : guillemets, tirets longs, dièse, « n° » collé, espaces insécables et retours à la ligne. */
export const rechercheNettoyee = (tape: string): string =>
  tape
    // Numéro copié d'un contact, mot copié d'un PDF (C08-263) : marques invisibles, césures, « ﬁ » d'une seule lettre.
    .replace(/[\u00ad\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[\ufb00-\ufb06\uff01-\uff5e]/g, (c) => c.normalize("NFKC"))
    .replace(/[\s\p{Cc}\u200b\u202f\u2060\ufeff]+/gu, " ")
    .replace(/["«»“”„]/g, " ")
    // Lien copié depuis un e-mail ou un site : « tel:+33… », « mailto:… ».
    .replace(/^\s*(?:tel|mailto):(?=\S)/i, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/n[°º]\s*(?=[\p{L}\d])/giu, "n° ")
    .replace(/(^|\s)#\s?(?=[\p{L}\d]*\d)/gu, "$1")
    // Dictée et clavier du téléphone (C08-247) : point final, virgule entre deux mots, précision entre parenthèses.
    .replace(/[,;](?=\D|$)/g, " ")
    .replace(/\((\p{L}[^()]*)\)/gu, " $1 ")
    .replace(/(?:[.…!,;:]|\s)+$/, "")
    .replace(/\s+/g, " ")
    .trim();

/** Montant tapé avec ses centimes ou sa devise, au format de la base et sans signe ; null pour tout autre texte. */
export const montantCherche = (q: string): string | null => {
  const devise = "(?:€|eur|euros?)";
  const t = q
    .trim()
    .replace(/^[+-]\s?/, "")
    .replace(new RegExp(`^${devise}\\s?(?=\\d)(.*)$`, "i"), "$1 €")
    .replace(/(\d)['’](?=\d{3})/g, "$1 ");
  // « 1,593.95 » : écriture anglaise, reconnue seulement quand le point des centimes suit.
  const anglais = /^\d{1,3}(?:,\d{3})+\.\d{2}(?!\d)/.exec(t)?.[0];
  const m = new RegExp(
    `^(\\d{1,3}(?:[ .]\\d{3})+|\\d{1,8})(?:[.,](\\d{2})\\s*${devise}?|\\s*${devise}\\s?(\\d{2})?|[.,](\\d)\\s*${devise})(?:\\s*(?:ttc|ht))?$`,
    "i",
  ).exec(anglais ? anglais.replace(/,/g, "") + t.slice(anglais.length) : t);
  return m ? `${m[1]!.replace(/\D/g, "")}.${m[2] ?? m[3] ?? (m[4] ? `${m[4]}0` : "00")}` : null;
};

/** SIRET (14 chiffres), SIREN (9) ou numéro de TVA français (FR, clé, SIREN), avec ou sans son nom devant ; null sinon. */
export const entrepriseCherchee = (q: string): string | null => {
  const t = q.replace(/^(?:n°\s?)?(?:siret|siren|tva)(?:\s+intra\S*)?\s*(?:n°)?\s*:?\s*/i, "").replace(/[\s.-]/g, "");
  return /^(?:FR\d{2})?(\d{9})$/i.exec(t)?.[1] ?? (/^\d{14}$/.test(t) ? t : null);
};

/** Quantité, température ou taux : « 2 kg », « 6x75cl », « 3 °C », « 5,5 % ». Un « g » ou un « l » seul reste un numéro (« 0512G »). */
const MESURE =
  /(^|\s)-?(?:\d+\s?x\s?)?\d+(?:[.,]\d+)?(?:\s?(?:kgs?|kilos?|mg|cl|ml|litres?|grammes?|[°º]\s?c?|degr[eé]s?|%|[eé]toiles?|ans?)|\s?(?:gr?|l)(?=\s\S|\s*$))(?=\s|$)/giu;
const LETTRE_SEULE = /^\d+(?:gr?|l)$/i;

/** La saisie sans ses quantités : « beurre 10 kg » cherche le beurre. Inchangée s'il n'y en a pas (C08-258). */
export const sansMesure = (q: string): string =>
  LETTRE_SEULE.test(q.trim()) ? q : q.replace(MESURE, "$1").replace(/\s+/g, " ").trim();

/** IBAN collé depuis un RIB : ses groupes de quatre chiffres se retrouvaient dans des numéros de téléphone (C08-258). */
export const estIban = (q: string): boolean =>
  /^(?:iban\s?:?\s?)?[a-z]{2}\d{2}(?:\s?[a-z\d]{4}){3,7}(?:\s?[a-z\d]{1,3})?$/i.test(q.trim());

/** Numéro de pièce écrit sans ses séparateurs, ou avec d'autres (« FA20260042 », « FA/2026/0042 ») ; null pour un texte. */
export const codeSerre = (q: string): string | null => {
  const t = q.toLowerCase();
  return /^[a-z\d][a-z\d/_.-]*$/.test(t) && /[a-z]/.test(t) && (t.match(/\d/g)?.length ?? 0) >= 3
    ? t.replace(/[^a-z\d]/g, "")
    : null;
};

/**
 * « smic 2027 », « inventaire au 31 décembre » et « \' OR 1=1 » ne sont pas des numéros de lot (C08-265) : un mot courant suivi
 * d'une année, deux mots entiers, ou un signe qu'aucune étiquette ne porte.
 */
export const peutEtreUnLot = (q: string): boolean =>
  !/[<>='"$%\\{}?!]/.test(q) &&
  (q.match(/(?:^|\s)\p{L}{4,}(?=\s|$)/gu) ?? []).length < 2 &&
  !/^\p{Ll}{4,}\s20\d\d$/u.test(q);
