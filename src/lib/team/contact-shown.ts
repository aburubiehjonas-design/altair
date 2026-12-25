/**
 * Coordonnées ouvertes sur deux écrans : le salarié qui corrigeait son adresse remettait aussi l'ancien téléphone que le
 * responsable venait de changer (appli Planning, tour 44). Le formulaire envoie ce qu'il montrait à l'ouverture ; seuls les
 * champs changés sont enregistrés. L'adresse va d'un bloc : une rue de l'un avec la ville de l'autre n'existe pas.
 */
export const CONTACT_FIELDS = [
  "phone",
  "addressLine",
  "postalCode",
  "city",
  "emergencyContact",
  "emergencyPhone",
] as const;
export type ContactField = (typeof CONTACT_FIELDS)[number];
export type ContactValues = Record<ContactField, string | null>;
const ADDRESS: readonly ContactField[] = ["addressLine", "postalCode", "city"];

export const shownContact = (v: ContactValues): string => JSON.stringify(CONTACT_FIELDS.map((k) => v[k] ?? ""));

/** Illisible ou absent (ancienne page encore ouverte) : null, tous les champs sont alors enregistrés. */
export function readShownContact(raw: unknown): ContactValues | null {
  if (typeof raw !== "string" || !raw || raw.length > 3_000) return null;
  try {
    const xs = JSON.parse(raw) as unknown;
    if (!Array.isArray(xs) || xs.length !== CONTACT_FIELDS.length) return null;
    return Object.fromEntries(CONTACT_FIELDS.map((k, i) => [k, String(xs[i] ?? "") || null])) as ContactValues;
  } catch {
    return null;
  }
}

/** Champs changés à l'écran, avec leur nouvelle valeur. */
export function changedContact(sent: ContactValues, shown: ContactValues | null): Partial<ContactValues> {
  if (!shown) return { ...sent };
  const diff = (k: ContactField) => (sent[k] ?? "").trim() !== (shown[k] ?? "").trim();
  const address = ADDRESS.some(diff);
  return Object.fromEntries(
    CONTACT_FIELDS.filter((k) => (ADDRESS.includes(k) ? address : diff(k))).map((k) => [k, sent[k]]),
  );
}
