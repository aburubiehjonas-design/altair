/**
 * Le site public reste affiché quand la base ne répond pas : il n'y lit que des détails (inscription ouverte, liens des
 * réseaux). La lecture est abandonnée au bout de deux secondes, et la valeur de secours prend sa place.
 */
export const ATTENTE_BASE_MS = 2_000;

export async function lireOuSecours<T>(
  quoi: string,
  lire: () => Promise<T>,
  secours: T,
  attenteMs: number = ATTENTE_BASE_MS,
): Promise<T> {
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      lire(),
      new Promise<never>((_, refuse) => {
        minuteur = setTimeout(() => refuse(new Error(`pas de réponse en ${attenteMs} ms`)), attenteMs);
      }),
    ]);
  } catch (e) {
    console.error(`[site public] ${quoi} : lecture impossible, valeur de secours`, e);
    return secours;
  } finally {
    clearTimeout(minuteur);
  }
}
