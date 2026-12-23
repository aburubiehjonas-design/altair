/**
 * Passes d'envoi différées (audit 360°, chantier 16). Après une demande : une passe tout de suite (`first`), puis une à 15 s
 * et une à 60 s, au cas où la transaction qui a créé l'alerte n'était pas encore finie ; ensuite à l'heure donnée par
 * `next` (nouvel essai, fin de la nuit). Une nouvelle demande avance toujours la prochaine passe : une alerte urgente
 * n'attend jamais l'heure d'un nouvel essai déjà prévu.
 */
export function createFlusher(o: {
  run: () => Promise<unknown>;
  /** Délai de la prochaine passe utile, ou null. */
  next?: () => Promise<number | null>;
  first: number;
  onError: (e: unknown) => void;
}): () => void {
  const series = [o.first, 15_000, 60_000] as const;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let due = 0;
  let step = 0;
  const arm = (ms: number) => {
    const at = Date.now() + ms;
    if (timer && due <= at) return;
    if (timer) clearTimeout(timer);
    due = at;
    timer = setTimeout(() => void fire(), ms);
    (timer as { unref?: () => void }).unref?.();
  };
  const fire = async () => {
    timer = null;
    step++;
    try {
      await o.run();
      const again = series[step];
      if (again !== undefined) return arm(again);
      const later = await o.next?.();
      if (later != null) arm(later);
    } catch (e) {
      o.onError(e);
    }
  };
  return () => {
    step = 0;
    arm(series[0]);
  };
}
