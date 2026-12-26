import { ABSENCE_KINDS } from "@/lib/team/planning";

/**
 * Texte d'une alerte sur le téléphone (C16-154). Il s'affiche sur l'écran verrouillé, posé sur un comptoir, et passe par Google ou
 * Apple : « Arrêt maladie », le montant d'un acompte ou « Avertissement » n'ont pas à y figurer. La cloche garde le texte complet.
 * Module pur.
 */
const OPEN = "Ouvrez ALTAIR pour lire le détail.";

/** Le corps dit le motif, le montant ou la nature du document. */
const PRIVATE_BODY = new Set([
  "absence_demande",
  "absence_reponse",
  "acompte_demande",
  "acompte_reponse",
  "document_signe",
  "document_refuse",
  "fiche_correction",
]);
/** « Document à signer : Avertissement », « Léa Martin demande une correction : IBAN » : la fin du titre reste dans ALTAIR. */
const PRIVATE_TITLE_END = new Set(["document_a_signer", "fiche_correction"]);

const labels = ABSENCE_KINDS.map((k) => k.label)
  .sort((a, b) => b.length - a.length)
  .join("|");
/** Motif suivi des dates ; ce qui vient après (le mot du responsable) reste dans ALTAIR. */
const ABSENCE = new RegExp(`(?:${labels}) ((?:le|du) [^·]+)`);

/** « Arrêt maladie du 3 au 5 » : « Absence du 3 au 5 », ou rien si le texte ne dit pas une absence. */
export function withoutAbsenceReason(text: string): string | null {
  const m = ABSENCE.exec(text);
  return m ? `${text.slice(0, m.index)}Absence ${m[1]!.trim()}` : null;
}

export const privatePushTitle = (kind: string | null | undefined, title: string): string =>
  kind && PRIVATE_TITLE_END.has(kind) ? title.split(" : ")[0]! : title;

export function privatePushBody(kind: string | null | undefined, body: string): string {
  if (!body || !kind || !PRIVATE_BODY.has(kind)) return body;
  // Les dates restent : elles suffisent à savoir s'il faut répondre tout de suite.
  return (kind.startsWith("absence_") && withoutAbsenceReason(body)) || OPEN;
}
