import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { ButtonUse } from "@/lib/help/boutons";
import { StepText } from "@/components/help/steps";
import { buttonClass } from "@/components/ui/primitives";

/** « À quoi sert le bouton Transférer ? » : le geste, l'étape où on le touche, et quoi faire s'il est gris ou absent (tour 210). `mine` : dans Mon espace. */
export function BoutonDemande({ button, mine = false }: { button: ButtonUse; mine?: boolean }) {
  const { guide, step } = button.uses[0]!;
  const many = button.vague;
  return (
    <div data-help-button className="space-y-3 text-body leading-relaxed text-fg">
      {many ? (
        <p>
          Ce mot est sur plusieurs pages d&apos;ALTAIR. Voici des gestes où il sert. Pour le vôtre, ouvrez la page où
          vous le voyez, puis touchez l&apos;aide de cette page : le point d&apos;interrogation, en haut de l&apos;écran
          ou tout en bas.
        </p>
      ) : (
        <>
          <p>
            Il sert à ce geste : <strong className="font-semibold">{guide.title}</strong>
            {step ? `, étape ${step} sur ${guide.steps.length}.` : "."}
          </p>
          <p className="rounded-xl bg-surface-2 px-3.5 py-3">
            <StepText text={step ? guide.steps[step - 1]! : guide.tip!} />
          </p>
        </>
      )}
      <p className="text-sm text-muted">
        {button.grey
          ? "Il est gris ou ne répond pas ? Il attend quelque chose : une case vide (cherchez l'étoile rouge), une ligne à cocher ou une signature."
          : `Vous ne le voyez pas ? ${step > 1 && !many ? "Faites d'abord les étapes d'avant, o" : "O"}uvrez les parties repliées et descendez jusqu'en bas. Toujours rien : votre compte n'a peut-être pas ce droit, demandez à ${mine ? "votre responsable" : "la personne qui gère ALTAIR dans votre restaurant"}.`}
      </p>
      {!mine && !many && (
        <Link href={guide.href} className={buttonClass("secondary")} data-help-button-open>
          <span>Ouvrir « {guide.open} »</span>
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      )}
    </div>
  );
}
