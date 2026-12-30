/** Avis client : la réponse déjà donnée et celle qui attend de partir sur Google. */
import { REWRITTEN_NOTICE, avisChange } from "@/lib/reputation/avis-change";
import { requestNow } from "@/lib/request-now";
import { SensReponse } from "../sens-reponse";
import { ReponseVue } from "../reponse-vue";
import { versionTexte } from "@/lib/marketing/version-vue";
import { EnregistrerDabord } from "@/components/ui/enregistrer-dabord";
import { REPLY_CHANGED } from "@/lib/services/marketing/avis-auto-publication";
import { cancelScheduledAction, editScheduledAction, publishNowAction, removeReplyAction } from "../google-actions";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle } from "@/components/ui/primitives";
import { btn, primary, stamp, type Fiche, type Publication } from "./commun";

/** Réponse en ligne ou gardée dans ALTAIR, avec ce que Google en a fait. */
export function ReponseDonnee({
  r,
  pub,
  removable,
}: {
  r: Fiche["review"] & { repliedAt: Date; replyText: string };
  pub: Publication | null;
  /** En ligne sur une fiche reliée : elle peut se retirer d'ici. */ removable: boolean;
}) {
  return (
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
      {avisChange(r, requestNow()) && (
        <div className="mt-3" data-avis-change>
          <Alert tone="warning" title={REWRITTEN_NOTICE} />
        </div>
      )}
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
      {removable && (
        <div className="mt-4 border-t border-border pt-4">
          <ActionForm
            action={removeReplyAction}
            hidden={{ id: r.id, shown: r.replyText }}
            submit="Retirer de Google"
            pending="Envoi à Google…"
            buttonClass={`${btn} text-danger`}
            confirm="Retirer votre réponse de Google ? Les clients ne la verront plus et l'avis redevient « à répondre »."
          />
        </div>
      )}
    </Card>
  );
}

/** Réponse prévue, bloquée ou non partie : à relire, à corriger ou à annuler. */
export function ReponsePrevue({
  r,
  pub,
  manage,
  rejected,
  stopped,
  leaving,
  held,
}: {
  r: Fiche["review"];
  pub: Publication;
  manage: boolean;
  rejected: boolean;
  /** Aucun nouvel essai prévu. */ stopped: boolean;
  /** Part dans les deux minutes. */ leaving: boolean;
  /** Retenue pour toute l'organisation : l'alerte en haut de page dit pourquoi. */ held: boolean;
}) {
  return (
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
      {/* Le bouton « Publier au prochain passage » disparaît une fois touché, et son message avec lui. */}
      {pub.status === "scheduled" && leaving && !held && (
        <p role="status" className="mb-3 text-sm text-success" data-reply-leaving>
          Elle part sur Google dans la minute, entre 8 h et 22 h.
        </p>
      )}
      {manage ? (
        <ModifierPrevue id={r.id} pub={pub} stopped={stopped} leaving={leaving} />
      ) : (
        <>
          <p dir="auto" className="whitespace-pre-line text-sm">
            {pub.text}
          </p>
          <SensReponse text={pub.text} prepared />
        </>
      )}
    </Card>
  );
}

/** Relire, publier au prochain passage ou annuler. */
function ModifierPrevue({
  id,
  pub,
  stopped,
  leaving,
}: {
  id: string;
  pub: Publication;
  stopped: boolean;
  leaving: boolean;
}) {
  return (
    <div className="space-y-3" id="reponse-prevue">
      <ActionForm
        action={editScheduledAction}
        hidden={{ id }}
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
          className="min-h-48 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm field-sizing-content"
        />
      </ActionForm>
      <SensReponse text={pub.text} prepared />
      <div className="flex flex-wrap gap-3">
        {pub.status === "scheduled" && !leaving && (
          <ActionForm
            action={publishNowAction}
            hidden={{ id, vue: versionTexte(pub.text) }}
            submit="Publier au prochain passage"
            buttonClass={btn}
          >
            <EnregistrerDabord zone="reponse-prevue" vue={versionTexte(pub.text)} texte={pub.text} />
          </ActionForm>
        )}
        <ActionForm
          action={cancelScheduledAction}
          hidden={{ id }}
          submit="Annuler la publication"
          buttonClass={`${btn} text-danger`}
          confirm="Annuler la publication ? Cette réponse ne partira pas sur Google."
        />
      </div>
    </div>
  );
}
