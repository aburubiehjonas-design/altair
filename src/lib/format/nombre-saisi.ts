/**
 * Nombre tapé ou collé par une personne, remis au format « 1234.56 » (audit du 23/12, tour 28). Avant, chaque formulaire
 * enlevait les espaces, « € » et « h » n'importe où : « 12€50 » devenait 1 250 € et « 7h30 » devenait 730 heures, sans message.
 * Une écriture douteuse (« 12 50 ») est rendue telle quelle : le contrôle du champ la refuse avec son propre message.
 * Aucun flottant : tout reste du texte.
 *
 * `units` : signes acceptés autour du nombre, parmi « € », « % » et « /h » (par heure). Une durée se lit avec `heuresSaisies`.
 */
export type TypedUnits = "" | "€" | "%" | "€%" | "€/h" | "€%/h";

/**
 * Aucun nombre tapé n'est plus long : au-delà, le texte est rendu tel quel et le contrôle du champ le refuse (C13-030). Sans
 * cette borne, une longue suite d'espaces dans un champ de prix occupait le serveur.
 */
const NOMBRE_MAX = 60;

/** Zéro de chaque écriture dont un clavier de téléphone tape les chiffres : arabe, persan, hindi, bengali, tamoul, thaï… */
const ZEROS = [
  0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0e50, 0x0ed0, 0x0f20,
  0x1040, 0x17e0, 0xff10,
];
const SIGNES: Record<string, string> = { "٫": ",", "،": ",", "，": ",", "．": ".", "。": ".", "－": "-" };

/**
 * Chiffres et séparateurs d'un autre clavier, remis en chiffres latins, un signe pour un signe : « ٣٫٥ » et « ３．５ » valent
 * « 3,5 » et « 3.5 » (appli HACCP, tour 36). À réserver aux champs de nombres : un texte garde son écriture.
 */
export const chiffresLatins = (raw: string): string =>
  raw.replace(/[^\x00-\x7f]/g, (c) => {
    const n = c.charCodeAt(0);
    const zero = ZEROS.find((z) => n >= z && n < z + 10);
    return zero === undefined ? (SIGNES[c] ?? c) : String(n - zero);
  });

/** « 12€50 » et « 12 € 5 » : des euros et des centimes. */
export const euroCents = (raw: string): string =>
  raw.length > NOMBRE_MAX
    ? raw
    : raw.replace(/^(\D*\d[\d\s]*?)\s*€\s*(\d{1,2})\s*$/, (_, e: string, c: string) => `${e},${c.padEnd(2, "0")}`);

export function typedNumber(raw: string, units: TypedUnits = "€"): string {
  let s = raw.trim();
  if (s.length > NOMBRE_MAX) return s;
  s = chiffresLatins(s).replace(/[−–—]/g, "-");
  if (units.includes("€")) {
    s = euroCents(s)
      .replace(/^(-?)\s*€\s*/, "$1")
      .replace(units.includes("/h") ? /\s*(€|euros?|eur)?\s*(\/?\s*h(eures?)?)?$/i : /\s*(€|euros?|eur)$/i, "");
  }
  if (units.includes("%")) s = s.replace(/\s*%$/, "");
  // « 1.234,50 » et « 1,234.50 » : le dernier signe sépare les décimales, l'autre les milliers.
  const both = /^-?\d{1,3}(?:(?:\.\d{3})+,\d+|(?:,\d{3})+\.\d+)$/.test(s);
  if (both) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "") : s.replace(/,/g, "");
  // Espaces (ordinaires ou insécables) entre groupes de trois chiffres seulement ; « - 5 » reste accepté.
  s = s.replace(/^([-+])\s+/, "$1");
  if (/^[-+]?\d{1,3}(\s\d{3})+([.,]\d*)?$/.test(s)) s = s.replace(/\s/g, "");
  return s.replace(",", ".");
}
