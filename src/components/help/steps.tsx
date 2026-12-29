import { Lightbulb } from "lucide-react";
import type { GlossaryTerm, HelpGuide } from "@/lib/help/types";
import { insecable } from "@/lib/format/espaces";

/** « Enregistrer » dans une étape devient une pastille qui ressemble au bouton à chercher sur l'écran. */
export function StepText({ text }: { text: string }) {
  return text.split(/(«[^»]+»)/).map((part, i) =>
    part.startsWith("«") ? (
      <strong key={i} className="rounded-md border border-border bg-surface-2 px-1.5 py-0.5 font-semibold text-fg">
        {part.slice(1, -1).trim()}
      </strong>
    ) : (
      insecable(part)
    ),
  );
}

/**
 * Étapes numérotées d'un guide, puis son conseil. Même rendu dans la page Aide et dans l'aide de chaque écran.
 * Tour 94 : le numéro n'était qu'une pastille dessinée. Une liste sans puce n'est plus annoncée comme une liste sur
 * iPhone, d'où le rôle écrit, et « Étape 2 sur 4 » se lit à voix haute.
 */
export function GuideSteps({ guide }: { guide: Pick<HelpGuide, "steps" | "tip"> }) {
  return (
    <div data-guide-steps>
      <ol role="list" className="space-y-3">
        {guide.steps.map((s, i) => (
          <li key={s} className="flex gap-3">
            <span
              aria-hidden
              className="num mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent text-meta font-bold text-white"
            >
              {i + 1}
            </span>
            <p className="min-w-0 pt-0.5 text-body leading-relaxed text-fg">
              <span className="sr-only">{`Étape ${i + 1} sur ${guide.steps.length} : `}</span>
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
      <p className="text-sm leading-relaxed text-fg">{insecable(term.text)}</p>
      {term.formula && (
        <p className="mt-1.5 text-sm leading-relaxed text-muted">
          <span className="font-semibold">Calcul :</span> {insecable(term.formula)}
        </p>
      )}
    </>
  );
}
