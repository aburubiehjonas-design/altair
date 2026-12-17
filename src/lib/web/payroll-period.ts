import { addDays, mondayOf } from "@/lib/team/planning";

/**
 * Période des pages Masse salariale (Finance et RH, v0.386) : raccourcis (semaine, mois, mois précédent) ou dates
 * « du / au » ; ce mois par défaut. Le service limite la période à 93 jours.
 */
export function lastDayOfMonth(first: string) {
  const [y, m] = first.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export function payrollPeriodPresets(today: string) {
  const monthStart = `${today.slice(0, 7)}-01`;
  const prevStart = `${addDays(monthStart, -1).slice(0, 7)}-01`;
  return [
    { key: "semaine", label: "Cette semaine", from: mondayOf(today), to: addDays(mondayOf(today), 6) },
    {
      key: "semaine-suivante",
      label: "Semaine prochaine",
      from: addDays(mondayOf(today), 7),
      to: addDays(mondayOf(today), 13),
    },
    { key: "mois", label: "Ce mois", from: monthStart, to: lastDayOfMonth(monthStart) },
    { key: "mois-precedent", label: "Mois précédent", from: prevStart, to: addDays(monthStart, -1) },
  ];
}

export function payrollPeriod(sp: Record<string, string | string[] | undefined>, today: string) {
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const presets = payrollPeriodPresets(today);
  const month = presets[2]!;
  const preset = presets.find((x) => x.key === one("p"));
  const period = preset
    ? { from: preset.from, to: preset.to }
    : iso.test(one("from")) && iso.test(one("to")) && one("from") <= one("to")
      ? { from: one("from"), to: one("to") }
      : { from: month.from, to: month.to };
  return { period, presets };
}
