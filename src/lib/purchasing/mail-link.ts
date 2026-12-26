/**
 * E-mail prérempli ouvert dans la messagerie de la personne. Sous Windows, le navigateur ignore sans rien dire un lien de plus
 * de 2 048 signes : au-delà d'une quinzaine de produits, « E-mail au fournisseur » ne faisait plus rien.
 */
export type PrefilledMail = { to: readonly string[]; subject: string; body: string };
const WINDOWS_MAX = 2000;

export const mailHref = (m: PrefilledMail, body = m.body) =>
  `mailto:${m.to.join(",")}?subject=${encodeURIComponent(m.subject)}${body ? `&body=${encodeURIComponent(body)}` : ""}`;

/** Message à copier puis coller, faute de pouvoir l'écrire dans le lien. Téléphones, tablettes et Mac l'ouvrent en entier. */
export const tooLongForMailLink = (m: PrefilledMail, userAgent: string) =>
  /windows/i.test(userAgent) && mailHref(m).length > WINDOWS_MAX;
