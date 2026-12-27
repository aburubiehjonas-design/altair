/**
 * Ce que désigne un moyen de paiement écrit par la caisse (C19-310). Une seule règle pour la Trésorerie et IA.LTAIR.
 * Libellé attendu en minuscules et sans accent : `paymentLabel`.
 *
 * Titres-restaurant et cartes cadeaux, même « par carte », sont versés à part par leur émetteur : ils ne sont jamais dans la
 * remise carte de la banque.
 */
const VOUCHER =
  "titre|tickets?(?! de caisse)|cartes? (?:de )?(?:resto|restaurant)|dejeuner|\\btr\\b|swile|edenred|sodexo|pluxee|bimpli|apetiz";
const STORE_CREDIT = "cadeau|\\bavoir|fidelite|cheque|vacances";

export const VOUCHER_METHOD = new RegExp(VOUCHER);
export const CARD_METHOD = new RegExp(
  `^(?!.*(?:${VOUCHER}|${STORE_CREDIT})).*(?:carte|card|\\bcb|visa|amex|tpe|contact)`,
);
export const CASH_METHOD = /\besp|liquide|\bcash\b/;

export const paymentLabel = (method: string) =>
  method
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
