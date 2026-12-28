/** Avis client : écrire la réponse. */
import { SensReponse } from "../sens-reponse";
import { ReponseVue } from "../reponse-vue";
import { versionTexte } from "@/lib/marketing/version-vue";
import Link from "next/link";
import { sentimentOf, sourceLabel } from "@/lib/reputation/rules";
import { publishReplyAction } from "../google-actions";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle } from "@/components/ui/primitives";
import { replyAction } from "../actions";
import { ReplyBox } from "../reply-box";
import { platformOf } from "@/lib/reputation/platforms";
import { btn, primary, type Fiche } from "./commun";

/** Publier sur Google, ou garder la réponse écrite ailleurs. */
export function Repondre({
  g,
  sent,
  canPublish,
  cancelled,
  withdrawn,
  online,
  removed,
}: {
  g: Fiche;
  sent: ReturnType<typeof sentimentOf>;
  /** Fiche Google reliée : la réponse part d'ici. */ canPublish: boolean;
  /** Texte d'une réponse annulée, à reprendre. */ cancelled: string | null;
  /** Ce texte était en ligne et vient d'être retiré. */ withdrawn: boolean;
  /** Réponse visible sur Google. */ online: boolean;
  /** Réponse retirée de Google. */ removed: boolean;
}) {
  const r = g.review;
  return (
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
          <PublierSurGoogle g={g} cancelled={cancelled} withdrawn={withdrawn} online={online} removed={removed} />
        ) : (
          <EnregistrerReponse g={g} cancelled={cancelled} />
        )}
      </Card>
    </div>
  );
}

/** La réponse relue part sur Google, sans copier-coller. */
function PublierSurGoogle({
  g,
  cancelled,
  withdrawn,
  online,
  removed,
}: {
  g: Fiche;
  cancelled: string | null;
  withdrawn: boolean;
  online: boolean;
  removed: boolean;
}) {
  const r = g.review;
  return (
    <>
      <ActionForm
        action={publishReplyAction}
        hidden={{ id: r.id, replaces: r.replyText ?? "" }}
        submit={online ? "Remplacer sur Google" : removed ? "Publier de nouveau sur Google" : "Publier sur Google"}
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
              : withdrawn
                ? "C'est la réponse retirée de Google. Elle n'est plus visible des clients."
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
          Déjà répondu directement sur Google ? ALTAIR reprend votre réponse tout seul à la prochaine lecture.
        </p>
      )}
    </>
  );
}

/** Réponse copiée à la main sur la plateforme, puis gardée ici. */
function EnregistrerReponse({ g, cancelled }: { g: Fiche; cancelled: string | null }) {
  const r = g.review;
  return (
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
        Relisez, copiez sur {sourceLabel(r.source)}, puis enregistrez. Une réponse enregistrée ici n&apos;est pas
        publiée par ALTAIR (elle annule une publication automatique prévue).{" "}
        <Link href={`/reputation/reponses?e=${r.establishmentId}`} className="text-accent underline">
          Réponses aux avis
        </Link>
      </p>
    </ActionForm>
  );
}
