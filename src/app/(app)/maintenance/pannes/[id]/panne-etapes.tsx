/** Fiche d'une panne : où en est la réparation. */
import { ISSUE_STAGES } from "@/lib/maintenance/rules";

import { Check } from "lucide-react";

const NONE: ReadonlySet<string> = new Set();

/** Avancement de la panne : une seule barre au téléphone avec l'étape en toutes lettres, chaque étape nommée au-delà. */
export function Stages({
  stage,
  closed,
  skipped = NONE,
  stages = ISSUE_STAGES,
}: {
  stage: string;
  closed: boolean;
  skipped?: ReadonlySet<string>;
  stages?: readonly { code: string; label: string }[];
}) {
  const at = stages.findIndex((x) => x.code === stage);
  const next = closed ? undefined : stages.slice(at + 1).find((x) => !skipped.has(x.code));
  return (
    <div className="mb-6" data-stage={stage}>
      <p className="mb-2 text-sm sm:hidden" aria-hidden>
        <span className="font-semibold text-fg">{stages[at]?.label}</span>
        <span className="text-muted">
          {" "}
          {/* « étape 4 sur 5 » laissait croire qu'il restait quelque chose à faire (C06-255). */}·{" "}
          {closed ? "terminé" : `étape ${at + 1} sur ${stages.length}`}
          {next && `, ensuite : ${next.label.toLowerCase()}`}
        </span>
      </p>
      <ol className="grid auto-cols-fr grid-flow-col gap-1.5 sm:gap-2" aria-label="Étapes de la panne">
        {stages.map((st, i) => {
          // Close sans facture : cette étape n'aura pas lieu, elle n'attend plus rien.
          const no = (i < at && skipped.has(st.code)) || (closed && i > at),
            done = !no && (i < at || (i === at && closed)),
            now = i === at && !closed;
          return (
            <li key={st.code} aria-current={i === at ? "step" : undefined} data-skipped={no || undefined}>
              <span
                aria-hidden
                className={`block h-1.5 rounded-full ${done ? "bg-success" : now ? "bg-accent" : "bg-border"}`}
              />
              <span
                className={`mt-2 flex items-center gap-1 text-xs max-sm:sr-only ${now ? "font-semibold text-fg" : done ? "font-medium text-success" : "text-muted"}`}
              >
                {done && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />}
                {st.label}
                {no && " : non"}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
