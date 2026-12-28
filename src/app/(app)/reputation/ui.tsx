import { apercu } from "@/lib/format/apercu";
import { REVIEW_GONE } from "@/lib/google/moderation";
import { Badge } from "@/components/ui/primitives";
import { dateFr } from "@/lib/format/premier-du-mois";
export const frDay = (iso: string) =>
  dateFr({ timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${iso}T12:00:00Z`));

const at = (d: Date | null) =>
  d
    ? d.toLocaleString("fr-FR", {
        timeZone: "Europe/Paris",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
/** Badge de publication sur Google (v0.132) : origine de la réponse et publication automatique prévue, bloquée ou en échec. */
export function GoogleReplyBadge({
  origin,
  pub,
}: {
  origin: string | null;
  pub?: {
    status: string;
    googleReplyState?: string | null;
    scheduledFor: Date | null;
    nextAttemptAt: Date | null;
    lastError: string | null;
    blockedWords?: string[] | null;
  } | null;
}) {
  if (pub?.status === "blocked" && pub.googleReplyState === "REJECTED")
    return (
      <Badge tone="danger" title={pub.lastError ?? undefined}>
        Refusée par Google
      </Badge>
    );
  if (pub?.lastError === REVIEW_GONE) return <Badge tone="neutral">Avis supprimé de Google</Badge>;
  if (pub?.status === "published" && pub.googleReplyState === "DELETED")
    return <Badge tone="warning">Plus sur Google</Badge>;
  if (origin === "auto" || pub?.status === "published") return <Badge tone="success">Publiée sur Google</Badge>;
  if (origin === "google") return <Badge tone="neutral">Réponse Google</Badge>;
  if (!pub) return null;
  if (pub.status === "scheduled" || pub.status === "publishing")
    return <Badge tone="info">Publication prévue le {at(pub.nextAttemptAt ?? pub.scheduledFor)}</Badge>;
  if (pub.status === "blocked")
    return pub.blockedWords?.length ? (
      <Badge tone="danger">Bloquée (mot interdit)</Badge>
    ) : (
      <Badge tone="danger" title={pub.lastError ?? undefined}>
        Bloquée : {apercu(pub.lastError ?? "réponse non publiable", 60)}
      </Badge>
    );
  if (pub.status === "failed")
    return (
      <Badge tone="danger" title={pub.lastError ?? undefined}>
        {pub.nextAttemptAt
          ? `Échec, nouvel essai le ${at(pub.nextAttemptAt)}`
          : `Échec : ${apercu(pub.lastError ?? "publication impossible", 60)}`}
      </Badge>
    );
  return null;
}
