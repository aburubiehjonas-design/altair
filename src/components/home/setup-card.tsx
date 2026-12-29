import Link from "next/link";
import {
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Boxes,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/components/ui/cn";
import { SETUP_LABEL, nextStep, setupProgress, type SetupModule, type SetupStep } from "@/lib/home/setup";

const ICON: Record<SetupModule, LucideIcon> = { haccp: ShieldCheck, rh: CalendarRange, achats: Boxes };
const tone = (m: SetupModule) =>
  ({ "--tone": `var(--mod-${m})`, "--tone-soft": `var(--mod-${m}-soft)` }) as React.CSSProperties;
const mins = (n: number) =>
  n >= 60 ? `${Math.floor(n / 60)} h${n % 60 ? ` ${String(n % 60).padStart(2, "0")}` : ""}` : `${n} min`;

/**
 * Carte « Mise en place » en tête de l'accueil (audit « nouveau membre autonome », 21/12/2026) : les étapes des modules
 * cochés, cochées toutes seules d'après ce qui est enregistré, avec la prochaine étape en grand. Disparaît d'elle-même
 * quand l'essentiel est fait (src/lib/home/setup.ts).
 */
export function SetupCard({
  steps,
  establishmentName,
  repriseHref = null,
}: {
  steps: SetupStep[];
  establishmentName: string | null;
  /** Fiche du restaurant, où reprendre les réglages d'un autre (C07-227) ; null : rien à reprendre. */
  repriseHref?: string | null;
}) {
  const p = setupProgress(steps);
  const next = nextStep(steps);
  const modules = [...new Set(steps.map((s) => s.module))];
  return (
    <section
      aria-label="Mise en place"
      data-home-setup
      className="mb-6 rounded-2xl border border-accent/30 bg-surface px-4 pb-2 pt-4 shadow-xs"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-lead font-semibold leading-snug text-fg">
          Mise en place
          {establishmentName ? (
            <span className="font-normal text-muted wrap-anywhere"> · {establishmentName}</span>
          ) : null}
        </h2>
        <p className="text-meta text-muted" data-setup-progress>
          <span className="num font-semibold text-accent">
            {p.done}/{p.total}
          </span>{" "}
          {p.minutesLeft > 0 ? `· environ ${mins(p.minutesLeft)} pour finir` : ""}
        </p>
      </div>
      <div
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={p.total}
        aria-valuenow={p.done}
        aria-label="Avancement de la mise en place"
      >
        <div
          className="h-full rounded-full bg-accent"
          style={{ width: `${Math.round((p.done / Math.max(p.total, 1)) * 100)}%` }}
        />
      </div>
      <p className="mt-2 text-meta text-muted">
        Chaque étape se coche toute seule quand c&apos;est fait. Cette carte disparaît ensuite.
      </p>

      {next && (
        <Link
          href={next.href}
          style={tone(next.module)}
          data-setup-next={next.key}
          className="mt-3 flex min-h-16 flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-accent px-4 py-3 text-white shadow-xs touch-manipulation hover:opacity-95"
        >
          <span className="min-w-0 flex-1 basis-30">
            <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-white/80">
              Prochaine étape · {SETUP_LABEL[next.module]}
            </span>
            <span className="block text-body font-semibold leading-snug">{next.label}</span>
            <span className="block text-meta leading-snug text-white/85">{next.hint}</span>
          </span>
          <span className="shrink-0 whitespace-nowrap text-xs text-white/80">{mins(next.minutes)}</span>
          <ChevronRight className="h-5 w-5 shrink-0" aria-hidden />
        </Link>
      )}

      {repriseHref && (
        <Link
          href={repriseHref}
          data-setup-reprise
          className="mt-2 flex min-h-11 items-center gap-2 text-meta font-semibold text-accent hover:underline"
        >
          <span className="min-w-0 flex-1">Reprendre les réglages d&apos;un autre restaurant</span>
          <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
        </Link>
      )}

      {/* Audit 360° (C08-005) : la prochaine étape suffit pour avancer ; la liste complète s'ouvre d'un toucher. */}
      <details className="group mt-2" data-setup-all>
        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-meta font-semibold text-accent sm:min-h-8">
          Voir toutes les étapes
          <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="mt-2 grid gap-4 md:grid-cols-[repeat(auto-fit,minmax(min(15rem,100%),1fr))]">
          {modules.map((m) => {
            const list = steps.filter((s) => s.module === m);
            const I = ICON[m];
            const allDone = list.every((s) => s.done || s.optional);
            return (
              <div key={m} style={tone(m)} data-setup-module={m} data-done={allDone ? "1" : "0"}>
                <h3 className="mb-1.5 flex items-center gap-2 text-sm font-semibold">
                  <span
                    aria-hidden
                    className="grid h-7 w-7 place-items-center rounded-lg bg-[var(--tone-soft)] text-[var(--tone)]"
                  >
                    <I className="h-4 w-4" />
                  </span>
                  {SETUP_LABEL[m]}
                  <span className="num ml-auto text-xs font-medium text-muted">
                    {list.filter((s) => s.done).length}/{list.length}
                  </span>
                </h3>
                <ol className="space-y-1">
                  {list.map((s) => {
                    const open = !s.done && !s.waitsFor;
                    const body = (
                      <>
                        {s.done ? (
                          <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden />
                        ) : (
                          <Circle className="h-5 w-5 shrink-0 text-muted" aria-hidden />
                        )}
                        <span
                          className={cn("min-w-0 flex-1 text-sm", s.done ? "text-muted line-through" : "font-medium")}
                        >
                          {s.label}
                          {s.optional && !s.done ? <span className="font-normal text-muted"> (facultatif)</span> : null}
                        </span>
                        {s.done ? (
                          <span className="sr-only">fait</span>
                        ) : s.waitsFor ? (
                          <span className="shrink-0 text-xs text-muted">{s.waitsFor}</span>
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0 text-accent" aria-hidden />
                        )}
                      </>
                    );
                    const row = "flex min-h-11 items-center gap-2.5 rounded-xl px-2 py-1.5";
                    return (
                      <li key={s.key} data-setup-step={s.key} data-done={s.done ? "1" : "0"}>
                        {open ? (
                          <div className="flex items-center gap-1">
                            <Link href={s.href} className={cn(row, "flex-1 touch-manipulation hover:bg-surface-2")}>
                              {body}
                            </Link>
                            {s.alt && (
                              <Link
                                href={s.alt.href}
                                className="shrink-0 rounded-lg px-2 py-2 text-xs font-semibold text-accent hover:bg-surface-2"
                              >
                                {s.alt.label}
                              </Link>
                            )}
                          </div>
                        ) : (
                          <div className={row}>{body}</div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </div>
            );
          })}
        </div>
      </details>
    </section>
  );
}
