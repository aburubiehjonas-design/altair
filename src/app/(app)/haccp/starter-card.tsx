import Link from "next/link";
import { CheckCircle2, ChevronRight, Circle, Rocket } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { starterSteps, stepOpen, type StarterFacts } from "@/lib/haccp/starter";

/**
 * « Pour démarrer » (HACCP-002) : à la place de « Tout est à jour » sur un compte neuf. Chaque étape se coche toute seule
 * quand elle est faite ; la liste disparaît dès que les frigos, le plan de nettoyage et un premier relevé existent.
 */
export function StarterCard({
  facts,
  query,
  canManage,
  canRecord,
}: {
  facts: StarterFacts;
  query: string;
  canManage: boolean;
  /** Compte en lecture seule : la page des relevés lui répondrait « Accès refusé » (C07-243). */
  canRecord: boolean;
}) {
  const steps = starterSteps(facts, query);
  const done = steps.filter((s) => s.done).length;
  return (
    <section
      aria-label="Pour démarrer"
      data-starter
      className="rounded-2xl border border-accent/40 bg-accent-soft p-4 shadow-xs sm:p-5"
    >
      <div className="flex items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-accent text-white">
          <Rocket className="h-5 w-5" aria-hidden />
        </span>
        <h2 className="flex-1 text-lg font-semibold leading-snug sm:text-xl">Pour démarrer</h2>
        <span className="num text-sm font-semibold text-accent" data-starter-count>
          {done}/{steps.length}
        </span>
      </div>
      <ol className="mt-3 space-y-2">
        {steps.map((s) => {
          const open = stepOpen(s, facts, canManage, canRecord);
          const body = (
            <>
              {s.done ? (
                <CheckCircle2 className="h-6 w-6 shrink-0 text-success" aria-hidden />
              ) : (
                <Circle className="h-6 w-6 shrink-0 text-muted" aria-hidden />
              )}
              <span className={cn("min-w-0 flex-1 text-body font-semibold", s.done && "text-muted line-through")}>
                {s.label}
              </span>
              {s.done ? (
                <span className="sr-only">fait</span>
              ) : open ? (
                <ChevronRight className="h-5 w-5 shrink-0 text-accent" aria-hidden />
              ) : (
                <span className="shrink-0 text-xs text-muted">
                  {s.key !== "releve" ? "Responsable" : canRecord ? "Après les frigos" : "Équipe"}
                </span>
              )}
            </>
          );
          const row = "flex min-h-14 items-center gap-3 rounded-xl border px-3 py-2";
          return (
            <li key={s.key} data-starter-step={s.key} data-done={s.done ? "1" : "0"}>
              {open ? (
                <Link
                  href={s.href}
                  className={cn(row, "border-accent/30 bg-surface shadow-xs touch-manipulation hover:bg-surface-2")}
                >
                  {body}
                </Link>
              ) : (
                <div className={cn(row, "border-transparent bg-surface/60")}>{body}</div>
              )}
            </li>
          );
        })}
      </ol>
      {canManage && (
        <Link
          href={`/haccp/importer${query}`}
          className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline"
        >
          Vous aviez un autre logiciel&nbsp;? Importer l&apos;historique
        </Link>
      )}
    </section>
  );
}
