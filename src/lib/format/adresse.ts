type Adresse = { addressLine?: string | null; postalCode?: string | null; city?: string | null };

/** Adresse sur une ligne, à la française : « 12 rue du Port, 75011 Paris ». Vide si rien n'est renseigné. */
export const adresseEnLigne = (a: Adresse): string =>
  [a.addressLine, [a.postalCode, a.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
