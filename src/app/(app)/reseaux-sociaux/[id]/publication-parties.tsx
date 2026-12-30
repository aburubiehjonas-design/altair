/** Parties de la page d'une publication Instagram ou Facebook. */
import { facebookTexte } from "@/lib/social/en-ligne";
import { versionPublication, versionTexte } from "@/lib/marketing/version-vue";
import { PhotoOuMot } from "@/components/social/photo-ou-mot";
import { SOCIAL_NETWORKS, LATE_APPROVAL_CONFIRM, networkLabel, parisDay, parisTime } from "@/lib/social/rules";
import { getPost } from "@/lib/services/marketing/social";
import { formatOf } from "@/lib/studio/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import {
  approvePostAction,
  cancelPostAction,
  correctFacebookAction,
  removeFacebookAction,
  restorePostAction,
  retryPostAction,
  updatePostAction,
} from "../actions";
import { copyPostAction } from "../engagement-actions";
import { remettable } from "@/lib/services/marketing/social-remettre";
import { copyTargets } from "@/lib/services/marketing/social-engagement";
import { EnregistrerDabord } from "@/components/ui/enregistrer-dabord";
import { CaptionField } from "@/components/social/caption-field";

type Post = Awaited<ReturnType<typeof getPost>>;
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

export function Gestes({
  p,
  editable,
  late,
  online,
  missing,
}: {
  p: Post;
  editable: boolean;
  late: boolean;
  online: Post["networks"];
  missing: string[];
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {remettable(p) && (
        <ActionForm
          action={restorePostAction}
          hidden={{ id: p.id }}
          submit="Remettre"
          pending="…"
          buttonClass={small}
          className="space-y-0"
        />
      )}
      {p.status === "a_valider" && (
        <ActionForm
          action={approvePostAction}
          hidden={{ id: p.id, vue: versionPublication(p) }}
          submit={late ? "Valider et publier maintenant" : "Valider"}
          pending="Validation…"
          confirm={late ? LATE_APPROVAL_CONFIRM : undefined}
          buttonClass={small}
          className="space-y-0"
        >
          <EnregistrerDabord zone="modifier-publication" vue={versionPublication(p)} />
        </ActionForm>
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
        >
          <EnregistrerDabord zone="modifier-publication" vue={versionPublication(p)} />
        </ActionForm>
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
  );
}

export function Avertissements({ p, warnings, closed }: { p: Post; warnings: string[]; closed: string | null }) {
  return (
    <>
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
          <Alert tone="warning" title={`Le restaurant est noté fermé ${closed}.`}>
            Vérifiez que la publication n&apos;invite pas à venir {closed}, ou changez sa date.
          </Alert>
        </div>
      )}
    </>
  );
}

export function Visuel({ p, online }: { p: Post; online: Post["networks"] }) {
  const photo = p.mediaIds.length > 0;
  return (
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
      <Media p={p} />
      {p.publishedAt && <Parution p={p} le={p.publishedAt} online={online} />}
    </Card>
  );
}

function Media({ p }: { p: Post }) {
  const photo = p.mediaIds.length > 0;
  return p.kind === "reel" ? (
    <PostVideo video={p.video} playable={["planifie", "publie", "partiel"].includes(p.status)} />
  ) : photo ? (
    <div
      className={p.mediaIds.length > 1 ? "grid grid-cols-2 gap-2 sm:grid-cols-3" : undefined}
      data-post-photos={p.mediaIds.length}
    >
      {p.mediaIds.map((id, i) => (
        <PhotoOuMot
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
    <PhotoOuMot
      src={`/reseaux-sociaux/image/${p.id}?v=${p.updatedAt.getTime()}`}
      alt={`Image de la publication ${p.visual?.title ?? ""}`}
      className="max-h-[60vh] w-auto rounded-lg"
      data-post-image
    />
  ) : (
    <p className="text-sm text-muted">
      Image pas encore préparée : elle se dessine automatiquement à l&apos;ouverture de cette page ou du calendrier par
      une personne qui peut modifier.
    </p>
  );
}

/** Date de parution et lien vers chaque réseau. */
function Parution({ p, le, online }: { p: Post; le: Date; online: Post["networks"] }) {
  return (
    <div className="mt-3 space-y-1 text-sm">
      <p>Publiée le {stamp(le)}.</p>
      {online.map((n) => (
        <p key={n}>
          {networkLabel(n)} :{" "}
          {p.external[n]?.parAltair && p.external[n]?.retiree ? (
            <span data-post-retiree={n}>retirée depuis ALTAIR le {stamp(new Date(p.external[n]!.retiree!))}.</span>
          ) : p.external[n]?.retiree ? (
            <span className="text-warning" data-post-retiree={n}>
              plus visible au relevé du {stamp(new Date(p.external[n]!.retiree!))} : retirée sur le réseau, ou compte
              relié changé depuis.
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
  );
}

export function Reglages({ p, editable }: { p: Post; editable: boolean }) {
  const story = p.kind === "story";
  return (
    <Card id="modifier-publication">
      <CardTitle hint={story ? "Une story se publie sans légende." : undefined}>
        {!editable ? "Légende" : story ? "Réseaux et heure" : "Légende, réseaux et heure"}
      </CardTitle>
      {editable ? (
        <ActionForm action={updatePostAction} hidden={{ id: p.id, vue: versionPublication(p) }} submit="Enregistrer">
          {p.status === "echec" && (
            <p className="text-sm text-muted" data-post-again>
              Enregistrée, elle repart : à sa date si elle est à venir, sinon dans les minutes qui viennent.
            </p>
          )}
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
        <p className="whitespace-pre-wrap text-sm">{p.caption || <span className="text-muted">Sans légende.</span>}</p>
      )}
    </Card>
  );
}

/** Faute vue après la parution : corriger le texte Facebook ou retirer la publication, sans quitter ALTAIR. */
export function EnLigneFacebook({ p }: { p: Post }) {
  const text = facebookTexte(p);
  const onInstagram = !!p.external.instagram && !p.external.instagram.retiree;
  return (
    <Card data-facebook-en-ligne>
      <CardTitle>Corriger sur Facebook</CardTitle>
      <ActionForm
        action={correctFacebookAction}
        hidden={{ id: p.id, vue: versionTexte(text) }}
        submit="Corriger sur Facebook"
        pending="Envoi à Facebook…"
      >
        <div>
          <Label htmlFor="texte-facebook">Texte visible sur Facebook</Label>
          <textarea
            key={text}
            id="texte-facebook"
            name="text"
            dir="auto"
            required
            defaultValue={text}
            className="min-h-32 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm field-sizing-content"
          />
        </div>
      </ActionForm>
      {onInstagram && (
        <p className="mt-3 text-xs text-muted">
          Instagram ne change pas : corrigez ou supprimez-la là-bas depuis l&apos;application Instagram.
        </p>
      )}
      <div className="mt-4 border-t border-border pt-4">
        <ActionForm
          action={removeFacebookAction}
          hidden={{ id: p.id }}
          submit="Retirer de Facebook"
          pending="Envoi à Facebook…"
          buttonClass={`${small} text-danger`}
          confirm={`Retirer cette publication de Facebook ? Ses réactions et commentaires disparaissent avec elle, sans retour possible.${onInstagram ? " Elle reste sur Instagram." : ""}`}
        />
      </div>
    </Card>
  );
}

export function Recopie({ id, targets }: { id: string; targets: Awaited<ReturnType<typeof copyTargets>> }) {
  return (
    <Card className="mt-4" data-copy-post>
      <CardTitle hint="une copie à valider par établissement">Recopier vers d&apos;autres établissements</CardTitle>
      <ActionForm action={copyPostAction} hidden={{ postId: id }} submit="Recopier" pending="Copie…">
        <fieldset className="grid gap-2">
          <legend className="mb-1.5 text-sm text-muted">
            Le nom et le quartier sont remplacés par ceux de chaque établissement. Les photos rejoignent «&nbsp;Mes
            photos&nbsp;» de tous vos restaurants.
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
  );
}
