/** Dates de connexion montrées sur Mon compte, écrites pareil pour un responsable et pour un salarié (C18-063). */
const FORMAT = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris" });

export const dateCompte = (d: Date | null) => (d ? FORMAT.format(d) : "Jamais");

export const derniereConnexion = (d: Date | null) => `Dernière connexion : ${dateCompte(d)}`;

export const motDePasseModifie = (d: Date | null) =>
  d ? `Modifié le ${dateCompte(d)}` : "Jamais modifié depuis la création";
