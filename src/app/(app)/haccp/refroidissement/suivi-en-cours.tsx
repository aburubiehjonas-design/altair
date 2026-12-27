import { deNom } from "@/lib/format/lieu";
import Link from "next/link";
import { analyseCooling } from "@/lib/haccp/cooling";
import { coolingSummaryText } from "@/lib/haccp/cooling-text";
import { cancelProductTempAction } from "../actions";
import { CancelForm } from "../cancel-form";
import { aMoment, fmtTime } from "@/lib/format/date-heure";
import { CoolingChart } from "./cooling-chart";
import { MeasureForm } from "./cooling-forms";
import { cancelCoolingPointAction } from "./actions";
import type { listCoolings as lire } from "@/lib/services/haccp/haccp-cooling";

export type Suivi = Awaited<ReturnType<typeof lire>>[number];

/** Un refroidissement commencé : sa courbe, la prochaine mesure à saisir, les points déjà pris. */
export function SuiviEnCours({
  suivi,
  methode,
  estId,
  q,
  now,
  canRecord,
  canManage,
}: {
  suivi: Suivi;
  methode?: { checkEveryMinutes: number | null; steps: string | null };
  estId: string;
  q: string;
  now: Date;
  canRecord: boolean;
  canManage: boolean;
}) {
  const { row: p, by, curve, points } = suivi;
  const a = analyseCooling(curve, {
    targetTemp: p.targetTemp,
    maxMinutes: p.maxMinutes,
    checkEveryMinutes: methode?.checkEveryMinutes,
    finished: false,
    now,
  });
  const last = curve[curve.length - 1]!;
  return (
    <li
      key={p.id}
      id={`suivi-${p.id}`}
      className="scroll-mt-20 rounded-xl border border-border bg-surface-2/60 p-4"
      data-cooling-running={p.id}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 wrap-anywhere font-medium">
          {p.productLabel}
          <span className="block text-xs font-normal text-muted">{coolingSummaryText(p)}</span>
        </p>
        <Link
          href={`/haccp/refroidissement/${p.id}${q}`}
          aria-label={`Détail ${deNom(p.productLabel)}`}
          className="-my-3 -mr-2 inline-flex min-h-11 shrink-0 items-center px-2 text-xs text-accent underline underline-offset-2"
        >
          Détail
        </Link>
      </div>
      <p className="mt-1 text-xs text-muted">
        Départ {p.startTemp.replace(".", ",")} °C {aMoment(p.startAt)} par {by} · dernière mesure{" "}
        {last.temp.replace(".", ",")} °C {aMoment(last.at)}
      </p>
      <div className="my-2">
        <CoolingChart
          compact
          curve={curve}
          targetTemp={p.targetTemp ?? "10"}
          maxMinutes={p.maxMinutes ?? 120}
          nowMinutes={a.elapsedMinutes}
          label={`Courbe de refroidissement ${deNom(p.productLabel)}`}
        />
      </div>
      {canRecord ? (
        <MeasureForm
          id={p.id}
          establishmentId={estId}
          productLabel={p.productLabel}
          startAt={new Date(p.startAt).toISOString()}
          lastAt={last.at.toISOString()}
          exitAt={a.dangerExitAt?.toISOString() ?? null}
          targetTemp={p.targetTemp ?? "10"}
          maxMinutes={p.maxMinutes ?? 120}
          checkEveryMinutes={methode?.checkEveryMinutes ?? null}
          steps={(methode?.steps ?? "")
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean)
            .slice(0, 8)}
          depart={now.getTime()}
        />
      ) : (
        <p className="text-xs text-muted">En attente des mesures.</p>
      )}
      {points.length > 0 && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-muted">
            {points.length} point{points.length > 1 ? "s" : ""} intermédiaire
            {points.length > 1 ? "s" : ""}
          </summary>
          <ul className="mt-1 space-y-1">
            {points.map(({ point: x, by: who }) => (
              <li key={x.id} className={x.cancelledAt ? "ligne-annulee line-through" : undefined}>
                {aMoment(x.measuredAt).replace(/^(à|le) /, "")} · {x.temperature.replace(".", ",")} °C
                {x.note ? ` · ${x.note}` : ""} · {who}
                {canManage && !x.cancelledAt && (
                  <div className="no-underline">
                    <CancelForm
                      id={x.id}
                      action={cancelCoolingPointAction}
                      label="Annuler cette mesure"
                      quoi={fmtTime(x.measuredAt)}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {canManage && (
        <div className="mt-2">
          <CancelForm
            id={p.id}
            action={cancelProductTempAction}
            label="Annuler le refroidissement"
            quoi={p.productLabel}
          />
        </div>
      )}
    </li>
  );
}
