import { seesAbsenceReason, postedAbsenceKind } from "@/lib/team/absence-privacy";
import { nomFichier } from "@/lib/format/sans-accent";
import { and, eq } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { mondayOf, shortDate, addDays, shiftColor, fmtHours, absenceLabel } from "@/lib/team/planning";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { renderPlanningPdf } from "@/lib/team/planning-pdf";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isoDate } from "@/lib/services/team/planning-commun";
import { getWeek } from "@/lib/services/team/planning-semaine";

/** Depuis cette date, le PDF archivé n'écrit plus le motif des absences (mise en ligne de la v0.1037 comprise). */
const NEUTRAL_PDF_SINCE = new Date("2026-12-26T00:00:00Z");

/** PDF archivé à la dernière publication de la semaine (null s'il n'y en a pas). */
export async function publishedPlanningPdf(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate));
  const [w] = await dbx
    .select({
      pdf: schema.planningWeeks.publishedPdf,
      at: schema.planningWeeks.publishedAt,
      changedAt: schema.planningWeeks.changedAt,
    })
    .from(schema.planningWeeks)
    .where(
      and(
        eq(schema.planningWeeks.organizationId, ctx.organizationId),
        eq(schema.planningWeeks.establishmentId, establishmentId),
        eq(schema.planningWeeks.weekStart, monday),
      ),
    );
  // Un PDF archivé avant la C02-051 peut porter le motif d'une absence : refait sans lui pour qui n'y a pas droit.
  // Archive manquante (sa fabrication avait échoué) : refaite tant que rien n'a changé depuis la publication (C13-227).
  if (w?.at && (w.pdf ? w.at < NEUTRAL_PDF_SINCE && !seesAbsenceReason(ctx) : !w.changedAt))
    return {
      ...(await weekPlanningPdf(ctx, establishmentId, monday, { publishedOnly: true }, dbx)),
      fileName: `planning-${monday}-publie.pdf`,
    };
  return w?.at && w.pdf ? { bytes: new Uint8Array(w.pdf), fileName: `planning-${monday}-publie.pdf` } : null;
}

/* ───────────── Impression : planning de la semaine en PDF ───────────── */

type Choix = { team?: string | null; now?: Date; publishedOnly?: boolean };

/** PDF de la semaine (toutes équipes ou une seule), équipes séparées et shifts colorés. Ne montre ni coûts ni heures pointées. */
export async function weekPlanningPdf(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  opts: Choix = {},
  dbx: DB = defaultDb,
) {
  const { input, nom } = await semaineImprimee(ctx, establishmentId, anyDate, opts, dbx);
  return { bytes: await renderPlanningPdf(input), fileName: `${nom}.pdf` };
}

/** Même semaine en Excel (tour 254) : un salarié par ligne, un jour par colonne. « Importer un planning » sait le relire. */
export async function weekPlanningXlsx(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  opts: Choix = {},
  dbx: DB = defaultDb,
) {
  const { input, nom, days } = await semaineImprimee(ctx, establishmentId, anyDate, opts, dbx);
  const rows = input.teams.flatMap((t) =>
    t.rows.map((r) => [t.name, r.name, ...r.cells.map((c) => c.map((x) => x.text).join(" / ")), r.hours]),
  );
  const head = [
    "Équipe",
    "Salarié",
    ...days.map((d, i) => `${input.dayLabels[i]!.split(" ")[0]} ${d.split("-").reverse().join("/")}`),
    "Heures prévues / contrat",
  ];
  const notes = input.dayNotes.some((n) => n) ? [["Notes", "", ...input.dayNotes, ""]] : [];
  return {
    bytes: await xlsxDoc("Planning", head, [...rows, ...notes], {
      tail: notes.length,
      footer: `${input.establishment} · ${input.title} · ${input.status}`,
    }),
    fileName: `${nom}.xlsx`,
  };
}

async function semaineImprimee(ctx: AccessContext, establishmentId: string, anyDate: string, opts: Choix, dbx: DB) {
  const w = await getWeek(ctx, establishmentId, anyDate, dbx);
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, establishmentId));
  const teams = w.teams.filter(
    (t) =>
      (!opts.team || t === opts.team) && (!opts.publishedOnly || !w.publishedTeams || w.publishedTeams.includes(t)),
  );
  const shiftText = (x: { startTime: string; endTime: string; breakMinutes: number; tag: string | null }) =>
    `${x.startTime}-${x.endTime}${x.breakMinutes ? ` (p.${x.breakMinutes})` : ""}${x.tag ? ` ${x.tag}` : ""}`;
  const fr = (d: string) =>
    new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "short", day: "2-digit", month: "2-digit" }).format(
      new Date(`${d}T12:00:00Z`),
    );
  const input = {
    establishment: est?.name ?? "",
    title: `Planning de la semaine du ${shortDate(w.monday)} au ${shortDate(addDays(w.monday, 6))}/${addDays(w.monday, 6).slice(0, 4)}${opts.team ? ` · ${opts.team}` : ""}`,
    dayLabels: w.days.map(fr),
    dayNotes: w.days.map((d) => w.notes[d] ?? ""),
    status:
      w.status === "publie"
        ? "Publié"
        : w.status === "modifie"
          ? "Modifié depuis la publication"
          : "Brouillon (non publié)",
    generatedAt: `édité le ${(opts.now ?? new Date()).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}`,
    teams: teams
      .map((team) => {
        const rows = w.rows.filter(
          (r) => (r.employee.team === team && !r.employee.archivedAt) || (r.employee.team === team && r.shifts.length),
        );
        const open = w.unassigned.filter((x) => x.team === team);
        return {
          name: team,
          color: shiftColor({ team }).hex,
          rows: [
            ...rows.map((r) => ({
              name: `${r.employee.firstName} ${r.employee.lastName}`,
              hours: `${fmtHours(r.minutes)}${r.contractMinutes !== null ? ` / ${fmtHours(r.contractMinutes)}` : ""}`,
              cells: w.days.map((d) => [
                ...r.absences
                  .filter((a) => a.date === d)
                  .map((a) => ({ text: absenceLabel(postedAbsenceKind(a.kind)), color: "#a1a1aa" })),
                ...r.shifts
                  .filter((x) => x.date === d && !w.idleShifts.has(x.id))
                  .map((x) => ({ text: shiftText(x), color: shiftColor(x).hex })),
              ]),
            })),
            ...(open.length
              ? [
                  {
                    name: "À pourvoir",
                    hours: "",
                    cells: w.days.map((d) =>
                      open.filter((x) => x.date === d).map((x) => ({ text: shiftText(x), color: shiftColor(x).hex })),
                    ),
                  },
                ]
              : []),
          ],
        };
      })
      .filter((t) => t.rows.length),
  };
  return {
    input,
    days: w.days,
    nom: `planning-${w.monday}${opts.team ? `-${nomFichier(opts.team, "equipe")}` : ""}`,
  };
}
