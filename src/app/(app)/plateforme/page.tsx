import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LogIn, Search } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { listPlatformOrganizations, platformAccess } from "@/lib/services/platform/platform";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { startAssistanceAction } from "./actions";
import { PlatformTabs, dateFr, dateTimeFr, iconButton } from "./tabs";

export const metadata: Metadata = { title: "Administration ALTAIR" };
export const dynamic = "force-dynamic";

/**
 * Espace administrateur ALTAIR : tous les clients (informations de compte seulement), accès à leur fiche et connexion
 * d'assistance. Réservé aux administrateurs de la plateforme (relu en base à chaque affichage), « introuvable » sinon.
 */
export default async function PlatformPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; supprime?: string }>;
}) {
  const s = await requirePage();
  const access = await platformAccess(s.user.id);
  if (!access) notFound();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().toLowerCase();
  const all = await listPlatformOrganizations(s.user.id);
  const orgs = q
    ? all.filter((o) => o.name.toLowerCase().includes(q) || (o.ownerEmail ?? "").toLowerCase().includes(q))
    : all;
  const stats = [
    { label: "Clients", value: all.filter((o) => o.kind === "production").length },
    { label: "Établissements", value: all.reduce((n, o) => n + o.establishments, 0) },
    { label: "Comptes actifs", value: all.reduce((n, o) => n + o.activeMembers, 0) },
    { label: "Suspendus", value: all.filter((o) => o.suspendedAt).length },
  ];
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="clients" admin={access.admin} poles={access.poles} />
      {sp.supprime === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Client supprimé." />
        </div>
      )}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stats.map((x) => (
          <div
            key={x.label}
            className="rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3 shadow-xs"
          >
            <p className="text-xs text-muted">{x.label}</p>
            <p className="num font-display text-2xl font-bold text-fg">{x.value}</p>
          </div>
        ))}
      </div>
      <Card className="p-0 sm:p-0">
        <form method="get" className="flex items-center gap-2 border-b border-border px-4 py-3">
          <Search className="h-4 w-4 text-muted" aria-hidden />
          <label htmlFor="pf-q" className="sr-only">
            Rechercher un client
          </label>
          <input
            id="pf-q"
            name="q"
            defaultValue={sp.q ?? ""}
            placeholder="Rechercher"
            className="h-8 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
          />
        </form>
        {orgs.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucun client" />
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <table className={tableClass} data-clients>
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Propriétaire</th>
                  <th className="text-right">Établ.</th>
                  <th className="text-right">Comptes</th>
                  <th>Créé</th>
                  <th>Dernière connexion</th>
                  <th>État</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {orgs.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <Link href={`/plateforme/${o.id}`} className="font-medium text-fg hover:text-accent">
                        {o.name}
                      </Link>
                      {o.kind !== "production" && (
                        <Badge tone={o.kind === "test" ? "info" : "demo"} className="ml-2">
                          {o.kind === "test" ? "ALTAIR" : "Démo"}
                        </Badge>
                      )}
                    </td>
                    <td className="text-muted">{o.ownerEmail ?? "—"}</td>
                    <td className="num text-right">{o.establishments}</td>
                    <td className="num text-right">{o.activeMembers}</td>
                    <td>{dateFr(o.createdAt)}</td>
                    <td>{dateTimeFr(o.lastLoginAt)}</td>
                    <td>
                      {o.suspendedAt ? <Badge tone="danger">Suspendu</Badge> : <Badge tone="success">Actif</Badge>}
                    </td>
                    <td className="text-right">
                      {!o.suspendedAt && !o.hasPlatformAdmin && (
                        <ActionForm
                          action={startAssistanceAction}
                          hidden={{ organizationId: o.id }}
                          pending="…"
                          buttonClass={iconButton}
                          submit={
                            <>
                              <LogIn className="h-3.5 w-3.5" aria-hidden />
                              Se connecter
                            </>
                          }
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
