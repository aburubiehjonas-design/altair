/**
 * Ce qu'un lecteur d'écran dit d'un jour du planning (tour 208). L'écran abrège : « LUN », « 28 », « 18:00 – 02:00 », « 8h »,
 * lus en quatre arrêts sans dire le mois ni que le service finit le lendemain.
 */
import { toMinutes } from "@/lib/team/heures-murales";

const time = (t: string) => `${Number(t.slice(0, 2))} h${t.slice(3, 5) === "00" ? "" : ` ${t.slice(3, 5)}`}`;

/** « lundi 28 décembre », « vendredi 1er janvier, aujourd'hui, modifié ». */
export function spokenDay(day: string, marks: { today?: boolean; changed?: boolean } = {}): string {
  const said = new Date(`${day}T12:00:00Z`)
    .toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
    .replace(/ 1 /, " 1er ");
  return [said, marks.today && "aujourd'hui", marks.changed && "modifié"].filter(Boolean).join(", ");
}

/** « de 18 h à 2 h le lendemain ». */
export function spokenHours(startTime: string, endTime: string): string {
  const next = toMinutes(endTime) <= toMinutes(startTime);
  return `de ${time(startTime)} à ${time(endTime)}${next ? " le lendemain" : ""}`;
}

/** « 8 heures », « 5 heures 30 », « 1 heure ». */
export function spokenLength(minutes: number): string {
  const n = Math.abs(minutes),
    h = Math.floor(n / 60),
    m = n % 60;
  const said = h ? `${h} heure${h > 1 ? "s" : ""}${m ? ` ${m}` : ""}` : `${m} minute${m > 1 ? "s" : ""}`;
  return minutes < 0 ? `moins ${said}` : said;
}
