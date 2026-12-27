/**
 * Ordinateur partagé (audit 360°, chantier 08, tour 70) : « Se déconnecter » dans un onglet laissait les autres afficher les
 * chiffres du restaurant, jusqu'à cinq minutes et même après l'arrivée d'une autre personne. La clé porte le compte et le
 * restaurant ouverts ; le navigateur prévient les autres onglets dès qu'elle change ou disparaît.
 */
export const CLE_COMPTE = "altair:restaurant-choisi";

/** `owner` = « compte:société ». Vrai si le changement annonce un départ ou un autre compte : il faut le vérifier tout de suite. */
export const compteChange = (key: string | null, value: string | null, owner: string): boolean =>
  key === CLE_COMPTE && !value?.startsWith(`${owner}|`);

/**
 * Que faire de l'onglet resté ouvert ? Rien de tapé et la personne est partie : il se recharge, donc montre la connexion.
 * Une saisie en cours, ou la même personne passée à une autre société : seulement le message, rien n'est perdu.
 */
export function suiteOnglet(owner: string, ouvert: string | null, saisie: boolean): "rien" | "message" | "recharger" {
  if (ouvert === owner) return "rien";
  const memePersonne = ouvert?.split(":")[0] === owner.split(":")[0];
  return saisie || memePersonne ? "message" : "recharger";
}
