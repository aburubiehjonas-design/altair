"use client";
import { Alert } from "@/components/ui/primitives";
import { usePublicationXhs, type PublicationXhs } from "./publish-steps-etat";
import { EtapeXhs, FinXhs, etapesXhs } from "./publish-steps-parties";

/**
 * Publier (v0.791) : trois gestes au téléphone (partager les photos, coller le texte, coller le titre), avec le site
 * officiel à l'ordinateur. ALTAIR n'envoie rien à Xiaohongshu : tout passe par la personne, son partage et son presse-papiers.
 */
export function XhsPublishSteps(p: PublicationXhs) {
  const { canSchedule, confirmOnly } = p;
  const e = usePublicationXhs(p);
  const { msg } = e;
  return (
    <div data-xhs-publish>
      {!confirmOnly && (
        <ol className="divide-y divide-border">
          {etapesXhs(e, p).map((s, i) => (
            <EtapeXhs key={s.k} s={s} i={i} fait={!!e.did[s.k]} />
          ))}
        </ol>
      )}
      <div aria-live="polite">{msg && <Alert tone={msg.ok ? "success" : "warning"} title={msg.text} />}</div>
      <FinXhs e={e} confirmOnly={confirmOnly} canSchedule={canSchedule} />
      {!confirmOnly && canSchedule && (
        <p className="mt-3 text-sm text-muted">
          « Programmé là-bas » : si le site officiel vous a laissé choisir la date, il la publiera seul et ALTAIR ne
          sonnera pas.
        </p>
      )}
    </div>
  );
}
