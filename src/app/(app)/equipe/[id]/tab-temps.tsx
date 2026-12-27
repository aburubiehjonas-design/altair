/** Onglet « Temps de travail et disponibilités » (v0.211) : heures travaillées par mois (planning, pointages, validations) et disponibilités habituelles. */
import Link from "next/link";
import { CalendarDays, Check, FileText, Pencil, SlidersHorizontal } from "lucide-react";
import type { AccessContext } from "@/lib/auth/permissions";
import { WEEKDAY_LABELS, getAvailability, hoursLabel, monthlyWorkedHours } from "@/lib/services/team/employee-file";
import { DAY_RATE_YEAR, daysOf } from "@/lib/team/day-rate";
import { addMonths } from "@/lib/team/transport";
import { todayParis } from "@/lib/web/scope";
import { monthLabel } from "@/lib/team/timesheet";
import { Alert, Badge } from "@/components/ui/primitives";
import { AvailabilityForm } from "./fiche-forms";
import { EmptyRows, Modal, Section, pillButton, softTable } from "./fiche-parts";

export async function TempsTab({
  ctx,
  employeeId,
  canManage,
  archived,
  sp,
  contractLine,
  inDays,
}: {
  ctx: AccessContext;
  employeeId: string;
  canManage: boolean;
  archived: boolean;
  sp: Record<string, string | undefined>;
  contractLine: string | null;
  /** Contrat en cours au forfait en jours : les jours se comptent sur l'année (C02-263). */
  inDays: boolean;
}) {
  const history = sp.fenetre === "historique";
  const today = todayParis();
  const [all, avail] = await Promise.all([
    monthlyWorkedHours(ctx, employeeId, {
      months: history ? 24 : inDays ? Math.max(4, Number(today.slice(5, 7))) : 4,
      today,
    }),
    getAvailability(ctx, employeeId),
  ]);
  const months = history ? all : all.filter((m) => m.month > addMonths(today.slice(0, 7), -4));
  const withDays = all.some((m) => m.dayRate !== null);
  const year = today.slice(0, 4);
  const yearMonths = all.filter((m) => m.month.startsWith(year) && m.dayRate !== null);
  const yearHalves = yearMonths.reduce((n, m) => n + (m.dayRate ?? 0), 0);
  // Premier mois relevé : planning commencé en cours d'année, les mois d'avant ne sont pas dans le total.
  const since = yearMonths.at(-1)?.month;
  const base = `/equipe/${employeeId}?onglet=temps`;
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const rows = (list: typeof months) => (
    <table className={softTable}>
      <thead>
        <tr>
          <th>Période</th>
          <th>Heures travaillées</th>
          {withDays && <th>Jours travaillés</th>}
        </tr>
      </thead>
      <tbody>
        {list.map((m) => (
          <tr key={m.month}>
            <td>
              {cap(monthLabel(m.month))}
              {m.partial && <span className="ml-2 text-xs text-muted">(jusqu&apos;à aujourd&apos;hui)</span>}
            </td>
            <td className="num">
              {hoursLabel(m.minutes)}
              {m.pendingClock > 0 && (
                <Badge tone="warning" className="ml-2" title="Pointages à valider dans la pointeuse">
                  {m.pendingClock} à valider
                </Badge>
              )}
            </td>
            {withDays && <td className="num">{m.dayRate === null ? "—" : daysOf(m.dayRate)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <div className="space-y-6">
      {sp.ok === "disponibilites" && <Alert tone="success" title="Disponibilités enregistrées." />}
      <div className="grid gap-6 xl:grid-cols-2">
        <Section
          icon={<CalendarDays />}
          title="Temps de travail"
          action={
            <Link href={`${base}&fenetre=historique`} scroll={false} className={pillButton}>
              <FileText className="h-4 w-4" aria-hidden /> Voir l&apos;historique
            </Link>
          }
        >
          {contractLine && <p className="mb-3 text-sm text-muted">{contractLine}</p>}
          {inDays && (
            <p className="mb-3 text-sm" data-day-rate-year>
              <strong className="num">{daysOf(yearHalves)} jours</strong> travaillés
              {since && ` depuis ${monthLabel(since)}`}, sur {DAY_RATE_YEAR} au plus pour une année complète.
            </p>
          )}
          {inDays && yearHalves > DAY_RATE_YEAR * 2 && (
            <Alert tone="warning" title={`Plus de ${DAY_RATE_YEAR} jours travaillés cette année.`}>
              Au-delà, il faut un accord écrit du salarié et une majoration d&apos;au moins 10 % : voyez votre
              expert-comptable.
            </Alert>
          )}
          {months.length ? (
            rows(months)
          ) : (
            <EmptyRows title="Aucune heure sur les 4 derniers mois">
              Les heures viennent du planning, de la pointeuse et des shifts validés.
            </EmptyRows>
          )}
          <p className="mt-3 text-xs text-muted">
            Shift validé, sinon pointage, sinon planning : la même règle que le relevé d&apos;heures et la préparation
            de paie.
          </p>
        </Section>
        <Section
          icon={<SlidersHorizontal />}
          title="Disponibilités"
          action={
            canManage && !archived ? (
              <Link href={`${base}&fenetre=disponibilites`} scroll={false} className={pillButton}>
                <Pencil className="h-4 w-4" aria-hidden /> Modifier les disponibilités
              </Link>
            ) : undefined
          }
        >
          <ul className="divide-y divide-border">
            {avail.map((d) => (
              <li key={d.weekday} className="flex items-center justify-between gap-3 px-2 py-3 text-sm">
                <span>
                  {WEEKDAY_LABELS[d.weekday - 1]}
                  {d.note && <span className="block text-xs text-muted">{d.note}</span>}
                </span>
                {d.status === "disponible" ? (
                  <Badge tone="success" className="px-3 py-1 text-meta">
                    <Check aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Disponible
                  </Badge>
                ) : d.status === "partiel" ? (
                  <Badge tone="info" className="px-3 py-1 text-meta">
                    De {d.fromTime} à {d.toTime}
                  </Badge>
                ) : (
                  <Badge tone="danger" className="px-3 py-1 text-meta">
                    Indisponible
                  </Badge>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted" data-availability-rest-hint>
            Un jour « Indisponible » est posé d&apos;avance en repos hebdomadaire sur le planning, à partir de la
            semaine en cours. Vous pouvez ensuite le déplacer ou le supprimer librement.
          </p>
        </Section>
      </div>
      {history && (
        <Modal title="Historique du temps de travail" closeHref={base}>
          {months.length ? rows(months) : <EmptyRows title="Aucune heure sur les 24 derniers mois" />}
          <p className="mt-3 text-xs text-muted">
            Le détail jour par jour se télécharge en « Relevé d&apos;heures mensuel » dans l&apos;onglet Documents.
          </p>
        </Modal>
      )}
      {sp.fenetre === "disponibilites" && canManage && !archived && (
        <Modal title="Modifier les disponibilités" closeHref={base} wide>
          <AvailabilityForm
            employeeId={employeeId}
            days={avail.map((d) => ({ ...d, label: WEEKDAY_LABELS[d.weekday - 1]! }))}
          />
        </Modal>
      )}
    </div>
  );
}
