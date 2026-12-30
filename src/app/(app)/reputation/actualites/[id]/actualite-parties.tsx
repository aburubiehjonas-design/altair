/** Parties de la page d'une actualité Google. */
import { requestNow } from "@/lib/request-now";
import { EnregistrerDabord } from "@/components/ui/enregistrer-dabord";
import { versionActualite, versionTexte } from "@/lib/marketing/version-vue";
import { PhotoOuMot } from "@/components/social/photo-ou-mot";
import Link from "next/link";
import {
  CTA_LABELS,
  LATE_NEWS_CONFIRM,
  REPRISES,
  canRestore,
  factLines,
  type GooglePostStatus,
  type PostFacts,
} from "@/lib/google-posts/rules";
import { publishReadiness } from "@/lib/services/marketing/google-posts-reglages";
import { getGooglePost } from "@/lib/services/marketing/google-posts";
import { postStateLabel } from "@/lib/google/moderation";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle } from "@/components/ui/primitives";
import {
  approveGooglePostAction,
  cancelGooglePostAction,
  correctOnGoogleAction,
  publishGooglePostNowAction,
  regenerateGooglePostAction,
  removeFromGoogleAction,
  restoreGooglePostAction,
  retryGooglePostAction,
  updateGooglePostAction,
} from "../../actualites-actions";
import { PhotoField, type PhotoLibrary } from "../photo-field";
import { PostFields } from "../post-fields";
import { TexteEnLigne } from "./texte-en-ligne";

type Actu = Awaited<ReturnType<typeof getGooglePost>>;
type Etat = ReturnType<typeof publishReadiness>;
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

export function Gestes({ p, editable, ready }: { p: Actu; editable: boolean; ready: Etat }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Envoi p={p} ready={ready} />
      <TexteEtAnnulation p={p} editable={editable} />
      <Suites p={p} ready={ready} />
    </div>
  );
}

/** Valider, ou publier tout de suite. */
function Envoi({ p, ready }: { p: Actu; ready: Etat }) {
  // Heure passée : valider suffit à la faire partir, un seul bouton le dit (C04-375).
  const leaves = p.status === "brouillon" && ready.ready && p.scheduledFor < requestNow();
  return (
    <>
      {p.status === "brouillon" && (
        <ActionForm
          action={approveGooglePostAction}
          hidden={{ id: p.id, vue: versionActualite(p) }}
          submit={leaves ? "Valider et publier maintenant" : "Valider"}
          pending="Validation…"
          confirm={leaves ? LATE_NEWS_CONFIRM : undefined}
          buttonClass={small}
          className="space-y-0"
        >
          <EnregistrerDabord zone="modifier-actualite" vue={versionActualite(p)} />
        </ActionForm>
      )}
      {(p.status === "brouillon" || p.status === "planifie") &&
        !leaves &&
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
    </>
  );
}

/** Autre texte, nouvel essai, annulation. */
function TexteEtAnnulation({ p, editable }: { p: Actu; editable: boolean }) {
  return (
    <>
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
    </>
  );
}

/** Reprendre le texte, retirer de Google. */
function Suites({ p, ready }: { p: Actu; ready: Etat }) {
  return (
    <>
      {canRestore(p, requestNow()) && (
        <ActionForm
          action={restoreGooglePostAction}
          hidden={{ id: p.id }}
          submit="Remettre"
          pending="…"
          buttonClass={small}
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
    </>
  );
}

export function Alertes({
  p,
  ready,
  past,
  editable,
}: {
  p: Actu;
  ready: Etat;
  past: string | null;
  editable: boolean;
}) {
  return (
    <>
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
    </>
  );
}

/**
 * `library` : photos proposées quand l'actualité se modifie, sinon null (lecture seule). `correct` : déjà sur Google, seul son
 * texte se corrige.
 */
export function Contenu({ p, library, correct }: { p: Actu; library: PhotoLibrary | null; correct: boolean }) {
  return (
    <Card id="modifier-actualite">
      <CardTitle>{library ? "Modifier" : correct ? "Corriger le texte" : "Contenu"}</CardTitle>
      {library ? (
        <ActionForm
          action={updateGooglePostAction}
          hidden={{ id: p.id, vue: versionActualite(p) }}
          submit="Enregistrer"
        >
          {p.status === "echec" && (
            <p className="text-sm text-muted" data-gpost-again>
              Enregistrée, elle repart : à sa date si elle est à venir, sinon dans les 15 minutes, entre 8 h et 22 h.
            </p>
          )}
          {/* Texte régénéré : le champ le reprend, sinon « Enregistrer » remettait l'ancien. */}
          <PostFields key={versionActualite(p)} v={{ ...p, scheduledFor: `${p.day}T${p.time}` }} />
          <PhotoField
            key={`photo:${versionActualite(p)}`}
            establishmentId={p.establishmentId}
            library={library}
            label={p.hasImage ? "Changer la photo" : "Ajouter une photo"}
            open={false}
            note={
              p.photoMediaId
                ? "Touchez la photo choisie pour l'enlever."
                : p.hasImage
                  ? "Une image préparée par ALTAIR accompagne ce texte : une photo la remplace."
                  : undefined
            }
          />
        </ActionForm>
      ) : correct ? (
        <ActionForm
          action={correctOnGoogleAction}
          hidden={{ id: p.id, vue: versionTexte(p.summary) }}
          submit="Corriger sur Google"
          pending="Envoi à Google…"
        >
          <TexteEnLigne key={p.summary} text={p.summary} />
          <p className="text-xs text-muted">
            Google relit le nouveau texte. Pour changer la photo, la date ou le bouton, retirez l&apos;actualité puis
            reprenez son texte.
          </p>
        </ActionForm>
      ) : (
        <p className="whitespace-pre-wrap text-sm" data-gpost-summary>
          {p.summary}
        </p>
      )}
    </Card>
  );
}

export function Apercu({ p }: { p: Actu }) {
  return (
    <Card data-gpost-preview>
      <CardTitle hint="Aperçu indicatif : l'affichage exact dépend de Google.">Aperçu</CardTitle>
      {p.hasImage ? (
        <PhotoOuMot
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
      {p.publishedAt && <Parution p={p} le={p.publishedAt} />}
      {p.status === "publie" && !p.googleName && (
        <p className="mt-3 text-xs text-muted">Exemple de démonstration : rien n&apos;a été envoyé à Google.</p>
      )}
    </Card>
  );
}

function Parution({ p, le }: { p: Actu; le: Date }) {
  return (
    <p className="mt-3 text-xs">
      Publiée le {stamp(le)}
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
  );
}

export function Pourquoi({ p, today }: { p: Actu; today: string }) {
  const facts = p.facts as PostFacts | null;
  const info = { name: p.establishmentName, city: null, today };
  if (!p.rationale && !facts) return null;
  return (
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
  );
}
