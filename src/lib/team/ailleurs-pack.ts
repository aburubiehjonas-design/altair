/**
 * Forme compacte, envoyée à la grille, de ce que chacun a dans les autres restaurants (tour 244) : une chaîne par personne au lieu
 * d'un objet par shift. Une société de deux restaurants de 80 salariés tient en une dizaine de Ko.
 */
import { addDays } from "@/lib/team/planning";
import { controleSaisie, type AbsenceVoisine, type ShiftAilleurs } from "@/lib/team/controle-saisie";

export type AilleursPack = {
  places: string[];
  /** « jour début fin lieu », séparés par « ; ». Jour : 0 = veille du lundi. Sans horaires : restaurant non visible. */
  who: Record<string, string>;
  absences: readonly AbsenceVoisine[];
  sansRepos: readonly string[];
};

const rang = (monday: string, date: string) =>
  Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${monday}T00:00:00Z`)) / 86_400_000) + 1;

export function packAilleurs(
  monday: string,
  s: { shifts: readonly ShiftAilleurs[]; absences: readonly AbsenceVoisine[] },
  sansRepos: readonly string[],
): AilleursPack {
  const places: string[] = [];
  const who: Record<string, string> = {};
  for (const x of s.shifts) {
    if (!x.away) continue;
    if (x.place && !places.includes(x.place)) places.push(x.place);
    const row = [rang(monday, x.date), ...(x.startTime ? [x.startTime, x.endTime, places.indexOf(x.place ?? "")] : [])];
    who[x.employeeId] = [who[x.employeeId], row.join(" ")].filter(Boolean).join(";");
  }
  return { places, who, absences: s.absences, sansRepos };
}

/** Points à vérifier pour un nouveau shift donné à plusieurs personnes, sur plusieurs jours : « Omar Fictif : Chevauche… ». */
export function pointsAilleurs(
  pack: AilleursPack,
  monday: string,
  v: {
    people: readonly { id: string; name: string }[];
    dates: readonly string[];
    services: readonly { start: string; end: string }[];
  },
): string[] {
  const out = new Set<string>();
  for (const p of v.people) {
    const ailleurs = (pack.who[p.id]?.split(";") ?? []).map((row, i): ShiftAilleurs => {
      const [d, startTime, endTime, lieu] = row.split(" ") as [string, string?, string?, string?];
      return {
        id: `${i}`,
        employeeId: p.id,
        date: addDays(monday, Number(d) - 1),
        away: true,
        ...(startTime ? { startTime, endTime, place: pack.places[Number(lieu)] } : {}),
      };
    });
    const absences = pack.absences.filter((a) => a.employeeId === p.id);
    if (!ailleurs.length && !absences.length) continue;
    for (const date of v.dates)
      for (const s of v.services) {
        const saisie = { date, startTime: s.start, endTime: s.end, pause: "" };
        // Ce que les horaires disent d'eux-mêmes (plus de 12 h d'affilée) est déjà écrit sous les champs.
        const seuls = controleSaisie({ ...saisie, employeeId: null }).points;
        for (const x of controleSaisie({ ...saisie, employeeId: p.id }, { ...pack, shifts: [], absences, ailleurs })
          .points)
          if (!seuls.includes(x)) out.add(`${p.name} : ${x}`);
      }
  }
  return [...out];
}
