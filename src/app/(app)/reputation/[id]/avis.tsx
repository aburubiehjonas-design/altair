/** Avis client : la note, le texte, les photos et les thèmes. */
import { PhotoOuMot } from "@/components/social/photo-ou-mot";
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
import { REVIEW_GONE, splitTranslation } from "@/lib/google/moderation";
import { Badge, Card } from "@/components/ui/primitives";
import { GoogleReplyBadge } from "../ui";
import { Stars } from "@/components/ui/stars";
import type { Fiche, Publication } from "./commun";

/** Tel que le client l'a écrit, avec sa traduction par Google s'il y en a une. */
export function AvisRecu({
  g,
  sent,
  pub,
  moi,
}: {
  g: Fiche;
  sent: ReturnType<typeof sentimentOf>;
  pub: Publication | null;
  /** Personne connectée : « Transmis à vous ». */ moi: string;
}) {
  const r = g.review;
  const { original, translation } = splitTranslation(r.text);
  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Stars n={r.rating} />
        <Badge tone={sent === "negatif" ? "danger" : sent === "neutre" ? "warning" : "success"}>
          {SENTIMENT_LABEL[sent]}
        </Badge>
        {reviewAlertsEnabled() && g.ruleAction && (
          <Badge tone={g.ruleAction === "alerte" ? "danger" : g.ruleAction === "transmettre" ? "warning" : "neutral"}>
            Règle : {replyActionLabel(g.ruleAction)}
          </Badge>
        )}
        {g.assignee && (
          <Badge tone={g.assignee.gone ? "warning" : "info"}>
            Transmis à {g.assignee.id === moi ? "vous" : g.assignee.name}
          </Badge>
        )}
        <GoogleReplyBadge origin={r.replyOrigin} pub={pub} />
        {r.url && (
          <a href={r.url} target="_blank" rel="noopener noreferrer" className="text-xs text-accent hover:underline">
            Voir sur {sourceLabel(r.source)}
          </a>
        )}
      </div>
      <p dir="auto" className="whitespace-pre-line text-sm">
        {original ?? "Avis sans texte."}
      </p>
      {pub?.lastError === REVIEW_GONE && (
        <p className="mt-2 text-sm text-muted">
          Supprimé par son auteur ou par Google : il n'y a plus rien à répondre.
        </p>
      )}
      {!!r.photos?.length && (
        <ul className="mt-3 flex flex-wrap gap-2" data-review-photos>
          {r.photos.map((p, i) => (
            <li key={i}>
              <PhotoOuMot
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
  );
}
