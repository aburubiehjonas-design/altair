import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { dayBoard } from "@/lib/services/team/clock-tableaux";
import {
  CLOCK_KINDS,
  CLOCK_KIND_LABEL,
  CLOCK_SOURCE_LABEL,
  CLOCK_STATE_LABEL,
  fmtMinutes,
  hasRepeatedHour,
  lateLabel,
  parisHHMM,
  serviceDay,
  type ClockKind,
} from "@/lib/team/clock";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { CancelForm } from "../haccp/cancel-form";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import {
  applyPlanningAction,
  approveDayAction,
  approveEventAction,
  cancelEventAction,
  manualEventAction,
} from "./actions";
import { isCalendarDay } from "@/lib/format/date-heure";
import { PendingDays } from "./pending-days";
import { StaffSearch, nomCherche, parNom } from "./staff-search";

export const metadata: Metadata = { title: "Pointeuse" };

const shiftDay = (d: string, n: number) => {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const STATE_TONE = { absent: "neutral", present: "success", pause: "warning", parti: "accent" } as const;

export default async function ClockDayPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("clock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const today = serviceDay(new Date());
  const raw = typeof sp.d === "string" && isCalendarDay(sp.d) ? sp.d : today;
  const day = raw > today ? today : raw;
  // Un jour passé, personne n'est « pas encore arrivé ».
  const stateLabel = (st: keyof typeof CLOCK_STATE_LABEL) =>
    st === "absent" && day < today ? "Pas pointé" : CLOCK_STATE_LABEL[st];
  // Heure de début dépassée sans pointage : « En retard », comme sur l'émargement (« Pas encore arrivé » le contredisait).
  const stateBadge = (r: Row) => {
    const late = r.state === "absent" && day === today ? lateLabel(r.planGaps) : null;
    return late ? <Badge tone="danger">{late}</Badge> : <Badge tone={STATE_TONE[r.state]}>{stateLabel(r.state)}</Badge>;
  };
  const canManage = hasPermission(s.ctx, "clock.manage");
  // Reporter écrit dans le planning : sans ce droit, le bouton ne pouvait que refuser.
  const canApply = canManage && hasPermission(s.ctx, "team.manage");
  // La borne se pose sur la tablette : le comptable la voyait et tombait sur « Accès refusé ».
  const canKiosk = hasPermission(s.ctx, "clock.kiosk");
  const b = est ? await dayBoard(s.ctx, est.id, day) : null;
  const cherche = nomCherche(sp.q);
  // « À regarder » : seulement les lignes avec une remarque, sinon il fallait les repérer une à une dans toute l'équipe.
  const aRegarder = sp.voir === "regarder";
  const rows = parNom(b?.rows ?? [], cherche).filter((r) => !aRegarder || r.issues.length > 0);
  const waiting = b?.rows.reduce((t, r) => t + r.pending, 0) ?? 0;
  const label = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(`${day}T12:00:00Z`));
  const q = (d: string) => `/pointeuse?e=${est?.id ?? ""}&d=${d}`;
  type Row = NonNullable<typeof b>["rows"][number];
  // Liste des pointages d'un salarié : la même dans le tableau (ordinateur) et dans les cartes (téléphone).
  const events = (r: Row) =>
    b && (
      <ul className="space-y-1">
        {r.events.map((e) => (
          <li
            key={e.id}
            className={`flex flex-wrap items-center gap-1.5 text-xs ${e.status === "annule" ? "text-muted line-through" : ""}`}
          >
            <span className="num font-mono">{parisHHMM(e.at)}</span> {CLOCK_KIND_LABEL[e.kind as ClockKind]}
            {e.source !== "borne" && (
              <Badge tone={e.source === "hors_ligne" ? "warning" : "neutral"} title={e.reason ?? undefined}>
                {CLOCK_SOURCE_LABEL[e.source]}
                {e.geoDistanceM !== null ? ` · à ${e.geoDistanceM} m` : ""}
              </Badge>
            )}
            {e.status === "a_valider" && <Badge tone="warning">À valider</Badge>}
            {canManage && b.photos.includes(e.id) && (
              <a
                href={`/pointeuse/photo/${e.id}`}
                target="_blank"
                rel="noopener"
                className="text-accent underline-offset-2 hover:underline"
              >
                Photo
              </a>
            )}
            {e.status === "annule" && e.cancelReason && <span className="no-underline">({e.cancelReason})</span>}
            {canManage && e.status === "a_valider" && (
              <ActionForm
                action={approveEventAction}
                hidden={{ id: e.id }}
                submit="Valider"
                className="inline-block space-y-0"
                buttonClass="h-6 rounded-md border border-border px-2 text-xs pointer-coarse:h-11 pointer-coarse:px-4 bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              />
            )}
            {canManage && e.status !== "annule" && <CancelForm id={e.id} action={cancelEventAction} />}
          </li>
        ))}
        {!r.events.length && <li className="text-xs text-muted">Aucun</li>}
      </ul>
    );
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Pointeuse"
        meta={`${label.charAt(0).toUpperCase()}${label.slice(1)} : qui est là, les heures pointées et les écarts avec le planning. Un pointage entre minuit et 5 h compte pour la veille.`}
        actions={
          <EstablishmentPicker action="/pointeuse" establishments={scope.establishments} selected={est?.id ?? ""} />
        }
      />
      {!est || !b ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Link
              href={q(shiftDay(day, -1))}
              className="inline-flex h-10 items-center rounded-btn border border-border px-3 bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              ← Veille
            </Link>
            {day !== today && (
              <Link
                href={q(today)}
                className="inline-flex h-10 items-center rounded-btn border border-border px-3 bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                Aujourd&apos;hui
              </Link>
            )}
            {day < today && (
              <Link
                href={q(shiftDay(day, 1))}
                className="inline-flex h-10 items-center rounded-btn border border-border px-3 bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                Lendemain →
              </Link>
            )}
            {canKiosk && (
              <Link
                href={`/pointeuse/borne?e=${est.id}`}
                className="ml-auto inline-flex h-10 shrink-0 items-center rounded-btn bg-accent px-3 font-semibold text-white shadow-accent hover:bg-accent-strong"
              >
                Ouvrir la borne
              </Link>
            )}
          </div>
          {/* Trois chiffres côte à côte, même sur téléphone (v0.365) : avant, trois grandes cartes empilées. */}
          <div className="grid grid-cols-3 gap-2 sm:gap-4">
            {[
              ["Présents", b.present, false],
              ["En pause", b.onBreak, false],
              ["À regarder", b.withIssues, b.withIssues > 0],
            ].map(([l, v, warn]) => (
              <Card key={String(l)} className="p-3 sm:p-6">
                <p className="truncate text-xs font-medium text-muted sm:text-meta">{l}</p>
                <p
                  className={`num mt-1 text-h3 font-bold leading-none tracking-[-0.035em] sm:mt-2 sm:text-h1 ${warn ? "text-warning" : "text-fg"}`}
                >
                  {v}
                </p>
              </Card>
            ))}
          </div>
          {canManage && <PendingDays ctx={s.ctx} establishmentId={est.id} day={day} href={q} />}
          {canManage && waiting > 1 && (
            <Alert tone="warning" title={`${waiting} pointages faits hors ligne attendent votre accord`}>
              Ils ne comptent pas encore. Validez-les un par un ci-dessous, ou tous ensemble.
              <ActionForm
                action={approveDayAction}
                hidden={{ establishmentId: est.id, day }}
                submit={`Accepter les ${waiting}`}
                pending="Un instant…"
                confirm={{
                  message:
                    "Accepter tous les pointages faits hors ligne ce jour-là ? Ils compteront dans les heures. Chacun reste visible et peut être annulé avec un motif.",
                  confirmLabel: "Accepter",
                  danger: false,
                }}
                buttonClass="mt-2 inline-flex min-h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 pointer-coarse:min-h-12"
              />
            </Alert>
          )}
          {!b.rows.length ? (
            <EmptyState
              title="Personne n'est prévu ni n'a pointé ce jour-là"
              action={
                canManage && canKiosk ? (
                  <Link href={`/pointeuse/borne?e=${est.id}`} className="text-sm text-accent hover:underline">
                    Ouvrir la borne
                  </Link>
                ) : undefined
              }
            >
              Chaque salarié pointe sur la borne : il touche sa carte et signe. Les shifts du planning apparaissent ici
              même sans pointage.
            </EmptyState>
          ) : (
            <div className="@container space-y-3">
              <StaffSearch
                action="/pointeuse"
                keep={{ e: est.id, d: day, ...(aRegarder ? { voir: "regarder" } : {}) }}
                q={cherche}
                total={aRegarder ? b.withIssues : b.rows.length}
                found={rows.length}
              />
              {(aRegarder || (b.withIssues > 0 && b.rows.length > b.withIssues)) && (
                <Link
                  href={`${q(day)}${cherche ? `&q=${encodeURIComponent(cherche)}` : ""}${aRegarder ? "" : "&voir=regarder"}`}
                  className="inline-flex min-h-10 items-center text-sm font-medium text-accent hover:underline pointer-coarse:min-h-12"
                  data-a-regarder
                >
                  {aRegarder ? "Voir toute la journée" : `Voir seulement les lignes à regarder (${b.withIssues})`}
                </Link>
              )}
              {aRegarder && !b.withIssues && <p className="text-sm text-muted">Plus rien à regarder ce jour-là.</p>}
              <Card className="hidden min-w-0 overflow-x-auto p-0 @4xl:block">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th>Salarié</th>
                      <th>Prévu</th>
                      <th>Pointages</th>
                      <th>Pointé</th>
                      <th>Écart</th>
                      <th>À regarder</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.employee.id} className="align-top">
                        <td>
                          <p className="font-medium">{r.employee.name}</p>
                          <p className="text-xs text-muted">{r.employee.team}</p>
                          {stateBadge(r)}
                        </td>
                        <td className="whitespace-nowrap text-xs">
                          {r.shifts.length ? (
                            r.shifts.map((x) => (
                              <p key={x.id}>
                                {x.startTime} → {x.endTime}
                                {x.breakMinutes ? ` (pause ${x.breakMinutes} min)` : ""}
                                {x.validated && <span className="text-success"> · validé</span>}
                              </p>
                            ))
                          ) : (
                            <span className="text-muted">Pas de shift</span>
                          )}
                        </td>
                        <td>{events(r)}</td>
                        <td className="whitespace-nowrap">
                          {r.running ? "En cours" : r.sessions.length ? fmtMinutes(r.worked) : "—"}
                        </td>
                        <td className="whitespace-nowrap">
                          {r.worked !== null && r.sessions.length && r.planned ? (
                            <span className={Math.abs(r.worked - r.due) > 15 ? "font-medium text-warning" : ""}>
                              {r.worked - r.due >= 0 ? "+" : ""}
                              {fmtMinutes(r.worked - r.due)}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="text-xs">
                          {r.issues.length ? (
                            <ul className="space-y-0.5 text-warning">
                              {r.issues.map((i) => (
                                <li key={i}>{i}</li>
                              ))}
                            </ul>
                          ) : (
                            <span className="text-success">RAS</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
              {/* Téléphone (v0.365) et tablette (v0.894) : une carte par salarié, sans tableau qui déborde. */}
              <ul className="grid items-start gap-2 @2xl:grid-cols-2 @2xl:gap-3 @4xl:hidden">
                {rows.map((r) => (
                  <li key={r.employee.id}>
                    <Card className="p-3.5" data-clock-card>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold [overflow-wrap:anywhere]">{r.employee.name}</p>
                          <p className="text-xs text-muted [overflow-wrap:anywhere]">{r.employee.team}</p>
                        </div>
                        {stateBadge(r)}
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="text-muted">Prévu</p>
                          {r.shifts.length ? (
                            r.shifts.map((x) => (
                              <p key={x.id} className="num">
                                {x.startTime}–{x.endTime}
                              </p>
                            ))
                          ) : (
                            <p className="text-muted">—</p>
                          )}
                        </div>
                        <div>
                          <p className="text-muted">Pointé</p>
                          <p className="num font-semibold">
                            {r.running ? "En cours" : r.sessions.length ? fmtMinutes(r.worked) : "—"}
                          </p>
                        </div>
                        <div>
                          <p className="text-muted">Écart</p>
                          <p className="num">
                            {r.worked !== null && r.sessions.length && r.planned ? (
                              <span className={Math.abs(r.worked - r.due) > 15 ? "font-semibold text-warning" : ""}>
                                {r.worked - r.due >= 0 ? "+" : ""}
                                {fmtMinutes(r.worked - r.due)}
                              </span>
                            ) : (
                              "—"
                            )}
                          </p>
                        </div>
                      </div>
                      {r.events.length > 0 && <div className="mt-2 border-t border-border pt-2">{events(r)}</div>}
                      {r.issues.length > 0 && (
                        <ul className="mt-2 space-y-0.5 text-xs text-warning">
                          {r.issues.map((i) => (
                            <li key={i}>{i}</li>
                          ))}
                        </ul>
                      )}
                    </Card>
                  </li>
                ))}
              </ul>
              <MotsDuTableau
                mots={{
                  Prévu: "L'horaire inscrit au planning.",
                  Pointé: "Le temps vraiment travaillé, d'après les pointages.",
                  Écart:
                    "Le temps pointé moins le temps prévu pour les services déjà commencés. « + » : la personne a travaillé plus longtemps que prévu.",
                }}
              />
            </div>
          )}
          {canManage && (
            <div className="grid gap-6 lg:grid-cols-2">
              {canApply && (
                <Card>
                  <h2 className="mb-1 text-lead font-semibold leading-snug text-fg">Reporter dans le planning</h2>
                  <p className="mb-3 text-xs text-muted">
                    Valide les shifts de la journée avec les heures pointées (arrivée, départ, pauses). Les journées
                    incomplètes ou avec un pointage à valider restent à faire à la main dans le planning.
                  </p>
                  <ActionForm
                    action={applyPlanningAction}
                    hidden={{ establishmentId: est.id, day }}
                    submit="Reporter les heures pointées"
                    pending="Report…"
                  />
                </Card>
              )}
              <Card>
                <h2 className="mb-1 text-lead font-semibold leading-snug text-fg">Ajouter un pointage oublié</h2>
                <p className="mb-3 text-xs text-muted">
                  Il est marqué « Saisie du responsable » avec votre nom et le motif.
                </p>
                {b.employees.length ? (
                  <ActionForm
                    action={manualEventAction}
                    hidden={{ establishmentId: est.id, day }}
                    submit="Ajouter"
                    reset
                  >
                    <div className="grid gap-2 sm:grid-cols-3">
                      <select
                        name="employeeId"
                        required
                        aria-label="Salarié"
                        defaultValue=""
                        className="h-10 rounded-btn border border-border px-3 text-sm text-fg"
                      >
                        {/* Sans choix par défaut : le premier de la liste recevait le pointage d'un autre. */}
                        <option value="" disabled>
                          Choisir le salarié
                        </option>
                        {b.employees.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.name}
                          </option>
                        ))}
                      </select>
                      <select
                        name="kind"
                        aria-label="Type de pointage"
                        className="h-10 rounded-btn border border-border px-3 text-sm text-fg"
                      >
                        {CLOCK_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {CLOCK_KIND_LABEL[k]}
                          </option>
                        ))}
                      </select>
                      <input
                        type="time"
                        name="time"
                        required
                        aria-label="Heure"
                        className="h-10 rounded-btn border border-border px-3 text-sm text-fg"
                      />
                    </div>
                    <input
                      name="reason"
                      required
                      minLength={3}
                      maxLength={300}
                      placeholder="Motif (ex. oubli de pointage, confirmé par le chef)"
                      aria-label="Motif"
                      className="h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
                    />
                    {/* RHP-23 (v0.598) : nuit du passage à l'heure d'hiver, l'heure de 2 h a lieu deux fois. */}
                    {hasRepeatedHour(day) && (
                      <select
                        name="dst"
                        aria-label="Changement d'heure"
                        defaultValue=""
                        data-dst-choice
                        className="h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
                      >
                        <option value="">Entre 2 h et 3 h du matin : préciser seulement si besoin</option>
                        <option value="ete">Avant le changement d&apos;heure (1re fois)</option>
                        <option value="hiver">Après le changement d&apos;heure (2e fois)</option>
                      </select>
                    )}
                  </ActionForm>
                ) : (
                  <Alert tone="info" title="Aucun salarié actif dans cet établissement." />
                )}
              </Card>
            </div>
          )}
        </div>
      )}
    </>
  );
}
