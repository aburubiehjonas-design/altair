/**
 * Geste refusé parce que la publication ou l'actualité a changé d'état (appli MARKETING, tour 26), le plus souvent à cause
 * d'un collègue sur un autre téléphone : dire ce qui s'est passé plutôt que « action impossible ». Phrases au féminin
 * (publication, actualité).
 */
const DEJA: Record<string, string> = {
  brouillon: "attend maintenant d'être validée",
  a_valider: "attend maintenant d'être validée",
  planifie: "est déjà validée et programmée",
  publishing: "est en train de partir",
  publie: "est déjà publiée",
  partiel: "est déjà publiée en partie",
  echec: "n'a pas pu partir",
  bloque: "est bloquée : son texte est à corriger",
  annule: "est déjà annulée",
  expire: "a expiré",
  retire: "est déjà retirée de Google",
  // Xiaohongshu (tour 50) : une personne publie, ALTAIR le note.
  prete: "est validée et reste à publier",
  programmee: "est déjà notée comme programmée dans Xiaohongshu",
  publiee: "est déjà notée comme publiée",
  annulee: "est déjà annulée",
};

export const dejaFait = (sujet: "publication" | "actualité", status: string) =>
  `Cette ${sujet} ${DEJA[status] ?? "a changé"}. Rechargez la page.`;
