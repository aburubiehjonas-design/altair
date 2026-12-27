import { RestaurantFiche } from "@/components/ui/lien-ici";
import { EnregistrerDabord } from "@/components/ui/enregistrer-dabord";
import { versionActualite } from "@/lib/marketing/version-vue";
import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { alerteDatePassee } from "@/lib/social/date-passee";
import { frLongDay } from "@/lib/social/rules";
import {
  CTA_LABELS,
  EDITABLE,
  REPRISES,
  TOPIC_LABELS,
  factLines,
  sourceLabel,
  statusInfo,
  type GooglePostStatus,
  type PostFacts,
} from "@/lib/google-posts/rules";
import { GooglePostError } from "@/lib/services/marketing/google-posts-commun";
import { accessState, publishReadiness } from "@/lib/services/marketing/google-posts-reglages";
import { getGooglePost } from "@/lib/services/marketing/google-posts";
import { postStateLabel } from "@/lib/google/moderation";
import { db } from "@/lib/db/pool";
import { closedDays } from "@/lib/services/marketing/post-facts";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import {
  approveGooglePostAction,
  cancelGooglePostAction,
  publishGooglePostNowAction,
  regenerateGooglePostAction,
  removeFromGoogleAction,
  retryGooglePostAction,
  updateGooglePostAction,
} from "../../actualites-actions";
import { PostFields } from "../post-fields";

export const metadata: Metadata = { title: "Actualité Google" };
export const dynamic = "force-dynamic";
const small =
  "inline-flex h-11 items-center justify-center rounded-btn border border-border px-3 text-sm font-semibold bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 lg:h-9";
const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const frDay = (iso: string) => iso.split("-").reverse().join("/");

export default async function GooglePostPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reviews.view");
  const sp = await searchParams;
  const p = await getGooglePost(s.ctx, (await params).id).catch((e) => {
    if (e instanceof GooglePostError || e instanceof PermissionDeniedError) notFound();
    throw e;
  }); // v0.412, BUG-002
  const manage = hasPermission(s.ctx, "reviews.manage");
  const editable = manage && EDITABLE.includes(p.status as GooglePostStatus);
  const st = statusInfo(p.status);
  const ready = publishReadiness(await accessState(s.ctx.organizationId, p.establishmentId));
  const today = todayParis();
  const past = EDITABLE.includes(p.status as GooglePostStatus) ? alerteDatePassee(p.summary, p.day, today) : null;
  // Annoncer une fermeture ce jour-là est normal ; pour tout le reste, le dire avant que les clients se déplacent (C04-342).
  const closed =
    EDITABLE.includes(p.status as GooglePostStatus) && p.source !== "horaires"
      ? (await closedDays(s.ctx.organizationId, p.establishmentId, p.day, p.day, db)).length > 0
      : false;
  const facts = p.facts as PostFacts | null;
  const info = { name: p.establishmentName, city: null, today };
  return (
    <>
      <RestaurantFiche id={p.establishmentId} />
      <PageHeader
        eyebrow={`Actualités Google · ${p.establishmentName} · ${sourceLabel(p.source)}`}
        title={`Actualité du ${frLongDay(p.day, today)} à ${p.time}`}
        meta={`${TOPIC_LABELS[p.topicType as "STANDARD"] ?? p.topicType}${p.ctaType ? ` · bouton « ${CTA_LABELS[p.ctaType as "BOOK"] ?? p.ctaType} »` : ""}`}
        actions={
          manage ? (
            <div className="flex flex-wrap gap-2">
              {p.status === "brouillon" && (
                <ActionForm
                  action={approveGooglePostAction}
                  hidden={{ id: p.id, vue: versionActualite(p) }}
                  submit="Valider"
                  pending="Validation…"
                  buttonClass={small}
                  className="space-y-0"
                >
                  <EnregistrerDabord zone="modifier-actualite" vue={versionActualite(p)} />
                </ActionForm>
              )}
              {(p.status === "brouillon" || p.status === "planifie") &&
                (ready.ready ? (
                  <ActionForm
                    action={publishGooglePostNowAction}
                    hidden={{ id: p.id, vue: versionActualite(p) }}
                    submit="Publier maintenant"
                    pending="…"
                    buttonClass={small}
                    className="space-y-0"
                  >
                    <EnregistrerDabord zone="modifier-actualite" vue={versionActualite(p)} />
                  </ActionForm>
                ) : (
                  <button type="button" disabled className={small} title={ready.text} data-disabled-reason={ready.code}>
                    Publier maintenant
                  </button>
                ))}
              {(p.status === "brouillon" || p.status === "bloque") && p.source !== "manuel" && (
                <ActionForm
                  action={regenerateGooglePostAction}
                  hidden={{ id: p.id, vue: versionActualite(p) }}
                  confirm="Proposer un autre texte ? Celui qui est affiché sera remplacé, avec vos corrections."
                  submit="Régénérer le texte"
                  pending="Rédaction…"
                  buttonClass={small}
                  className="space-y-0"
                />
              )}
              {p.status === "echec" && (
                <ActionForm
                  action={retryGooglePostAction}
                  hidden={{ id: p.id }}
                  submit="Nouvel essai"
                  pending="…"
                  buttonClass={small}
                  className="space-y-0"
                >
                  <EnregistrerDabord zone="modifier-actualite" vue={versionActualite(p)} />
                </ActionForm>
              )}
              {editable && (
                <ActionForm
                  action={cancelGooglePostAction}
                  hidden={{ id: p.id }}
                  submit="Annuler l'actualité"
                  pending="…"
                  confirm="Annuler cette actualité ? Rien ne sera publié."
                  buttonClass={`${small} text-danger`}
                  className="space-y-0"
                />
              )}
              {REPRISES.includes(p.status as GooglePostStatus) && (
                <Link
                  href={`/reputation/actualites/nouvelle?e=${p.establishmentId}&depuis=${p.id}`}
                  className={small}
                  data-gpost-reprendre
                >
                  Reprendre ce texte
                </Link>
              )}
              {p.status === "publie" &&
                p.googleName &&
                (ready.ready ? (
                  <ActionForm
                    action={removeFromGoogleAction}
                    hidden={{ id: p.id }}
                    submit="Retirer de Google"
                    pending="…"
                    confirm="Retirer cette actualité de votre fiche Google ? Vos clients ne la verront plus."
                    buttonClass={`${small} text-danger`}
                    className="space-y-0"
                  />
                ) : (
                  <button type="button" disabled className={small} title={ready.text}>
                    Retirer de Google
                  </button>
                ))}
            </div>
          ) : undefined
        }
      />
      {sp.ok === "1" && p.status === "planifie" && (
        <div className="mb-4">
          <Alert tone="success" title="Actualité enregistrée et planifiée." />
        </div>
      )}
      {closed && (
        <div className="mb-4" data-gpost-closed>
          <Alert tone="warning" title="Le restaurant est noté fermé ce jour-là.">
            Vérifiez que l&apos;actualité n&apos;invite pas à venir ce jour-là, ou changez sa date.
          </Alert>
        </div>
      )}
      <div className="mb-4 flex flex-wrap gap-2">
        <Badge tone={st.tone}>{st.label}</Badge>
        {p.generator === "ia" && <Badge tone="accent">Proposée par l&apos;IA</Badge>}
        {p.generator === "modele" && <Badge>Modèle ALTAIR (sans IA)</Badge>}
        {p.generator === "humain" && <Badge>Écrite à la main</Badge>}
      </div>
      {!ready.ready && (
        <div className="mb-4">
          <Alert tone={ready.code === "demo" ? "demo" : "warning"} title={ready.text}>
            {ready.href && (
              <Link href={ready.href} className="underline">
                Voir
              </Link>
            )}
          </Alert>
        </div>
      )}
      {p.lastError && (
        <div className="mb-4">
          <Alert
            tone={
              p.status === "planifie" || p.status === "brouillon"
                ? "warning"
                : p.status === "annule" || p.status === "expire"
                  ? "info"
                  : "danger"
            }
            title={p.lastError}
          />
        </div>
      )}
      {past && (
        <div className="mb-4" data-gpost-past>
          <Alert tone="warning" title={past}>
            {editable ? "Corrigez le texte ou la date avant l'envoi. Rien n'est bloqué." : null}
          </Alert>
        </div>
      )}
      {p.blockedWords?.length ? (
        <div className="mb-4">
          <Alert tone="danger" title={`Mot interdit : « ${p.blockedWords.join(" », « ")} ». Corrigez le texte.`} />
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card id="modifier-actualite">
          <CardTitle>{editable ? "Modifier" : "Contenu"}</CardTitle>
          {editable ? (
            <ActionForm
              action={updateGooglePostAction}
              hidden={{ id: p.id, vue: versionActualite(p) }}
              submit="Enregistrer"
            >
              {/* Texte régénéré : le champ le reprend, sinon « Enregistrer » remettait l'ancien. */}
              <PostFields key={versionActualite(p)} v={{ ...p, scheduledFor: `${p.day}T${p.time}` }} />
            </ActionForm>
          ) : (
            <p className="whitespace-pre-wrap text-sm" data-gpost-summary>
              {p.summary}
            </p>
          )}
        </Card>
        <div className="space-y-4">
          <Card data-gpost-preview>
            <CardTitle hint="Aperçu indicatif : l'affichage exact dépend de Google.">Aperçu</CardTitle>
            {p.hasImage ? (
              <Img
                src={`/reputation/actualites/image/${p.id}?v=${p.updatedAt.getTime()}`}
                alt="Image de l'actualité"
                className="mb-2 max-h-72 w-auto rounded-xl"
              />
            ) : (
              <p className="mb-2 text-xs text-muted">Sans image.</p>
            )}
            {p.eventTitle && <p className="text-sm font-semibold">{p.eventTitle}</p>}
            {p.eventStartDate && (
              <p className="text-xs text-muted">
                Du {frDay(p.eventStartDate)}
                {p.eventStartTime ? ` ${p.eventStartTime}` : ""} au {p.eventEndDate ? frDay(p.eventEndDate) : ""}
                {p.eventEndTime ? ` ${p.eventEndTime}` : ""}
              </p>
            )}
            <p className="whitespace-pre-wrap text-sm">{p.summary}</p>
            {p.offerCoupon && (
              <p className="mt-1 text-xs">
                Code : <strong>{p.offerCoupon}</strong>
              </p>
            )}
            {p.ctaType && (
              <p className="mt-2">
                <span className="inline-flex rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent">
                  {CTA_LABELS[p.ctaType as "BOOK"] ?? p.ctaType}
                </span>
              </p>
            )}
            {p.publishedAt && (
              <p className="mt-3 text-xs">
                Publiée le {stamp(p.publishedAt)}
                {postStateLabel(p.googleState) ? ` (${postStateLabel(p.googleState)})` : ""}.
                {p.searchUrl && (
                  <>
                    {" "}
                    <a href={p.searchUrl} target="_blank" rel="noopener noreferrer" className="text-accent underline">
                      Voir sur Google
                    </a>
                  </>
                )}
              </p>
            )}
            {p.status === "publie" && !p.googleName && (
              <p className="mt-3 text-xs text-muted">Exemple de démonstration : rien n&apos;a été envoyé à Google.</p>
            )}
          </Card>
          {(p.rationale || facts) && (
            <Card data-gpost-why>
              <CardTitle>Pourquoi cette actualité</CardTitle>
              {p.rationale && <p className="text-sm">{p.rationale}</p>}
              {facts && (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">
                  {factLines(facts, info).map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
