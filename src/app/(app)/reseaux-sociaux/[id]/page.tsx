import { RestaurantFiche } from "@/components/ui/lien-ici";
import { versionPublication } from "@/lib/marketing/version-vue";
import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import {
  EDITABLE_STATUSES,
  SOCIAL_NETWORKS,
  LATE_APPROVAL_CONFIRM,
  SOCIAL_STATUSES,
  frLongDay,
  networkLabel,
  parisDay,
  parisTime,
  type SocialStatus,
} from "@/lib/social/rules";
import { AWAITING_ACCESS } from "@/lib/services/marketing/social-envoi";
import { SocialError } from "@/lib/services/marketing/social-commun";
import { getPost, postWarnings, sourceText } from "@/lib/services/marketing/social";
import { closedDays } from "@/lib/services/marketing/post-facts";
import { db } from "@/lib/db/pool";
import { getMetaStatus } from "@/lib/services/marketing/social-connexion";
import { postsNeedingImage } from "@/lib/services/marketing/social-images";
import { formatOf } from "@/lib/studio/rules";
import { todayParis } from "@/lib/web/scope";
import { requestNow } from "@/lib/request-now";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label, PageHeader } from "@/components/ui/primitives";
import { approvePostAction, cancelPostAction, retryPostAction, updatePostAction } from "../actions";
import { copyPostAction } from "../engagement-actions";
import { copyTargets } from "@/lib/services/marketing/social-engagement";
import { ImageRenderer } from "../image-renderer";
import { NotLinked } from "@/components/social/network-views";
import { CaptionField } from "@/components/social/caption-field";

export const metadata: Metadata = { title: "Publication" };
const small =
  "inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

type PostVideoInfo = Awaited<ReturnType<typeof getPost>>["video"];
/** Vidéo d'un reel : lisible tant qu'elle est gardée (effacée quelques jours après la parution), sinon son nom et l'explication. */
function PostVideo({ video, playable }: { video: PostVideoInfo; playable: boolean }) {
  if (!video) return <p className="text-sm text-muted">Vidéo introuvable : programmez-la de nouveau.</p>;
  const kept = video.status === "pret";
  return (
    <div className="space-y-2" data-post-video={video.status}>
      {kept && playable && (
        <video
          src={`/api/social/video/${video.token}`}
          controls
          preload="metadata"
          playsInline
          className="max-h-[60vh] w-auto max-w-full rounded-lg bg-black"
        />
      )}
      <p className="text-sm text-muted">
        {video.fileName}
        {video.seconds ? ` · ${video.seconds} s` : ""}
        {kept ? "" : " · effacée d'ALTAIR après la publication"}
      </p>
    </div>
  );
}

export default async function PostPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("marketing.view");
  const p = await getPost(s.ctx, (await params).id).catch((e) => {
    if (e instanceof SocialError || e instanceof PermissionDeniedError) notFound();
    throw e;
  });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const editable = manage && EDITABLE_STATUSES.includes(p.status as SocialStatus);
  const st = SOCIAL_STATUSES[p.status as SocialStatus] ?? { label: p.status, tone: "neutral" as const };
  const pending =
    editable && !p.hasImage ? (await postsNeedingImage(s.ctx, [p.establishmentId])).filter((x) => x.id === p.id) : [];
  const today = todayParis();
  // Heure déjà passée : validée, la publication part tout de suite (C04-192).
  const late = p.scheduledAt.getTime() < requestNow().getTime();
  const story = p.kind === "story";
  const photo = p.mediaIds.length > 0;
  // Réseaux où la publication est visible (« external » garde aussi la préparation d'un reel chez Instagram).
  const online = p.networks.filter((n) => p.external[n]);
  const missing = p.networks.filter((n) => !p.external[n]).map(networkLabel);
  // Recopier (v0.699) : publication photo, vers les autres établissements accessibles.
  const copyable = manage && p.status !== "annule" && p.kind !== "reel" && !p.visualId && p.mediaIds.length > 0;
  // Une publication à venir ne part pas tant que le compte n'est pas relié : le dire ici aussi.
  const waiting = p.status === "planifie" || p.status === "a_valider";
  const warnings = waiting ? await postWarnings(s.ctx, p) : [];
  const metaState = waiting ? (await getMetaStatus(s.ctx, p.establishmentId)).state : "connected";
  // Annoncer une fermeture ce jour-là est normal ; pour tout le reste, le dire avant que les clients se déplacent (C04-307).
  const day = parisDay(p.scheduledAt);
  const closed =
    waiting && p.source !== "fermeture"
      ? (await closedDays(s.ctx.organizationId, p.establishmentId, day, day, db)).length > 0
      : false;
  const targets = copyable ? await copyTargets(s.ctx, p.establishmentId) : [];
  return (
    <>
      <RestaurantFiche id={p.establishmentId} />
      <PageHeader
        eyebrow={`Réseaux sociaux · ${sourceText(p.source)}`}
        title={p.visual?.title ?? "Publication"}
        meta={`${frLongDay(parisDay(p.scheduledAt), today)} à ${parisTime(p.scheduledAt)} · ${p.networks.map(networkLabel).join(" + ")}`}
        actions={
          manage ? (
            <div className="flex flex-wrap gap-2">
              {p.status === "a_valider" && (
                <ActionForm
                  action={approvePostAction}
                  hidden={{ id: p.id, vue: versionPublication(p) }}
                  submit={late ? "Valider et publier maintenant" : "Valider"}
                  pending="Validation…"
                  confirm={late ? LATE_APPROVAL_CONFIRM : undefined}
                  buttonClass={small}
                  className="space-y-0"
                />
              )}
              {(p.status === "echec" || p.status === "partiel") && missing.length > 0 && (
                <ActionForm
                  action={retryPostAction}
                  hidden={{ id: p.id }}
                  submit={online.length ? `Réessayer sur ${missing.join(" et ")}` : "Nouvel essai"}
                  pending="…"
                  confirm={
                    p.lastError?.includes("peut-être déjà en ligne")
                      ? `Meta n'a pas confirmé l'envoi. Avez-vous vérifié sur ${missing.join(" et ")} que la publication n'y est pas déjà ? Sinon elle paraîtrait deux fois.`
                      : undefined
                  }
                  buttonClass={small}
                  className="space-y-0"
                />
              )}
              {editable && (
                <ActionForm
                  action={cancelPostAction}
                  hidden={{ id: p.id }}
                  submit={online.length ? `Ne pas publier sur ${missing.join(" et ")}` : "Annuler la publication"}
                  pending="…"
                  confirm={
                    online.length
                      ? `Abandonner la publication sur ${missing.join(" et ")} ? Elle reste en ligne sur ${online.map(networkLabel).join(" et ")}.`
                      : "Annuler cette publication ?"
                  }
                  buttonClass={`${small} text-danger`}
                  className="space-y-0"
                />
              )}
            </div>
          ) : undefined
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <Badge tone={st.tone}>{st.label}</Badge>
        {p.status === "planifie" && p.lastError === AWAITING_ACCESS && <Badge>en attente d&apos;accès Meta</Badge>}
      </div>
      <NotLinked network={p.networks[0] === "facebook" ? "facebook" : "instagram"} state={metaState} />
      {p.lastError && (
        <div className="mb-4">
          <Alert tone={p.status === "planifie" ? "warning" : "danger"} title={p.lastError} />
        </div>
      )}
      {warnings.length > 0 && (
        <div className="mb-4" data-post-warnings>
          <Alert tone="warning" title="À relire avant parution">
            {warnings.join(" ")}
          </Alert>
        </div>
      )}
      {closed && (
        <div className="mb-4" data-post-closed>
          <Alert tone="warning" title="Le restaurant est noté fermé ce jour-là.">
            Vérifiez que la publication n&apos;invite pas à venir ce jour-là, ou changez sa date.
          </Alert>
        </div>
      )}
      {manage && <ImageRenderer items={pending} />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle hint={p.imageFormat ? `${formatOf(p.imageFormat).label}, dessinée par ALTAIR` : undefined}>
            {p.kind === "reel"
              ? "Vidéo"
              : photo
                ? p.mediaIds.length > 1
                  ? `Photos (${p.mediaIds.length})`
                  : "Photo"
                : "Image"}
          </CardTitle>
          {p.kind === "reel" ? (
            <PostVideo video={p.video} playable={["planifie", "publie", "partiel"].includes(p.status)} />
          ) : photo ? (
            <div
              className={p.mediaIds.length > 1 ? "grid grid-cols-2 gap-2 sm:grid-cols-3" : undefined}
              data-post-photos={p.mediaIds.length}
            >
              {p.mediaIds.map((id, i) => (
                <Img
                  key={id}
                  src={`/media/${id}${p.mediaIds.length > 1 ? "?vignette=1" : ""}`}
                  alt={p.mediaIds.length > 1 ? `Photo ${i + 1} du carrousel` : "Photo de la publication"}
                  loading="lazy"
                  className={
                    p.mediaIds.length > 1
                      ? "aspect-square w-full rounded-lg object-cover"
                      : `max-h-[60vh] w-auto max-w-full rounded-lg object-contain`
                  }
                />
              ))}
            </div>
          ) : p.hasImage ? (
            <Img
              src={`/reseaux-sociaux/image/${p.id}?v=${p.updatedAt.getTime()}`}
              alt={`Image de la publication ${p.visual?.title ?? ""}`}
              className="max-h-[60vh] w-auto rounded-lg"
              data-post-image
            />
          ) : (
            <p className="text-sm text-muted">
              Image pas encore préparée : elle se dessine automatiquement à l&apos;ouverture de cette page ou du
              calendrier par une personne qui peut modifier.
            </p>
          )}
          {p.publishedAt && (
            <div className="mt-3 space-y-1 text-sm">
              <p>Publiée le {stamp(p.publishedAt)}.</p>
              {online.map((n) => (
                <p key={n}>
                  {networkLabel(n)} :{" "}
                  {p.external[n]?.retiree ? (
                    <span className="text-warning" data-post-retiree={n}>
                      plus visible au relevé du {stamp(new Date(p.external[n]!.retiree!))} : retirée sur le réseau, ou
                      compte relié changé depuis.
                    </span>
                  ) : p.external[n]?.permalink ? (
                    <a
                      href={p.external[n]!.permalink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent underline underline-offset-2"
                    >
                      voir la publication
                    </a>
                  ) : (
                    "publiée"
                  )}
                </p>
              ))}
            </div>
          )}
        </Card>
        <Card>
          <CardTitle hint={story ? "Une story se publie sans légende." : undefined}>
            {story ? "Réseaux et heure" : "Légende, réseaux et heure"}
          </CardTitle>
          {editable ? (
            <ActionForm
              action={updatePostAction}
              hidden={{ id: p.id, vue: versionPublication(p) }}
              submit="Enregistrer"
            >
              <fieldset>
                <legend className="mb-1.5 text-meta font-medium text-fg">Réseaux</legend>
                <div className="flex flex-wrap gap-4">
                  {SOCIAL_NETWORKS.map((n) => (
                    <label key={n.code} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="networks"
                        value={n.code}
                        defaultChecked={p.networks.includes(n.code)}
                        className="h-5 w-5"
                      />
                      {n.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div>
                <Label htmlFor="scheduledAt" required>
                  Date et heure (heure de Paris)
                </Label>
                <Input
                  id="scheduledAt"
                  name="scheduledAt"
                  type="datetime-local"
                  required
                  defaultValue={`${parisDay(p.scheduledAt)}T${parisTime(p.scheduledAt)}`}
                />
              </div>
              {story ? (
                <input type="hidden" name="caption" value={p.caption} />
              ) : (
                <CaptionField defaultValue={p.caption} tall />
              )}
            </ActionForm>
          ) : (
            <p className="whitespace-pre-wrap text-sm">
              {p.caption || <span className="text-muted">Sans légende.</span>}
            </p>
          )}
        </Card>
      </div>
      {targets.length > 0 && (
        <Card className="mt-4" data-copy-post>
          <CardTitle hint="une copie à valider par établissement">Recopier vers d&apos;autres établissements</CardTitle>
          <ActionForm action={copyPostAction} hidden={{ postId: p.id }} submit="Recopier" pending="Copie…">
            <fieldset className="grid gap-2">
              <legend className="mb-1.5 text-sm text-muted">
                Le nom et le quartier sont remplacés par ceux de chaque établissement. Photos partagées seulement.
              </legend>
              {targets.map((t) => (
                <label key={t.id} className="flex min-h-11 items-center gap-3 text-sm lg:min-h-0">
                  <input type="checkbox" name="establishmentId" value={t.id} className="h-5 w-5 shrink-0" />
                  {t.name}
                </label>
              ))}
            </fieldset>
          </ActionForm>
        </Card>
      )}
    </>
  );
}
