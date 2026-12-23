/**
 * Heure de service (audit 360° HACCP, C01-001) : la journée HACCP va de 5 h à 5 h le lendemain, comme la pointeuse. À
 * 0 h 30, l'équipe qui ferme est encore dans le service de la veille : l'heure se lit « 24:30 » pour rester après 23:30.
 * Sert à comparer avec les heures limites ; l'heure enregistrée et affichée reste l'heure réelle.
 */
import { SERVICE_DAY_CUTOFF_HOUR, parisHHMM } from "@/lib/team/clock";

export { serviceDay } from "@/lib/team/clock";

export function serviceHHMM(at: Date): string {
  const t = parisHHMM(at);
  const h = Number(t.slice(0, 2));
  return h < SERVICE_DAY_CUTOFF_HOUR ? `${h + 24}${t.slice(2)}` : t;
}
