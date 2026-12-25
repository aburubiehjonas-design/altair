/** Charge une image dans le navigateur (aperçus d'affiches, Studio, réseaux sociaux). */
export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = src;
  });
}

/**
 * Photo d'une image qui sera enregistrée puis publiée : null seulement si le serveur dit qu'elle n'existe plus. Une coupure de
 * réseau lève l'erreur, sinon la publication partait pour de bon sans sa photo (tour 49 de l'appli Marketing).
 */
export async function loadImageOrGone(src: string, charger = loadImage): Promise<HTMLImageElement | null> {
  try {
    return await charger(src);
  } catch {
    const r = await fetch(src, { cache: "no-store" });
    if (r.status >= 500) throw new TypeError("Failed to fetch");
    // Servie cette fois : un dernier essai. Illisible malgré tout : l'image est dessinée sans elle.
    return r.ok ? charger(src).catch(() => null) : null;
  }
}
