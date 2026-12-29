/**
 * H-14 (audit HACCP v0.429) : résumé HACCP du lundi, envoyé tout seul aux responsables HACCP. Une ligne par module avec
 * ce qui a été fait sur ce qui était attendu la semaine écoulée (jours ouverts seulement), puis les jours incomplets.
 * Fonction pure : texte de l'e-mail calculé depuis la grille du Suivi (haccpDailyGrid).
 */
import { deLieu } from "@/lib/format/lieu";
import type { DailyGrid } from "@/lib/services/haccp/haccp-daily";

export type WeeklyEstablishment = { name: string; grid: DailyGrid };
export type WeeklyLine = { label: string; done: number; expected: number | null };

const DAY = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const dayLabel = (iso: string) =>
  `${DAY[new Date(`${iso}T12:00:00Z`).getUTCDay()]} ${Number(iso.slice(8, 10))}/${iso.slice(5, 7)}`;

/** Totaux de la semaine : fait plafonné à l'attendu chaque jour (un relevé de trop ne compense pas un oubli). */
export function weeklyLines(grid: DailyGrid): {
  lines: WeeklyLine[];
  done: number;
  expected: number;
  missedDays: string[];
  closedDays: number;
} {
  const lines: WeeklyLine[] = [];
  let done = 0,
    expected = 0;
  const missed = new Set<string>();
  for (const r of grid.rows) {
    let d = 0,
      e = 0,
      extra = 0,
      any = false;
    r.cells.forEach((c, i) => {
      if (!grid.days[i]?.open) return;
      if (c.expected === null || c.expected === 0) {
        extra += c.done;
        return;
      }
      any = true;
      d += Math.min(c.done, c.expected);
      e += c.expected;
      if (c.done < c.expected) missed.add(grid.days[i]!.day);
    });
    // C01-108 : fait un jour où rien n'était attendu (livraison sans commande) : jamais compté contre les oublis d'un autre jour.
    if (!any) d = extra;
    if (!any && d === 0) continue;
    lines.push({ label: r.label, done: d, expected: any ? e : null });
    if (any) {
      done += d;
      expected += e;
    }
  }
  return { lines, done, expected, missedDays: [...missed].sort(), closedDays: grid.days.filter((x) => !x.open).length };
}

export const weeklyScore = (done: number, expected: number) =>
  expected > 0 ? Math.floor((done * 100) / expected) : null;

export function haccpWeeklyText(
  input: {
    organizationName: string;
    week: { from: string; to: string };
    establishments: WeeklyEstablishment[];
    /** Établissements dont les chiffres n'ont pas pu être lus : nommés, jamais passés sous silence. */
    unread?: string[];
    link: string | null;
  },
  firstName = "{{prenom}}",
): { subject: string; text: string } {
  const blocks: string[] = [];
  let worst: number | null = null;
  for (const e of input.establishments) {
    const w = weeklyLines(e.grid);
    const score = weeklyScore(w.done, w.expected);
    if (score !== null) worst = worst === null ? score : Math.min(worst, score);
    const head = `${e.name} : ${score === null ? "rien d'attendu (réglages HACCP à compléter)" : score >= 100 ? "tout est fait (100 %)" : `${score} % fait`}`;
    const lines = w.lines.map(
      (l) => `  - ${l.label} : ${l.expected === null ? `${l.done}` : `${l.done}/${l.expected}`}`,
    );
    const miss = w.missedDays.length ? [`  Jours incomplets : ${w.missedDays.map(dayLabel).join(", ")}.`] : [];
    const closed = w.closedDays ? [`  Jours fermés : ${w.closedDays}.`] : [];
    blocks.push([head, ...lines, ...miss, ...closed].join("\n"));
  }
  const unread = input.unread ?? [];
  for (const name of unread) blocks.push(`${name} : chiffres non lus cette fois-ci, à vérifier dans HACCP › Suivi.`);
  const period = `du ${dayLabel(input.week.from)} au ${dayLabel(input.week.to)}`;
  const subject =
    worst === null || (worst >= 100 && unread.length)
      ? `HACCP : votre semaine ${period}`
      : worst >= 100
        ? `HACCP : tout est fait la semaine dernière`
        : `HACCP : ${worst} % fait la semaine dernière`;
  const text = [
    `Bonjour ${firstName},`,
    "",
    `Voici le point HACCP ${deLieu(input.organizationName)} ${period}.`,
    "",
    ...blocks.flatMap((b) => [b, ""]),
    input.link ? `Le détail jour par jour : ${input.link}` : "Le détail jour par jour est dans HACCP › Suivi.",
    "",
    "Pour ne plus recevoir ce résumé : Réglages › Mon compte › Mes notifications, « Résumé HACCP du lundi ».",
  ].join("\n");
  return { subject, text };
}
