/**
 * Une seule demande à la fois, et seulement la dernière en attente. Next.js envoie les actions du serveur l'une après l'autre :
 * neuf lettres tapées sur un réseau lent faisaient neuf allers-retours avant la réponse utile (chantier 08, tour 32).
 */
export function latestOnly<T>(run: (value: T) => Promise<void>): (value: T) => Promise<void> {
  let busy = false;
  let next: { value: T } | null = null;
  return async (value) => {
    if (busy) {
      next = { value };
      return;
    }
    busy = true;
    try {
      await run(value);
      while (next) {
        const { value: latest }: { value: T } = next;
        next = null;
        await run(latest);
      }
    } finally {
      busy = false;
      next = null;
    }
  };
}
