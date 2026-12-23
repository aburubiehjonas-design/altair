/**
 * Nombre tapé ou collé par une personne, remis au format « 1234.56 » (audit du 23/12, tour 28). Avant, chaque formulaire
 * enlevait les espaces, « € » et « h » n'importe où : « 12€50 » devenait 1 250 € et « 7h30 » devenait 730 heures, sans message.
 * Une écriture douteuse (« 12 50 ») est rendue telle quelle : le contrôle du champ la refuse avec son propre message.
 * Aucun flottant : tout reste du texte.
 *
 * `units` : signes acceptés autour du nombre, parmi « € », « % », « h » (heures) et « /h » (par heure).
 */
export type TypedUnits = "" | "€" | "%" | "€%" | "h" | "€/h" | "€%/h";

/** « 12€50 » et « 12 € 5 » : des euros et des centimes. */
export const euroCents = (raw: string): string =>
  raw.replace(/^(\D*\d[\d\s]*?)\s*€\s*(\d{1,2})\s*$/, (_, e: string, c: string) => `${e},${c.padEnd(2, "0")}`);

export function typedNumber(raw: string, units: TypedUnits = "€"): string {
  let s = raw.trim().replace(/[−–]/g, "-");
  if (units.includes("€")) {
    s = euroCents(s)
      .replace(/^(-?)\s*€\s*/, "$1")
      .replace(units.includes("/h") ? /\s*(€|euros?|eur)?\s*(\/?\s*h(eures?)?)?$/i : /\s*(€|euros?|eur)$/i, "");
  }
  if (units.includes("%")) s = s.replace(/\s*%$/, "");
  if (units === "h") {
    // « 7h30 » = 7,5 h ; « 151h67 », comme sur les bulletins de paie, = 151,67 h.
    const m = /^(\d+)\s*[h:]\s*(\d{2})$/i.exec(s);
    if (m) {
      const min = Number(m[2]);
      const hundredths = min < 60 ? Math.trunc((min * 100 + 30) / 60) : min;
      return `${m[1]}.${String(hundredths).padStart(2, "0")}`;
    }
    s = s.replace(/\s*h$/i, "");
  }
  // « 1.234,50 » et « 1,234.50 » : le dernier signe sépare les décimales, l'autre les milliers.
  const both = /^-?\d{1,3}(?:(?:\.\d{3})+,\d+|(?:,\d{3})+\.\d+)$/.test(s);
  if (both) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "") : s.replace(/,/g, "");
  // Espaces (ordinaires ou insécables) entre groupes de trois chiffres seulement ; « - 5 » reste accepté.
  s = s.replace(/^([-+])\s+/, "$1");
  if (/^[-+]?\d{1,3}(\s\d{3})+([.,]\d*)?$/.test(s)) s = s.replace(/\s/g, "");
  return s.replace(",", ".");
}
