/**
 * Remplaçant pour un shift (audit RH v0.610, lot 4, v0.633).
 *
 * Pour un shift à donner à quelqu'un d'autre (salarié absent, shift non affecté), chaque collègue sous contrat ce jour-là
 * est essayé « comme si » le shift lui était donné : on recalcule ses alertes de la semaine (48 h, 11 h de repos,
 * 6 jours, chevauchement, temps partiel, titre de travail, mineur…) et on garde ce que ce shift ajoute. Proposition
 * seulement : rien n'est bloqué, la direction choisit (principe du 08/12 : il planifie librement).
 * Ordre : pas d'alerte nouvelle, puis seulement orange ; même équipe d'abord ; puis le moins d'heures dans la semaine.
 * Absent ce jour (journée entière) : écarté.
 */
import {
  absentAllDay,
  checkEmployeeWeek,
  workedMinutes,
  type PlannedAbsence,
  type PlannedShift,
  type WeekCheckOptions,
} from "@/lib/team/planning";

export interface ReplacementCandidate {
  id: string;
  name: string;
  team: string;
  /** Restaurant d'origine si c'est un prêt (autre établissement de la même société). */
  loanFrom?: string | null;
  opts: WeekCheckOptions;
}

export interface ReplacementSuggestion {
  id: string;
  name: string;
  team: string;
  loanFrom: string | null;
  weekMinutes: number;
  /** Alertes que ce shift ajouterait (les autres existaient déjà). */
  added: { level: "danger" | "warning"; message: string }[];
  level: "ok" | "warning" | "danger";
}

const key = (a: { level: string; message: string; date?: string | null }) => `${a.level}|${a.date ?? ""}|${a.message}`;

export function rankReplacements(
  target: PlannedShift,
  monday: string,
  candidates: readonly ReplacementCandidate[],
  shifts: readonly PlannedShift[],
  absences: readonly PlannedAbsence[],
  limit = 5,
): ReplacementSuggestion[] {
  const others = shifts.filter((s) => s.id !== target.id);
  const out: ReplacementSuggestion[] = [];
  for (const c of candidates) {
    if (c.id === target.employeeId) continue;
    if (absentAllDay(absences.filter((a) => a.employeeId === c.id && a.date === target.date).map((a) => a.part)))
      continue;
    const before = checkEmployeeWeek(c.id, c.team, monday, others, [...absences], c.opts);
    const after = checkEmployeeWeek(
      c.id,
      c.team,
      monday,
      [...others, { ...target, employeeId: c.id }],
      [...absences],
      c.opts,
    );
    const had = new Set(before.map(key));
    const added = after
      .filter((a) => !had.has(key(a)))
      .map((a) => ({ level: a.level === "danger" ? ("danger" as const) : ("warning" as const), message: a.message }));
    const weekMinutes = others
      .filter((s) => s.employeeId === c.id && s.date >= monday && s.date <= addDaysIso(monday, 6))
      .reduce((n, s) => n + workedMinutes(s), 0);
    out.push({
      id: c.id,
      name: c.name,
      team: c.team,
      loanFrom: c.loanFrom ?? null,
      weekMinutes,
      added,
      level: added.some((a) => a.level === "danger") ? "danger" : added.length ? "warning" : "ok",
    });
  }
  const rank = { ok: 0, warning: 1, danger: 2 } as const;
  return out
    .sort(
      (a, b) =>
        rank[a.level] - rank[b.level] ||
        Number(a.team !== target.team) - Number(b.team !== target.team) ||
        Number(!!a.loanFrom) - Number(!!b.loanFrom) ||
        a.weekMinutes - b.weekMinutes ||
        a.name.localeCompare(b.name, "fr"),
    )
    .slice(0, limit);
}

function addDaysIso(d: string, n: number): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
