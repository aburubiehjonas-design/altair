import { DAY_LABELS, fmtHours, realWorkedMinutes, shortDate } from "@/lib/team/planning";

const hm = (t: string) => `${Number(t.slice(0, 2))}h${t.slice(3, 5)}`;

/**
 * Horaires d'une personne à lui envoyer par SMS ou messagerie (tour 232) : un extra d'un soir n'a souvent ni adresse sur sa
 * fiche ni accès à Mon planning. Seulement les jours à venir, jamais une note ni un montant. Null : rien à dire.
 */
export function texteHoraires(o: {
  prenom: string;
  restaurant: string;
  days: readonly string[];
  shifts: readonly { date: string; startTime: string; endTime: string }[];
  today: string;
}): string | null {
  const lignes = o.days.flatMap((d, i) => {
    if (d < o.today) return [];
    const mine = o.shifts.filter((s) => s.date === d).sort((a, b) => a.startTime.localeCompare(b.startTime));
    if (!mine.length) return [];
    return [
      `${DAY_LABELS[i]} ${shortDate(d)} : ${mine.map((s) => `${hm(s.startTime)}-${hm(s.endTime)}`).join(" et ")}`,
    ];
  });
  return lignes.length ? `Bonjour ${o.prenom}, vos horaires chez ${o.restaurant} :\n${lignes.join("\n")}` : null;
}

/**
 * Heures validées de la semaine, à lui envoyer le jour même (tour 233) : l'accès d'un extra se ferme le lendemain à midi, et sa
 * paie se prépare tout de suite. Des heures, jamais un montant. Null tant que rien n'est validé.
 */
export function texteHeuresValidees(o: {
  prenom: string;
  restaurant: string;
  days: readonly string[];
  shifts: readonly (Parameters<typeof realWorkedMinutes>[0] & { date: string })[];
}): string | null {
  const faits = o.shifts
    .filter((s) => s.validatedAt && !s.noShow && o.days.includes(s.date))
    .map((s) => ({ s, debut: s.actualStart ?? s.startTime, fin: s.actualEnd ?? s.endTime, min: realWorkedMinutes(s) }))
    .filter((x): x is typeof x & { min: number } => x.min !== null)
    .sort((a, b) => a.s.date.localeCompare(b.s.date) || a.debut.localeCompare(b.debut));
  if (!faits.length) return null;
  const lignes = faits.map(({ s, debut, fin, min }) => {
    const pause = s.actualBreakMinutes ?? s.breakMinutes;
    return `${DAY_LABELS[o.days.indexOf(s.date)]} ${shortDate(s.date)} : ${hm(debut)}-${hm(fin)}${pause ? `, pause ${pause} min` : ""}, soit ${fmtHours(min)}`;
  });
  const total = faits.length > 1 ? `\nTotal : ${fmtHours(faits.reduce((n, x) => n + x.min, 0))}` : "";
  return `Bonjour ${o.prenom}, vos heures validées chez ${o.restaurant} :\n${lignes.join("\n")}${total}`;
}
