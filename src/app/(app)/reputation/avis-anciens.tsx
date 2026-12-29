/** Page Avis : anciens avis Google sans réponse. */
import Link from "next/link";
import { oldReviewsState } from "@/lib/services/marketing/avis-auto-anciens";
import { Card } from "@/components/ui/primitives";
import { ArretEnvoi } from "./arret-envoi";

export function AnciensAvis({
  old,
  estId,
  queued,
}: {
  old: Awaited<ReturnType<typeof oldReviewsState>>;
  estId: string;
  /** Réponses de l'envoi groupé encore en file. */
  queued: number;
}) {
  return (
    <Card className="mb-4" data-old-reviews>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 grow basis-60">
          <p className="text-sm font-semibold">
            {old.unanswered > 0
              ? `${old.unanswered} ancien${old.unanswered > 1 ? "s" : ""} avis Google sans réponse`
              : "Anciens avis : réponses en cours d'envoi"}
          </p>
          <p className="text-xs text-muted">
            {old.pending > 0
              ? `${old.pending} réponse${old.pending > 1 ? "s" : ""} en cours d'envoi (40 par minute, de 8 h à 22 h)${old.published ? `, ${old.published} publiée${old.published > 1 ? "s" : ""}` : ""}. `
              : old.published
                ? `${old.published} déjà publiée${old.published > 1 ? "s" : ""}. `
                : ""}
            {old.unanswered > 0 && (
              <>
                Chaque avis reçoit votre réponse de sa note (
                <Link href={`/reputation/reponses?c=${estId}`} className="text-accent underline">
                  Réponses aux avis
                </Link>
                ).
              </>
            )}
          </p>
        </div>
        {old.unanswered > 0 && (
          <Link
            href={`/reputation/anciens-avis?c=${estId}`}
            className="inline-flex h-11 items-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white lg:h-10"
          >
            Voir les réponses avant d&apos;envoyer
          </Link>
        )}
      </div>
      {queued > 0 && <ArretEnvoi estId={estId} quoi="anciens" n={queued} />}
    </Card>
  );
}
