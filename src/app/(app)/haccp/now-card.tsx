import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import {
  AlarmClock,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  HelpCircle,
  ListChecks,
  Sparkles,
  Thermometer,
  Truck,
  TriangleAlert,
} from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { cn } from "@/components/ui/cn";
import { pluriel } from "@/lib/format/pluriel";
import { calmBanner, dueLabel, type NowKind, type NowState, type NowTask } from "@/lib/haccp/now";
import type { HaccpNow } from "@/lib/services/haccp/haccp-now";
import { markOpenTodayAction } from "./actions";
import { NowCleaningButton } from "./offline-sync";

/**
 * « À faire maintenant » (v0.383, lot A) : en haut de la tablette et de l'accueil HACCP, la seule tâche à faire
 * maintenant en grand, avec son bouton, son « pourquoi » et quoi faire si ça ne va pas ; les suivantes en dessous.
 * Un poste de nettoyage se valide ici d'un geste ; un relevé, une liste ou une livraison ouvre directement son écran.
 */
const ICON: Record<NowKind, LucideIcon> = {
  releve: Thermometer,
  nettoyage: Sparkles,
  liste: ListChecks,
  reception: Truck,
};
const ACTION: Record<NowKind, string> = {
  releve: "Relever",
  nettoyage: "C'est fait",
  liste: "Remplir",
  reception: "Contrôler",
};
const TONE: Record<NowState, { card: string; chip: string; text: string; label: string }> = {
  en_retard: {
    card: "border-danger/45 bg-danger/[0.06]",
    chip: "bg-danger text-white",
    text: "text-danger",
    label: "En retard",
  },
  maintenant: {
    card: "border-accent/40 bg-accent-soft",
    chip: "bg-accent text-white",
    text: "text-accent",
    label: "Maintenant",
  },
  plus_tard: { card: "border-border bg-surface", chip: "bg-surface-3 text-fg", text: "text-muted", label: "Ensuite" },
};
const BIG =
  "inline-flex h-14 w-full items-center justify-center gap-2 rounded-2xl px-6 text-base font-semibold text-white shadow-accent touch-manipulation disabled:opacity-50 sm:w-auto";

export function NowCard({
  now,
  establishmentId,
  canRecord,
}: {
  now: HaccpNow;
  establishmentId: string;
  canRecord: boolean;
}) {
  if (!now.open) {
    return (
      <section
        aria-label="À faire maintenant"
        data-now-card="ferme"
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-4 shadow-xs"
      >
        <p className="font-semibold">Fermé aujourd&apos;hui</p>
        {/* H-06 : le planning ou les jours de fermeture disent fermé, mais on travaille : un geste rouvre la journée. */}
        {canRecord && (
          <ActionForm
            action={markOpenTodayAction}
            submit="On est ouvert"
            pending="…"
            hidden={{ establishmentId }}
            buttonClass="inline-flex h-12 items-center justify-center rounded-2xl bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong touch-manipulation"
          />
        )}
      </section>
    );
  }
  const [first, ...rest] = now.tasks;
  // H-23 / HX-21 (audit v0.610) : rien en retard ni à faire dans l'heure. Vert « Tout est fait » seulement quand plus rien
  // n'est attendu aujourd'hui ; sinon bandeau neutre « Rien d'urgent » (un vert au-dessus de tuiles « À faire » se contredisait).
  if (!first || first.state === "plus_tard") {
    const banner = calmBanner(now.tasks);
    const done = banner.tone === "fait";
    return (
      <section aria-label="À faire maintenant" data-now-card={done ? "fait" : "rien"} className="space-y-3">
        <div
          className={cn(
            "flex flex-col items-center gap-2 rounded-3xl px-6 py-8 text-center shadow-xs sm:py-10",
            done ? "border-2 border-green-700 bg-green-700/[0.07]" : "border border-border bg-surface",
          )}
          data-all-done={done ? "" : undefined}
          data-calm={done ? undefined : ""}
        >
          {done ? (
            <CheckCircle2 className="h-14 w-14 text-green-700" aria-hidden />
          ) : (
            <AlarmClock className="h-12 w-12 text-muted" aria-hidden />
          )}
          <p className={cn("text-2xl font-bold sm:text-3xl", done ? "text-green-800" : "text-fg")}>{banner.title}</p>
          {done ? (
            <p className="text-sm text-muted">
              {now.doneToday > 0 ? `${now.doneToday} enregistrement${now.doneToday > 1 ? "s" : ""} aujourd'hui. ` : ""}
              Plus rien à faire aujourd&apos;hui.
            </p>
          ) : (
            <p className="text-base font-semibold text-fg">{banner.hint}</p>
          )}
        </div>
        {first && (
          <div className="rounded-2xl border border-border bg-surface shadow-xs" data-now-next>
            <p className="px-4 pt-3 text-xs font-semibold uppercase tracking-[0.18em] text-muted">Plus tard</p>
            <ul className="divide-y divide-border/60">
              {[first, ...rest].slice(0, 4).map((t) => (
                <NextRow key={t.key} t={t} nowHHMM={now.nowHHMM} canRecord={canRecord} />
              ))}
            </ul>
            {rest.length > 3 && (
              <p className="px-4 pb-3 pt-1 text-xs text-muted">
                + {pluriel(rest.length - 3, "autre tâche", "autres tâches")}
              </p>
            )}
          </div>
        )}
      </section>
    );
  }
  const tone = TONE[first.state];
  const Icon = ICON[first.kind];
  return (
    <section aria-label="À faire maintenant" data-now-card={first.state} className="space-y-3">
      {now.late > 0 && (
        <p
          role="alert"
          data-late-banner
          className="flex items-center gap-2 rounded-2xl bg-danger px-4 py-3 text-sm font-semibold text-white shadow-xs sm:text-base"
        >
          <TriangleAlert className="h-5 w-5 shrink-0" aria-hidden />
          {now.late === 1 ? "1 tâche en retard" : `${now.late} tâches en retard`}
        </p>
      )}
      <div className={cn("rounded-2xl border p-4 shadow-xs sm:p-5", tone.card)}>
        <div className="flex items-start gap-4">
          <span className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-2xl sm:h-14 sm:w-14", tone.chip)}>
            <Icon className="h-6 w-6 sm:h-7 sm:w-7" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className={cn("text-xs font-semibold uppercase tracking-[0.18em]", tone.text)}>{tone.label}</p>
            <h2 className="mt-1 text-xl font-semibold leading-snug sm:text-2xl">{first.title}</h2>
            {first.detail && <p className="mt-1 text-sm text-muted">{first.detail}</p>}
            <p className={cn("mt-2 inline-flex items-center gap-1.5 text-sm font-semibold", tone.text)}>
              <AlarmClock className="h-4 w-4" aria-hidden />
              {dueLabel(first, now.nowHHMM)}
            </p>
          </div>
        </div>
        <div className="mt-4">
          {first.kind === "nettoyage" && first.cleaningTaskId && canRecord ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
              <NowCleaningButton
                establishmentId={establishmentId}
                taskId={first.cleaningTaskId}
                label={
                  <>
                    <ClipboardCheck className="h-5 w-5" aria-hidden />
                    {ACTION.nettoyage}
                  </>
                }
                className={cn(
                  BIG,
                  first.state === "en_retard" ? "bg-danger hover:bg-danger/90" : "bg-accent hover:bg-accent-strong",
                )}
              />
              <Link
                href={first.href}
                className="inline-flex h-14 items-center justify-center rounded-2xl border border-border bg-surface px-5 text-sm font-semibold shadow-xs hover:bg-surface-2 touch-manipulation"
              >
                Photo
              </Link>
            </div>
          ) : canRecord ? (
            <Link
              href={first.href}
              className={cn(
                BIG,
                first.state === "en_retard" ? "bg-danger hover:bg-danger/90" : "bg-accent hover:bg-accent-strong",
              )}
            >
              {ACTION[first.kind]}
              <ChevronRight className="h-5 w-5" aria-hidden />
            </Link>
          ) : null}
        </div>
        <Why task={first} />
      </div>
      {rest.length > 0 && (
        <div className="rounded-2xl border border-border bg-surface shadow-xs" data-now-next>
          <p className="px-4 pt-3 text-xs font-semibold uppercase tracking-[0.18em] text-muted">Ensuite</p>
          <ul className="divide-y divide-border/60">
            {rest.slice(0, 4).map((t) => (
              <NextRow key={t.key} t={t} nowHHMM={now.nowHHMM} canRecord={canRecord} />
            ))}
          </ul>
          {rest.length > 4 && (
            <p className="px-4 pb-3 pt-1 text-xs text-muted">
              + {pluriel(rest.length - 4, "autre tâche", "autres tâches")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function NextRow({ t, nowHHMM, canRecord }: { t: NowTask; nowHHMM: string; canRecord: boolean }) {
  const Icon = ICON[t.kind];
  const tone = TONE[t.state];
  const inner = (
    <>
      <Icon className={cn("h-5 w-5 shrink-0", t.state === "en_retard" ? "text-danger" : "text-accent")} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 wrap-anywhere text-sm font-semibold">{t.title}</span>
        {t.detail && <span className="block truncate text-xs text-muted">{t.detail}</span>}
      </span>
      <span className={cn("shrink-0 text-xs font-semibold", tone.text)}>{dueLabel(t, nowHHMM)}</span>
    </>
  );
  const row = "flex min-h-14 items-center gap-3 px-4 py-2.5 touch-manipulation";
  // Compte en lecture seule (audit des applis AP-10, v0.590) : la tâche se lit, sans lien vers une saisie qui lui serait refusée.
  return (
    <li>
      {canRecord ? (
        <Link href={t.href} className={cn(row, "hover:bg-surface-2")} data-now-task={t.state}>
          {inner}
        </Link>
      ) : (
        <div className={row} data-now-task={t.state}>
          {inner}
        </div>
      )}
    </li>
  );
}

/** Le pourquoi en une phrase, et les gestes à faire si ça ne va pas : repliés pour ne pas encombrer l'écran. */
function Why({ task }: { task: NowTask }) {
  return (
    <div className="mt-4 grid gap-2 sm:grid-cols-2">
      <details className="rounded-xl border border-border bg-surface px-3 py-2 text-sm">
        <summary className="flex min-h-10 cursor-pointer items-center gap-2 font-semibold">
          <HelpCircle className="h-4 w-4 text-accent" aria-hidden />
          Pourquoi&nbsp;?
        </summary>
        <p className="pb-2 text-muted">{task.why.why}</p>
      </details>
      <details className="rounded-xl border border-border bg-surface px-3 py-2 text-sm">
        <summary className="flex min-h-10 cursor-pointer items-center gap-2 font-semibold">
          <TriangleAlert className="h-4 w-4 text-warning" aria-hidden />
          {task.why.ifWrong.label}
        </summary>
        <ol className="list-decimal space-y-1 pb-2 pl-5 text-muted">
          {task.why.ifWrong.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </details>
    </div>
  );
}
