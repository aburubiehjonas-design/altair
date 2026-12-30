"use client";
import Link from "next/link";
import { TriangleAlert, UtensilsCrossed } from "lucide-react";
import { absenceLabel, absenceShort, addDays, fmtHours, shiftColor, shortDate } from "@/lib/team/planning";
import { cn } from "@/components/ui/cn";
import { AbsenceBar } from "./grille/absence";
import { GridCell } from "./grille/case";
import { ShiftCard } from "./grille/shift";
import { deltaLabel, hm, norm, PART, signed } from "./format";
import { ValidatedMark } from "./validated-mark";

/** Un shift de la vue Semaine. Les champs vides ne sont pas envoyés. */
export type WeekShiftData = {
  id: string;
  date: string;
  start: string;
  end: string;
  team: string;
  pause?: number;
  tag?: string;
  color?: string;
  meals?: number;
  note?: string;
  validated?: true;
  noShow?: true;
  /** Heures réelles (validées, sinon pointées) et écart avec le prévu, en minutes. */
  real?: { label: string; delta: number };
};

/** Un salarié de la vue Semaine. */
export type WeekRowData = {
  id: string;
  firstName: string;
  lastName: string;
  minutes: number;
  worked: number;
  /** Heures prévues dans les autres restaurants, comptées dans l'écart ; null : restaurant que ce compte ne voit pas. */
  elsewhere?: number | null;
  /** Jour et horaires de ces heures. */
  away?: { date: string; label: string }[];
  diffMinutes: number | null;
  contractMinutes: number | null;
  dueMinutes: number | null;
  /** Forfait en jours : pas d'écart d'heures (C02-214). */
  inDays?: boolean;
  absences: { id: string; date: string; kind: string; part: string }[];
  shifts: WeekShiftData[];
  balance?: { minutes: number; since: string; bank: boolean };
  rc?: number;
  alerts?: string[];
  signature?: { status: string; via?: string; when?: string };
  /** Jours sans contrat : case grisée. */
  noContract?: string[];
  /** Derniers jours de contrat tombant cette semaine. */
  contractEnds?: string[];
};

/** Carte d'un shift dans la grille de la semaine. */
export function WeekShift({ x, employeeId }: { x: WeekShiftData; employeeId: string | null }) {
  const pause = x.pause ?? 0,
    meals = x.meals ?? 0;
  const mealsLabel = `${meals} repas sur place (avantage en nature)`;
  const title = `${x.tag ? `${x.tag} · ` : ""}${hm(x.start)} - ${hm(x.end)}${pause ? `, pause ${pause} min` : ""}${meals ? ` · ${meals} repas` : ""}${x.note ? ` · ${x.note}` : ""}`;
  return (
    <ShiftCard
      shift={{
        id: x.id,
        date: x.date,
        startTime: x.start,
        endTime: x.end,
        breakMinutes: pause,
        tag: x.tag ?? null,
        employeeId,
        team: x.team,
        validated: !!x.validated,
        title,
        meals,
      }}
      className={cn("pl-card", shiftColor(x).cls)}
    >
      <span className="pl-card-head">
        <span className="pl-card-name">
          {x.tag ?? "Shift"}
          {meals > 0 && !x.noShow && (
            <span className="ml-1" role="img" aria-label={mealsLabel} title={mealsLabel} data-shift-meal>
              <UtensilsCrossed aria-hidden className="inline h-3.5 w-3.5 -mt-0.5" />
              {meals > 1 ? `×${meals}` : ""}
            </span>
          )}
        </span>
        {x.validated &&
          (x.noShow ? (
            <span className="text-danger" title="Absent">
              absent
            </span>
          ) : (
            <ValidatedMark />
          ))}
      </span>
      <span className="num pl-card-time">
        {hm(x.start)} - {hm(x.end)}
        {pause ? ` (${pause}mn)` : ""}
      </span>
      {x.real && (
        <span
          className="mt-0.5 flex flex-wrap items-center gap-1"
          data-real
          title="Heures réelles (pointées ou validées)"
        >
          <span className="num rounded bg-surface/80 px-1">{x.real.label}</span>
          <span
            className={cn("num rounded px-1 font-semibold text-white", x.real.delta === 0 ? "bg-success" : "bg-fg/80")}
          >
            {deltaLabel(x.real.delta)}
          </span>
        </span>
      )}
    </ShiftCard>
  );
}

function SignatureBadge({ signature }: { signature: WeekRowData["signature"] }) {
  if (!signature) return null;
  const { status, via, when } = signature;
  const badge = "rounded-full px-1.5 text-xs font-semibold";
  if (status === "signe")
    return (
      <span
        className={cn(badge, "bg-ok-soft text-ok")}
        data-signature="signe"
        title={via === "mois" ? "Horaires signés (mois)" : `Horaires signés ${when}`}
      >
        ✓ Signé
      </span>
    );
  if (status === "a_resigner")
    return (
      <span
        className={cn(badge, "bg-ko-soft text-ko")}
        data-signature="a_resigner"
        title="Planning modifié après la signature"
      >
        À re-signer
      </span>
    );
  if (status === "envoye")
    return (
      <span
        className={cn(badge, "bg-wait-tint text-wait-ink")}
        data-signature="envoye"
        title="Envoyé à signer, pas encore signé"
      >
        À signer
      </span>
    );
  return (
    <span className="sr-only" data-signature="non_envoye">
      Pas encore envoyé à signer
    </span>
  );
}

/** Ligne d'un salarié dans la grille de la semaine : nom, compteurs et une case par jour. */
export function EmployeeRow({
  r,
  days,
  team,
  canManage,
  establishmentId,
}: {
  r: WeekRowData;
  days: string[];
  team: string;
  canManage: boolean;
  establishmentId: string;
}) {
  const name = `${r.firstName} ${r.lastName}`;
  const initials = `${r.firstName[0] ?? ""}${r.lastName[0] ?? ""}`.toUpperCase();
  return (
    <tr className="border-b border-border/60 align-top" data-employee-name={norm(name)}>
      <td className="sticky left-0 z-10 bg-surface px-3 py-1.5">
        <div className="flex items-start gap-2">
          <span
            aria-hidden
            className={cn(
              "mt-0.5 hidden h-6 w-6 xl:grid shrink-0 place-items-center rounded-full border text-xs font-semibold",
              shiftColor({ team }).cls,
            )}
          >
            {initials}
          </span>
          <div className="min-w-0">
            <Link href={`/equipe/${r.id}`} className="block truncate py-0.5 font-medium text-accent hover:underline">
              {r.firstName} {r.lastName.toUpperCase()}
            </Link>
            {/* v0.431 (audit R-06) : compteurs, alertes et signature sur une seule ligne (2 lignes par salarié au lieu de 4). */}
            <p className="num mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted" data-employee-counters>
              <span title="Heures planifiées cette semaine">
                {/* RHP-14 (v0.596) : un mot court plutôt que des barres à deviner. */}
                Prévu {fmtHours(r.minutes)}
              </span>
              <span aria-hidden>·</span>
              {r.elsewhere !== undefined ? (
                <>
                  <span title="Heures planifiées dans un autre restaurant, comptées dans l'écart">
                    {r.elsewhere === null ? "Aussi ailleurs" : `Ailleurs ${fmtHours(r.elsewhere)}`}
                  </span>
                  <span aria-hidden>·</span>
                </>
              ) : null}
              <span title="Heures réalisées (validées, sinon pointées)">Fait {fmtHours(r.worked)}</span>
              {r.diffMinutes !== null ? (
                <span
                  title={
                    r.dueMinutes === r.contractMinutes
                      ? `Écart avec le contrat (${fmtHours(r.contractMinutes!)} par semaine)`
                      : `Écart avec les ${fmtHours(r.dueMinutes!)} attendues cette semaine (contrat ${fmtHours(r.contractMinutes!)}, absences et jours hors contrat déduits)`
                  }
                  className={cn(
                    "rounded-full px-1.5 font-semibold",
                    r.diffMinutes > 0
                      ? "bg-warning/12 text-warning"
                      : r.diffMinutes < 0
                        ? "bg-danger/12 text-danger"
                        : "bg-success/12 text-success",
                  )}
                >
                  {signed(r.diffMinutes)}
                </span>
              ) : r.inDays ? (
                <span title="Forfait en jours : pas d'heures à atteindre">forfait jours</span>
              ) : (
                <span title="Durée du contrat inconnue">contrat ?</span>
              )}
              {r.balance && r.balance.bank ? (
                <Link
                  href={`/planning/bande-heures?e=${establishmentId}&salarie=${r.id}`}
                  title="Bande d'heures : solde cumulé depuis le 1er janvier"
                  className="hover:text-fg hover:underline"
                  data-cumul
                >
                  Bande {signed(r.balance.minutes)}
                </Link>
              ) : r.balance ? (
                <span
                  title={`Compteur : écart cumulé avec le contrat depuis le ${r.balance.since.split("-").reverse().join("/")} (heures validées, sinon pointées, sinon planifiées). Indicateur de gestion, pas la paie.`}
                  data-cumul
                >
                  Cumul {signed(r.balance.minutes)}
                </span>
              ) : null}
              {r.rc !== undefined && (
                <span title="Solde de repos compensateur" data-rc>
                  RC {signed(r.rc)}
                </span>
              )}
              {r.alerts && (
                <span className="font-semibold text-danger" title={r.alerts.join("\n")}>
                  <TriangleAlert aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> {r.alerts.length}
                </span>
              )}
              <SignatureBadge signature={r.signature} />
            </p>
          </div>
        </div>
      </td>
      {days.map((d) => {
        const abs = r.absences.filter((a) => a.date === d);
        const sh = r.shifts.filter((x) => x.date === d);
        const noContract = r.noContract?.includes(d) ?? false;
        return (
          <GridCell
            key={d}
            cell={{
              employeeId: r.id,
              employeeName: name,
              team,
              date: d,
              dateLabel: shortDate(d),
              hasAbsence: abs.length > 0,
            }}
            disabled={!canManage || noContract}
            className={cn("pl-cell py-1", noContract && "bg-surface-2/40")}
          >
            {abs.map((a) => {
              // Bande d'absence : les jours consécutifs du même type se lisent comme une seule bande (« Congé payé (5 jours) ») et se déplacent ensemble.
              const same = (dd: string) =>
                r.absences.find((x) => x.date === dd && x.kind === a.kind && x.part === a.part);
              const first = !same(addDays(d, -1)),
                last = !same(addDays(d, 1));
              let start = d;
              while (same(addDays(start, -1))) start = addDays(start, -1);
              const ids: string[] = [];
              for (let dd = start; same(dd); dd = addDays(dd, 1)) ids.push(same(dd)!.id);
              const label = `${absenceLabel(a.kind)}${PART[a.part] ?? ""}`;
              // Audit RH du 21/12 (RH-12) : sur tablette, « Repos he… » était coupé ; le nom court tient dans la
              // case, le nom complet reste au survol, à la lecture d'écran et sur les grands écrans.
              const short = `${absenceShort(a.kind)}${PART[a.part] ?? ""}`;
              const days = ids.length > 1 ? ` (${ids.length} jours)` : "";
              return (
                <AbsenceBar
                  key={a.id}
                  a={{
                    ids,
                    date: d,
                    label,
                    first,
                    last,
                    employeeId: r.id,
                    employeeName: name,
                    kind: a.kind,
                  }}
                  className={cn(
                    "-mx-1 truncate px-1.5 py-0.5 text-xs font-semibold [@media(pointer:coarse)]:py-1",
                    a.kind === "repos_hebdo"
                      ? "bg-fg/70 text-bg"
                      : /conge|cp/i.test(a.kind)
                        ? "bg-success text-white"
                        : "bg-warning text-white",
                    first && "ml-0 rounded-l-md",
                    last && "mr-0 rounded-r-md",
                  )}
                >
                  {first ? (
                    <>
                      <span className="2xl:hidden">{`${short}${days}`}</span>
                      <span className="hidden 2xl:inline">{`${label}${days}`}</span>
                    </>
                  ) : (
                    <span className="opacity-0">.</span>
                  )}
                </AbsenceBar>
              );
            })}
            {sh.map((x) => (
              <WeekShift key={x.id} x={x} employeeId={r.id} />
            ))}
            {r.away
              ?.filter((x) => x.date === d)
              .map((x) => (
                <p
                  key={x.label}
                  className="rounded border border-dashed border-border px-1 text-xs text-muted [overflow-wrap:anywhere]"
                  data-ailleurs
                >
                  {x.label}
                </p>
              ))}
            {/* v0.283 : jour de fin du contrat (hors avenant) affiché sur la ligne du salarié. */}
            {r.contractEnds?.includes(d) && (
              <p
                className="mt-0.5 rounded bg-danger/10 px-1 text-xs font-semibold text-danger"
                data-contract-end
                title="Dernier jour du contrat : plus de shift après cette date"
              >
                Fin de contrat
              </p>
            )}
          </GridCell>
        );
      })}
    </tr>
  );
}
