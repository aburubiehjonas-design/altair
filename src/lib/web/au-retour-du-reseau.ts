import { REPRISE_MS, serveurRepond } from "@/lib/web/reprise-panne";

/**
 * Partie de la mise en page chargée juste après l'écran. Un réseau coupé dans cette seconde-là faisait passer le morceau
 * manquant pour une nouvelle version d'ALTAIR : la page se rechargeait sans réseau, et le navigateur affichait sa propre
 * page d'erreur à la place de la saisie en cours (C14-205). Le morceau attend maintenant le retour du réseau.
 * ALTAIR répond et le morceau n'existe plus : c'est bien une nouvelle version, l'erreur suit son chemin habituel.
 */
export async function auRetourDuReseau<T>(charger: () => Promise<T>, attente = REPRISE_MS): Promise<T> {
  for (;;) {
    try {
      return await charger();
    } catch (e) {
      if (typeof window === "undefined") throw e;
      if (await serveurRepond()) return charger();
      await new Promise<void>((suite) => {
        const fin = () => {
          clearTimeout(t);
          window.removeEventListener("online", fin);
          suite();
        };
        const t = setTimeout(fin, attente);
        window.addEventListener("online", fin);
      });
    }
  }
}
