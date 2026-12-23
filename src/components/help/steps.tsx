import { Lightbulb } from "lucide-react";
import type { GlossaryTerm, HelpGuide } from "@/lib/help/types";

/** « Enregistrer » dans une étape devient une pastille qui ressemble au bouton à chercher sur l'écran. */
export function StepText({ text }: { text: string }) {
  return text.split(/(«\s*[^»]+?\s*»)/).map((part, i) =>
    part.startsWith("«") ? (
      <strong
        key={i}
        className="rounded-md border border-border bg-surface-2 px-1.5 py-0.5 font-semibold text-fg [box-decoration-break:clone]"
      >
        {part.slice(1, -1).trim()}
      </strong>
    ) : (
      part
    ),
  );
}

/** Étapes numérotées d'un guide, puis son conseil. Même rendu dans la page Aide et dans l'aide de chaque écran. */
export function GuideSteps({ guide }: { guide: Pick<HelpGuide, "steps" | "tip"> }) {
  return (
    <div data-guide-steps>
      <ol className="space-y-3">
        {guide.steps.map((s, i) => (
          <li key={s} className="flex gap-3">
            <span
              aria-hidden
              className="num mt-px grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent text-meta font-bold text-white"
            >
              {i + 1}
            </span>
            <p className="min-w-0 pt-0.5 text-body leading-relaxed text-fg">
              <StepText text={s} />
            </p>
          </li>
        ))}
      </ol>
      {guide.tip && (
        <p className="mt-4 flex gap-2.5 rounded-xl bg-accent-soft px-3.5 py-3 text-sm leading-relaxed text-fg">
          <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
          <span className="min-w-0">
            <StepText text={guide.tip} />
          </span>
        </p>
      )}
    </div>
  );
}

/** Un mot du lexique : sa définition, puis le calcul exact d'ALTAIR. */
export function TermText({ term }: { term: Pick<GlossaryTerm, "text" | "formula"> }) {
  return (
    <>
      <p className="text-sm leading-relaxed text-fg">{term.text}</p>
      {term.formula && (
        <p className="mt-1.5 text-sm leading-relaxed text-muted">
          <span className="font-semibold">Calcul :</span> {term.formula}
        </p>
      )}
    </>
  );
}
