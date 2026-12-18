/** Contenu commun d'une carte de fidélité affichée dans un Wallet (v0.571). */
export interface WalletCard {
  /** Identifiant interne de la carte (numéro de série Apple, objet Google). */
  id: string;
  /** Numéro de la carte (QR). */
  code: string;
  establishmentId: string;
  establishment: string;
  firstName: string | null;
  rewardLabel: string;
  visitsPerReward: number;
  progress: number;
  available: number;
  /** Adresse publique de la carte (contenu du QR). */
  url: string;
}

/** « 3 / 10 » : tampons vers la prochaine récompense. */
export const stampsLabel = (c: Pick<WalletCard, "progress" | "visitsPerReward">) =>
  `${c.progress} / ${c.visitsPerReward}`;
