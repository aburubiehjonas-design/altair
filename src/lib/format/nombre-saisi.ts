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

/** « 12€50 » et « 12 € 5 » : des euros et des centimes. */
export const euroCents = (raw: string): string =>
  raw.length > NOMBRE_MAX
    ? raw
    : raw.replace(/^(\D*\d[\d\s]*?)\s*€\s*(\d{1,2})\s*$/, (_, e: string, c: string) => `${e},${c.padEnd(2, "0")}`);

export function typedNumber(raw: string, units: TypedUnits = "€"): string {
  let s = raw.trim();
  if (s.length > NOMBRE_MAX) return s;
  s = s.replace(/[−–—]/g, "-");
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
