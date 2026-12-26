/**
 * Appeler le dépanneur (C06-200) : ce qu'il demande toujours au téléphone, et un message prêt pour le téléphone de la personne.
 * ALTAIR n'envoie rien. Une information absente n'est pas citée, jamais inventée.
 */
export interface CallIssue {
  title: string;
  equipmentName: string;
  equipmentKind: string;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  establishmentName: string;
  address: string | null;
}
const clean = (t: string | null) => t?.trim() || null;

/** Marque, modèle et numéro de série, tels qu'ils sont notés sur la fiche de l'équipement. */
export function plateOf(i: Pick<CallIssue, "brand" | "model" | "serialNumber">): string | null {
  const model = clean(i.model),
    serial = clean(i.serialNumber);
  return (
    [clean(i.brand), model && `modèle ${model}`, serial && `n° de série ${serial}`].filter(Boolean).join(", ") || null
  );
}

export function callMessage(i: CallIssue, premises: boolean): string {
  const plate = premises ? null : plateOf(i);
  const what = premises ? clean(i.title)! : `${i.equipmentName}${plate ? ` (${plate})` : ""}, ${i.title.trim()}`;
  return `Bonjour, ici ${i.establishmentName}${i.address ? `, ${i.address}` : ""}. Nous avons une panne : ${what}. Quand pouvez-vous passer ? Merci.`;
}

/** Lien « message » du téléphone, seulement vers un mobile : un fixe français ne reçoit pas de SMS. */
export function smsHref(phone: string, body: string): string | null {
  const digits = phone.replace(/\(0\)/, "").replace(/[^\d+]/g, "");
  const national = digits.replace(/^(?:\+33|0033)0?/, "0");
  // « ?& » : la seule forme que lisent à la fois l'iPhone et Android.
  return /^0[67]\d{8}$/.test(national) ? `sms:${digits}?&body=${encodeURIComponent(body)}` : null;
}
