import { currentTenant } from "@/lib/db/tenant";

/**
 * Lectures de documents, une seule à la fois par copie du serveur, chaque restaurant à son tour (C13-126, C13-163). Une file
 * servie dans l'ordre d'arrivée laisse un seul restaurant, qui envoie beaucoup de fichiers, faire attendre ou refuser tous les
 * autres.
 */
type Limites = {
  /** Lectures en attente au plus pour un même restaurant. */
  chacun: number;
  /** Tous restaurants réunis : chaque lecture en attente garde son fichier en mémoire. */
  tous: number;
  /** Erreur rendue quand la file est pleine. */
  refus: () => Error;
};

export function chacunSonTour({ chacun, tous, refus }: Limites) {
  let busy = false;
  const waiting: { who: string; go: () => void }[] = [];
  /** Restaurants servis depuis que la file n'est plus vide, le plus récent en dernier. */
  let served: string[] = [];
  /** `suite` : reprise d'un travail déjà accepté, qui attend son tour mais n'est jamais refusée. */
  return async function tour<T>(
    job: () => Promise<T>,
    { who = currentTenant() ?? "serveur", suite = false }: { who?: string; suite?: boolean } = {},
  ): Promise<T> {
    if (busy) {
      if (!suite && (waiting.length >= tous || waiting.filter((w) => w.who === who).length >= chacun)) throw refus();
      await new Promise<void>((resolve) => waiting.push({ who, go: resolve }));
    }
    busy = true;
    served = [...served.filter((x) => x !== who), who];
    try {
      return await job();
    } finally {
      // Au restaurant servi il y a le plus longtemps ; à égalité, au premier arrivé.
      const turns = waiting.map((w) => served.indexOf(w.who));
      const [next] = waiting.splice(turns.indexOf(Math.min(...turns)), 1);
      if (next) next.go();
      else {
        busy = false;
        served = [];
      }
    }
  };
}
