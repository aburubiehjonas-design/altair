import { memoize } from "@/lib/cache/memo";

/**
 * Horaires de service (FIN-SALES-003) : une plage [début, fin[ en heures d'horloge « HH:MM », qui peut passer minuit
 * (22:00 → 02:00). Sert à déduire le service d'une vente horodatée quand le fichier ne le donne pas. Fonctions pures.
 */
export interface ServicePeriod {
  name: string;
  start: string;
  end: string;
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isClock(v: string): boolean {
  return HHMM.test(v);
}

/** « HH:MM » ou « HH:MM:SS » → minutes depuis minuit. */
export const clockMinutes = memoize((v: string): number => {
  const m = /^(\d{2}):(\d{2})/.exec(v);
  if (!m) throw new Error(`heure invalide « ${v} »`);
  return Number(m[1]) * 60 + Number(m[2]);
});

/** Une vente entre minuit et 5 h appartient à la soirée de la veille (même journée de service que la pointeuse). */
export const SERVICE_DAY_START_HOUR = 5;

/** Minutes depuis le début de la journée de service : 00:30 vient après 23:50, pas avant l'ouverture. */
export function serviceMinutes(v: string): number {
  const m = clockMinutes(v);
  return m < SERVICE_DAY_START_HOUR * 60 ? m + 1440 : m;
}

/** Intervalles en minutes sur [0, 1440[ couverts par la plage (deux morceaux si elle passe minuit). */
function segments(p: Pick<ServicePeriod, "start" | "end">): [number, number][] {
  const s = clockMinutes(p.start),
    e = clockMinutes(p.end);
  return s < e
    ? [[s, e]]
    : [
        [s, 1440],
        [0, e],
      ];
}

export function periodsOverlap(
  a: Pick<ServicePeriod, "start" | "end">,
  b: Pick<ServicePeriod, "start" | "end">,
): boolean {
  return segments(a).some(([as, ae]) => segments(b).some(([bs, be]) => as < be && bs < ae));
}

/** Service de la plage qui contient l'heure (début inclus, fin exclue), ou null. */
export function serviceAt(periods: readonly ServicePeriod[], time: string): string | null {
  const t = clockMinutes(time);
  for (const p of periods) if (segments(p).some(([s, e]) => t >= s && t < e)) return p.name;
  return null;
}
