import Link from "next/link";
import type { AccessContext } from "@/lib/auth/permissions";
import { rowHistory } from "@/lib/services/compliance/audit-journal";
import { logged } from "@/lib/fallback";

const day = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * « Qui a fait quoi » sur une fiche (v0.462, lot 2 Base de données) : créée par, dernière modification, lien vers
 * l'historique complet de cette fiche dans le journal d'audit. Rien n'est affiché sans le droit « audit.view ».
 */
export async function RowHistory({
  ctx,
  entityType,
  entityId,
  className,
}: {
  ctx: AccessContext;
  entityType: string;
  entityId: string;
  className?: string;
}) {
  const h = await rowHistory(ctx, entityType, entityId).catch(logged("row-history", null));
  if (!h) return null;
  return (
    <p className={`text-xs text-muted ${className ?? ""}`} data-row-history={entityType}>
      {h.first ? (
        <>
          Créé par <span className="font-medium text-muted">{h.first.who}</span> le {day(h.first.at)}
        </>
      ) : (
        <>Création antérieure au journal</>
      )}
      {h.last && h.last.at.getTime() !== h.first?.at.getTime() && (
        <>
          {" "}
          · modifié par <span className="font-medium text-muted">{h.last.who}</span> le {day(h.last.at)}
        </>
      )}
      {" · "}
      <Link href={h.href} className="text-accent hover:underline">
        Historique ({h.events})
      </Link>
    </p>
  );
}
