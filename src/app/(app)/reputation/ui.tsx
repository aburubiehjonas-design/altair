import { Badge } from "@/components/ui/primitives";
export const Stars = ({ n }: { n: number }) => (
  <span className="whitespace-nowrap text-warning" aria-label={`${n} étoile${n > 1 ? "s" : ""} sur 5`} title={`${n}/5`}>
    {"★".repeat(n)}
    <span className="text-muted/40">{"★".repeat(5 - n)}</span>
  </span>
);
export const frDay = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(
    new Date(`${iso}T12:00:00Z`),
  );
export const fr1 = (v: string | null) => (v === null ? "Donnée manquante" : v.replace(".", ","));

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
    scheduledFor: Date | null;
    nextAttemptAt: Date | null;
    lastError: string | null;
    blockedWords?: string[] | null;
  } | null;
}) {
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
        Bloquée : {(pub.lastError ?? "réponse non publiable").slice(0, 60)}
      </Badge>
    );
  if (pub.status === "failed")
    return (
      <Badge tone="danger" title={pub.lastError ?? undefined}>
        {pub.nextAttemptAt
          ? `Échec, nouvel essai le ${at(pub.nextAttemptAt)}`
          : `Échec : ${(pub.lastError ?? "publication impossible").slice(0, 60)}`}
      </Badge>
    );
  return null;
}
