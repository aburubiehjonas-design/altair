import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Badge, Card, tableClass } from "@/components/ui/primitives";
import { deLieu } from "@/lib/format/lieu";
import { pluriel } from "@/lib/format/pluriel";
import { PACK_LABEL, isPackCode } from "@/lib/modules/packs";
import { matchesClientFilter } from "@/lib/platform/client-filters";
import type { ClientRow } from "@/lib/services/platform/client-list";
import { AssistButton } from "./assist-button";
import { dateFr, dateTimeFr, iconButton } from "./tabs";

const canAssist = (o: ClientRow) => !o.suspendedAt && !o.hasPlatformAdmin && o.hasActiveOwner;
const modules = (o: ClientRow) => o.modulePacks.filter(isPackCode).map((p) => PACK_LABEL[p]);
const badges = (o: ClientRow) => (
  <>
    {o.kind !== "production" && (
      <Badge tone={o.kind === "test" ? "info" : "demo"}>{o.kind === "test" ? "ALTAIR" : "Démo"}</Badge>
    )}
    {o.closureRequestedAt ? (
      <Badge tone="danger">Suppression prévue</Badge>
    ) : o.suspendedAt ? (
      <Badge tone="danger">Suspendu</Badge>
    ) : matchesClientFilter(o, "a-confirmer") ? (
      <Badge tone="warning">Adresse non confirmée</Badge>
    ) : null}
  </>
);
const where = (o: ClientRow) =>
  [o.cities.join(", "), pluriel(o.establishments, "établissement")].filter(Boolean).join(" · ");
const moduleChips = (o: ClientRow) =>
  modules(o).length ? (
    <span className="flex flex-wrap gap-1">
      {modules(o).map((m) => (
        <span key={m} className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted">
          {m}
        </span>
      ))}
    </span>
  ) : (
    <span className="text-muted">—</span>
  );

/** Téléphone (AD-09) : une carte par client, nom sur toute la largeur, boutons dessous. */
function ClientCards({ orgs }: { orgs: readonly ClientRow[] }) {
  return (
    <ul className="divide-y divide-border lg:hidden" data-clients-cards>
      {orgs.map((o) => (
        <li key={o.id} className="px-4 pb-3 pt-1.5">
          <Link
            href={`/plateforme/${o.id}`}
            className="flex min-h-11 items-center gap-1.5 font-semibold text-fg hover:text-accent"
          >
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              <span className="min-w-0 [overflow-wrap:anywhere]">{o.name}</span>
              {badges(o)}
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
          </Link>
          <p className="text-xs text-muted">{where(o)}</p>
          {modules(o).length > 0 && <div className="mt-1.5">{moduleChips(o)}</div>}
          <p className="mt-1.5 text-xs [overflow-wrap:anywhere]">
            <span className="text-muted">Propriétaire : </span>
            {o.ownerEmail ?? "aucun"}
          </p>
          {o.groups.length > 0 && (
            <p className="text-xs [overflow-wrap:anywhere]">
              <span className="text-muted">Groupe : </span>
              {o.groups.join(", ")}
            </p>
          )}
          <div className="mt-1 flex items-center justify-between gap-2">
            <p className="min-w-0 text-xs">
              <span className="text-muted">Connexion : </span>
              {dateTimeFr(o.lastLoginAt)}
              {matchesClientFilter(o, "inactifs") && <span className="block text-warning">Sans action (30 jours)</span>}
            </p>
            {canAssist(o) && (
              <AssistButton
                organizationId={o.id}
                clientName={o.name}
                className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-btn border border-border bg-surface px-2.5 text-xs font-semibold hover:border-accent"
              />
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function ClientTable({ orgs }: { orgs: readonly ClientRow[] }) {
  return (
    <div className="hidden overflow-x-auto px-2 pb-2 lg:block">
      <table className={tableClass} data-clients>
        <thead>
          <tr>
            <th>Client</th>
            <th>Où</th>
            <th>Modules</th>
            <th>Groupe</th>
            <th>Dernière connexion</th>
            <th className="print:hidden">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {orgs.map((o) => (
            <tr key={o.id}>
              <td className="min-w-56">
                <span className="flex flex-wrap items-center gap-1.5">
                  <Link
                    href={`/plateforme/${o.id}`}
                    className="inline-flex min-h-8 items-center font-semibold text-fg hover:text-accent"
                  >
                    {o.name}
                  </Link>
                  {badges(o)}
                </span>
                <span className="block text-xs text-muted">{o.ownerEmail ?? "Aucun propriétaire"}</span>
                <span className="block text-xs text-muted">Créé le {dateFr(o.createdAt)}</span>
              </td>
              <td className="text-sm">
                {o.cities.join(", ") || "Donnée manquante"}
                <span className="num block text-xs text-muted">{pluriel(o.establishments, "établissement")}</span>
              </td>
              <td>{moduleChips(o)}</td>
              <td className="text-xs">{o.groups.join(", ") || "Aucun"}</td>
              <td className="whitespace-nowrap text-sm">
                {dateTimeFr(o.lastLoginAt)}
                <span className="block text-xs">
                  {o.suspendedAt ? (
                    <span className="text-danger">Suspendu</span>
                  ) : matchesClientFilter(o, "inactifs") ? (
                    <span className="text-warning">Sans action (30 jours)</span>
                  ) : matchesClientFilter(o, "a-confirmer") ? null : (
                    <span className="text-success">Ouvert</span>
                  )}
                </span>
              </td>
              <td className="print:hidden">
                <span className="flex items-center justify-end gap-1.5">
                  {canAssist(o) && (
                    <AssistButton
                      organizationId={o.id}
                      clientName={o.name}
                      className={`${iconButton} whitespace-nowrap`}
                    />
                  )}
                  <Link
                    href={`/plateforme/${o.id}`}
                    className={iconButton}
                    aria-label={`Fiche ${deLieu(o.name)}`}
                    title="Fiche"
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden />
                  </Link>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Clients de la page : cartes sur téléphone, tableau sur grand écran. */
export function ClientsList({ orgs }: { orgs: readonly ClientRow[] }) {
  return (
    <Card className="p-0!">
      <ClientCards orgs={orgs} />
      <ClientTable orgs={orgs} />
    </Card>
  );
}
