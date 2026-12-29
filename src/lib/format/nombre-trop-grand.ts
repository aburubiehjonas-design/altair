/**
 * Quantité ou prix à l'unité impossible dans un restaurant (C12-361) : dix millions et plus. Une douchette lit le code-barres
 * dans la case où se trouve le curseur, et « 3017620422003 » partait en quantité : stock compté à trois mille milliards,
 * bon de commande envoyé au fournisseur avec ce chiffre. Le plus petit code-barres (EAN-8) a huit chiffres.
 */
export const estTropGrand = (v: string | null | undefined): boolean => /^0*[1-9]\d{7,}(\.\d*)?$/.test(v ?? "");

/** Code-barres qui commence par un zéro (« 00012348 ») : ce n'est pas une quantité non plus. */
const codeEnZero = (v: string | null | undefined): boolean => /^0\d{7,}$/.test(v ?? "");

/** À passer à `.refine(...)`, avant le contrôle du format : un code de 14 chiffres reçoit ainsi le même message. */
export const pasTropGrand = (v: string | null | undefined): boolean => !estTropGrand(v) && !codeEnZero(v);

export const tropGrand = (label: string): string =>
  `${label} : nombre trop grand. Un code-barres a peut-être été lu dans cette case, retapez le nombre.`;
