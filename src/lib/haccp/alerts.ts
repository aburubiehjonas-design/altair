/**
 * Alertes sanitaires (HX-09, audit v0.610) : rappel ou retrait demandé par un fournisseur, suspicion de toxi-infection
 * alimentaire collective (TIAC). Textes courts des étapes guidées ; aucun envoi externe : l'établissement prévient
 * lui-même les autorités. Démarches à faire confirmer par la DDPP (vérifié le 19/12/2026, à faire valider).
 */
export const RECALL_STEPS = [
  "Retirer le produit et tout ce qui a été fait avec ; l'isoler avec « Ne pas utiliser » (ne pas jeter avant la consigne du fournisseur).",
  "Vérifier les préparations listées par ALTAIR et les isoler aussi.",
  "Prévenir le fournisseur et suivre ses consignes (retour, destruction) ; garder bons de livraison et étiquettes.",
  "Produit déjà servi ou vendu et risque pour la santé : informer la DDPP de votre département (règlement (CE) n° 178/2002, art. 19).",
] as const;

export const TIAC_STEPS = [
  "Ne rien jeter : garder au froid (0 à 3 °C), isolés et étiquetés, les plats témoins, les restes et les produits entamés du repas.",
  "Déclarer sans attendre la suspicion à l'ARS (TIAC : maladie à déclaration obligatoire) et prévenir la DDPP.",
  "Préparer pour l'enquête : menus servis, nombre de convives, étiquettes, bons de livraison, relevés de température.",
  "Aucun nom de malade ni donnée de santé dans ALTAIR : ces informations se donnent directement aux autorités.",
] as const;

/** Clé d'un lot pour éviter deux écarts pour le même rappel au même site (casse et espaces ignorés). */
export const lotKey = (v: string) => v.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

/**
 * Noms bout à bout, sans jamais couper un nom ni un n° de lot en deux : ce qui dépasse est compté (« et 12 autres »).
 * Une liste coupée sans le dire ferait croire, le jour d'une enquête, qu'elle est complète (C01-072).
 */
export function listeCourte(noms: readonly string[], max = 280): string {
  let gardes = noms.length;
  const texte = (n: number) => {
    const reste = noms.length - n;
    const debut = noms.slice(0, n).join(", ");
    if (!reste) return debut;
    const suite = `${reste} ${reste > 1 ? "autres" : "autre"}`;
    return n ? `${debut} et ${suite}` : `${noms.length} au total`;
  };
  while (gardes > 0 && texte(gardes).length > max) gardes--;
  return texte(gardes);
}

/** Texte de l'écart : étapes numérotées puis ce qu'ALTAIR a trouvé ; tronqué à la taille du registre (2 000 : étapes complètes). */
export function alertDetail(lines: readonly string[], steps: readonly string[], max = 2000): string {
  const text = [...lines.filter(Boolean), ...steps.map((s, i) => `${i + 1}. ${s}`)].join("\n");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
