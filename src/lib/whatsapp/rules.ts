/**
 * WhatsApp (v0.447, Marketing › WhatsApp) : règles pures, sans base ni réseau.
 * - Gratuit : liens officiels « click to chat » https://wa.me/<numéro> et https://wa.me/?text=<message> (partage).
 * L'envoi automatique par l'API Cloud de Meta (payant) a été retiré en v0.477 à la demande du porteur : rien n'est envoyé par ALTAIR.
 */

/** Numéro saisi (06…, +33 6…, 0033…) → format international sans « + » (33612345678), ou null s'il est invalide. */
export function waNumber(raw: string | null | undefined, defaultCountry = "33"): string | null {
  if (!raw) return null;
  let v = raw.trim().replace(/[\s.\-‐-―−()/]/g, "");
  if (v.startsWith("+")) v = v.slice(1);
  else if (v.startsWith("00")) v = v.slice(2);
  else if (/^0[1-9]\d{8}$/.test(v)) v = defaultCountry + v.slice(1);
  // « 6 12 34 56 78 », sans le zéro : un mobile français, pas un numéro australien (+61…).
  else if (defaultCountry === "33" && /^[67]\d{8}$/.test(v)) v = `33${v}`;
  // « +33 (0)6 12… » : le zéro entre parenthèses ne se compose pas.
  if (/^330[1-9]\d{8}$/.test(v)) v = `33${v.slice(3)}`;
  if (!/^[1-9]\d{7,14}$/.test(v)) return null;
  return v;
}

/** Numéro français qui n'est pas un mobile (01 à 05, 08, 09), déjà au format international sans « + ». */
export const isFrenchLandline = (number: string) => /^33[1-589]/.test(number);
/** Lien gratuit qui ouvre WhatsApp avec le message prêt (le restaurant choisit ensuite sa chaîne, sa liste ou ses contacts). */
export const waShareUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

export const WA_TEXT_MAX = 1000;

/** Annonce prête à partager : texte + lien de réservation (si la page est ouverte). */
export function announcement(o: { text: string; bookingUrl?: string | null }): string {
  const t = o.text.trim().slice(0, WA_TEXT_MAX);
  return o.bookingUrl ? `${t}\n\nRéserver : ${o.bookingUrl}` : t;
}

/** Échappement d'une valeur de carte de visite (vCard 3.0, RFC 2426). */
const vEsc = (v: string) => v.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, " ");

/**
 * Contacts d'accord en vCard 3.0 (audit Marketing MK-14, v0.584) : à importer dans le téléphone du restaurant pour que la
 * liste de diffusion de WhatsApp Business les atteigne. Règle pure.
 */
export function contactsVcf(rows: readonly { firstName: string | null; lastName: string; number: string }[]): string {
  return rows
    .map((r) => {
      const full = [r.firstName, r.lastName].filter(Boolean).join(" ").trim() || `+${r.number}`;
      return [
        "BEGIN:VCARD",
        "VERSION:3.0",
        `N:${vEsc(r.lastName)};${vEsc(r.firstName ?? "")};;;`,
        `FN:${vEsc(full)}`,
        `TEL;TYPE=CELL:+${r.number}`,
        "END:VCARD",
      ].join("\r\n");
    })
    .join("\r\n")
    .concat(rows.length ? "\r\n" : "");
}
