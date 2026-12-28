import { temperatureTapee } from "./offline-queue";

/** Écart à partir duquel on parle de virgule : 12 °C dans un frigo est une vraie panne, elle ne doit pas être mise en doute. */
const LOIN = 15;

/**
 * « 35 » tapé pour « 3,5 » (tour 154) : la tournée réclamait une action corrective et ouvrait un écart pour une virgule
 * oubliée. Rend la lecture probable (« 3,5 »), ou null. Aide à l'écran seulement : rien n'est corrigé tout seul, une valeur
 * vraiment relevée s'enregistre telle quelle.
 */
export function virguleOubliee(tape: string, min: string | null, max: string | null): string | null {
  const m = /^([-−]?)(\d{1,2})(\d)$/.exec(tape.trim());
  if (!m) return null;
  const [bas, haut] = [
    min === null ? -Infinity : temperatureTapee(min),
    max === null ? Infinity : temperatureTapee(max),
  ];
  const t = temperatureTapee(tape);
  if (Number.isNaN(t) || (t <= haut + LOIN && t >= bas - LOIN)) return null;
  const lu = t / 10;
  return lu >= bas && lu <= haut ? `${m[1] ? "−" : ""}${m[2]},${m[3]}` : null;
}
