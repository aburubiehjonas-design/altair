/** Petits outils de présentation partagés par les pages de l'administration ALTAIR (onglets : voir nav.tsx). */
export const dateFr = (d: Date | null) => (d ? d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" }) : "—");
export const dateTimeFr = (d: Date | null) =>
  d ? d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }) : "Jamais";
export const timeFr = (d: Date) => d.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", timeStyle: "short" });
const nf = new Intl.NumberFormat("fr-FR");
/** 10164 → « 10 164 ». */
export const num = (n: number) => nf.format(n);
/** Lignes du plus récent au plus ancien, rangées sous leur jour (heure de Paris). */
export function byDay<T extends { at: Date }>(lines: T[]): [string, T[]][] {
  const days: [string, T[]][] = [];
  for (const l of lines) {
    const day = dateFr(l.at);
    if (days.at(-1)?.[0] === day) days.at(-1)![1].push(l);
    else days.push([day, [l]]);
  }
  return days;
}
export const iconButton =
  "inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-fg hover:border-accent hover:text-accent disabled:opacity-50";
