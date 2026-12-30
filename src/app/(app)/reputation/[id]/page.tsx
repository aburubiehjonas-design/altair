import { deNom } from "@/lib/format/lieu";
import { RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { sentimentOf, sourceLabel } from "@/lib/reputation/rules";
import { reviewAssignees } from "@/lib/services/marketing/reputation-policy";
import { ReviewError } from "@/lib/services/marketing/reputation-commun";
import { getReview } from "@/lib/services/marketing/reputation-lecture";
import { canPublishReply, publicationsFor, replyHold } from "@/lib/services/marketing/avis-auto-actions";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { REVIEW_GONE } from "@/lib/google/moderation";
import { frDay } from "../ui";
import { REMOVED_BY_PERSON, cancelledReplyText } from "@/lib/reputation/reponse-annulee";
import { requestNow } from "@/lib/request-now";
import { AvisRecu } from "./avis";
import { Repondre } from "./repondre";
import { ReponseDonnee, ReponsePrevue } from "./reponse";
import { NoteInterne, Responsable, Supprimer } from "./suivi";

export const metadata: Metadata = { title: "Avis client" };

export default async function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("reviews.view");
  const { id } = await params;
  const g = await getReview(s.ctx, id).catch((e) => {
    if (e instanceof ReviewError || e instanceof PermissionDeniedError) notFound();
    throw e;
  }); // Autre établissement : comme une autre organisation (v0.412, BUG-002).
  const r = g.review;
  const manage = hasPermission(s.ctx, "reviews.manage");
  const sent = sentimentOf(r.rating);
  const people = manage ? await reviewAssignees(s.ctx, r.establishmentId) : [];
  const pub = (await publicationsFor(s.ctx, [r.id])).get(r.id) ?? null;
  /** Avis supprimé chez Google : un formulaire de réponse ne mènerait nulle part (C04-392). */
  const deleted = pub?.lastError === REVIEW_GONE;
  /** Avis lu sur une fiche reliée : la réponse relue (ou modifiée) part sur Google d'ici, sans copier-coller. */
  const canPublish = manage && (await canPublishReply(s.ctx, r));
  /** Réponse gardée dans ALTAIR seulement (saisie à la main) : on propose de la publier, pas de « modifier » une réponse en ligne. */
  const removed = pub?.status === "published" && pub.googleReplyState === "DELETED";
  const online = !!r.replyText && r.replyOrigin !== "manuel" && !removed;
  /** Déjà en route : « Publier au prochain passage » n'apporterait rien. */
  const leaving = !!pub?.nextAttemptAt && pub.nextAttemptAt.getTime() <= new Date().getTime() + 120_000;
  const rejected = pub?.status === "blocked" && pub.googleReplyState === "REJECTED";
  /** Google ne l'a pas prise et aucun nouvel essai n'est prévu : elle ne repart que si une personne la renvoie. */
  const stopped = pub?.status === "failed" && !pub.nextAttemptAt;
  const editable = !!pub && ["scheduled", "blocked", "failed"].includes(pub.status) && (!r.replyText || !!pub.replaces);
  /** Réponse déjà prête à publier : une seule carte pour la relire, pas un deuxième formulaire. */
  const ready = canPublish && editable;
  /** Réponse en train de partir : un second envoi serait refusé, le formulaire revient à la fin (C04-437). */
  const enRoute = pub?.status === "publishing";
  const sansFormulaire = ready || deleted || enRoute;
  /** Une réponse attend ou peut partir : ce qui la retient est dit avant l'appui, pas découvert le lendemain. */
  const hold = !deleted && (canPublish || editable) ? await replyHold(s.ctx) : null;
  const cancelled = manage ? cancelledReplyText(pub, r.replyText, requestNow()) : null;
  return (
    <>
      <RestaurantFiche id={r.establishmentId} />
      <PageHeader
        eyebrow={`Marketing · Google · ${g.establishmentName}`}
        title={`Avis ${deNom(r.author ?? "un client anonyme")}`}
        meta={`${sourceLabel(r.source)} · ${frDay(r.reviewedOn)}`}
      />
      {hold && (
        <div className="mb-4" data-reply-hold={hold.kind}>
          <Alert tone="warning" title={hold.text} />
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-[1fr_420px] xl:grid-rows-[auto_1fr]">
        <div className="min-w-0 space-y-6">
          <AvisRecu g={g} sent={sent} pub={pub} moi={s.ctx.userId} />
          {r.repliedAt && r.replyText && (
            <ReponseDonnee
              r={{ ...r, repliedAt: r.repliedAt, replyText: r.replyText }}
              pub={pub}
              removable={canPublish && online && !editable && !enRoute}
            />
          )}
          {editable && pub && (
            <ReponsePrevue
              r={r}
              pub={pub}
              manage={manage}
              rejected={rejected}
              stopped={stopped}
              leaving={leaving}
              held={!!hold}
            />
          )}
        </div>
        {manage && !sansFormulaire && (
          <Repondre
            g={g}
            sent={sent}
            canPublish={canPublish}
            cancelled={cancelled}
            withdrawn={pub?.lastError === REMOVED_BY_PERSON}
            online={online}
            removed={removed}
          />
        )}
        {/* Au téléphone : l'avis, puis la réponse, puis le suivi interne. */}
        {manage && (
          <div className={`min-w-0 space-y-6 ${sansFormulaire ? "xl:col-start-2 xl:row-span-2 xl:row-start-1" : ""}`}>
            <Responsable g={g} people={people} moi={s.ctx.userId} />
            <NoteInterne r={r} />
            <Supprimer id={r.id} canPublish={canPublish} />
          </div>
        )}
      </div>
    </>
  );
}
