export type PositionTelephone = { lat: number; lng: number; accuracy: number };

/** Refus de la personne (code 1 de la norme) : redemander ne changerait rien. */
const REFUSEE = 1;
const PRECISE: PositionOptions = { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 };
const RAPIDE: PositionOptions = { enableHighAccuracy: false, timeout: 8_000, maximumAge: 0 };

/**
 * Position du téléphone au moment du geste, jamais une ancienne. Le GPS d'abord ; en cuisine ou au sous-sol il ne répond
 * souvent pas, et le pointage était refusé en demandant d'autoriser une localisation déjà permise : on lit alors la
 * position par le Wi-Fi et les antennes. La zone et la précision restent contrôlées par le serveur, comme avant.
 */
export async function lirePosition(
  geo: Pick<Geolocation, "getCurrentPosition"> | undefined,
): Promise<PositionTelephone | null> {
  if (!geo) return null;
  const lire = (options: PositionOptions) =>
    new Promise<PositionTelephone | number>((resolve) =>
      geo.getCurrentPosition(
        ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }),
        (e) => resolve(e.code),
        options,
      ),
    );
  const precise = await lire(PRECISE);
  if (typeof precise !== "number") return precise;
  if (precise === REFUSEE) return null;
  const rapide = await lire(RAPIDE);
  return typeof rapide === "number" ? null : rapide;
}
