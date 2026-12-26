import { RestaurantFiche } from "@/components/ui/lien-ici";
import { SensReponse } from "../sens-reponse";
import { ReponseVue } from "../reponse-vue";
import { versionTexte } from "@/lib/marketing/version-vue";
import { EnregistrerDabord } from "@/components/ui/enregistrer-dabord";
import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import Link from "next/link";
import {
  reviewAlertsEnabled,
  SENTIMENT_LABEL,
  replyActionLabel,
  sentimentOf,
  sourceLabel,
  themeLabel,
  themesOf,
} from "@/lib/reputation/rules";
import { reviewAssignees } from "@/lib/services/marketing/reputation-policy";
import { ReviewError, getReview } from "@/lib/services/marketing/reputation";
import { REPLY_CHANGED } from "@/lib/services/marketing/avis-auto-publication";
import { canPublishReply, publicationsFor } from "@/lib/services/marketing/avis-auto-actions";
import { cancelScheduledAction, editScheduledAction, publishNowAction, publishReplyAction } from "../google-actions";
import { splitTranslation } from "@/lib/google/moderation";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, PageHeader, Select } from "@/components/ui/primitives";
import { assignReviewAction, deleteReviewAction, noteAction, replyAction } from "../actions";
import { ReplyBox } from "../reply-box";
import { GoogleReplyBadge, frDay } from "../ui";
import { Stars } from "@/components/ui/stars";
import { cancelledReplyText } from "@/lib/reputation/reponse-annulee";
import { requestNow } from "@/lib/request-now";
import { platformOf } from "@/lib/reputation/platforms";

export const metadata: Metadata = { title: "Avis client" };
const btn =
  "inline-flex h-11 items-center justify-center rounded-btn border border-border px-3 text-sm font-semibold bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 lg:h-9";
const primary =
  "inline-flex h-11 items-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white disabled:opacity-50 lg:h-10";
const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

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
  const { original, translation } = splitTranslation(r.text);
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
  const cancelled = manage ? cancelledReplyText(pub, r.replyText, requestNow()) : null;
  return (
    <>
      <RestaurantFiche id={r.establishmentId} />
      <PageHeader
        eyebrow={`Marketing · Google · ${g.establishmentName}`}
        title={`Avis de ${r.author ?? "un client anonyme"}`}
        meta={`${sourceLabel(r.source)} · ${frDay(r.reviewedOn)}`}
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_420px] xl:grid-rows-[auto_1fr]">
        <div className="min-w-0 space-y-6">
          <Card>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Stars n={r.rating} />
              <Badge tone={sent === "negatif" ? "danger" : sent === "neutre" ? "warning" : "success"}>
                {SENTIMENT_LABEL[sent]}
              </Badge>
              {reviewAlertsEnabled() && g.ruleAction && (
                <Badge
                  tone={g.ruleAction === "alerte" ? "danger" : g.ruleAction === "transmettre" ? "warning" : "neutral"}
                >
                  Règle : {replyActionLabel(g.ruleAction)}
                </Badge>
              )}
              {g.assignee && (
                <Badge tone={g.assignee.gone ? "warning" : "info"}>
                  Transmis à {g.assignee.id === s.ctx.userId ? "vous" : g.assignee.name}
                </Badge>
              )}
              <GoogleReplyBadge origin={r.replyOrigin} pub={pub} />
              {r.url && (
                <a
                  href={r.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-accent hover:underline"
                >
                  Voir sur {sourceLabel(r.source)}
                </a>
              )}
            </div>
            <p dir="auto" className="whitespace-pre-line text-sm">
              {original ?? "Avis sans texte."}
            </p>
            {!!r.photos?.length && (
              <ul className="mt-3 flex flex-wrap gap-2" data-review-photos>
                {r.photos.map((p, i) => (
                  <li key={i}>
                    <Img
                      src={`/reputation/${r.id}/photo/${i}`}
                      alt={p.label ?? `${p.video ? "Vidéo" : "Photo"} du client ${i + 1}`}
                      width={128}
                      height={128}
                      loading="lazy"
                      className="size-28 rounded-lg border border-border bg-surface-3 object-cover text-xs sm:size-32"
                    />
                    {p.video && <span className="block text-xs text-muted">Vidéo, à voir sur Google</span>}
                  </li>
                ))}
              </ul>
            )}
            {translation && (
              <p className="mt-3 whitespace-pre-line border-l-2 border-border pl-3 text-sm text-muted" data-translation>
                <span className="block text-xs font-semibold">Traduit par Google</span>
                {translation}
              </p>
            )}
            {themesOf(r.text).length > 0 && (
              <p className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-muted" data-review-themes>
                Thèmes repérés :
                {themesOf(r.text).map((t) => (
                  <Link
                    key={t}
                    href={`/reputation?t=${t}`}
                    className="rounded-full bg-surface-3 px-2 py-1 text-xs font-semibold hover:text-accent"
                  >
                    {themeLabel(t)}
                  </Link>
                ))}
              </p>
            )}
          </Card>
          {r.repliedAt && r.replyText && (
            <Card>
              <CardTitle
                hint={
                  r.replyOrigin === "auto"
                    ? `Publiée sur Google par ALTAIR le ${stamp(r.repliedAt)}`
                    : r.replyOrigin === "google"
                      ? `Lue sur Google (réponse du ${stamp(r.repliedAt)})`
                      : `Enregistrée le ${stamp(r.repliedAt)}`
                }
              >
                Votre réponse
              </CardTitle>
              <p dir="auto" className="whitespace-pre-line text-sm">
                {r.replyText}
              </p>
              <SensReponse text={r.replyText} />
              {pub?.status === "published" && pub.googleReplyState === "PENDING" && (
                <p className="mt-2 text-xs text-muted">
                  Contrôle par Google en cours : elle peut mettre un moment à s&apos;afficher.
                </p>
              )}
              {pub?.status === "skipped" && pub.lastError === REPLY_CHANGED && (
                <div className="mt-3">
                  <Alert tone="warning" title={REPLY_CHANGED} />
                </div>
              )}
              {pub?.status === "published" && pub.lastError && (
                <div className="mt-3">
                  <Alert tone="warning" title={pub.lastError} />
                </div>
              )}
            </Card>
          )}
          {editable && pub && (
            <Card data-publication={pub.status}>
              <CardTitle
                hint={
                  rejected
                    ? pub.lastError
                    : pub.status === "blocked"
                      ? `Rien n'a été publié : ${pub.blockedWords?.length ? `mot interdit (« ${pub.blockedWords.join(" », « ")} »)` : (pub.lastError ?? "réponse bloquée").replace(/\.$/, "")}. Relisez, corrigez si besoin, puis publiez.`
                      : pub.status === "failed"
                        ? `Dernière erreur : ${(pub.lastError ?? "inconnue").replace(/\.$/, "")}. ${stopped ? "Elle ne repartira pas seule." : `Nouvel essai le ${stamp(pub.nextAttemptAt!)}.`}`
                        : `Publication prévue le ${stamp(pub.nextAttemptAt ?? pub.scheduledFor ?? new Date())} (entre 8 h et 22 h).`
                }
              >
                {rejected
                  ? "Réponse refusée par Google"
                  : stopped
                    ? "Réponse non partie sur Google"
                    : pub.replaces
                      ? "Modification prévue sur Google"
                      : "Réponse prévue sur Google"}
              </CardTitle>
              {manage ? (
                <div className="space-y-3" id="reponse-prevue">
                  <ActionForm
                    action={editScheduledAction}
                    hidden={{ id: r.id }}
                    submit={
                      pub.status === "blocked"
                        ? "J'ai relu : publier"
                        : stopped
                          ? "Renvoyer sur Google"
                          : "Enregistrer la réponse prévue"
                    }
                    buttonClass={pub.status === "blocked" || stopped ? primary : btn}
                  >
                    <ReponseVue vue={versionTexte(pub.text)} texte={pub.text} />
                    <textarea
                      name="text"
                      aria-label="Réponse prévue"
                      dir="auto"
                      defaultValue={pub.text}
                      className="min-h-48 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm"
                    />
                  </ActionForm>
                  <SensReponse text={pub.text} prepared />
                  <div className="flex flex-wrap gap-3">
                    {pub.status === "scheduled" && !leaving && (
                      <ActionForm
                        action={publishNowAction}
                        hidden={{ id: r.id, vue: versionTexte(pub.text) }}
                        submit="Publier au prochain passage"
                        buttonClass={btn}
                      >
                        <EnregistrerDabord zone="reponse-prevue" vue={versionTexte(pub.text)} texte={pub.text} />
                      </ActionForm>
                    )}
                    <ActionForm
                      action={cancelScheduledAction}
                      hidden={{ id: r.id }}
                      submit="Annuler la publication"
                      buttonClass={`${btn} text-danger`}
                      confirm="Annuler la publication ? Cette réponse ne partira pas sur Google."
                    />
                  </div>
                </div>
              ) : (
                <>
                  <p dir="auto" className="whitespace-pre-line text-sm">
                    {pub.text}
                  </p>
                  <SensReponse text={pub.text} prepared />
                </>
              )}
            </Card>
          )}
        </div>
        {manage && !ready && (
          <div className="min-w-0 space-y-6 xl:col-start-2 xl:row-span-2 xl:row-start-1">
            <Card>
              <CardTitle>{r.repliedAt ? "Modifier la réponse" : "Répondre"}</CardTitle>
              {!r.repliedAt && sent === "negatif" && (
                <div className="mb-3">
                  <Alert
                    tone="warning"
                    title="Répondez vite et avec calme : les futurs clients lisent surtout les réponses aux avis négatifs."
                  />
                </div>
              )}
              {canPublish ? (
                <>
                  <ActionForm
                    action={publishReplyAction}
                    hidden={{ id: r.id, replaces: r.replyText ?? "" }}
                    submit={
                      online ? "Remplacer sur Google" : removed ? "Publier de nouveau sur Google" : "Publier sur Google"
                    }
                    pending="Envoi…"
                    confirm={
                      online
                        ? "Remplacer votre réponse sur Google par ce texte ? Il sera visible de tous."
                        : "Publier cette réponse sur Google ? Elle sera visible de tous."
                    }
                    buttonClass={primary}
                  >
                    <ReplyBox
                      key={cancelled ?? r.replyText ?? ""}
                      name="reply"
                      initial={cancelled ?? r.replyText ?? g.draft}
                      forbiddenWords={g.forbiddenWords}
                    />
                    {(cancelled || !r.replyText) && <SensReponse text={cancelled ?? g.draft} prepared />}
                    {cancelled && (
                      <p className="text-xs font-medium" data-reponse-annulee>
                        {r.replyText
                          ? "C'est le texte de la modification annulée. Rien n'a changé sur Google."
                          : "C'est le texte de la réponse annulée. Rien n'est parti sur Google."}
                      </p>
                    )}
                    {r.replyText ? (
                      <p className="text-xs text-muted">
                        {online
                          ? "Votre texte remplace la réponse en ligne dans la minute, entre 8 h et 22 h."
                          : removed
                            ? "Votre réponse n'est plus sur Google. Publiée de nouveau, elle part dans la minute, entre 8 h et 22 h."
                            : "Réponse gardée dans ALTAIR seulement. Publiée, elle part dans la minute, entre 8 h et 22 h."}
                      </p>
                    ) : cancelled ? (
                      <p className="text-xs text-muted">Relisez-le : il part dans la minute, entre 8 h et 22 h.</p>
                    ) : (
                      <p className="text-xs text-muted" data-draft-method={g.draftMethod}>
                        Brouillon préparé selon vos{" "}
                        <Link href={`/reputation/reponses?e=${r.establishmentId}`} className="text-accent underline">
                          réponses aux avis
                        </Link>{" "}
                        ({r.rating} ★), sans IA. Relisez-le : il part dans la minute, entre 8 h et 22 h.
                      </p>
                    )}
                  </ActionForm>
                  {r.replyText && !online && !removed && (
                    <div className="mt-4 border-t border-border pt-4">
                      <ActionForm
                        action={replyAction}
                        hidden={{ id: r.id, reply: "" }}
                        submit="Effacer cette réponse d'ALTAIR"
                        buttonClass={btn}
                        confirm="Effacer cette réponse d'ALTAIR ? L'avis redevient « à répondre ». Rien ne change sur Google."
                      />
                    </div>
                  )}
                  {!r.replyText && (
                    <p className="mt-4 border-t border-border pt-4 text-xs text-muted">
                      Déjà répondu directement sur Google ? ALTAIR reprend votre réponse tout seul à la prochaine
                      lecture.
                    </p>
                  )}
                </>
              ) : (
                <ActionForm
                  action={replyAction}
                  hidden={{ id: r.id }}
                  submit={r.repliedAt ? "Enregistrer" : "J'ai publié cette réponse"}
                  buttonClass={primary}
                >
                  <ReponseVue vue={versionTexte(r.replyText)} texte={r.replyText ?? ""} />
                  <ReplyBox
                    key={cancelled ?? r.replyText ?? ""}
                    name="reply"
                    initial={cancelled ?? r.replyText ?? g.draft}
                    forbiddenWords={g.forbiddenWords}
                  />
                  {(cancelled || !r.replyText) && <SensReponse text={cancelled ?? g.draft} prepared />}
                  {r.source !== "google" && platformOf(r.source) && (
                    <a
                      href={platformOf(r.source)!.manageUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-open-platform={r.source}
                      className="inline-flex h-11 items-center justify-center rounded-btn border border-border px-3 text-sm font-semibold bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9"
                    >
                      Ouvrir {sourceLabel(r.source)}
                    </a>
                  )}
                  <p className="text-xs text-muted" data-draft-method={g.draftMethod}>
                    {cancelled
                      ? "Texte de la réponse annulée."
                      : `Brouillon préparé selon vos règles de réponses (${r.rating} ★), sans IA.`}{" "}
                    Relisez, copiez sur {sourceLabel(r.source)}, puis enregistrez. Une réponse enregistrée ici
                    n&apos;est pas publiée par ALTAIR (elle annule une publication automatique prévue).{" "}
                    <Link href={`/reputation/reponses?e=${r.establishmentId}`} className="text-accent underline">
                      Réponses aux avis
                    </Link>
                  </p>
                </ActionForm>
              )}
            </Card>
          </div>
        )}
        {/* Au téléphone : l'avis, puis la réponse, puis le suivi interne. */}
        {manage && (
          <div className={`min-w-0 space-y-6 ${ready ? "xl:col-start-2 xl:row-span-2 xl:row-start-1" : ""}`}>
            <Card data-assign>
              <CardTitle hint="Prise en charge interne : la personne choisie est prévenue dans ALTAIR.">
                Responsable de l&apos;avis
              </CardTitle>
              {g.assignee?.gone && (
                <p className="mb-3 text-sm text-warning" data-assignee-gone>
                  <span dir="auto">{g.assignee.name}</span> n&apos;a plus accès aux avis de ce restaurant : occupez-vous
                  de cet avis ou transmettez-le à quelqu&apos;un d&apos;autre.
                </p>
              )}
              <div className="flex flex-wrap items-end gap-3">
                {g.assignee?.id !== s.ctx.userId && (
                  <ActionForm
                    action={assignReviewAction}
                    hidden={{ id: r.id, to: "moi", vu: r.assignedTo ?? "" }}
                    submit="Je m'en occupe"
                    buttonClass={btn}
                  />
                )}
                {people.some((u) => u.id !== s.ctx.userId) && (
                  <ActionForm
                    action={assignReviewAction}
                    hidden={{ id: r.id, vu: r.assignedTo ?? "" }}
                    submit="Transmettre"
                    buttonClass={btn}
                    className="flex flex-wrap items-end gap-2 space-y-0"
                  >
                    <div>
                      <label htmlFor="assign-to" className="mb-1 block text-xs text-muted">
                        Transmettre à…
                      </label>
                      <Select id="assign-to" name="to" defaultValue="" required>
                        {[
                          <option key="" value="" disabled>
                            Choisir
                          </option>,
                          ...people
                            .filter((u) => u.id !== s.ctx.userId)
                            .map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.displayName}
                              </option>
                            )),
                        ]}
                      </Select>
                    </div>
                  </ActionForm>
                )}
                {g.assignee && (
                  <ActionForm
                    action={assignReviewAction}
                    hidden={{ id: r.id, to: "retirer", vu: r.assignedTo ?? "" }}
                    submit="Retirer la transmission"
                    buttonClass={btn}
                  />
                )}
              </div>
            </Card>
            <Card>
              <CardTitle hint="Note visible seulement dans ALTAIR (cause, mesure prise, client recontacté…).">
                Note interne
              </CardTitle>
              <ActionForm action={noteAction} hidden={{ id: r.id }} submit="Enregistrer la note" buttonClass={btn}>
                <ReponseVue vue={versionTexte(r.internalNote)} texte={r.internalNote ?? ""} />
                <textarea
                  id="note"
                  name="note"
                  defaultValue={r.internalNote ?? ""}
                  aria-label="Note interne"
                  className="min-h-20 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm"
                />
              </ActionForm>
            </Card>
            <Card>
              {canPublish && (
                <p className="mb-2 text-xs text-muted" data-review-report>
                  Avis faux ou injurieux ? Signalez-le d&apos;abord depuis votre{" "}
                  <a
                    href={platformOf("google")!.manageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent underline"
                  >
                    fiche Google
                  </a>
                  . Une fois retiré par Google, supprimez-le ici.
                </p>
              )}
              <ActionForm
                action={deleteReviewAction}
                hidden={{ id: r.id }}
                submit="Supprimer cet avis d'ALTAIR"
                confirm={
                  canPublish
                    ? "Supprimer cet avis d'ALTAIR ? Il reste sur Google et peut revenir ici à la prochaine lecture."
                    : "Supprimer cet avis d'ALTAIR ? (Il reste sur la plateforme.)"
                }
                buttonClass={`${btn} text-danger`}
              />
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
