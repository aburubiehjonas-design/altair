/** Pointeuse : les salariés de la journée, en tableau ou en cartes. */
import { dayBoard } from "@/lib/services/team/clock-tableaux";
import {
  CLOCK_KIND_LABEL,
  CLOCK_SOURCE_LABEL,
  CLOCK_STATE_LABEL,
  fmtMinutes,
  lateLabel,
  MISSING_OUT,
  parisHHMM,
  repeatedPending,
  type ClockKind,
} from "@/lib/team/clock";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, tableClass } from "@/components/ui/primitives";
import { CancelForm } from "../haccp/cancel-form";
import { approveEventAction, cancelEventAction } from "./actions";

type Tableau = Awaited<ReturnType<typeof dayBoard>>;
type Ligne = Tableau["rows"][number];
const STATE_TONE = { absent: "neutral", present: "success", pause: "warning", parti: "accent" } as const;

/** Présent, en pause, parti ; en retard si l'heure de début est dépassée. */
function Etat({ r, day, today }: { r: Ligne; day: string; today: string }) {
  if (r.forgotOut) return <Badge tone="warning">{MISSING_OUT}</Badge>;
  // Pointé par erreur puis annulé, sans shift : il n'était pas attendu, « Pas pointé » le disait absent (tour 32).
  if (r.state === "absent" && !r.shifts.length && r.events.length) return <Badge tone="neutral">Pointage annulé</Badge>;
  // Un jour passé, personne n'est « pas encore arrivé ».
  const stateLabel = (st: keyof typeof CLOCK_STATE_LABEL) =>
    st === "absent" && day < today ? "Pas pointé" : CLOCK_STATE_LABEL[st];
  // Heure de début dépassée sans pointage : « En retard », comme sur l'émargement (« Pas encore arrivé » le contredisait).
  // La veille aussi, tant qu'un service de nuit court encore après 5 h.
  const live = day === today || (day < today && Number.isFinite(r.planGaps.nowMinutes));
  const late = r.state === "absent" && live ? lateLabel(r.planGaps) : null;
  return late ? <Badge tone="danger">{late}</Badge> : <Badge tone={STATE_TONE[r.state]}>{stateLabel(r.state)}</Badge>;
}

/** Pointages d'un salarié : les mêmes dans le tableau (ordinateur) et dans les cartes (téléphone). */
function Pointages({ r, photos, canManage }: { r: Ligne; photos: Tableau["photos"]; canManage: boolean }) {
  const repeated = repeatedPending(r.events);
  return (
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
          {repeated.has(e.id) && (
            <span className="basis-full text-warning" data-pointage-double>
              Déjà pointé par ailleurs ? Annulez-le.
            </span>
          )}
          {canManage && photos.includes(e.id) && (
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
}

/** Ordinateur : une ligne par salarié. */
export function TableauJournee({
  rows,
  photos,
  day,
  today,
  canManage,
}: {
  rows: Ligne[];
  photos: Tableau["photos"];
  day: string;
  today: string;
  canManage: boolean;
}) {
  return (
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
                <Etat r={r} day={day} today={today} />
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
              <td>
                <Pointages r={r} photos={photos} canManage={canManage} />
              </td>
              <td className="whitespace-nowrap">
                {r.running ? "En cours" : r.sessions.length ? fmtMinutes(r.worked) : "—"}
              </td>
              <td className="whitespace-nowrap">
                {r.worked !== null && r.sessions.length && r.planned ? (
                  <span className={Math.abs(r.worked - r.due) > 15 ? "font-medium text-warning" : ""}>
                    {r.worked - r.due > 0 ? "+" : ""}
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
  );
}

/** Téléphone et tablette : une carte par salarié, sans tableau qui déborde. */
export function CartesJournee({
  rows,
  photos,
  day,
  today,
  canManage,
}: {
  rows: Ligne[];
  photos: Tableau["photos"];
  day: string;
  today: string;
  canManage: boolean;
}) {
  return (
    <ul className="grid items-start gap-2 @2xl:grid-cols-2 @2xl:gap-3 @4xl:hidden">
      {rows.map((r) => (
        <li key={r.employee.id}>
          <Card className="p-3.5" data-clock-card>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold [overflow-wrap:anywhere]">{r.employee.name}</p>
                <p className="text-xs text-muted [overflow-wrap:anywhere]">{r.employee.team}</p>
              </div>
              <Etat r={r} day={day} today={today} />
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
                      {r.worked - r.due > 0 ? "+" : ""}
                      {fmtMinutes(r.worked - r.due)}
                    </span>
                  ) : (
                    "—"
                  )}
                </p>
              </div>
            </div>
            {r.events.length > 0 && (
              <div className="mt-2 border-t border-border pt-2">
                <Pointages r={r} photos={photos} canManage={canManage} />
              </div>
            )}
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
  );
}
