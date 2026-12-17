/**
 * Périodes des filtres (UX-23 et UX-24, lot 3 UX) : pastilles « Ce mois · Mois dernier · 30 jours · Cette année » et
 * période écrite en toutes lettres à côté des champs date (dont l'affichage dépend du navigateur : 12/01/2026 pour le
 * 1er décembre dans un Chromium réglé en anglais). Dates ISO AAAA-MM-JJ, calcul sans fuseau (jours civils).
 */
export interface PeriodChip {
  code: "mois" | "mois-dernier" | "30-jours" | "annee";
  label: string;
  from: string;
  to: string;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (s: string) => new Date(`${s}T00:00:00Z`);

export function periodChips(today: string): PeriodChip[] {
  const t = utc(today);
  const y = t.getUTCFullYear(),
    m = t.getUTCMonth();
  const minus29 = new Date(t);
  minus29.setUTCDate(minus29.getUTCDate() - 29);
  return [
    { code: "mois", label: "Ce mois", from: iso(new Date(Date.UTC(y, m, 1))), to: today },
    {
      code: "mois-dernier",
      label: "Mois dernier",
      from: iso(new Date(Date.UTC(y, m - 1, 1))),
      to: iso(new Date(Date.UTC(y, m, 0))),
    },
    { code: "30-jours", label: "30 jours", from: iso(minus29), to: today },
    { code: "annee", label: "Cette année", from: `${y}-01-01`, to: today },
  ];
}

const DAY = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const DAY_Y = new Intl.DateTimeFormat("fr-FR", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** « du lun. 1 déc. au lun. 15 déc. 2026 » ; l'année n'est écrite qu'une fois si elle est la même. */
export function periodInWords(from: string, to: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return "";
  const a = utc(from),
    b = utc(to);
  if (from === to) return `le ${DAY_Y.format(a)}`;
  const sameYear = a.getUTCFullYear() === b.getUTCFullYear();
  return `du ${(sameYear ? DAY : DAY_Y).format(a)} au ${DAY_Y.format(b)}`;
}
