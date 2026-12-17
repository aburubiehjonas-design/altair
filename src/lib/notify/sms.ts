/**
 * Canal SMS : adaptateur de prestataire. Aucun prestataire n'est choisi (Jonas refuse les services payants au 30/11/2026),
 * seul le prestataire simulé existe : il n'appelle aucun service, ne facture rien et renvoie « simulé ».
 * Brancher un vrai prestataire = ajouter une implémentation de `SmsProvider`, l'inscrire dans le registre
 * des connecteurs (source et date de vérification), et la renvoyer depuis `activeSmsProvider` une fois choisie par le porteur.
 */
export interface SmsResult {
  status: "envoye" | "simule" | "echec";
  providerRef: string | null;
  error: string | null;
}
export interface SmsProvider {
  code: string;
  label: string;
  /** false : rien ne part réellement (historique marqué « simulé »). */
  real: boolean;
  send(to: string, text: string): Promise<SmsResult>;
}

export const mockSmsProvider: SmsProvider = {
  code: "simule",
  label: "Simulé (aucun prestataire choisi)",
  real: false,
  async send() {
    return { status: "simule", providerRef: null, error: null };
  },
};

/** Prestataire actif : toujours le simulé tant que le porteur n'en a pas choisi un. */
export function activeSmsProvider(): SmsProvider {
  return mockSmsProvider;
}

/** Un SMS compte 160 caractères (GSM 7 bits) ; au-delà, plusieurs messages facturés chez un vrai prestataire. */
export const smsSegments = (text: string) => (text.length <= 160 ? 1 : Math.ceil(text.length / 153));
