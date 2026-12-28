/** « BL 4587 » : le numéro du bon de livraison. Déjà tapé « BL-4587 », il s'affichait « BL BL-4587 » (C01-483). */
export const bonLivraison = (numero: string): string => {
  const n = numero.trim();
  return /^b\.?l(?![a-z])/i.test(n) ? n : `BL ${n}`;
};
