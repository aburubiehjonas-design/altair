import { LienIci } from "@/components/ui/lien-ici";
import { ActionForm } from "@/components/ui/action-form";
import { cn } from "@/components/ui/cn";
import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import { validateMatchingAction } from "../actions";
import type { FinDeMois } from "./fin-donnees";

const hm = (t: string) => t.slice(0, 5);

const TONE = {
  rouge: { row: "bg-ko-softer", dot: "bg-ko-bright" },
  orange: { row: "bg-wait-soft-2", dot: "bg-wait" },
  bleu: { row: "bg-navy-mist", dot: "bg-navy-2" },
} as const;

/** Points à corriger avant l'envoi, et journées pointées comme prévu à valider d'un geste. */
export function AVerifier({ m }: { m: FinDeMois }) {
  const { ctx, est, v, matching, matchingFailed } = m;
  return (
    <section className="mb-6" aria-labelledby="fm-checks">
      <h2 id="fm-checks" className="mb-2 text-lead font-semibold">
        1. À vérifier
      </h2>
      {matchingFailed && (
        <p
          className="mb-2 rounded-xl bg-wait-soft-2 px-4 py-3 text-sm font-medium text-wait-ink"
          role="alert"
          data-matching-error
        >
          Les journées pointées comme prévu n&apos;ont pas pu être relues : rechargez la page avant de valider le mois.
        </p>
      )}
      {matching.length > 0 && (
        <div
          className="mb-2 flex flex-wrap items-center gap-3 rounded-xl bg-ok-soft px-4 py-3 text-sm text-ok-ink"
          data-matching
        >
          <span className="min-w-0 flex-1">
            <b>
              {matching.length} journée{matching.length > 1 ? "s" : ""} pointée{matching.length > 1 ? "s" : ""} comme
              prévu
            </b>{" "}
            (à un quart d&apos;heure près). Les autres restent à regarder une par une.
          </span>
          <ActionForm
            action={validateMatchingAction}
            submit={`Tout valider (${matching.length})`}
            pending="Validation…"
            className="shrink-0 space-y-0"
            hidden={{ establishmentId: est.id, from: v.extras.from, to: v.extras.to }}
          />
          <details className="w-full" data-matching-list>
            <summary className="flex min-h-11 w-fit cursor-pointer items-center font-semibold">
              <span>Voir les journées avant de valider</span>
            </summary>
            <ul className="mt-1 max-h-72 space-y-1 overflow-y-auto text-xs">
              {matching.map((x) => (
                <li key={x.shiftId}>
                  <b>{x.name}</b>, {x.date.slice(8, 10)}/{x.date.slice(5, 7)} : pointé {hm(x.actualStart)}-
                  {hm(x.actualEnd)}, prévu {hm(x.planned.start)}-{hm(x.planned.end)}
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}
      {!v.checks.length ? (
        <p className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted" data-checks-empty>
          {v.rows.length ? "Tout est complet." : "Rien à vérifier : aucun salarié ni heure ce mois-ci."}
        </p>
      ) : (
        <ul className="space-y-2" data-checks>
          {v.checks.map((c) => {
            const href = lienOuvrable(ctx, c.href);
            return (
              <li
                key={c.key}
                data-check={c.key}
                className={cn("flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm", TONE[c.severity].row)}
              >
                <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", TONE[c.severity].dot)} />
                <span className="min-w-0 flex-1 basis-56">
                  <b>{c.title}</b> · {c.detail}
                </span>
                {href && (
                  <LienIci
                    href={href}
                    className="ml-auto shrink-0 rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold hover:bg-surface-2"
                  >
                    {href === c.href ? c.action : "Voir"}
                  </LienIci>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
