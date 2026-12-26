import Link from "next/link";
import { Mail } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/primitives";
import { formatSiret } from "@/lib/platform/assistance";
import type { FicheClient } from "./fiche-donnees";

/** Qui appeler : le propriétaire, les sociétés et les groupes du client. */
export function QuiAppeler({ c, owner }: Pick<FicheClient, "c" | "owner">) {
  const groups = [...new Map(c.establishments.flatMap((e) => e.groups).map((g) => [g.id, g])).values()];
  return (
    <Card data-fiche-contact>
      <CardTitle hint="Pour rappeler le restaurant">Qui appeler</CardTitle>
      <dl className="grid gap-4 text-sm">
        <div>
          <dt className="text-xs text-muted">Propriétaire</dt>
          <dd className="font-medium">{owner?.displayName ?? "Donnée manquante"}</dd>
          {owner && (
            <dd>
              <a
                href={`mailto:${owner.email}`}
                className="inline-flex min-h-6 items-center gap-1 break-all text-accent hover:underline pointer-coarse:min-h-11"
              >
                <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden />
                {owner.email}
              </a>
            </dd>
          )}
        </div>
        <div>
          <dt className="text-xs text-muted">Sociétés</dt>
          {c.companies.length === 0 ? (
            <dd className="text-muted">Aucune société.</dd>
          ) : (
            c.companies.map((x) => (
              <dd key={x.id}>
                <span className="font-medium">{x.legalName}</span>
                <span className="num block text-xs text-muted">
                  SIREN {x.siren ? formatSiret(x.siren) : "non renseigné"}
                </span>
              </dd>
            ))
          )}
        </div>
        <div>
          <dt className="text-xs text-muted">Groupe d&apos;établissements</dt>
          {groups.length === 0 ? (
            <dd className="text-muted">Aucun groupe.</dd>
          ) : (
            groups.map((g) => (
              <dd key={g.id}>
                <Link href={`/plateforme/groupes/${g.id}`} className="font-medium text-accent hover:underline">
                  {g.name}
                </Link>
              </dd>
            ))
          )}
        </div>
      </dl>
    </Card>
  );
}
